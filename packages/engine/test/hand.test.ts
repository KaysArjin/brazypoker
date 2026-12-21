import { describe, expect, it } from 'vitest';
import { applyAction, assertHandInvariants, buildPots, createDeck, createHand, firstPositions, legalActions, nextPositions, playerView, shuffleDeck, undealtBoard, type Action, type HandState, type SeatedPlayer } from '../src/index.js';

function players(stacks = [1000, 1000, 1000]): SeatedPlayer[] {
  return stacks.map((stack, seat) => ({ id: `p${seat}`, seat, stack }));
}
function hand(stacks?: number[], deck = createDeck(), ante = 0): HandState {
  return createHand({ id: 'hand-1', players: players(stacks), button: 0, smallBlind: 5, bigBlind: 10, ante, deck });
}
function act(state: HandState, action: Action): HandState { return applyAction(state, state.actor!, action); }
function callOrCheck(state: HandState): HandState {
  return act(state, { type: legalActions(state, state.actor!).check ? 'check' : 'call' });
}
function finish(state: HandState): HandState {
  let count = 0;
  while (state.street !== 'complete' && count++ < 100) state = callOrCheck(state);
  expect(state.street).toBe('complete');
  return state;
}
function rigged(prefix: string): string[] {
  const first = prefix.split(' ');
  return [...first, ...createDeck().filter((card) => !first.includes(card))];
}

describe('dealing and turns', () => {
  it('deals in rounds left of the button and preserves input', () => {
    const deck = createDeck();
    const input = players();
    const state = createHand({ id: 'h', players: input, button: 0, smallBlind: 5, bigBlind: 10, deck });
    expect(state.players.map((p) => p.cards)).toEqual([['4c', '7c'], ['2c', '5c'], ['3c', '6c']]);
    expect(state.actor).toBe('p0');
    expect(input.map((p) => p.stack)).toEqual([1000, 1000, 1000]);
    expect(deck).toEqual(createDeck());
  });
  it('gives the big blind its option after limps', () => {
    let state = callOrCheck(callOrCheck(hand()));
    expect(state.actor).toBe('p2');
    expect(state.street).toBe('preflop');
    expect(legalActions(state, 'p2').check).toBe(true);
    state = act(state, { type: 'check' });
    expect(state.street).toBe('flop');
    expect(state.actor).toBe('p1');
    expect(state.board).toHaveLength(3);
    expect(state.burns).toHaveLength(1);
  });
  it('has button/small blind first preflop and big blind first postflop heads-up', () => {
    let state = hand([100, 100]);
    expect(state.positions).toEqual({ button: 0, smallBlind: 0, bigBlind: 1 });
    expect(state.actor).toBe('p0');
    state = callOrCheck(callOrCheck(state));
    expect(state.actor).toBe('p1');
    expect(state.street).toBe('flop');
  });
  it('does not mutate the previous state and rejects out-of-turn actions', () => {
    const state = hand();
    const snapshot = JSON.stringify(state);
    act(state, { type: 'call' });
    expect(JSON.stringify(state)).toBe(snapshot);
    expect(() => applyAction(state, 'p2', { type: 'fold' })).toThrow();
    expect(() => act(state, { type: 'check' })).toThrow();
  });
  it('posts blinds before short-stack antes', () => {
    const state = hand([100, 6, 100], createDeck(), 2);
    expect(state.players[1]).toMatchObject({ stack: 0, streetBet: 5, committed: 6 });
    expect(state.players[2]).toMatchObject({ streetBet: 10, committed: 12 });
  });
});

