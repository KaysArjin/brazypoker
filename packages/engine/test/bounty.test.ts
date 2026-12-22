import { describe, expect, it } from 'vitest';
import { sevenDeuceBoards, sevenDeuceWinners, settleBoardBounties, settleBounty, type Card, type HandState } from '../src/index.js';

function finished(hands: Record<string, string>, ...pots: string[][]) {
  return {
    street: 'complete', players: Object.entries(hands).map(([id, cards]) => ({ id, cards: cards.split(' ') as Card[] })),
    pots: pots.map((winners) => ({ amount: 10, eligible: winners, winners })), runs: [],
  } as unknown as HandState;
}

describe('7-2 bounty', () => {
  it('counts suited and offsuit 7-2 that win the main pot', () => {
    expect(sevenDeuceWinners(finished({ a: '7s 2s', b: 'As Ah' }, ['a']))).toEqual(['a']);
    expect(sevenDeuceWinners(finished({ a: '2h 7c', b: 'As Ah' }, ['a'], ['b']))).toEqual(['a']);
    expect(sevenDeuceWinners(finished({ a: '2h 7c', b: 'As Ah' }, ['b'], ['a']))).toEqual([]);
    expect(sevenDeuceWinners(finished({ a: '7h 7c', b: '2s 2h' }, ['a']))).toEqual([]);
  });

  it('pays nothing when 7-2 splits the pot with another hand but counts two tied 7-2 hands', () => {
    expect(sevenDeuceWinners(finished({ a: '7s 2s', b: 'As Kh' }, ['a', 'b']))).toEqual([]);
    expect(sevenDeuceWinners(finished({ a: '7s 2s', b: '7h 2h' }, ['b', 'a']))).toEqual(['b', 'a']);
  });

  it('charges a short stack only what it has and shares odd chips without losing any', () => {
    const players = [{ id: 'a', stack: 100 }, { id: 'b', stack: 100 }, { id: 'c', stack: 5 }, { id: 'd', stack: 0 }, { id: 'e', stack: 90 }];
    expect(settleBounty(20, ['a'], players)).toEqual({ winners: ['a'], paid: { b: 20, c: 5, e: 20 }, collected: { a: 45 } });
    expect(settleBounty(20, ['b', 'a'], players)).toEqual({ winners: ['b', 'a'], paid: { c: 5, e: 20 }, collected: { b: 13, a: 12 } });
  });

  it('looks at each board when the hand was run more than once', () => {
    const state = finished({ a: '7s 2s', b: 'As Ah' }, ['a']);
    state.runs = [['a'], ['b'], ['a', 'b']].map((winners) => ({ board: [], pots: [{ amount: 5, eligible: ['a', 'b'], winners }] }));
    expect(sevenDeuceBoards(state)).toEqual([['a'], [], []]);
    expect(sevenDeuceWinners(state)).toEqual(['a']);
  });

  it('pays a share of the bounty for each board won, odd chips to the first board', () => {
    const players = [{ id: 'a', stack: 100 }, { id: 'b', stack: 100 }, { id: 'c', stack: 100 }];
    expect(settleBoardBounties(20, [['a'], []], players)).toEqual({ winners: ['a'], paid: { b: 10, c: 10 }, collected: { a: 20 } });
    expect(settleBoardBounties(20, [['a'], ['a']], players)).toEqual({ winners: ['a'], paid: { b: 20, c: 20 }, collected: { a: 40 } });
    expect(settleBoardBounties(10, [[], ['a'], ['a']], players)).toEqual({ winners: ['a'], paid: { b: 6, c: 6 }, collected: { a: 12 } });
    expect(settleBoardBounties(10, [['a'], [], []], players)).toEqual({ winners: ['a'], paid: { b: 4, c: 4 }, collected: { a: 8 } });
  });

  it('charges each board from what a player has left', () => {
    const result = settleBoardBounties(20, [['a'], ['a']], [{ id: 'a', stack: 0 }, { id: 'b', stack: 15 }]);
    expect(result).toEqual({ winners: ['a'], paid: { b: 15 }, collected: { a: 15 } });
  });
});
