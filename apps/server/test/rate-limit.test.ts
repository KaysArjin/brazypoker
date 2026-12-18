import { expect, it } from 'vitest';
import { RateLimit } from '../src/rate-limit.js';

it('limits one member independently and releases its budget when the window expires', () => {
  const limiter = new RateLimit(2, 100);
  expect(limiter.allow('one', 0)).toBe(true);
  expect(limiter.allow('one', 1)).toBe(true);
  expect(limiter.allow('one', 2)).toBe(false);
  expect(limiter.allow('two', 2)).toBe(true);
  expect(limiter.allow('one', 100)).toBe(true);
});

it('bounds tracked identities without resetting their active budgets', () => {
  const limiter = new RateLimit(1, 100, 2);
  expect(limiter.allow('one', 0)).toBe(true);
  expect(limiter.allow('two', 0)).toBe(true);
  expect(limiter.allow('three', 1)).toBe(false);
  expect(limiter.allow('one', 1)).toBe(false);
  expect(limiter.allow('three', 100)).toBe(true);
});
