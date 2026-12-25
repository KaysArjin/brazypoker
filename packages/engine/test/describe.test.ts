import { describe, expect, it } from 'vitest';
import { describeHand, shortHand, withHand, type Card } from '../src/index.js';

const cards = (text: string) => text.split(' ') as Card[];

describe('hand descriptions', () => {
  it.each([
    ['As Ks Qs Js Ts 2d 3c', 'Royal flush'],
    ['9h 8h 7h 6h 5h Ad Kd', 'Straight flush, nine high'],
    ['Qs Qh Qd Qc 2s 3d 4h', 'Four of a kind, queens'],
    ['Ks Kh Kd 7c 7s 2d 3h', 'Full house, kings full of sevens'],
    ['6s 6h 6d 9c 9s 9d 2h', 'Full house, nines full of sixes'],
    ['Ad 9d 7d 4d 2d Ks Qh', 'Flush, ace high'],
    ['5s 4h 3d 2c As Kd 9h', 'Straight, five high'],
    ['Ts 9h 8d 7c 6s 2d 3h', 'Straight, ten high'],
    ['5s 5h 5d Kc 9s 2d 3h', 'Three of a kind, fives'],
    ['Ks Kh 7d 7c 2s 2d 9h', 'Two pair, kings and sevens'],
    ['6s 6h Ad Jc 9s 2d 3h', 'Pair of sixes'],
    ['As Jh 9d 7c 4s 3d 2h', 'Ace high'],
    ['Ts 9h 7d 5c 2s', 'Ten high'],
  ])('names %s', (hand, name) => {
    expect(describeHand(cards(hand))).toBe(name);
  });

  it('names two cards before the flop', () => {
    expect(describeHand(cards('7s 7h'))).toBe('Pair of sevens');
    expect(describeHand(cards('Kd 2c'))).toBe('King high');
    expect(describeHand(cards('2c Kd'))).toBe('King high');
  });

  it.each([
    ['As Ks Qs Js Ts 2d 3c', 'a royal flush'],
    ['9h 8h 7h 6h 5h Ad Kd', 'a straight flush'],
    ['Qs Qh Qd Qc 2s 3d 4h', 'four queens'],
    ['Ks Kh Kd 7c 7s 2d 3h', 'a full house'],
    ['Ad 9d 7d 4d 2d Ks Qh', 'a flush'],
    ['5s 4h 3d 2c As Kd 9h', 'a straight'],
    ['6s 6h 6d Kc 9s 2d 3h', 'three sixes'],
    ['Ks Kh 7d 7c 2s 2d 9h', 'two pair'],
    ['6s 6h Ad Jc 9s 2d 3h', 'a pair of sixes'],
    ['As Jh 9d 7c 4s 3d 2h', 'ace high'],
    ['7s 7h', 'a pair of sevens'],
  ])('reads %s after "with"', (hand, name) => {
    expect(withHand(cards(hand))).toBe(name);
  });

  it('gives short names', () => {
    expect(shortHand(cards('Ks Kh 7d 7c 2s 2d 9h'))).toBe('Two pair');
    expect(shortHand(cards('6s 6h 6d Kc 9s 2d 3h'))).toBe('Three sixes');
    expect(shortHand(cards('As Jh 9d 7c 4s 3d 2h'))).toBe('Ace high');
    expect(shortHand(cards('Qs Qh'))).toBe('Pair of queens');
  });
});
