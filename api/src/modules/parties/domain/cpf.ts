function checkDigit(digits: string): number {
  const sum = [...digits].reduce(
    (total, digit, index) => total + (digit.charCodeAt(0) - 48) * (digits.length + 1 - index),
    0,
  );
  return ((sum * 10) % 11) % 10;
}

/** Recebe só os 11 algarismos. */
export function isValidCpf(cpf: string): boolean {
  if (!/^\d{11}$/.test(cpf) || /^(.)\1{10}$/.test(cpf)) return false;
  const base = cpf.slice(0, 9);
  const first = checkDigit(base);
  return cpf === `${base}${first}${checkDigit(`${base}${first}`)}`;
}
