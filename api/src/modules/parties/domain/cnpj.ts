const FORMAT = /^[0-9A-Z]{12}[0-9]{2}$/;

/** Tira pontos, barra, traço e espaços. As letras do formato novo ficam maiúsculas. */
export function normalizeCnpj(text: string): string {
  return text.replaceAll(/[\s./-]/g, '').toUpperCase();
}

function checkDigit(text: string): number {
  // Pesos de 2 a 9, da direita para a esquerda. A letra vale o código ASCII menos 48, como o algarismo.
  const sum = [...text]
    .reverse()
    .reduce((total, char, index) => total + (char.charCodeAt(0) - 48) * (2 + (index % 8)), 0);
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

/** Aceita o CNPJ só com números e o que também tem letras nas 12 primeiras posições. */
export function isValidCnpj(cnpj: string): boolean {
  if (!FORMAT.test(cnpj) || /^(.)\1{13}$/.test(cnpj)) return false;
  const base = cnpj.slice(0, 12);
  const first = checkDigit(base);
  return cnpj === `${base}${first}${checkDigit(`${base}${first}`)}`;
}
