import { describe, expect, it } from 'vitest';
import { compareRanks, createDeck, evaluateHand, shuffleDeck } from '../src/cards.js';

const cards = (value: string) => value.split(' ');

describe('hand ranking', () => {
  it.each([
    ['As Kd 9c 7h 3s', 0, [14, 13, 9, 7, 3]],
    ['As Ad 9c 7h 3s', 1, [14, 9, 7, 3]],
    ['As Ad 9c 9h 3s', 2, [14, 9, 3]],
    ['As Ad Ac 7h 3s', 3, [14, 7, 3]],
    ['As 2d 3c 4h 5s', 4, [5]],
    ['As Js 9s 7s 3s', 5, [14, 11, 9, 7, 3]],
    ['As Ad Ac 7h 7s', 6, [14, 7]],
    ['As Ad Ac Ah 3s', 7, [14, 3]],
    ['9s Ts Js Qs Ks', 8, [13]],
  ])('ranks %s', (input, category, kickers) => {
    expect(evaluateHand(cards(input))).toMatchObject({ category, kickers });
  });

  it('selects the higher full house from two trips', () => {
    expect(evaluateHand(cards('As Ad Ac Kh Kd Ks 2c'))).toMatchObject({ category: 6, kickers: [14, 13] });
  });
  it('selects the strongest five-card flush', () => {
    expect(evaluateHand(cards('As Ks 9s 7s 3s 2s Qd')).kickers).toEqual([14, 13, 9, 7, 3]);
  });
  it('can play the board and ties without suit tie-breakers', () => {
    expect(compareRanks(evaluateHand(cards('As Ks Qs Js Ts 2c 3d')), evaluateHand(cards('As Ks Qs Js Ts 4c 5d')))).toBe(0);
  });
  it('breaks pair ties with all kickers and ranks wheel below six-high', () => {
    expect(compareRanks(evaluateHand(cards('As Ad Kc Qh 9s')), evaluateHand(cards('Ac Ah Kd Qs 8h')))).toBeGreaterThan(0);
    expect(compareRanks(evaluateHand(cards('As 2d 3c 4h 5s')), evaluateHand(cards('2s 3d 4c 5h 6s')))).toBeLessThan(0);
  });
  it('rejects duplicate, malformed, and wrong-sized hands', () => {
    for (const input of ['As As 2c 3d 4h', '1s Ad 2c 3d 4h', 'As Ad', 'As Ad 2c 3d 4h 5s 6s 7s']) {
      expect(() => evaluateHand(cards(input))).toThrow();
    }
  });
});

describe('deck', () => {
  it('shuffles without mutating or duplicating cards', () => {
    const deck = createDeck();
    const shuffled = shuffleDeck(deck, () => 0);
    expect(new Set(shuffled).size).toBe(52);
    expect([...shuffled].sort()).toEqual([...deck].sort());
    expect(shuffled).not.toEqual(deck);
    expect(deck).toEqual(createDeck());
  });
  it('rejects invalid random indices', () => {
    expect(() => shuffleDeck(createDeck(), () => -1)).toThrow();
    expect(() => shuffleDeck(createDeck(), (max) => max)).toThrow();
  });
});
