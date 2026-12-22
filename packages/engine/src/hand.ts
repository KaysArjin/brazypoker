import { assertChips } from './amounts.js';
import { assertCards, compareRanks, evaluateHand, type Card } from './cards.js';
import { clockwise, firstPositions, type Positions, type SeatedPlayer } from './positions.js';

export type Street = 'preflop' | 'flop' | 'turn' | 'river' | 'complete';
export interface Player extends SeatedPlayer {
  cards: Card[];
  folded: boolean;
  streetBet: number;
  committed: number;
  actedAt: number | null;
}
export interface Pot { amount: number; eligible: string[]; winners: string[] }
/** One of several boards dealt after an all-in. Each pot is shared evenly between the boards. */
export interface Run { board: Card[]; pots: Pot[] }
export interface HandState {
  id: string;
  rulesVersion: 'holdem-v1';
  version: number;
  smallBlind: number;
  bigBlind: number;
  ante: number;
  positions: Positions;
  players: Player[];
  deck: Card[];
  cursor: number;
  board: Card[];
  burns: Card[];
  street: Street;
  currentBet: number;
  lastFullRaise: number;
  actor: string | null;
  initialChips: number;
  pots: Pot[];
  payouts: Record<string, number>;
  refunds: Record<string, number>;
  showdown: boolean;
  /** Most boards the players may agree to deal after an all-in. One turns the choice off. */
  runLimit: number;
  /** Each player's choice once betting is closed in an all-in. Null until then. */
  runChoices: Record<string, number> | null;
  /** The number of boards agreed, or null while players are choosing. */
  runCount: number | null;
  /** Every board when more than one was dealt, the first being `board`. Empty otherwise. */
  runs: Run[];
}
export interface HandOptions {
  id: string;
  players: readonly SeatedPlayer[];
  deck: readonly Card[];
  smallBlind: number;
  bigBlind: number;
  ante?: number;
  button: number;
  positions?: Positions;
  runLimit?: number;
}
export type Action = { type: 'fold' | 'check' | 'call' | 'all-in' } | { type: 'raise'; to: number };
export interface LegalActions {
  fold: boolean;
  check: boolean;
  call: number;
  minRaiseTo: number | null;
  maxRaiseTo: number | null;
  allIn: boolean;
}

function contribute(player: Player, amount: number, street = true): void {
  const chips = Math.min(player.stack, amount);
  player.stack -= chips;
  player.committed += chips;
  if (street) player.streetBet += chips;
}

function credit(record: Record<string, number>, id: string, amount: number): void {
  const previous = Object.hasOwn(record, id) ? record[id]! : 0;
  Object.defineProperty(record, id, { value: previous + amount, enumerable: true, configurable: true, writable: true });
}

function draw(state: HandState): Card {
  const card = state.deck[state.cursor++];
  if (!card) throw new Error('Deck exhausted');
  return card;
}

function participants(state: HandState): Player[] {
  return state.players.filter((player) => !player.folded);
}

function canAct(player: Player): boolean { return !player.folded && player.stack > 0; }
function needsAction(state: HandState, player: Player): boolean {
  return canAct(player) && (player.actedAt === null || player.streetBet < state.currentBet);
}

export function legalActions(state: HandState, playerId: string): LegalActions {
  const empty: LegalActions = { fold: false, check: false, call: 0, minRaiseTo: null, maxRaiseTo: null, allIn: false };
  if (state.street === 'complete' || state.actor !== playerId) return empty;
  const player = state.players.find((entry) => entry.id === playerId)!;
  const owed = Math.max(0, state.currentBet - player.streetBet);
  const max = player.streetBet + player.stack;
  const reopened = player.actedAt === null || (player.actedAt === 0 && state.currentBet > 0)
    || state.currentBet - player.actedAt >= state.lastFullRaise;
  const opponentsWithChips = participants(state).some((entry) => entry.id !== playerId && entry.stack > 0);
  const mayRaise = reopened && opponentsWithChips && max > state.currentBet;
  const minimum = state.currentBet + state.lastFullRaise;
  return {
    fold: true,
    check: owed === 0,
    call: Math.min(owed, player.stack),
    minRaiseTo: mayRaise ? Math.min(minimum, max) : null,
    maxRaiseTo: mayRaise ? max : null,
    allIn: max <= state.currentBet || mayRaise,
  };
}

function refundUncalled(state: HandState): void {
  const sorted = [...state.players].sort((a, b) => b.streetBet - a.streetBet);
  const first = sorted[0]!;
  const excess = first.streetBet - sorted[1]!.streetBet;
  if (excess > 0) {
    first.stack += excess;
    first.streetBet -= excess;
    first.committed -= excess;
    credit(state.refunds, first.id, excess);
  }
}

