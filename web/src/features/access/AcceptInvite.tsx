import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { acceptInvite, signIn, type SecondFactorSetup as Setup } from '../../api/access';
import { ApiError } from '../../api/client';
import { Button } from '../../shared/ui/Button';
import { ErrorNotice } from '../../shared/ui/ErrorNotice';
import { PageTitle } from '../../shared/ui/PageTitle';
import { TextField } from '../../shared/ui/TextField';
import { SecondFactorSetup } from './SecondFactorSetup';
import { SignIn } from './SignIn';
import { useOpenSession } from './useOpenSession';

const MIN_PASSWORD_LENGTH = 12;

const isWeakPassword = (error: Error | null): boolean =>
  error instanceof ApiError && error.code === 'SENHA_FRACA';

export function AcceptInvite() {
  // Vem depois do "#", que o navegador não envia ao servidor.
  const [convite] = useState(() => window.location.hash.slice(1));
  const openSession = useOpenSession();
  const { register, handleSubmit, setError, formState } = useForm({
    mode: 'onTouched',
    defaultValues: { nome: '', senha: '', repetida: '' },
  });

  const accept = useMutation({
    mutationFn: async ({
      nome,
      senha,
    }: {
      nome: string;
      senha: string;
    }): Promise<{ email: string; entered: boolean; setup: Setup | null }> => {
      const email = await acceptInvite({ convite, nome, senha });
      try {
        return { email, entered: true, setup: await signIn({ email, senha }) };
      } catch {
        // A senha já existe e o convite não vale mais: a pessoa segue pela entrada normal.
        return { email, entered: false, setup: null };
      }
    },
    onSuccess: ({ entered, setup }) => (entered && !setup ? openSession() : undefined),
    onError: (error) => {
      if (isWeakPassword(error)) {
        setError('senha', { message: error.message }, { shouldFocus: true });
      }
    },
  });

  if (accept.data?.setup) return <SecondFactorSetup setup={accept.data.setup} />;
  if (accept.data?.entered === false) {
    return <SignIn email={accept.data.email} message="A sua senha foi criada. Entre com ela." />;
  }

  const { errors } = formState;
  return (
    <div className="max-w-160">
      <PageTitle>Criar a sua senha</PageTitle>
      {convite === '' ? (
        <p className="mt-4">
          O endereço do convite está incompleto. Abra de novo o link que chegou por e-mail.
        </p>
      ) : (
        <form
          noValidate
          onSubmit={(event) => void handleSubmit((values) => accept.mutate(values))(event)}
          className="mt-6 grid gap-4 rounded-panel border border-divider bg-surface p-4 sm:p-6"
        >
          <ErrorNotice error={isWeakPassword(accept.error) ? null : accept.error} />
          <TextField
            label="Nome"
            autoComplete="name"
            error={errors.nome?.message}
            {...register('nome', {
              validate: (value) => value.trim().length >= 2 || 'Digite o seu nome',
            })}
          />
          <TextField
            label="Senha"
            help={`Pelo menos ${MIN_PASSWORD_LENGTH} caracteres. Uma frase que só você conhece serve bem.`}
            type="password"
            autoComplete="new-password"
            error={errors.senha?.message}
            {...register('senha', {
              validate: (value) =>
                value.length >= MIN_PASSWORD_LENGTH ||
                `Use uma senha com pelo menos ${MIN_PASSWORD_LENGTH} caracteres`,
            })}
          />
          <TextField
            label="Repita a senha"
            type="password"
            autoComplete="new-password"
            error={errors.repetida?.message}
            {...register('repetida', {
              validate: (value, { senha }) => value === senha || 'As senhas estão diferentes',
            })}
          />
          <div className="mt-4">
            <Button busy={accept.isPending} busyLabel="Criando…">
              Criar senha e entrar
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
