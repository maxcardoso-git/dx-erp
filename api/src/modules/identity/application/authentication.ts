import { createHash, randomBytes } from 'node:crypto';
import type { RequestOrigin } from '../../../shared/application/request-context.js';
import type { Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import {
  afterFailure,
  grantsOf,
  invalidPassword,
  isLocked,
  normalizeEmail,
  passwordProblem,
  requiresTotp,
  type User,
} from '../domain/user.js';
import type {
  ActiveSession,
  IdentityRepository,
  IdentityStore,
  PasswordHasher,
  SecretBox,
  TokenIssuer,
  Totp,
} from './ports/identity.js';

/** Conta a partir da entrada: renovar não prolonga. */
const SESSION_MS = 12 * 60 * 60 * 1000;
const RECOVERY_CODES = 10;

export interface AuthenticationDependencies {
  store: IdentityStore;
  passwords: PasswordHasher;
  tokens: TokenIssuer;
  totp: Totp;
  secrets: SecretBox;
  now?: () => Date;
}

export interface IssuedSession {
  accessToken: string;
  refreshToken: string;
  expiraEm: Date;
}

export type LoginResult =
  | { status: 'autenticado'; sessao: IssuedSession }
  | { status: 'configurar_segundo_fator'; setupToken: string };

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** Os códigos são mostrados com hífens; quem digita pode usar minúsculas ou espaços. */
const recoveryHash = (code: string): string =>
  sha256(code.toUpperCase().replaceAll(/[^A-Z0-9]/g, ''));

/** Uma só resposta para senha errada, conta inexistente, bloqueada ou não ativada (R3). */
const invalidCredentials = (): AppError =>
  new AppError(
    'unauthenticated',
    'CREDENCIAIS_INVALIDAS',
    'E-mail, senha ou código incorreto. Após 5 erros, a entrada fica bloqueada por 15 minutos',
  );

const invalidSession = (): AppError =>
  new AppError('unauthenticated', 'SESSAO_INVALIDA', 'Sua sessão terminou. Entre de novo');

const invalidInvite = (): AppError =>
  new AppError(
    'invalid',
    'CONVITE_EXPIRADO',
    'Este convite já foi usado ou venceu. Peça outro ao administrador',
  );

export class Authentication {
  readonly #deps: AuthenticationDependencies;
  readonly #now: () => Date;

  constructor(deps: AuthenticationDependencies) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async login(
    input: { email: string; senha: string; codigo?: string | undefined },
    origin: RequestOrigin,
  ): Promise<LoginResult> {
    const { store, passwords } = this.#deps;
    const account = await store.locateAccount(normalizeEmail(input.email));
    const found =
      account &&
      (await store.run({ empresaId: account.empresaId }, (repo) => repo.findUser(account.id)));
    // Fora da transação: o cálculo é lento e não pode prender uma conexão.
    const passwordOk = await passwords.verify(found?.senhaHash ?? null, input.senha);
    if (!found) throw invalidCredentials();

    const context = { ...origin, empresaId: found.empresaId, userId: found.id };
    const result = await store.run(context, async (repo): Promise<LoginResult | AppError> => {
      const user = await repo.findUser(found.id, { lock: true });
      // Lido de novo com trava: palpites simultâneos não passam pelo bloqueio.
      if (user?.status !== 'ATIVO' || isLocked(user, this.#now())) {
        await repo.audit({ action: 'LOGIN_RECUSADO', entity: 'usuario', entityId: found.id });
        return invalidCredentials();
      }
      if (!passwordOk || user.senhaHash !== found.senhaHash) return this.#fail(repo, user);

      if (user.totpAtivo) {
        if (!input.codigo) {
          return new AppError(
            'unauthenticated',
            'TOTP_OBRIGATORIO',
            'Informe o código do aplicativo autenticador',
          );
        }
        if (!(await this.#acceptCode(repo, user, input.codigo))) return this.#fail(repo, user);
      } else if (requiresTotp(user)) {
        const setupToken = await this.#deps.tokens.issueSetup({
          usuarioId: user.id,
          empresaId: user.empresaId,
        });
        return { status: 'configurar_segundo_fator', setupToken };
      }
      return { status: 'autenticado', sessao: await this.#openSession(repo, user) };
    });
    // Lançar só aqui: dentro da transação, o erro desfaria a contagem de falhas.
    if (result instanceof AppError) throw result;
    return result;
  }

  /**
   * Pede o segundo fator na hora de uma ação sensível, mesmo com a sessão aberta.
   * O erro conta como o da entrada: depois de 5, a conta fica bloqueada.
   */
  async confirmSecondFactor(
    { usuarioId, empresaId }: Principal,
    code: string | undefined,
    origin: RequestOrigin,
  ): Promise<void> {
    if (!code) {
      throw new AppError('invalid', 'TOTP_OBRIGATORIO', 'Informe o código do aplicativo autenticador');
    }
    const context = { ...origin, empresaId, userId: usuarioId };
    const accepted = await this.#deps.store.run(context, async (repo) => {
      const user = await repo.findUser(usuarioId, { lock: true });
      if (!user?.totpAtivo || isLocked(user, this.#now())) return false;
      if (await this.#acceptCode(repo, user, code)) return true;
      await this.#fail(repo, user, 'SEGUNDO_FATOR_RECUSADO');
      return false;
    });
    // Lançar só aqui: dentro da transação, o erro desfaria a contagem de falhas.
    if (!accepted) {
      throw new AppError(
        'invalid',
        'SEGUNDO_FATOR_INVALIDO',
        'Código incorreto ou já usado. Espere o próximo. Após 5 erros, a conta fica bloqueada por 15 minutos',
      );
    }
  }

  async refresh(refreshToken: string, origin: RequestOrigin): Promise<IssuedSession> {
    const { store } = this.#deps;
    const located = await store.locateSession(sha256(refreshToken));
    if (!located) throw invalidSession();

    const session = await store.run({ ...origin, empresaId: located.empresaId }, async (repo) => {
      const token = await repo.lockSession(located.id);
      if (!token) return null;
      if (token.revogadaEm) {
        // Um token já trocado voltou: alguém tem uma cópia. A sessão inteira cai.
        if (await repo.revokeFamily(token.usuarioId, token.familia)) {
          await repo.audit({ action: 'TOKEN_REUTILIZADO', entity: 'usuario', entityId: token.usuarioId });
        }
        return null;
      }
      const user = await repo.findUser(token.usuarioId);
      if (token.expiraEm <= this.#now() || !user || !this.#mayHaveSession(user)) return null;
      await repo.revokeToken(token.id);
      return this.#issue(repo, user, token.familia, token.expiraEm);
    });
    if (!session) throw invalidSession();
    return session;
  }

  async logout(refreshToken: string, origin: RequestOrigin): Promise<void> {
    const { store } = this.#deps;
    const located = await store.locateSession(sha256(refreshToken));
    if (!located) return;
    await store.run({ ...origin, empresaId: located.empresaId }, async (repo) => {
      const token = await repo.lockSession(located.id);
      if (!token) return;
      await repo.revokeFamily(token.usuarioId, token.familia);
      await repo.audit({ action: 'LOGOUT', entity: 'usuario', entityId: token.usuarioId });
    });
  }

  /** Confere a cada pedido: sessão encerrada, pessoa bloqueada ou permissão mudada valem na hora. */
  async authenticate(accessToken: string, origin: RequestOrigin): Promise<Principal> {
    const claims = await this.#deps.tokens.readAccess(accessToken);
    if (!claims) throw invalidSession();
    const { usuarioId, empresaId, sessaoId } = claims;
    const user = await this.#deps.store.run({ ...origin, empresaId }, async (repo) =>
      (await repo.isFamilyActive(usuarioId, sessaoId)) ? repo.findUser(usuarioId) : null,
    );
    if (!user || user.permsVersion !== claims.permsVersion || !this.#mayHaveSession(user)) {
      throw invalidSession();
    }
    return { usuarioId, empresaId, sessaoId, grants: grantsOf(user) };
  }

  async acceptInvite(
    invite: string,
    input: { nome: string; senha: string },
    origin: RequestOrigin,
  ): Promise<{ email: string }> {
    const { store, passwords, secrets } = this.#deps;
    const [id = '', signature = ''] = invite.split('.');
    const located = secrets.verify(id, signature) ? await store.locateInvite(id) : null;
    if (!located) throw invalidInvite();
    const context = { ...origin, empresaId: located.empresaId };

    const open = async (repo: IdentityRepository): Promise<User> => {
      const saved = await repo.lockInvite(id);
      const user = saved && (await repo.findUser(saved.usuarioId));
      const valid = saved && !saved.usadoEm && saved.expiraEm > this.#now();
      if (!valid || user?.status !== 'CONVIDADO') throw invalidInvite();
      return user;
    };
    const guest = await store.run(context, open);
    const problem = passwordProblem(input.senha, guest.email);
    if (problem) throw invalidPassword(problem);
    const senhaHash = await passwords.hash(input.senha);

    await store.run({ ...context, userId: guest.id }, async (repo) => {
      // Conferido de novo com trava: o convite só serve uma vez, mesmo com dois envios juntos.
      const user = await open(repo);
      await repo.closeInvites(user.id);
      await repo.updateUser(user.id, { nome: input.nome, status: 'ATIVO', senhaHash });
      await repo.audit({ action: 'CONVITE_ACEITO', entity: 'usuario', entityId: user.id });
    });
    return { email: guest.email };
  }

  /** Aceita o token de configuração, dado depois da senha certa, ou uma sessão. */
  async startTotp(
    credential: { setupToken: string } | { principal: Principal },
    origin: RequestOrigin,
  ): Promise<{ segredo: string; uri: string }> {
    const { store, totp, secrets } = this.#deps;
    const who = await this.#identify(credential);
    return store.run({ ...origin, empresaId: who.empresaId, userId: who.usuarioId }, async (repo) => {
      const user = await this.#userWithoutTotp(repo, who.usuarioId);
      const segredo = totp.createSecret();
      await repo.updateUser(user.id, {
        totpSegredo: secrets.encrypt(segredo, user.id),
        totpUltimoPasso: null,
      });
      return { segredo, uri: totp.uri(segredo, user.email) };
    });
  }

  async confirmTotp(
    credential: { setupToken: string } | { principal: Principal },
    code: string,
    origin: RequestOrigin,
  ): Promise<{ codigosRecuperacao: string[]; sessao: IssuedSession }> {
    const { store, totp, secrets } = this.#deps;
    const who = await this.#identify(credential);
    return store.run({ ...origin, empresaId: who.empresaId, userId: who.usuarioId }, async (repo) => {
      const user = await this.#userWithoutTotp(repo, who.usuarioId);
      const step =
        user.totpSegredo &&
        totp.verify(secrets.decrypt(user.totpSegredo, user.id), code.replaceAll(/\s/g, ''), null, this.#now());
      if (typeof step !== 'number') {
        throw new AppError('invalid', 'CODIGO_INVALIDO', 'Código incorreto. Confira a hora do celular e tente de novo');
      }
      const codigosRecuperacao = Array.from({ length: RECOVERY_CODES }, () =>
        (randomBytes(8).toString('hex').toUpperCase().match(/.{4}/g) ?? []).join('-'),
      );
      await repo.updateUser(user.id, { totpAtivo: true, totpUltimoPasso: step });
      await repo.replaceRecoveryCodes(user.id, codigosRecuperacao.map(recoveryHash));
      // As sessões abertas só com a senha deixam de valer.
      await repo.revokeAllSessions(user.id);
      await repo.audit({ action: 'SEGUNDO_FATOR_ATIVADO', entity: 'usuario', entityId: user.id });
      return { codigosRecuperacao, sessao: await this.#openSession(repo, user) };
    });
  }

  /** Dados da própria pessoa, para a tela mostrar só o que ela pode fazer. */
  async me(principal: Principal): Promise<{ user: User; empresa: string }> {
    const { empresaId, usuarioId } = principal;
    return this.#deps.store.run({ empresaId }, async (repo) => {
      const user = await repo.findUser(usuarioId);
      if (!user) throw notFound();
      return { user, empresa: await repo.companyName() };
    });
  }

  async listOwnSessions(principal: Principal): Promise<ActiveSession[]> {
    return this.#deps.store.run({ empresaId: principal.empresaId }, (repo) =>
      repo.listSessions(principal.usuarioId),
    );
  }

  async revokeOwnSession(principal: Principal, sessaoId: string, origin: RequestOrigin): Promise<void> {
    const { empresaId, usuarioId } = principal;
    await this.#deps.store.run({ ...origin, empresaId, userId: usuarioId }, async (repo) => {
      if (!(await repo.revokeFamily(usuarioId, sessaoId))) throw notFound();
      await repo.audit({ action: 'SESSAO_ENCERRADA', entity: 'usuario', entityId: usuarioId });
    });
  }

  async #identify(
    credential: { setupToken: string } | { principal: Principal },
  ): Promise<{ usuarioId: string; empresaId: string }> {
    if ('principal' in credential) return credential.principal;
    const claims = await this.#deps.tokens.readSetup(credential.setupToken);
    if (!claims) throw invalidSession();
    return claims;
  }

  /** Trocar um segundo fator ativo só com o administrador: senão, a senha bastaria para trocá-lo. */
  async #userWithoutTotp(repo: IdentityRepository, id: string): Promise<User> {
    const user = await repo.findUser(id, { lock: true });
    if (user?.status !== 'ATIVO') throw invalidSession();
    if (user.totpAtivo) {
      throw new AppError('conflict', 'SEGUNDO_FATOR_JA_ATIVO', 'O segundo fator já está ativo nesta conta');
    }
    return user;
  }

  #mayHaveSession(user: User): boolean {
    return user.status === 'ATIVO' && (user.totpAtivo || !requiresTotp(user));
  }

  async #fail(repo: IdentityRepository, user: User, action = 'LOGIN_FALHOU'): Promise<AppError> {
    const changes = afterFailure(user, this.#now());
    await repo.updateUser(user.id, changes);
    await repo.audit({
      action: changes.bloqueadoAte ? 'CONTA_BLOQUEADA' : action,
      entity: 'usuario',
      entityId: user.id,
    });
    return invalidCredentials();
  }

  async #acceptCode(repo: IdentityRepository, user: User, code: string): Promise<boolean> {
    if (!user.totpSegredo) return false;
    const digits = code.replaceAll(/\s/g, '');
    if (/^\d{6}$/.test(digits)) {
      const secret = this.#deps.secrets.decrypt(user.totpSegredo, user.id);
      const step = this.#deps.totp.verify(secret, digits, user.totpUltimoPasso, this.#now());
      if (step === null) return false;
      await repo.updateUser(user.id, { totpUltimoPasso: step });
      return true;
    }
    if (!(await repo.useRecoveryCode(user.id, recoveryHash(code)))) return false;
    await repo.audit({ action: 'CODIGO_RECUPERACAO_USADO', entity: 'usuario', entityId: user.id });
    return true;
  }

  async #openSession(repo: IdentityRepository, user: User): Promise<IssuedSession> {
    const now = this.#now();
    await repo.updateUser(user.id, { falhasLogin: 0, bloqueadoAte: null, ultimoAcessoEm: now });
    await repo.audit({ action: 'LOGIN', entity: 'usuario', entityId: user.id });
    return this.#issue(repo, user, newId(), new Date(now.getTime() + SESSION_MS));
  }

  async #issue(
    repo: IdentityRepository,
    user: User,
    familia: string,
    expiraEm: Date,
  ): Promise<IssuedSession> {
    const refreshToken = randomBytes(32).toString('base64url');
    await repo.createSession({
      id: newId(),
      usuarioId: user.id,
      familia,
      expiraEm,
      refreshHash: sha256(refreshToken),
    });
    const accessToken = await this.#deps.tokens.issueAccess({
      usuarioId: user.id,
      empresaId: user.empresaId,
      sessaoId: familia,
      permsVersion: user.permsVersion,
    });
    return { accessToken, refreshToken, expiraEm };
  }
}
