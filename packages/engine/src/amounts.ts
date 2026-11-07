export function assertChips(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Chips must be non-negative safe integers');
}

function assertPrecision(precision: number): void {
  if (!Number.isInteger(precision) || precision < 0 || precision > 6) throw new Error('Precision must be 0–6');
}

export function parseAmount(input: string, precision: number): number {
  assertPrecision(precision);
  if (!/^\d+(?:\.\d+)?$/.test(input)) throw new Error('Invalid amount');
  const [whole, fraction = ''] = input.split('.');
  if (fraction.length > precision) throw new Error('Amount exceeds session precision');
  const value = BigInt(whole!) * 10n ** BigInt(precision) + BigInt(fraction.padEnd(precision, '0') || '0');
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Amount is too large');
  return Number(value);
}

export function formatAmount(units: number, precision: number): string {
  assertChips(units);
  assertPrecision(precision);
  if (precision === 0) return String(units);
  const padded = String(units).padStart(precision + 1, '0');
  return `${padded.slice(0, -precision)}.${padded.slice(-precision)}`;
}