export function buildPots(players: readonly Pick<Player, 'id' | 'committed' | 'folded'>[]): Pot[] {
  const levels = [...new Set(players.map((player) => player.committed).filter((amount) => amount > 0))].sort((a, b) => a - b);
  const pots: Pot[] = [];
  let previous = 0;
  for (const level of levels) {
    const contributors = players.filter((player) => player.committed >= level);
    const amount = (level - previous) * contributors.length;
    previous = level;
    const eligible = contributors.filter((player) => !player.folded).map((player) => player.id);
    const last = pots.at(-1);
    // Folded contributions may change the amount without creating a separate pot.
    if (last && last.eligible.length === eligible.length && eligible.every((id, index) => id === last.eligible[index])) {
      last.amount += amount;
    } else {
      pots.push({ amount, eligible, winners: [] });
    }
  }
  return pots;
}

function settle(state: HandState): void {
  refundUncalled(state);
  const live = participants(state);
  state.showdown = live.length > 1;
  state.pots = buildPots(state.players);
  const boards = state.runs.length > 0 ? state.runs.map((run) => run.board) : [state.board];
  const ranks = boards.map((board) => new Map(state.showdown ? live.map((player) => [player.id, evaluateHand([...player.cards, ...board])]) : []));
  state.pots.forEach((pot, index) => {
    const won = new Set<string>();
    boards.forEach((_, run) => {
      // Odd chips go to the first board.
      const amount = Math.floor(pot.amount / boards.length) + (run < pot.amount % boards.length ? 1 : 0);
      // A fold-to-win hand owns the whole pot, including contributions above its own.
      let winners = live.length === 1 ? [live[0]!] : live.filter((player) => pot.eligible.includes(player.id));
      if (winners.length === 0) throw new Error('Pot has no eligible winner');
      if (state.showdown) {
        const rank = ranks[run]!;
        const best = winners.reduce((a, b) => compareRanks(rank.get(a.id)!, rank.get(b.id)!) >= 0 ? a : b);
        winners = winners.filter((player) => compareRanks(rank.get(player.id)!, rank.get(best.id)!) === 0);
      }
      winners = clockwise(winners, state.positions.button);
      for (const player of winners) won.add(player.id);
      if (state.runs.length > 0) state.runs[run]!.pots[index] = { amount, eligible: [...pot.eligible], winners: winners.map((player) => player.id) };
      const share = Math.floor(amount / winners.length);
      const remainder = amount % winners.length;
      winners.forEach((player, place) => {
        const chips = share + (place < remainder ? 1 : 0);
        player.stack += chips;
        credit(state.payouts, player.id, chips);
      });
    });
    pot.winners = clockwise(live.filter((player) => won.has(player.id)), state.positions.button).map((player) => player.id);
  });
  for (const player of state.players) { player.streetBet = 0; player.committed = 0; }
  state.actor = null;
  state.street = 'complete';
  state.currentBet = 0;
}

function advanceStreet(state: HandState): void {
  refundUncalled(state);
  if (state.street === 'river') { settle(state); return; }
  state.burns.push(draw(state));
  const count = state.street === 'preflop' ? 3 : 1;
  for (let i = 0; i < count; i++) state.board.push(draw(state));
  state.street = state.street === 'preflop' ? 'flop' : state.street === 'flop' ? 'turn' : 'river';
  state.currentBet = 0;
  state.lastFullRaise = state.bigBlind;
  for (const player of state.players) { player.streetBet = 0; player.actedAt = null; }
}

function progress(state: HandState, afterSeat: number): void {
  while (state.street !== 'complete') {
    if (participants(state).length === 1) { settle(state); return; }
    const actors = state.players.filter(canAct);
    if (actors.length <= 1) {
      // No side betting into players who cannot respond; still allow call/fold to a live all-in.
      state.currentBet = Math.max(...state.players.map((player) => player.streetBet));
      const lone = actors[0];
      if (lone && lone.streetBet < state.currentBet) { state.actor = lone.id; return; }
      if (state.runLimit > 1 && state.runChoices === null && state.board.length < 5) {
        // Betting is over, so the bets join the pot while players choose how many boards to deal.
        refundUncalled(state);
        for (const player of state.players) player.streetBet = 0;
        state.currentBet = 0;
        state.runChoices = {};
        state.actor = null;
        return;
      }
      advanceStreet(state);
      afterSeat = state.positions.button;
      continue;
    }
    const next = clockwise(state.players, afterSeat).find((player) => needsAction(state, player));
    if (next) { state.actor = next.id; return; }
    advanceStreet(state);
    afterSeat = state.positions.button;
  }
}

