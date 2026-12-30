import type { Prisma, PrismaClient } from '../../../../generated/prisma/client.js';
import type { TenantContext } from '../../../../shared/application/request-context.js';
import type { SystemProfile } from '../../../../shared/domain/access.js';
import { AppError } from '../../../../shared/domain/errors.js';
import {
  recordAudit,
  withTenant,
  type Transaction,
} from '../../../../shared/infrastructure/database.js';
import { enqueue } from '../../../../shared/infrastructure/queue.js';
import type { IdentityRepository, IdentityStore, Located } from '../../application/ports/identity.js';
import { profilePermissions, type Profile, type User } from '../../domain/user.js';

export const INVITE_JOB = 'identity.enviar_convite';

const WITH_PROFILES = {
  perfis: { include: { perfil: { include: { permissoes: true } } }, orderBy: { perfilId: 'asc' } },
} satisfies Prisma.UsuarioInclude;

type UserRow = Prisma.UsuarioGetPayload<{ include: typeof WITH_PROFILES }>;
type ProfileRow = Prisma.PerfilGetPayload<{ include: { permissoes: true } }>;

function toProfile({ id, nome, chave, exigeTotp, permissoes }: ProfileRow): Profile {
  const systemKey = chave as SystemProfile | null;
  const saved = permissoes.map(({ permissao }) => permissao);
  return { id, nome, chave: systemKey, exigeTotp, permissoes: profilePermissions(systemKey, saved) };
}

