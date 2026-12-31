import type { RequestOrigin } from '../../../shared/application/request-context.js';
import {
  authorizeCompanyWide,
  type Permission,
  type Principal,
} from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import {
  INVITE_MS,
  normalizeEmail,
  profileRequiresTotp,
  type Profile,
  type User,
} from '../domain/user.js';
import type {
  ActiveSession,
  IdentityRepository,
  IdentityStore,
  ScopedProfile,
} from './ports/identity.js';

export interface ProfileInput {
  nome: string;
  exigeTotp: boolean;
  permissoes: Permission[];
}

const emailTaken = (): AppError =>
  new AppError('conflict', 'EMAIL_JA_CADASTRADO', 'Já existe uma pessoa com este e-mail');

const ownAccess = (): AppError =>
  new AppError('conflict', 'PROPRIO_ACESSO', 'Outra pessoa precisa mudar o seu acesso');

const profileSummary = (user: User): Record<string, unknown> => ({
  perfis: user.perfis.map(({ perfil, escopoTipo, escopoIds }) => ({
    perfilId: perfil.id,
    escopoTipo,
    escopoIds,
  })),
});

/** Quem administra acessos. Cada caso confere a permissão, além da conferência da rota. */
export class UserAdministration {
  readonly #store: IdentityStore;
  readonly #now: () => Date;

  constructor(store: IdentityStore, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#now = now;
  }

  async list(principal: Principal, page: { limit: number; cursor?: string | undefined }): Promise<User[]> {
    authorizeCompanyWide(principal, 'identity:usuario:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) =>
      repo.listUsers(page.limit, page.cursor),
    );
  }

  async get(principal: Principal, id: string): Promise<User> {
    authorizeCompanyWide(principal, 'identity:usuario:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => existing(repo, id));
  }

  async invite(
    principal: Principal,
    input: { nome: string; email: string; perfis: ScopedProfile[] },
    origin: RequestOrigin,
  ): Promise<User> {
    authorizeCompanyWide(principal, 'identity:usuario:create');
    const email = normalizeEmail(input.email);
    // A busca vale para todas as empresas, porque o e-mail é único no sistema.
    if (await this.#store.locateAccount(email)) throw emailTaken();
    return this.#change(principal, origin, async (repo) => {
      await requireProfiles(repo, input.perfis);
      const id = newId();
      await repo.createUser({ id, nome: input.nome, email });
      await repo.replaceUserProfiles(id, input.perfis);
      await this.#sendInvite(repo, id);
      const user = await existing(repo, id);
      await repo.audit({
        action: 'USUARIO_CONVIDADO',
        entity: 'usuario',
        entityId: id,
        after: profileSummary(user),
      });
      return user;
    });
  }