export function createHand(options: HandOptions): HandState {
  if (!options.id || options.players.length < 2 || options.players.length > 9) throw new Error('Hand requires an ID and 2–9 players');
  for (const amount of [options.smallBlind, options.bigBlind, options.ante ?? 0]) assertChips(amount);
  if (options.smallBlind === 0 || options.bigBlind < options.smallBlind) throw new Error('Invalid blinds');
  if (options.runLimit !== undefined && (!Number.isInteger(options.runLimit) || options.runLimit < 1 || options.runLimit > 3)) throw new Error('Invalid run limit');
  if (options.deck.length !== 52) throw new Error('A full deck is required');
  assertCards(options.deck);
  const ids = new Set<string>();
  const seats = new Set<number>();
  let initialChips = 0;
  for (const player of options.players) {
    assertChips(player.stack);
    initialChips += player.stack;
    assertChips(initialChips);
    if (!player.id || ids.has(player.id) || !Number.isInteger(player.seat) || player.seat < 0 || player.seat > 8 || seats.has(player.seat) || !player.stack) {
      throw new Error('Players require distinct IDs/seats and positive stacks');
    }
    ids.add(player.id); seats.add(player.seat);
  }
  const positions = options.positions ?? firstPositions(options.players, options.button);
  if (!Number.isInteger(positions.button) || positions.button < 0 || positions.button > 8 || !seats.has(positions.bigBlind)
    || (positions.smallBlind !== null && !seats.has(positions.smallBlind)) || positions.smallBlind === positions.bigBlind
    || positions.button === positions.bigBlind
    || (options.players.length > 2 && positions.smallBlind === positions.button)
    || (options.players.length === 2 && positions.smallBlind !== positions.button)) throw new Error('Invalid positions');
  const state: HandState = {
    id: options.id, rulesVersion: 'holdem-v1', version: 0,
    smallBlind: options.smallBlind, bigBlind: options.bigBlind, ante: options.ante ?? 0,
    positions: { ...positions },
    players: options.players.map((player) => ({ ...player, cards: [], folded: false, streetBet: 0, committed: 0, actedAt: null })),
    deck: [...options.deck], cursor: 0, board: [], burns: [], street: 'preflop',
    currentBet: options.bigBlind, lastFullRaise: options.bigBlind, actor: null,
    initialChips, pots: [], payouts: {}, refunds: {}, showdown: false,
    runLimit: options.runLimit ?? 1, runChoices: null, runCount: null, runs: [],
  };
  const dealOrder = clockwise(state.players, positions.button);
  for (let round = 0; round < 2; round++) for (const player of dealOrder) player.cards.push(draw(state));
  // Reserve live blinds before dead antes when a stack cannot cover both.
  for (const player of state.players) {
    if (player.seat === positions.smallBlind) contribute(player, options.smallBlind);
    if (player.seat === positions.bigBlind) contribute(player, options.bigBlind);
    contribute(player, state.ante, false);
  }
  progress(state, positions.bigBlind);
  assertHandInvariants(state);
  return state;
}

export function applyAction(input: HandState, playerId: string, action: Action): HandState {
  if (input.street === 'complete' || input.actor !== playerId) throw new Error('Not this player’s turn');
  const state = structuredClone(input);
  const player = state.players.find((entry) => entry.id === playerId)!;
  const legal = legalActions(state, playerId);
  let target: number | undefined;
  switch (action.type) {
    case 'fold': player.folded = true; break;
    case 'check': if (!legal.check) throw new Error('Cannot check facing a bet'); break;
    case 'call':
      if (legal.call === 0) throw new Error('Nothing to call');
      contribute(player, legal.call);
      break;
    case 'all-in':
      if (!legal.allIn) throw new Error('Betting has not reopened');
      target = player.streetBet + player.stack;
      break;
    case 'raise': target = action.to; break;
    default: throw new Error('Unknown action');
  }
  if (target !== undefined) {
    assertChips(target);
    const previousBet = state.currentBet;
    if (target > previousBet) {
      if (legal.minRaiseTo === null || target < legal.minRaiseTo || target > legal.maxRaiseTo!) throw new Error('Illegal raise');
      const increase = target - previousBet;
      if (increase >= state.lastFullRaise) state.lastFullRaise = increase;
      state.currentBet = target;
    } else if (action.type !== 'all-in') throw new Error('Raise must increase the bet');
    contribute(player, target - player.streetBet);
  } else if (action.type === 'raise') throw new Error('Raise amount required');
  player.actedAt = state.currentBet;
  state.version++;
  progress(state, player.seat);
  assertHandInvariants(state);
  return state;
}

/** True while the players in an all-in are choosing how many boards to deal. */
export function choosingRuns(state: HandState): boolean {
  return state.street !== 'complete' && state.runChoices !== null && state.runCount === null;
}