describe('no-limit betting', () => {
  it('validates raise-to amounts and last full raise size', () => {
    const state = hand();
    expect(legalActions(state, 'p0').minRaiseTo).toBe(20);
    for (const to of [0, 10, 19, 1001, NaN, Infinity, 20.5]) expect(() => act(state, { type: 'raise', to })).toThrow();
    const raised = act(state, { type: 'raise', to: 35 });
    expect(legalActions(raised, 'p1').minRaiseTo).toBe(60);
  });
  it('does not reopen a prior raiser after a single short all-in', () => {
    let state = act(hand([1000, 25, 1000]), { type: 'raise', to: 20 });
    state = act(state, { type: 'all-in' });
    state = callOrCheck(state);
    expect(state.actor).toBe('p0');
    expect(legalActions(state, 'p0')).toMatchObject({ call: 5, minRaiseTo: null, allIn: false });
    expect(() => act(state, { type: 'all-in' })).toThrow();
  });
  it('reopens cumulatively, assessed separately for each player', () => {
    let state = hand([1000, 25, 30, 1000]);
    expect(state.actor).toBe('p3');
    state = act(state, { type: 'raise', to: 20 });
    state = callOrCheck(state);
    state = act(state, { type: 'all-in' });
    state = act(state, { type: 'all-in' });
    expect(state.actor).toBe('p3');
    expect(legalActions(state, 'p3').minRaiseTo).toBe(40);
  });
  it('does not reopen for a player who called an intermediate short raise', () => {
    let state = hand([1000, 30, 1000, 1000, 25]);
    state = act(state, { type: 'raise', to: 20 }); // p3 opens, last full raise 10
    state = act(state, { type: 'all-in' }); // p4 raises short to 25
    state = callOrCheck(state); // p0 calls 25
    state = act(state, { type: 'all-in' }); // p1 raises short to 30
    state = callOrCheck(state); // p2 calls
    expect(state.actor).toBe('p3');
    expect(legalActions(state, 'p3').minRaiseTo).toBe(40);
    state = callOrCheck(state);
    expect(state.actor).toBe('p0');
    expect(legalActions(state, 'p0').minRaiseTo).toBeNull();
  });
  it('allows a short all-in raise and forces other callers to respond', () => {
    let state = act(hand([1000, 15, 1000]), { type: 'call' });
    expect(legalActions(state, 'p1').minRaiseTo).toBe(15);
    state = act(state, { type: 'raise', to: 15 });
    state = callOrCheck(state);
    expect(state.actor).toBe('p0');
    expect(legalActions(state, 'p0').call).toBe(5);
    expect(callOrCheck(state).street).toBe('flop');
  });
  it('a check before an incomplete opening wager can raise by a full big blind', () => {
    let state = hand([100, 100, 15]);
    state = callOrCheck(callOrCheck(callOrCheck(state)));
    state = act(state, { type: 'check' }); // p1
    state = act(state, { type: 'all-in' }); // p2 bets 5
    state = act(state, { type: 'call' }); // p0
    expect(state.actor).toBe('p1');
    expect(legalActions(state, 'p1').minRaiseTo).toBe(15);
    expect(() => act(state, { type: 'raise', to: 10 })).toThrow();
    state = act(state, { type: 'raise', to: 15 });
    expect(state.lastFullRaise).toBe(10);
  });
  it('enforces the full preflop bring-in with a short big blind', () => {
    let state = hand([100, 100, 6]);
    expect(legalActions(state, 'p0').call).toBe(10);
    state = callOrCheck(callOrCheck(state));
    expect(state.street).toBe('flop');
  });
});

describe('undealt board', () => {
  it('matches the board the same deck would have reached from every street', () => {
    const { board } = finish(hand());
    for (const [checksDown, dealt] of [[0, 0], [3, 3], [6, 4], [9, 5]] as const) {
      let state = hand();
      for (let turn = 0; turn < checksDown; turn++) state = callOrCheck(state);
      expect(state.board).toHaveLength(dealt);
      expect(undealtBoard(state)).toEqual([]);
      while (state.street !== 'complete') state = act(state, { type: 'fold' });
      const before = structuredClone(state);
      expect([...state.board, ...undealtBoard(state)]).toEqual(board);
      expect(state).toEqual(before);
    }
    expect(undealtBoard(finish(hand()))).toEqual([]);
  });
});

