import { expect, it } from 'vitest';
import { formatAmount, parseAmount } from '../src/amounts.js';

it('converts decimal stakes exactly and switches representation without changing units', () => {
  expect(parseAmount('0.29', 2)).toBe(29);
  expect(parseAmount('1.5', 2)).toBe(150);
  expect(formatAmount(50, 2)).toBe('0.50');
  expect(formatAmount(50, 0)).toBe('50');
  expect(parseAmount(formatAmount(Number.MAX_SAFE_INTEGER, 2), 2)).toBe(Number.MAX_SAFE_INTEGER);
});
it.each(['-1', 'NaN', 'Infinity', '1e3', '0.001', '1,000', '', ' 1', '9007199254740992'])('rejects invalid amount %s', (input) => {
  expect(() => parseAmount(input, 2)).toThrow();
});
it('validates precision and whole chip values', () => {
  expect(() => parseAmount('1', 1.5)).toThrow();
  expect(() => formatAmount(1.1, 2)).toThrow();
  expect(() => formatAmount(1, 7)).toThrow();
});
