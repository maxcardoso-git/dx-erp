import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { signIn } from '../../api/access';
import { ApiError } from '../../api/client';
import { Button } from '../../shared/ui/Button';
import { ErrorNotice } from '../../shared/ui/ErrorNotice';
import { PageTitle } from '../../shared/ui/PageTitle';
import { TextField } from '../../shared/ui/TextField';
import { SecondFactorSetup } from './SecondFactorSetup';
import { useOpenSession } from './useOpenSession';

const asksForCode = (error: Error | null): boolean =>
  error instanceof ApiError && error.code === 'TOTP_OBRIGATORIO';

interface SignInProps {
  email?: string;
  /** O que aconteceu antes desta tela. */
  message?: string;
}

export function SignIn({ email = '', message }: SignInProps) {
  const openSession = useOpenSession();
  const [needsCode, setNeedsCode] = useState(false);
  const { register, handleSubmit, setFocus, formState } = useForm({
    mode: 'onTouched',
    defaultValues: { email, senha: '', codigo: '' },
  });

  const enter = useMutation({
    mutationFn: ({ codigo, ...account }: { email: string; senha: string; codigo: string }) =>
      signIn({ ...account, ...(needsCode && { codigo }) }),
    onSuccess: (setup) => (setup ? undefined : openSession()),
    onError: (error) => {
      if (asksForCode(error)) setNeedsCode(true);
    },
  });

  useEffect(() => {
    if (needsCode) setFocus('codigo');
  }, [needsCode, setFocus]);

  if (enter.data) return <SecondFactorSetup setup={enter.data} />;

  const { errors } = formState;
  return (
    <div className="max-w-160">
      <PageTitle>Entrar no Supply</PageTitle>
      {message && (
        <p role="status" className="mt-4">
          {message}
        </p>
      )}
      <form
        noValidate
        onSubmit={(event) => void handleSubmit((values) => enter.mutate(values))(event)}
        className="mt-6 grid gap-4 rounded-panel border border-divider bg-surface p-4 sm:p-6"
      >
        <ErrorNotice error={asksForCode(enter.error) ? null : enter.error} />
        <TextField
          label="E-mail"
          type="email"
          autoComplete="username"
          error={errors.email?.message}
          {...register('email', {
            required: 'Digite o seu e-mail',
            // Outra conta pode não ter segundo fator.
            onChange: () => setNeedsCode(false),
          })}
        />
        <TextField
          label="Senha"
          type="password"
          autoComplete="current-password"
          error={errors.senha?.message}
          {...register('senha', { required: 'Digite a sua senha' })}
        />
        {needsCode && (
          <TextField
            label="Código"
            help="Os 6 números do aplicativo autenticador, ou um código de recuperação"
            autoComplete="one-time-code"
            error={errors.codigo?.message}
            {...register('codigo', { required: 'Digite o código', shouldUnregister: true })}
          />
        )}
        <div className="mt-4">
          <Button busy={enter.isPending} busyLabel="Entrando…">
            Entrar
          </Button>
        </div>
      </form>
      <p className="mt-6">
        <Link to="/situacao" className="text-link underline">
          Ver a situação do sistema
        </Link>
      </p>
    </div>
  );
}