describe('settlement', () => {
  it('awards an uncontested pot and returns the uncalled raise', () => {
    let state = act(hand(), { type: 'raise', to: 100 });
    state = act(act(state, { type: 'fold' }), { type: 'fold' });
    expect(state.street).toBe('complete');
    expect(state.players.map((p) => p.stack)).toEqual([1015, 995, 990]);
    expect(state.refunds).toEqual({ p0: 90 });
    expect(state.payouts).toEqual({ p0: 25 });
    expect(state.showdown).toBe(false);
    expect(state.board).toHaveLength(0);
  });
  it('creates main and side pots including folded dead money', () => {
    expect(buildPots([
      { id: 'a', committed: 50, folded: false },
      { id: 'b', committed: 100, folded: false },
      { id: 'c', committed: 100, folded: true },
    ])).toEqual([
      { amount: 150, eligible: ['a', 'b'], winners: [] },
      { amount: 100, eligible: ['b'], winners: [] },
    ]);
  });
  it('pays different main/side-pot winners and returns unmatched excess', () => {
    const deck = rigged('Kh Qh Ah Kd Qd Ad 2c 3s 7c 9d 4c Js 5c 2s');
    let state = hand([50, 200, 100], deck);
    state = act(act(act(state, { type: 'all-in' }), { type: 'all-in' }), { type: 'call' });
    expect(state.street).toBe('complete');
    expect(state.players.map((p) => p.stack)).toEqual([150, 200, 0]);
    expect(state.pots.map((pot) => [pot.amount, pot.winners])).toEqual([[150, ['p0']], [100, ['p1']]]);
    expect(state.refunds).toEqual({ p1: 100 });
    expect(state.burns).toHaveLength(3);
  });
  it('requires a lone player to call/fold an all-in but disallows a dry side bet', () => {
    let state = act(hand([100, 20]), { type: 'all-in' });
    expect(state.actor).toBe('p1');
    expect(legalActions(state, 'p1').minRaiseTo).toBeNull();
    state = callOrCheck(state);
    expect(state.street).toBe('complete');
    expect(state.refunds.p0).toBe(80);
  });
  it('runs out immediately when forced blinds put both players all-in', () => {
    const state = hand([5, 10]);
    expect(state.street).toBe('complete');
    expect(state.board).toHaveLength(5);
    expect(state.refunds.p1).toBe(5);
    expect(state.players.reduce((total, p) => total + p.stack, 0)).toBe(15);
  });
  it('splits a tied board and gives an odd unit left of the button', () => {
    const deck = rigged('2c 3d 4h 5c 6d 7h 8c As Ks Qs 9c Js Tc Ts');
    let state = hand([100, 100, 100], deck, 1);
    state = callOrCheck(callOrCheck(callOrCheck(state)));
    state = act(state, { type: 'fold' }); // p1 leaves 11 dead units
    state = finish(state);
    expect(state.pots.reduce((sum, p) => sum + p.amount, 0)).toBe(33);
    expect(state.payouts).toEqual({ p2: 17, p0: 16 });
    expect(state.players.map((p) => p.stack)).toEqual([105, 89, 106]);
  });
  it('splits one pot evenly when folded contributions create two odd layers', () => {
    const deck = rigged('2c 3c 4c 5c 6c 7c 8c 9c Tc Jc 2d As Ks Qs 3d Js 4d Ts');
    let state = hand([100, 100, 100, 100, 100], deck, 1);
    state = callOrCheck(callOrCheck(state)); // p3 and p4 limp
    state = act(act(state, { type: 'fold' }), { type: 'fold' }); // p0 and p1 fold
    state = callOrCheck(state); // p2 checks the big blind
    state = act(state, { type: 'raise', to: 11 });
    state = callOrCheck(state);
    state = finish(act(state, { type: 'fold' })); // p4 folds the flop
    expect(state.pots).toEqual([{ amount: 62, eligible: ['p2', 'p3'], winners: ['p2', 'p3'] }]);
    expect(state.payouts).toEqual({ p2: 31, p3: 31 });
  });
  it('rejects actions after settlement', () => {
    expect(() => act(finish(hand()), { type: 'check' })).toThrow();
  });
});

describe('private views and serializable state', () => {
  it('accounts for player IDs that collide with object prototype keys', () => {
    const seated = [{ id: '__proto__', seat: 0, stack: 100 }, { id: 'constructor', seat: 1, stack: 100 }];
    let state = createHand({ id: 'h', players: seated, button: 0, smallBlind: 5, bigBlind: 10, deck: createDeck() });
    state = act(state, { type: 'raise', to: 50 });
    state = act(state, { type: 'fold' });
    expect(Object.hasOwn(state.refunds, '__proto__')).toBe(true);
    expect(state.refunds.__proto__).toBe(40);
    expect(state.payouts.__proto__).toBe(20);
    expect(JSON.parse(JSON.stringify(state)).payouts.__proto__).toBe(20);
  });
  it('excludes opponents cards, deck, burns and internal action metadata', () => {
    const state = hand();
    const view = playerView(state, 'p0');
    expect(view.players.map((p) => p.cards.length)).toEqual([2, 0, 0]);
    expect(view).not.toHaveProperty('deck');
    expect(view).not.toHaveProperty('burns');
    expect(view.players[0]).not.toHaveProperty('actedAt');
    expect(playerView(state, 'unknown').players.every((p) => p.cards.length === 0)).toBe(true);
    view.players[0]!.cards.length = 0;
    expect(state.players[0]!.cards).toHaveLength(2);
  });
  it('reveals live showdown cards, keeps folded cards hidden', () => {
    let state = act(hand(), { type: 'fold' });
    state = finish(state);
    expect(playerView(state, 'unknown').players.map((p) => p.cards.length)).toEqual([0, 2, 2]);
  });
  it('resumes a serialized state with identical outcomes', () => {
    const state = act(hand(), { type: 'raise', to: 50 });
    expect(finish(JSON.parse(JSON.stringify(state)) as HandState)).toEqual(finish(state));
  });
});