function toUser({ perfis, createdAt: _createdAt, ...user }: UserRow): User {
  return {
    ...user,
    perfis: perfis.map(({ perfil, escopoTipo, escopoIds }) => ({
      perfil: toProfile(perfil),
      escopoTipo,
      escopoIds,
    })),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'P2002';
}

export function createRepository(tx: Transaction, context: TenantContext): IdentityRepository {
  const { empresaId } = context;
  return {
    async companyName() {
      return (await tx.empresa.findUniqueOrThrow({ where: { id: empresaId } })).razaoSocial;
    },
    async findUser(id, options) {
      if (options?.lock) await tx.$queryRaw`SELECT 1 FROM usuario WHERE id = ${id}::uuid FOR UPDATE`;
      const user = await tx.usuario.findUnique({ where: { id }, include: WITH_PROFILES });
      return user && toUser(user);
    },
    async listUsers(limit, cursor) {
      const users = await tx.usuario.findMany({
        include: WITH_PROFILES,
        orderBy: { id: 'asc' },
        take: limit,
        ...(cursor && { where: { id: { gt: cursor } } }),
      });
      return users.map(toUser);
    },
    async createUser(user) {
      try {
        await tx.usuario.create({ data: { ...user, empresaId } });
      } catch (error) {
        // Dois convites simultâneos para o mesmo e-mail.
        if (!isUniqueViolation(error)) throw error;
        throw new AppError('conflict', 'EMAIL_JA_CADASTRADO', 'Já existe uma pessoa com este e-mail');
      }
    },
    async updateUser(id, changes) {
      await tx.usuario.update({ where: { id }, data: changes });
    },
    async replaceUserProfiles(usuarioId, profiles) {
      await tx.usuarioPerfil.deleteMany({ where: { usuarioId } });
      await tx.usuarioPerfil.createMany({
        data: profiles.map((profile) => ({ ...profile, empresaId, usuarioId })),
      });
    },

    async listProfiles() {
      const profiles = await tx.perfil.findMany({
        include: { permissoes: true },
        orderBy: { nome: 'asc' },
      });
      return profiles.map(toProfile);
    },
    async createProfile({ permissoes, ...profile }) {
      await tx.perfil.create({ data: { ...profile, empresaId } });
      // No perfil do sistema valem as permissões do código.
      if (profile.chave) return;
      await tx.perfilPermissao.createMany({
        data: permissoes.map((permissao) => ({ empresaId, perfilId: profile.id, permissao })),
      });
    },
    async updateProfile({ id, nome, exigeTotp, permissoes }) {
      await tx.perfil.update({ where: { id }, data: { nome, exigeTotp } });
      await tx.perfilPermissao.deleteMany({ where: { perfilId: id } });
      await tx.perfilPermissao.createMany({
        data: permissoes.map((permissao) => ({ empresaId, perfilId: id, permissao })),
      });
    },
    async bumpPermsOfProfile(perfilId) {
      await tx.usuario.updateMany({
        where: { perfis: { some: { perfilId } } },
        data: { permsVersion: { increment: 1 } },
      });
    },

    async createSession(session) {
      const { ip = null, userAgent = null } = context;
      await tx.sessao.create({ data: { ...session, empresaId, ip, userAgent } });
    },
    async lockSession(id) {
      await tx.$queryRaw`SELECT 1 FROM sessao WHERE id = ${id}::uuid FOR UPDATE`;
      return tx.sessao.findUnique({
        where: { id },
        select: { id: true, usuarioId: true, familia: true, expiraEm: true, revogadaEm: true },
      });
    },
    async revokeToken(id) {
      await tx.sessao.update({ where: { id }, data: { revogadaEm: new Date() } });
    },
    async revokeFamily(usuarioId, familia) {
      const { count } = await tx.sessao.updateMany({
        where: { usuarioId, familia, revogadaEm: null },
        data: { revogadaEm: new Date() },
      });
      return count > 0;
    },
    async revokeAllSessions(usuarioId) {
      await tx.sessao.updateMany({
        where: { usuarioId, revogadaEm: null },
        data: { revogadaEm: new Date() },
      });
    },
    async isFamilyActive(usuarioId, familia) {
      const session = await tx.sessao.findFirst({
        where: { usuarioId, familia, revogadaEm: null, expiraEm: { gt: new Date() } },
        select: { id: true },
      });
      return session !== null;
    },
    async listSessions(usuarioId) {
      // De cada família só um token está em uso.
      const sessions = await tx.sessao.findMany({
        where: { usuarioId, revogadaEm: null, expiraEm: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
      });
      return sessions.map(({ familia, ip, userAgent, createdAt, expiraEm }) => ({
        id: familia,
        ip,
        userAgent,
        ultimoUsoEm: createdAt,
        expiraEm,
      }));
    },

    async createInvite(invite) {
      await tx.convite.create({ data: { ...invite, empresaId } });
    },
    async lockInvite(id) {
      await tx.$queryRaw`SELECT 1 FROM convite WHERE id = ${id}::uuid FOR UPDATE`;
      return tx.convite.findUnique({ where: { id } });
    },
    async closeInvites(usuarioId) {
      await tx.convite.updateMany({ where: { usuarioId, usadoEm: null }, data: { usadoEm: new Date() } });
    },
    async enqueueInvite(conviteId) {
      await enqueue(tx, { empresaId, type: INVITE_JOB, payload: { conviteId } });
    },

    async replaceRecoveryCodes(usuarioId, hashes) {
      await tx.codigoRecuperacao.deleteMany({ where: { usuarioId } });
      await tx.codigoRecuperacao.createMany({
        data: hashes.map((hash) => ({ id: crypto.randomUUID(), empresaId, usuarioId, hash })),
      });
    },
    async useRecoveryCode(usuarioId, hash) {
      const { count } = await tx.codigoRecuperacao.updateMany({
        where: { usuarioId, hash, usadoEm: null },
        data: { usadoEm: new Date() },
      });
      return count === 1;
    },

    audit: (entry) => recordAudit(tx, context, entry),
  };
}

export function createIdentityStore(prisma: PrismaClient): IdentityStore {
  return {
    run: (context, work) => withTenant(prisma, context, (tx) => work(createRepository(tx, context))),
    async locateAccount(email) {
      const [found] = await prisma.$queryRaw<Located[]>`
        SELECT id, empresa_id AS "empresaId" FROM localizar_conta(${email})`;
      return found ?? null;
    },
    async locateSession(refreshHash) {
      const [found] = await prisma.$queryRaw<Located[]>`
        SELECT id, empresa_id AS "empresaId" FROM localizar_sessao(${refreshHash})`;
      return found ?? null;
    },
    async locateInvite(id) {
      const [found] = await prisma.$queryRaw<Located[]>`
        SELECT id, empresa_id AS "empresaId" FROM localizar_convite(${id}::uuid)`;
      return found ?? null;
    },
  };
}
