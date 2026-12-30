import type { AuditEntry, TenantContext } from '../../../../shared/application/request-context.js';
import type { Permission, ScopeType, SystemProfile } from '../../../../shared/domain/access.js';
import type { Profile, User } from '../../domain/user.js';

export interface Located {
  id: string;
  empresaId: string;
}

export interface SessionToken {
  id: string;
  usuarioId: string;
  familia: string;
  expiraEm: Date;
  revogadaEm: Date | null;
}

export interface ActiveSession {
  id: string;
  ip: string | null;
  userAgent: string | null;
  ultimoUsoEm: Date;
  expiraEm: Date;
}

export interface ScopedProfile {
  perfilId: string;
  escopoTipo: ScopeType;
  escopoIds: string[];
}

export type UserChanges = Partial<
  Pick<
    User,
    | 'nome'
    | 'status'
    | 'senhaHash'
    | 'totpSegredo'
    | 'totpAtivo'
    | 'totpUltimoPasso'
    | 'falhasLogin'
    | 'bloqueadoAte'
    | 'permsVersion'
    | 'ultimoAcessoEm'
  >
>;

/** Dados de acesso dentro de uma transação e de uma empresa. */
export interface IdentityRepository {
  companyName(): Promise<string>;
  /** Com `lock`, outra mudança da mesma pessoa espera esta terminar. */
  findUser(id: string, options?: { lock: boolean }): Promise<User | null>;
  listUsers(limit: number, cursor?: string): Promise<User[]>;
  createUser(user: { id: string; nome: string; email: string }): Promise<void>;
  updateUser(id: string, changes: UserChanges): Promise<void>;
  replaceUserProfiles(usuarioId: string, profiles: ScopedProfile[]): Promise<void>;

  listProfiles(): Promise<Profile[]>;
  createProfile(profile: Profile): Promise<void>;
  updateProfile(profile: Omit<Profile, 'chave'>): Promise<void>;
  /** Faz os tokens de acesso de quem tem o perfil deixarem de valer. */
  bumpPermsOfProfile(perfilId: string): Promise<void>;

  createSession(session: Omit<SessionToken, 'revogadaEm'> & { refreshHash: string }): Promise<void>;
  lockSession(id: string): Promise<SessionToken | null>;
  revokeToken(id: string): Promise<void>;
  /** Verdadeiro quando ainda havia algo a encerrar. */
  revokeFamily(usuarioId: string, familia: string): Promise<boolean>;
  revokeAllSessions(usuarioId: string): Promise<void>;
  isFamilyActive(usuarioId: string, familia: string): Promise<boolean>;
  listSessions(usuarioId: string): Promise<ActiveSession[]>;

  createInvite(invite: { id: string; usuarioId: string; expiraEm: Date }): Promise<void>;
  lockInvite(id: string): Promise<{ usuarioId: string; expiraEm: Date; usadoEm: Date | null } | null>;
  /** Encerra este e os outros convites da pessoa. */
  closeInvites(usuarioId: string): Promise<void>;
  /** O e-mail sai pela fila: só existe se a transação for gravada. */
  enqueueInvite(conviteId: string): Promise<void>;

  replaceRecoveryCodes(usuarioId: string, hashes: string[]): Promise<void>;
  /** Verdadeiro uma só vez por código. */
  useRecoveryCode(usuarioId: string, hash: string): Promise<boolean>;

  audit(entry: AuditEntry): Promise<void>;
}

export interface IdentityStore {
  run<T>(context: TenantContext, work: (repository: IdentityRepository) => Promise<T>): Promise<T>;
  /** Buscas de antes da entrada, quando a empresa ainda é desconhecida: só identificadores. */
  locateAccount(email: string): Promise<Located | null>;
  locateSession(refreshHash: string): Promise<Located | null>;
  locateInvite(id: string): Promise<Located | null>;
}

export interface PasswordHasher {
  hash(plain: string): Promise<string>;
  /** Sem hash gravado, gasta o mesmo tempo e responde falso. */
  verify(hash: string | null, plain: string): Promise<boolean>;
}

export interface AccessClaims {
  usuarioId: string;
  empresaId: string;
  sessaoId: string;
  permsVersion: number;
}

export type SetupClaims = Pick<AccessClaims, 'usuarioId' | 'empresaId'>;

export interface TokenIssuer {
  issueAccess(claims: AccessClaims): Promise<string>;
  readAccess(jwt: string): Promise<AccessClaims | null>;
  /** Serve só para configurar o segundo fator. */
  issueSetup(claims: SetupClaims): Promise<string>;
  readSetup(jwt: string): Promise<SetupClaims | null>;
}

export interface Totp {
  createSecret(): string;
  uri(secret: string, email: string): string;
  /** Devolve o intervalo do código aceito, ou `null`. Recusa o que já foi usado. */
  verify(secret: string, code: string, lastStep: number | null, now: Date): number | null;
}

export interface SecretBox {
  encrypt(text: string, owner: string): string;
  decrypt(encrypted: string, owner: string): string;
  sign(text: string): string;
  verify(text: string, signature: string): boolean;
}
