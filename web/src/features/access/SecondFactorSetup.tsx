import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { confirmSecondFactor, type SecondFactorSetup as Setup } from '../../api/access';
import { Button } from '../../shared/ui/Button';
import { ErrorNotice } from '../../shared/ui/ErrorNotice';
import { PageTitle } from '../../shared/ui/PageTitle';
import { Steps } from '../../shared/ui/Steps';
import { TextField } from '../../shared/ui/TextField';
import { useOpenSession } from './useOpenSession';

const STEPS = ['Ligar o aplicativo', 'Guardar os códigos'];

/** Primeira entrada de quem precisa de segundo fator. */
export function SecondFactorSetup({ setup }: { setup: Setup }) {
  const { register, handleSubmit, formState } = useForm({ defaultValues: { codigo: '' } });
  const confirm = useMutation({
    mutationFn: ({ codigo }: { codigo: string }) => confirmSecondFactor(setup.token, codigo.trim()),
  });

  if (confirm.data) return <RecoveryCodes codes={confirm.data} />;
  return (
    <div className="max-w-160">
      <PageTitle>Proteger a sua conta</PageTitle>
      <div className="mt-6">
        <Steps labels={STEPS} current={0} />
      </div>
      <form
        noValidate
        onSubmit={(event) => void handleSubmit((values) => confirm.mutate(values))(event)}
        className="mt-6 grid gap-4 rounded-panel border border-divider bg-surface p-4 sm:p-6"
      >
        <ErrorNotice error={confirm.error} />
        <p>
          O seu perfil pede um segundo código a cada entrada. Abra um aplicativo autenticador no
          celular, adicione uma conta e digite esta chave:
        </p>
        <p className="font-semibold break-words text-title">
          {setup.segredo.match(/.{1,4}/g)?.join(' ')}
        </p>
        <p>
          Se o aplicativo está neste aparelho,{' '}
          <a href={setup.uri} className="text-link underline">
            abra a chave direto nele
          </a>
          .
        </p>
        <TextField
          label="Código"
          help="Os 6 números que o aplicativo mostra"
          inputMode="numeric"
          autoComplete="one-time-code"
          error={formState.errors.codigo?.message}
          {...register('codigo', {
            validate: (value) => /^\d{6}$/.test(value.trim()) || 'Digite os 6 números do aplicativo',
          })}
        />
        <div className="mt-4">
          <Button busy={confirm.isPending} busyLabel="Ativando…">
            Ativar e continuar
          </Button>
        </div>
      </form>
    </div>
  );
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  const enter = useMutation({ mutationFn: useOpenSession() });
  const copy = useMutation({
    mutationFn: async () => navigator.clipboard.writeText(codes.join('\n')),
  });
  return (
    <div className="max-w-160">
      <PageTitle>Guarde os códigos de recuperação</PageTitle>
      <div className="mt-6">
        <Steps labels={STEPS} current={1} />
      </div>
      <div className="mt-6 grid gap-4 rounded-panel border border-divider bg-surface p-4 sm:p-6">
        <p role="status">
          O segundo código está ativo. Sem o celular, cada código abaixo permite entrar uma vez. Eles
          não aparecem de novo.
        </p>
        <ul aria-label="Códigos de recuperação" className="grid gap-2 font-semibold text-title sm:grid-cols-2">
          {codes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-4">
          <Button
            variant="secondary"
            busy={copy.isPending}
            busyLabel="Copiando…"
            onClick={() => copy.mutate()}
          >
            Copiar códigos
          </Button>
          <p role="status">
            {copy.isSuccess && 'Códigos copiados'}
            {copy.isError && 'Não foi possível copiar. Anote os códigos.'}
          </p>
        </div>
        <Button busy={enter.isPending} busyLabel="Entrando…" onClick={() => enter.mutate()}>
          Já guardei os códigos
        </Button>
      </div>
    </div>
  );
}