  async resendInvite(principal: Principal, id: string, origin: RequestOrigin): Promise<void> {
    authorizeCompanyWide(principal, 'identity:usuario:create');
    await this.#change(principal, origin, async (repo) => {
      const user = await existing(repo, id);
      if (user.status !== 'CONVIDADO') {
        throw new AppError('conflict', 'CONVITE_JA_ACEITO', 'Esta pessoa já aceitou o convite');
      }
      await repo.closeInvites(id);
      await this.#sendInvite(repo, id);
      await repo.audit({ action: 'CONVITE_REENVIADO', entity: 'usuario', entityId: id });
    });
  }

  async changeProfiles(
    principal: Principal,
    id: string,
    perfis: ScopedProfile[],
    origin: RequestOrigin,
  ): Promise<User> {
    authorizeCompanyWide(principal, 'identity:usuario:update');
    if (id === principal.usuarioId) throw ownAccess();
    return this.#change(principal, origin, async (repo) => {
      const user = await existing(repo, id);
      await requireProfiles(repo, perfis);
      await repo.replaceUserProfiles(id, perfis);
      await repo.updateUser(id, { permsVersion: user.permsVersion + 1 });
      const changed = await existing(repo, id);
      await repo.audit({
        action: 'PERFIS_ALTERADOS',
        entity: 'usuario',
        entityId: id,
        before: profileSummary(user),
        after: profileSummary(changed),
      });
      return changed;
    });
  }

  async block(principal: Principal, id: string, origin: RequestOrigin): Promise<void> {
    authorizeCompanyWide(principal, 'identity:usuario:update');
    if (id === principal.usuarioId) throw ownAccess();
    await this.#change(principal, origin, async (repo) => {
      await existing(repo, id);
      await repo.updateUser(id, { status: 'BLOQUEADO' });
      await repo.closeInvites(id);
      await repo.revokeAllSessions(id);
      await repo.audit({ action: 'USUARIO_BLOQUEADO', entity: 'usuario', entityId: id });
    });
  }

  /** Quem ainda não tinha senha volta a convidado e precisa de outro convite. */
  async unblock(principal: Principal, id: string, origin: RequestOrigin): Promise<void> {
    authorizeCompanyWide(principal, 'identity:usuario:update');
    await this.#change(principal, origin, async (repo) => {
      const user = await existing(repo, id);
      const status = user.senhaHash ? 'ATIVO' : 'CONVIDADO';
      await repo.updateUser(id, { status, falhasLogin: 0, bloqueadoAte: null });
      await repo.audit({ action: 'USUARIO_DESBLOQUEADO', entity: 'usuario', entityId: id });
    });
  }

  /** Para quem perdeu o celular e os códigos: a pessoa configura de novo na próxima entrada. */
  async resetTotp(principal: Principal, id: string, origin: RequestOrigin): Promise<void> {
    authorizeCompanyWide(principal, 'identity:usuario:update');
    if (id === principal.usuarioId) throw ownAccess();
    await this.#change(principal, origin, async (repo) => {
      await existing(repo, id);
      await repo.updateUser(id, { totpAtivo: false, totpSegredo: null, totpUltimoPasso: null });
      await repo.replaceRecoveryCodes(id, []);
      await repo.revokeAllSessions(id);
      await repo.audit({ action: 'SEGUNDO_FATOR_REDEFINIDO', entity: 'usuario', entityId: id });
    });
  }

  async listSessions(principal: Principal, id: string): Promise<ActiveSession[]> {
    authorizeCompanyWide(principal, 'identity:usuario:read');
    return this.#store.run({ empresaId: principal.empresaId }, async (repo) => {
      await existing(repo, id);
      return repo.listSessions(id);
    });
  }

  async revokeSessions(principal: Principal, id: string, origin: RequestOrigin): Promise<void> {
    authorizeCompanyWide(principal, 'identity:sessao:admin');
    await this.#change(principal, origin, async (repo) => {
      await existing(repo, id);
      await repo.revokeAllSessions(id);
      await repo.audit({ action: 'SESSOES_ENCERRADAS', entity: 'usuario', entityId: id });
    });
  }

  async listProfiles(principal: Principal): Promise<Profile[]> {
    authorizeCompanyWide(principal, 'identity:perfil:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.listProfiles());
  }

  async createProfile(principal: Principal, input: ProfileInput, origin: RequestOrigin): Promise<Profile> {
    authorizeCompanyWide(principal, 'identity:perfil:admin');
    return this.#change(principal, origin, async (repo) => {
      await requireFreeName(repo, input.nome);
      const profile = { id: newId(), chave: null, ...withTotpRule(input) };
      await repo.createProfile(profile);
      await repo.audit({
        action: 'PERFIL_CRIADO',
        entity: 'perfil',
        entityId: profile.id,
        after: { ...withTotpRule(input) },
      });
      return profile;
    });
  }

  async updateProfile(
    principal: Principal,
    id: string,
    input: ProfileInput,
    origin: RequestOrigin,
  ): Promise<Profile> {
    authorizeCompanyWide(principal, 'identity:perfil:admin');
    return this.#change(principal, origin, async (repo) => {
      const current = (await repo.listProfiles()).find((profile) => profile.id === id);
      if (!current) throw notFound();
      if (current.chave) {
        throw new AppError('conflict', 'PERFIL_DO_SISTEMA', 'Perfis do sistema não podem ser alterados');
      }
      await requireFreeName(repo, input.nome, id);
      const profile = { id, ...withTotpRule(input) };
      await repo.updateProfile(profile);
      await repo.bumpPermsOfProfile(id);
      const { nome, exigeTotp, permissoes } = current;
      await repo.audit({
        action: 'PERFIL_ALTERADO',
        entity: 'perfil',
        entityId: id,
        before: { nome, exigeTotp, permissoes },
        after: { ...withTotpRule(input) },
      });
      return { ...profile, chave: null };
    });
  }

  #change<T>(
    principal: Principal,
    origin: RequestOrigin,
    work: (repo: IdentityRepository) => Promise<T>,
  ): Promise<T> {
    const { empresaId, usuarioId } = principal;
    return this.#store.run({ ...origin, empresaId, userId: usuarioId }, work);
  }

  async #sendInvite(repo: IdentityRepository, usuarioId: string): Promise<void> {
    const id = newId();
    await repo.createInvite({ id, usuarioId, expiraEm: new Date(this.#now().getTime() + INVITE_MS) });
    await repo.enqueueInvite(id);
  }
}

function withTotpRule(input: ProfileInput): ProfileInput {
  return { ...input, exigeTotp: profileRequiresTotp(input.exigeTotp, input.permissoes) };
}

/** Com trava: duas mudanças na mesma pessoa não se atropelam. */
async function existing(repo: IdentityRepository, id: string): Promise<User> {
  const user = await repo.findUser(id, { lock: true });
  if (!user) throw notFound();
  return user;
}

async function requireProfiles(repo: IdentityRepository, perfis: ScopedProfile[]): Promise<void> {
  const known = new Set((await repo.listProfiles()).map((profile) => profile.id));
  if (!perfis.every(({ perfilId }) => known.has(perfilId))) {
    throw new AppError('invalid', 'PERFIL_INEXISTENTE', 'Um dos perfis escolhidos não existe');
  }
}

async function requireFreeName(repo: IdentityRepository, nome: string, exceptId?: string): Promise<void> {
  const same = (await repo.listProfiles()).some(
    (profile) => profile.id !== exceptId && profile.nome.toLowerCase() === nome.toLowerCase(),
  );
  if (same) throw new AppError('conflict', 'PERFIL_JA_EXISTE', 'Já existe um perfil com este nome');
}
