import { formatAmount } from '@brazypoker/engine';

export function chips(amount: number, precision: number): string {
  const [whole, fraction] = formatAmount(Math.abs(amount), precision).split('.');
  const grouped = Number(whole).toLocaleString('en-US');
  const sign = amount < 0 ? '-' : '';
  return fraction ? `${sign}${grouped}.${fraction}` : `${sign}${grouped}`;
}
