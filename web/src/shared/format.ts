// Dinheiro e percentual ficam sempre em texto: passar por número arredondaria centavos.

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dateTime = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});

/** "12500.00" vira "R$ 12.500,00". */
export const formatMoney = (value: string): string => brl.format(value as `${number}`);

/** "12.500,5" vira "12500.5". Devolve `null` se não for um valor. */
export function parseMoney(text: string): string | null {
  const value = text.trim();
  if (!/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?$/.test(value)) return null;
  return value.replaceAll('.', '').replace(',', '.');
}

/** "12500.00" vira "12500,00", como se digita no campo. */
export const moneyToInput = (value: string): string => value.replace('.', ',');

/** A fração "0.0065" vira "0,65". */
export function fractionToPercent(fraction: string): string {
  const [whole = '0', decimals = ''] = fraction.split('.');
  const digits = decimals.padEnd(2, '0');
  const integer = `${whole}${digits.slice(0, 2)}`.replace(/^0+(?=\d)/, '');
  const rest = digits.slice(2).replace(/0+$/, '');
  return rest ? `${integer},${rest}` : integer;
}

/** O percentual "0,65" vira a fração "0.0065". Devolve `null` fora de 0 a 100 ou com mais de 4 casas. */
export function percentToFraction(text: string): string | null {
  const match = /^(\d{1,3})(?:,(\d{1,4}))?$/.exec(text.trim());
  if (!match) return null;
  const integer = (match[1] ?? '').padStart(3, '0');
  const fraction = `${integer[0]}.${integer.slice(1)}${match[2] ?? ''}`;
  return /^(?:0\.\d+|1\.0+)$/.test(fraction) ? fraction : null;
}

/** "2026-01-31" vira "31/01/2026", sem passar por fuso. */
export const formatDate = (day: string): string => day.split('-').reverse().join('/');

/** Instante no horário de Brasília. */
export const formatDateTime = (instant: string): string => dateTime.format(new Date(instant));

/** "11222333000181" vira "11.222.333/0001-81". Vale também para CNPJ com letras. */
export const formatCnpj = (cnpj: string): string =>
  cnpj.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5');

/** Campo deixado em branco vai como `null`, e não como texto vazio. */
export const orNull = (text: string): string | null => text.trim() || null;
