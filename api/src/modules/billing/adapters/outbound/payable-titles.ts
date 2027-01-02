import { newId } from '../../../../shared/domain/ids.js';
import type { Transaction } from '../../../../shared/infrastructure/database.js';
import type { PayableTitles } from '../../application/ports/billing.js';

const key = (tituloId: string, parcela: number): string => `${tituloId}:${parcela}`;

/** O que o módulo de pagamentos lê e grava nos títulos, sempre na transação dele. */
export const payableTitles: PayableTitles<Transaction> = {
  async lockOpen(tx, refs) {
    const ids = [...new Set(refs.map(({ tituloId }) => tituloId))];
    await tx.$queryRaw`SELECT 1 FROM titulo WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
    const titles = await tx.titulo.findMany({
      where: { id: { in: ids }, natureza: 'PAGAR', status: { in: ['ABERTO', 'PARCIAL'] } },
      select: { id: true, parceiroId: true, parcelas: true },
      orderBy: { id: 'asc' },
    });
    const settled = await tx.baixa.findMany({
      where: { tituloId: { in: ids } },
      select: { tituloId: true, parcela: true },
    });
    const closed = new Set(settled.map(({ tituloId, parcela }) => key(tituloId, parcela)));
    const wanted = new Set(refs.map(({ tituloId, parcela }) => key(tituloId, parcela)));
    return titles.flatMap(({ id, parceiroId, parcelas }) =>
      parcelas
        .filter(({ numero, valor }) => {
          const ref = key(id, numero);
          return wanted.has(ref) && !closed.has(ref) && valor.greaterThan(0);
        })
        .sort((a, b) => a.numero - b.numero)
        .map(({ numero, valor, vencimento }) => ({
          tituloId: id,
          parcela: numero,
          parceiroId,
          valor: valor.toFixed(2),
          vencimento: vencimento.toISOString().slice(0, 10),
        })),
    );
  },

  async settle(tx, empresaId, payments) {
    await tx.baixa.createMany({
      data: payments.map(({ data, ...payment }) => ({
        ...payment,
        id: newId(),
        empresaId,
        data: new Date(`${data}T00:00:00Z`),
        competencia: data.slice(0, 7),
      })),
    });
    for (const tituloId of new Set(payments.map((payment) => payment.tituloId))) {
      const parcelas = await tx.parcela.count({ where: { tituloId } });
      const baixas = await tx.baixa.count({ where: { tituloId } });
      await tx.titulo.update({
        where: { id: tituloId },
        data: { status: baixas === parcelas ? 'PAGO' : 'PARCIAL', version: { increment: 1 } },
      });
    }
  },
};
