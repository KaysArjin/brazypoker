import { describe, expect, it } from 'vitest';
import {
  applyAction, assertHandInvariants, awaitingRunChoice, chooseRuns, choosingRuns, closeRunChoice, createDeck, createHand, legalActions, playerView,
  type HandState,
} from '../src/index.js';

function rigged(prefix: string): string[] {
  const first = prefix.split(' ');
  return [...first, ...createDeck().filter((card) => !first.includes(card))];
}

// Heads-up deals p1 first. The first board pairs p1's kings; the second leaves p0's aces ahead.
const kingsThenAces = rigged('Kh Ah Kd Ad 2c Ks 3d 8s 2d 9h 7h Jc 2h 3c 4h Td 2s 6d 7c Qh');

function allIn(stacks = [1000, 1000], runLimit = 2, deck = kingsThenAces): HandState {
  let state = createHand({
    id: 'h', players: stacks.map((stack, seat) => ({ id: `p${seat}`, seat, stack })),
    button: 0, smallBlind: 5, bigBlind: 10, deck, runLimit,
  });
  state = applyAction(state, state.actor!, { type: 'all-in' });
  while (state.actor) state = applyAction(state, state.actor, { type: legalActions(state, state.actor).call ? 'call' : 'check' });
  return state;
}

describe('running it more than once', () => {
  it('stops for a choice once betting is closed, with the cards face up', () => {
    const state = allIn();
    expect(choosingRuns(state)).toBe(true);
    expect(state.street).toBe('preflop');
    expect(state.board).toEqual([]);
    expect(awaitingRunChoice(state)).toEqual(['p1', 'p0']);
    const view = playerView(state, 'p0');
    expect(view.players.map((player) => player.streetBet)).toEqual([0, 0]);
    expect(view.pots).toEqual([{ amount: 2000, eligible: ['p0', 'p1'], winners: [] }]);
    expect(view.players[1]!.cards).toEqual(['Kh', 'Kd']);
    expect(view.runout).toEqual({ limit: 2, count: null, waiting: ['p1', 'p0'], choice: null, runs: [] });
    expect(legalActions(state, 'p0').fold).toBe(false);
    expect(() => applyAction(state, 'p0', { type: 'fold' })).toThrow();
  });

  it('deals one board per agreed run and splits the pot between them', () => {
    let state = chooseRuns(allIn(), 'p0', 2);
    expect(awaitingRunChoice(state)).toEqual(['p1']);
    expect(playerView(state, 'p0').runout?.choice).toBe(2);
    expect(playerView(state, 'p1').runout?.choice).toBe(null);
    state = chooseRuns(state, 'p1', 2);
    expect(state.street).toBe('complete');
    expect(state.runCount).toBe(2);
    expect(state.board).toEqual(['Ks', '3d', '8s', '9h', 'Jc']);
    expect(state.runs.map((run) => run.board)).toEqual([['Ks', '3d', '8s', '9h', 'Jc'], ['3c', '4h', 'Td', '6d', 'Qh']]);
    expect(state.runs.map((run) => run.pots.map(({ amount, winners }) => ({ amount, winners })))).toEqual([
      [{ amount: 1000, winners: ['p1'] }], [{ amount: 1000, winners: ['p0'] }],
    ]);
    expect(state.pots).toEqual([{ amount: 2000, eligible: ['p0', 'p1'], winners: ['p1', 'p0'] }]);
    expect(state.payouts).toEqual({ p1: 1000, p0: 1000 });
    expect(state.burns).toEqual(['2c', '2d', '7h', '2h', '2s', '7c']);
    expect(state.showdown).toBe(true);
  });

  it('deals the smallest number chosen and settles at once on a choice of one', () => {
    let state = chooseRuns(allIn([1000, 1000], 3), 'p1', 3);
    state = chooseRuns(state, 'p0', 2);
    expect(state.runs).toHaveLength(2);
    state = chooseRuns(allIn(), 'p1', 1);
    expect(state.street).toBe('complete');
    expect(state.runCount).toBe(1);
    expect(state.runs).toEqual([]);
    expect(state.payouts).toEqual({ p1: 2000 });
  });

  it('deals once when time runs out before everyone answers', () => {
    let state = closeRunChoice(chooseRuns(allIn(), 'p0', 2));
    expect(state.runs).toEqual([]);
    expect(state.payouts).toEqual({ p1: 2000 });
    state = chooseRuns(chooseRuns(allIn([1000, 1000], 3), 'p0', 3), 'p1', 3);
    expect(state.runs).toHaveLength(3);
    expect(() => closeRunChoice(state)).toThrow();
  });

  it('rejects choices from outside the hand, repeated choices and numbers the table does not allow', () => {
    const state = allIn();
    expect(() => chooseRuns(state, 'p0', 3)).toThrow();
    expect(() => chooseRuns(state, 'p0', 0)).toThrow();
    expect(() => chooseRuns(state, 'p9', 2)).toThrow();
    expect(() => chooseRuns(chooseRuns(state, 'p0', 2), 'p0', 2)).toThrow();
  });

  it('never stops when the choice is off or the board is already complete', () => {
    expect(allIn([1000, 1000], 1).street).toBe('complete');
    let state = createHand({ id: 'h', players: [{ id: 'p0', seat: 0, stack: 1000 }, { id: 'p1', seat: 1, stack: 1000 }], button: 0, smallBlind: 5, bigBlind: 10, deck: kingsThenAces, runLimit: 3 });
    state = applyAction(state, 'p0', { type: 'call' });
    state = applyAction(state, 'p1', { type: 'check' });
    for (let street = 0; street < 2; street++) {
      state = applyAction(state, state.actor!, { type: 'check' });
      state = applyAction(state, state.actor!, { type: 'check' });
    }
    expect(state.board).toHaveLength(5);
    state = applyAction(state, state.actor!, { type: 'all-in' });
    state = applyAction(state, state.actor!, { type: 'call' });
    expect(state.street).toBe('complete');
    expect(state.runChoices).toBe(null);
  });

  it('keeps the shared cards when the all-in comes on the flop', () => {
    let state = createHand({ id: 'h', players: [{ id: 'p0', seat: 0, stack: 1000 }, { id: 'p1', seat: 1, stack: 1000 }], button: 0, smallBlind: 5, bigBlind: 10, deck: kingsThenAces, runLimit: 3 });
    state = applyAction(state, 'p0', { type: 'call' });
    state = applyAction(state, 'p1', { type: 'check' });
    state = applyAction(state, state.actor!, { type: 'all-in' });
    state = applyAction(state, state.actor!, { type: 'call' });
    expect(choosingRuns(state)).toBe(true);
    state = chooseRuns(chooseRuns(state, 'p1', 3), 'p0', 3);
    expect(state.runs.map((run) => run.board.slice(0, 3))).toEqual(Array(3).fill(['Ks', '3d', '8s']));
    expect(new Set(state.runs.flatMap((run) => run.board.slice(3))).size).toBe(6);
  });

  it('gives odd chips to the first board and keeps side pots apart on every board', () => {
    const state = chooseRuns(chooseRuns(chooseRuns(allIn([1001, 401, 1001], 3, createDeck()), 'p1', 3), 'p2', 3), 'p0', 3);
    expect(state.runs).toHaveLength(3);
    expect(state.pots.map((pot) => pot.amount)).toEqual([1203, 1200]);
    state.pots.forEach((pot, index) => {
      const shares = state.runs.map((run) => run.pots[index]!.amount);
      expect(shares.reduce((a, b) => a + b)).toBe(pot.amount);
      expect(shares[0]).toBe(Math.ceil(pot.amount / 3));
      for (const run of state.runs) expect(run.pots[index]!.eligible).toEqual(pot.eligible);
    });
    expect(Object.values(state.payouts).reduce((a, b) => a + b)).toBe(2403);
    assertHandInvariants(state);
  });
});
