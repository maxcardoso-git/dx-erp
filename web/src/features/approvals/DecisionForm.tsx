import { useForm } from 'react-hook-form';
import type { Decision } from '../../api/approvals';
import { orNull } from '../../shared/format';
import { Form } from '../../shared/ui/Form';
import { TextAreaField } from '../../shared/ui/TextAreaField';

interface DecisionText {
  label: string;
  title: string;
  effect: string;
  confirm: string;
}

export const DECISIONS: Record<Decision['decisao'], DecisionText> = {
  APROVAR: {
    label: 'Aprovar',
    title: 'Aprovar o pedido',
    effect: 'O documento fica aprovado ou, se houver outro nível, segue para ele.',
    confirm: 'Confirmar aprovação',
  },
  DEVOLVER: {
    label: 'Devolver',
    title: 'Devolver para correção',
    effect: 'Quem enviou pode corrigir o documento e enviar de novo.',
    confirm: 'Confirmar devolução',
  },
  RECUSAR: {
    label: 'Recusar',
    title: 'Recusar o pedido',
    effect: 'O pedido termina aqui, sem passar pelos outros níveis.',
    confirm: 'Confirmar recusa',
  },
};

interface DecisionFormProps {
  decisao: Decision['decisao'];
  busy: boolean;
  onCancel: () => void;
  onSubmit: (motivo: string | null) => void;
}

/** Segundo passo da decisão: explica o efeito e pede o motivo de quem recusa ou devolve. */
export function DecisionForm({ decisao, busy, onCancel, onSubmit }: DecisionFormProps) {
  const { title, effect, confirm } = DECISIONS[decisao];
  const needsReason = decisao !== 'APROVAR';
  const { register, handleSubmit, formState } = useForm({
    mode: 'onTouched',
    defaultValues: { motivo: '' },
  });
  return (
    <Form
      title={title}
      onSubmit={handleSubmit(({ motivo }) => onSubmit(orNull(motivo)))}
      onCancel={onCancel}
      error={null}
      busy={busy}
      busyLabel="Enviando…"
      submitLabel={confirm}
    >
      <p>{effect}</p>
      <TextAreaField
        label={needsReason ? 'Motivo' : 'Comentário (opcional)'}
        help="Fica registrado na auditoria"
        error={formState.errors.motivo?.message}
        {...register('motivo', {
          validate: (text) => !needsReason || text.trim() !== '' || 'Digite o motivo',
        })}
      />
    </Form>
  );
}