/** Players who still have to choose, in seat order from the button. */
export function awaitingRunChoice(state: HandState): string[] {
  if (!choosingRuns(state)) return [];
  return clockwise(participants(state), state.positions.button).filter((player) => !Object.hasOwn(state.runChoices!, player.id)).map((player) => player.id);
}

function runOut(state: HandState, count: number): void {
  state.runCount = count;
  if (count > 1) {
    const shared = state.board.length;
    while (state.board.length < 5) advanceStreet(state);
    state.runs = [{ board: [...state.board], pots: [] }];
    for (let run = 1; run < count; run++) {
      const board = state.board.slice(0, shared);
      while (board.length < 5) {
        state.burns.push(draw(state));
        const cards = board.length === 0 ? 3 : 1;
        for (let i = 0; i < cards; i++) board.push(draw(state));
      }
      state.runs.push({ board, pots: [] });
    }
    settle(state);
    return;
  }
  progress(state, state.positions.button);
}

/** Records a player's choice. The smallest number chosen is dealt, so a choice of one settles it at once. */
export function chooseRuns(input: HandState, playerId: string, count: number): HandState {
  if (!awaitingRunChoice(input).includes(playerId)) throw new Error('There is no choice to make');
  if (!Number.isInteger(count) || count < 1 || count > input.runLimit) throw new Error('Choose a number of boards the table allows');
  const state = structuredClone(input);
  state.runChoices![playerId] = count;
  state.version++;
  if (count === 1) runOut(state, 1);
  else if (awaitingRunChoice(state).length === 0) runOut(state, Math.min(...Object.values(state.runChoices!)));
  assertHandInvariants(state);
  return state;
}

/** Ends the choice when time runs out. A player who did not answer counts as choosing one board. */
export function closeRunChoice(input: HandState): HandState {
  if (!choosingRuns(input)) throw new Error('There is no choice to make');
  const state = structuredClone(input);
  state.version++;
  runOut(state, awaitingRunChoice(state).length > 0 ? 1 : Math.min(...Object.values(state.runChoices!)));
  assertHandInvariants(state);
  return state;
}

/** Community cards that a hand won by folds never reached, with the usual burn before each street. */
export function undealtBoard(state: HandState): Card[] {
  if (state.street !== 'complete') return [];
  const cards: Card[] = [];
  let next = state.cursor;
  for (let dealt = state.board.length; dealt < 5;) {
    next++;
    const count = dealt === 0 ? 3 : 1;
    cards.push(...state.deck.slice(next, next + count));
    next += count;
    dealt += count;
  }
  return cards;
}

export function assertHandInvariants(state: HandState): void {
  let chips = 0;
  for (const player of state.players) {
    for (const amount of [player.stack, player.streetBet, player.committed]) assertChips(amount);
    if (player.streetBet > player.committed) throw new Error('Street contribution exceeds hand contribution');
    chips += player.stack + player.committed;
  }
  if (chips !== state.initialChips) throw new Error('Chip conservation violated');
  const extra = state.runs.slice(1).flatMap((run) => run.board.filter((card) => !state.board.includes(card)));
  const dealt = [...state.players.flatMap((player) => player.cards), ...state.board, ...extra, ...state.burns];
  assertCards(dealt);
  if (dealt.length !== state.cursor || new Set(state.deck).size !== 52) throw new Error('Deck accounting violated');
  if (state.street !== 'complete' && !choosingRuns(state) && !state.players.some((player) => player.id === state.actor && canAct(player))) throw new Error('Invalid actor');
}

export function playerView(state: HandState, viewerId: string) {
  // Cards are turned face up once nobody can bet, before the players choose how many boards to deal.
  const tabled = state.showdown || state.runChoices !== null;
  return {
    id: state.id, version: state.version, rulesVersion: state.rulesVersion,
    street: state.street, board: [...state.board], actor: state.actor, showdown: state.showdown,
    positions: { ...state.positions }, currentBet: state.currentBet,
    smallBlind: state.smallBlind, bigBlind: state.bigBlind, ante: state.ante,
    players: state.players.map((player) => ({
      id: player.id, seat: player.seat, stack: player.stack, folded: player.folded,
      streetBet: player.streetBet, committed: player.committed,
      cards: player.id === viewerId || (tabled && !player.folded) ? [...player.cards] : [],
    })),
    pots: structuredClone(state.street === 'complete' ? state.pots : buildPots(state.players)),
    payouts: { ...state.payouts }, refunds: { ...state.refunds },
    legal: legalActions(state, viewerId),
    runout: state.runChoices === null ? null : {
      limit: state.runLimit, count: state.runCount, waiting: awaitingRunChoice(state),
      choice: state.runChoices[viewerId] ?? null,
      runs: structuredClone(state.runs),
    },
  };
}