describe('seat and blind policy', () => {
  it('moves the big blind forward and leaves a dead small blind when its player left', () => {
    const seated = [0, 1, 3, 4].map((seat) => ({ id: `p${seat}`, seat, stack: 100 }));
    const positions = nextPositions(seated, 2);
    expect(positions).toEqual({ button: 1, smallBlind: null, bigBlind: 3 });
    const state = createHand({ id: 'h', players: seated, positions, button: positions.button, smallBlind: 5, bigBlind: 10, deck: createDeck() });
    expect(state.players.map((p) => p.streetBet)).toEqual([0, 0, 10, 0]);
    expect(state.actor).toBe('p4');
  });
  it('alternates heads-up blinds and handles a three-to-two transition', () => {
    const remaining = players([100, 100]);
    expect(nextPositions(remaining, 1)).toEqual({ button: 1, smallBlind: 1, bigBlind: 0 });
    expect(nextPositions(remaining, 2)).toEqual({ button: 1, smallBlind: 1, bigBlind: 0 });
    expect(firstPositions(players(), 0)).toEqual({ button: 0, smallBlind: 1, bigBlind: 2 });
  });
  it('preserves expected blinds across complete stable-table orbits for 2–9 seats', () => {
    for (let count = 2; count <= 9; count++) {
      const seated = players(Array.from({ length: count }, () => 100));
      let positions = firstPositions(seated, 0);
      const bigBlinds: number[] = [];
      for (let step = 0; step < count; step++) {
        bigBlinds.push(positions.bigBlind);
        const next = nextPositions(seated, positions.bigBlind);
        expect(next.button).toBe((positions.button + 1) % count);
        positions = next;
      }
      expect(new Set(bigBlinds).size).toBe(count);
    }
  });
});

describe('input validation', () => {
  it('rejects invalid stacks, seats, deck and blinds', () => {
    const base = { id: 'h', players: players(), button: 0, smallBlind: 5, bigBlind: 10, deck: createDeck() };
    for (const stack of [-1, 0, 1.2, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
      expect(() => createHand({ ...base, players: players([stack, 100]) })).toThrow();
    }
    expect(() => createHand({ ...base, players: [players()[0]!, players()[0]!] })).toThrow();
    expect(() => createHand({ ...base, smallBlind: 20 })).toThrow();
    expect(() => createHand({ ...base, deck: createDeck().slice(1) })).toThrow();
    expect(() => createHand({ ...base, button: 8 })).toThrow();
  });
});

it('preserves chips, cards and legal progress through 1,600 seeded mixed-action hands for 2–9 players', () => {
  let seed = 0x192837;
  const random = (max: number): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 0x100000000 * max);
  };
  for (let game = 0; game < 1600; game++) {
    const count = 2 + game % 8;
    const stacks = Array.from({ length: count }, () => 1 + random(300));
    let state = hand(stacks, shuffleDeck(createDeck(), random), random(4));
    const start = stacks.reduce((sum, stack) => sum + stack, 0);
    let actions = 0;
    while (state.street !== 'complete') {
      assertHandInvariants(state);
      const legal = legalActions(state, state.actor!);
      const options: Action[] = [{ type: legal.check ? 'check' : 'call' }, { type: 'fold' }];
      if (legal.minRaiseTo !== null) options.push({ type: 'raise', to: legal.minRaiseTo });
      if (legal.allIn) options.push({ type: 'all-in' });
      state = act(state, options[random(options.length)]!);
      if (++actions > 1000) throw new Error(`Hand ${game} did not finish`);
    }
    assertHandInvariants(state);
    expect(state.players.reduce((sum, p) => sum + p.stack, 0)).toBe(start);
    expect(state.players.every((p) => p.committed === 0)).toBe(true);
    expect(state.pots.every((p) => p.winners.length > 0)).toBe(true);
  }
}, 30_000);
