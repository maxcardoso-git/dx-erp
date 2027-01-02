import type { PaymentBank } from '../../application/ports/payables.js';

/** Com esta agência no favorecido, o banco simulado recusa o pagamento. */
export const REFUSED_BRANCH = '9999';

/**
 * Banco de homologação: responde na hora e não chama ninguém. A resposta depende só da remessa,
 * por isso repetir o mesmo número devolve o mesmo resultado.
 */
export const simulatedPaymentBank: PaymentBank = {
  disponivel: true,
  pay: async ({ dataPagamento, itens }) =>
    itens.map(({ tituloId, parcela, valor, destino }) => {
      const pago = destino.conta?.agencia !== REFUSED_BRANCH;
      const motivo = pago ? null : 'Conta do favorecido não encontrada';
      return { tituloId, parcela, valor, pago, data: dataPagamento, motivo };
    }),
};

/** Em produção, até existir a ligação com o banco de verdade. */
export const unavailablePaymentBank: PaymentBank = {
  disponivel: false,
  pay: async () => {
    throw new Error('sem banco ligado');
  },
};
