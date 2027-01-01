import { queryOptions } from '@tanstack/react-query';
import { accessApi, api, hasAccessToken, renewSession, setAccessToken, unwrap } from './client';
import type { paths } from './schema';

/** Pessoa, empresa e permissões de quem entrou. */
export type Me =
  paths['/api/auth/v1/me']['get']['responses'][200]['content']['application/json'];

/** Dados para ligar o aplicativo autenticador na primeira entrada. */
export interface SecondFactorSetup {
  token: string;
  segredo: string;
  uri: string;
}

/** Devolve `null` quando a pessoa entrou, ou o que falta se o perfil exige segundo fator. */
export async function signIn(credentials: {
  email: string;
  senha: string;
  codigo?: string;
}): Promise<SecondFactorSetup | null> {
  const result = await unwrap(accessApi.POST('/api/auth/v1/login', { body: credentials }));
  if (result.status === 'autenticado') {
    setAccessToken(result.access_token);
    return null;
  }
  const token = result.token_configuracao;
  const setup = await unwrap(
    accessApi.POST('/api/auth/v1/2fa/setup', { body: { token_configuracao: token } }),
  );
  return { token, ...setup };
}

/** Liga o segundo fator, abre a sessão e devolve os códigos de recuperação. */
export async function confirmSecondFactor(token: string, codigo: string): Promise<string[]> {
  const result = await unwrap(
    accessApi.POST('/api/auth/v1/2fa/confirm', { body: { token_configuracao: token, codigo } }),
  );
  setAccessToken(result.access_token);
  return result.codigos_recuperacao;
}

/** Devolve o e-mail da conta criada. */
export async function acceptInvite(body: {
  convite: string;
  nome: string;
  senha: string;
}): Promise<string> {
  const { email } = await unwrap(accessApi.POST('/api/auth/v1/convites/aceitar', { body }));
  return email;
}

export async function signOut(): Promise<void> {
  await unwrap(accessApi.POST('/api/auth/v1/logout', { headers: { 'x-csrf': '1' } }));
  setAccessToken(null);
}

/** Pessoa que está usando o sistema, ou `null` se ninguém entrou. */
export const sessionQuery = queryOptions({
  queryKey: ['sessao'],
  queryFn: async (): Promise<Me | null> => {
    if (!hasAccessToken() && !(await renewSession())) return null;
    return unwrap(api.GET('/api/auth/v1/me'));
  },
  staleTime: Infinity,
  // Renovar a sessão não é uma consulta: repetido sozinho, pareceria roubo do token.
  retry: false,
});
