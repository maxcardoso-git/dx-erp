import {
  isPermission,
  systemProfilePermissions,
  type Grant,
  type Permission,
  type ScopeType,
  type SystemProfile,
} from '../../../shared/domain/access.js';
import { AppError } from '../../../shared/domain/errors.js';

export interface Profile {
  id: string;
  nome: string;
  /** Só nos perfis do sistema, que não podem ser alterados. */
  chave: SystemProfile | null;
  exigeTotp: boolean;
  permissoes: Permission[];
}

export interface Assignment {
  perfil: Profile;
  escopoTipo: ScopeType;
  escopoIds: string[];
}

export interface User {
  id: string;
  empresaId: string;
  nome: string;
  email: string;
  status: 'CONVIDADO' | 'ATIVO' | 'BLOQUEADO';
  senhaHash: string | null;
  totpSegredo: string | null;
  totpAtivo: boolean;
  totpUltimoPasso: number | null;
  falhasLogin: number;
  bloqueadoAte: Date | null;
  permsVersion: number;
  ultimoAcessoEm: Date | null;
  perfis: Assignment[];
}

export const MAX_LOGIN_FAILURES = 5;
export const LOCK_MS = 15 * 60 * 1000;
export const INVITE_MS = 72 * 60 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 12;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** O perfil do sistema segue o catálogo do código. Permissão que saiu do catálogo não vale mais. */
export function profilePermissions(chave: SystemProfile | null, saved: string[]): Permission[] {
  return chave ? systemProfilePermissions(chave) : saved.filter(isPermission);
}

export function grantsOf(user: User): Grant[] {
  return user.perfis.flatMap(({ perfil, escopoTipo, escopoIds }) =>
    perfil.permissoes.map((permissao) => {
      // O gestor só alcança os próprios contratos, mesmo convidado para a empresa toda.
      const own =
        perfil.chave === 'GESTOR_CONTRATO' && escopoTipo === 'EMPRESA' && permissao.startsWith('contracts:');
      return { permissao, escopoTipo: own ? 'PROPRIO' : escopoTipo, escopoIds };
    }),
  );
}

/** Quem cuida de acessos também precisa do segundo fator, mesmo em um perfil criado pela empresa. */
export function profileRequiresTotp(asked: boolean, permissoes: Permission[]): boolean {
  return asked || permissoes.some((item) => item.startsWith('identity:') && !item.endsWith(':read'));
}

export function requiresTotp(user: User): boolean {
  return user.perfis.some(({ perfil }) => perfil.exigeTotp);
}

export function isLocked(user: User, now: Date): boolean {
  return user.bloqueadoAte !== null && user.bloqueadoAte > now;
}

/** Cinco erros seguidos bloqueiam por 15 minutos. Passado o prazo, a contagem recomeça. */
export function afterFailure(user: User, now: Date): Pick<User, 'falhasLogin' | 'bloqueadoAte'> {
  const failures = (user.bloqueadoAte ? 0 : user.falhasLogin) + 1;
  return {
    falhasLogin: failures,
    bloqueadoAte: failures >= MAX_LOGIN_FAILURES ? new Date(now.getTime() + LOCK_MS) : null,
  };
}

/** Senhas longas que aparecem em listas públicas de vazamento, sem espaços nem maiúsculas. */
const COMMON = new Set([
  ...['123456789012', '1234567890123', '12345678901234', '123456789012345', '1234567890123456'],
  ...['123123123123', '112233445566', '121212121212', '111222333444', '098765432109'],
  ...['qwertyuiop12', 'qwertyuiop123', 'qwertyuiopasdf', 'qwerty123456', 'qwerty1234567', '123456qwerty'],
  ...['1q2w3e4r5t6y', '1qaz2wsx3edc', '1qaz2wsx3edc4rfv', 'qazwsxedcrfv', 'q1w2e3r4t5y6', 'zaq12wsxcde3'],
  ...['password1234', 'password12345', 'password123456', 'passwordpassword', 'passw0rd1234', 'p@ssw0rd1234'],
  ...['administrator', 'administrador', 'admin1234567', 'admin12345678', 'administrador123', 'adminadminadmin'],
  ...['senha1234567', 'senha12345678', 'senha123456789', 'senhasenha123', 'mudar1234567', 'mudarsenha123'],
  ...['abcdefghijkl', 'abcdefghijklm', 'abcd12345678', 'abc123456789', 'abcdef123456', 'asdfghjkl123'],
  ...['iloveyou1234', 'iloveyouforever', 'letmein12345', 'welcome12345', 'brasil123456', 'flamengo1234'],
  ...['corinthians1', 'corinthians123', 'palmeiras123', 'saopaulo1234', 'mudar@123456', 'bemvindo1234'],
]);

/** Devolve o motivo da recusa, ou `null` quando a senha serve. */
export function passwordProblem(password: string, email: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Use uma senha com pelo menos ${MIN_PASSWORD_LENGTH} caracteres`;
  }
  const plain = password.toLowerCase().replaceAll(/\s/g, '');
  const account = email.split('@')[0] ?? '';
  if (COMMON.has(plain) || new Set(plain).size < 5) {
    return 'Esta senha é muito comum. Escolha outra, como uma frase que só você conhece';
  }
  if (account.length >= 4 && plain.includes(account)) return 'A senha não pode conter o seu e-mail';
  return null;
}

export function invalidPassword(reason: string): AppError {
  return new AppError('invalid', 'SENHA_FRACA', reason);
}
