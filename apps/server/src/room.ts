import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  applyAction, assertHandInvariants, chooseRuns, choosingRuns, clockwise, closeRunChoice, createHand, firstPositions, legalActions, nextPositions, playerView,
  settleBoardBounties, settleBounty, sevenDeuceBoards, undealtBoard,
  type Action, type BountyResult, type Card, type HandState, type Positions, type SeatedPlayer,
} from '@brazypoker/engine';
import type { HistoryResult, LedgerBalance, LedgerEntry, Player, RoomCommand, RoomView, TableSettings } from '@brazypoker/protocol';
import { completedHand, historyForViewer, historyLimit, historyPageSize, recordAction, type SavedHistory } from './hand-history.js';
import { maxChipAmount, RoomError } from './room-input.js';
import { createShuffledDeck } from './shuffle.js';

const maxBuyInMultiple = 10;
const defaultSettings: TableSettings = {
  smallBlind: 5, bigBlind: 10, ante: 0, buyIn: 1000, precision: 0, turnSeconds: 0, sevenDeuceBounty: 0, autoDeal: true, maxRuns: 1,
};
/** Time the players in an all-in have to choose how many boards to deal. */
export const runChoiceMs = 10_000;
const seatLimit = 9;
const memberLimit = 64;
const rememberedCommands = 256;

export const roomIdPattern = /^[0-9a-f]{24}$/;

interface Member {
  id: string;
  tokenHash: string;
  nickname: string;
  admitted: boolean;
  seat: number | null;
  stack: number;
  entry: 'ready' | 'waiting' | 'out';
  buyInRequest: number | null;
  leaving: boolean;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function newMember(nickname: string, seat: number | null): { member: Member; token: string } {
  const token = randomBytes(32).toString('hex');
  const member: Member = {
    id: randomUUID(), tokenHash: hashToken(token), nickname, admitted: seat !== null,
    seat, stack: 0, entry: 'ready', buyInRequest: null, leaving: false,
  };
  return { member, token };
}

type DealPlan = { players: SeatedPlayer[]; positions: Positions };
/** The amount is captured at the deal. The claimant won without a showdown and has not shown their 7-2. */
type Bounty = { amount: number; claimant: string | null; result: BountyResult | null };
type Timeout = { playerId: string; action: 'check' | 'fold' };

export interface RoomSnapshot {
  format: 1;
  id: string;
  version: number;
  hostId: string;
  members: Member[];
  ledger: LedgerEntry[];
  accepted: [string, string][];
  handNumber: number;
  hand: HandState | null;
  settings: TableSettings;
  ended: boolean;
  clock: { paused: boolean; recovered: boolean; handTurnSeconds: number; deadline: number | null; remainingMs: number | null };
  lastTimeout: Timeout | null;
  history?: SavedHistory;
  bounty?: Bounty;
}

export class Room {
  readonly id: string;
  readonly #host: Member;
  readonly #members: Map<string, Member>;
  readonly #ledger: LedgerEntry[];
  readonly #accepted: Map<string, string>;
  #version: number;
  #handNumber: number;
  #hand: HandState | null;
  #settings: TableSettings;
  #ended: boolean;
  #paused: boolean;
  #recovered: boolean;
  #handTurnSeconds: number;
  #deadline: number | null;
  #pausedRemaining: number | null;
  #lastTimeout: Timeout | null;
  readonly #history: SavedHistory;
  #bounty: Bounty;

  private constructor(state: RoomSnapshot) {
    this.id = state.id;
    this.#members = new Map(state.members.map((member) => [member.id, member]));
    const host = this.#members.get(state.hostId);
    if (!host?.admitted) throw new Error('Saved room has no host.');
    this.#host = host;
    this.#ledger = state.ledger;
    this.#accepted = new Map(state.accepted);
    this.#version = state.version;
    this.#handNumber = state.handNumber;
    // Hands saved before boards could be run more than once never offered the choice.
    this.#hand = state.hand && { runLimit: 1, runChoices: null, runCount: null, runs: [], ...state.hand as Partial<HandState> } as HandState;
    // Rooms saved before a setting existed use its default.
    this.#settings = { ...defaultSettings, ...state.settings };
    this.#ended = state.ended;
    this.#paused = state.clock.paused;
    this.#recovered = state.clock.recovered;
    this.#handTurnSeconds = state.clock.handTurnSeconds;
    this.#deadline = state.clock.deadline;
    this.#pausedRemaining = state.clock.paused ? state.clock.remainingMs : null;
    this.#lastTimeout = state.lastTimeout;
    this.#bounty = state.bounty ?? { amount: 0, claimant: null, result: null };
    this.#history = state.history ?? { completed: [], activeActions: [], fullActionLog: state.hand === null };
    if (!state.history && state.hand?.street === 'complete') {
      this.#history.completed.push(completedHand(state.hand, state.handNumber, null, this.#history, (id) => this.#nickname(id)));
    }
  }

  static create(nickname: string): { room: Room; token: string } {
    const { member, token } = newMember(nickname, 0);
    const room = new Room({
      format: 1, id: randomBytes(12).toString('hex'), version: 0,
      hostId: member.id, members: [member], ledger: [], accepted: [],
      handNumber: 0, hand: null, settings: { ...defaultSettings }, ended: false,
      clock: { paused: false, recovered: false, handTurnSeconds: 0, deadline: null, remainingMs: null },
      lastTimeout: null,
    });
    return { room, token };
  }

  static recover(state: RoomSnapshot): Room {
    const room = new Room(state);
    if (room.#hand) assertHandInvariants(room.#hand);
    if (room.#activeHand() && !room.#recovered) {
      room.#paused = true;
      room.#recovered = true;
      room.#pausedRemaining = state.clock.remainingMs;
      room.#deadline = null;
      room.#version++;
    }
    return room;
  }

  snapshot(now = Date.now()): RoomSnapshot {
    return structuredClone({
      format: 1 as const, id: this.id, version: this.#version,
      hostId: this.#host.id, members: [...this.#members.values()], ledger: this.#ledger,
      accepted: [...this.#accepted], handNumber: this.#handNumber, hand: this.#hand,
      settings: this.#settings, ended: this.#ended, lastTimeout: this.#lastTimeout, history: this.#history, bounty: this.#bounty,
      clock: {
        paused: this.#paused, recovered: this.#recovered, handTurnSeconds: this.#handTurnSeconds,
        deadline: this.#deadline, remainingMs: this.#remainingMs(now),
      },
    });
  }

  fork(): Room {
    return new Room(this.snapshot());
  }

  get version(): number {
    return this.#version;
  }

  get turnDeadline(): number | null {
    return this.#deadline;
  }

  authenticate(token: string | undefined): string | undefined {
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return undefined;
    const hash = hashToken(token);
    for (const member of this.#members.values()) {
      if (member.tokenHash === hash) return member.id;
    }
    return undefined;
  }

  join(nickname: string, token: string | undefined): string {
    if (token && this.authenticate(token)) return token;
    if (this.#ended) throw new RoomError('This session has ended.', 409);
    const members = [...this.#members.values()];
    if (!this.#hasUnreservedSeat()) throw new RoomError('All seats are occupied or requested.', 409);
    if (members.length >= memberLimit) throw new RoomError('This room has reached its player limit.', 409);
    if (members.some((member) => member.nickname.toLowerCase() === nickname.toLowerCase())) {
      throw new RoomError('That nickname is already in use.', 409);
    }
    const { member, token: newToken } = newMember(nickname, null);
    this.#members.set(member.id, member);
    this.#version++;
    return newToken;
  }

  #activeHand(): HandState | null {
    return this.#hand && this.#hand.street !== 'complete' ? this.#hand : null;
  }

  #nickname(id: string): string {
    return this.#members.get(id)?.nickname ?? 'Player';
  }

  #remainingMs(now: number): number | null {
    return this.#deadline === null ? this.#pausedRemaining : Math.max(0, this.#deadline - now);
  }

  #hasUnreservedSeat(): boolean {
    const reserved = [...this.#members.values()].filter((member) => member.seat !== null || !member.admitted);
    return reserved.length < seatLimit;
  }

  #denominationLocked(): boolean {
    return this.#ledger.length > 0 || [...this.#members.values()].some((member) => member.buyInRequest !== null);
  }

  #seats(): (Member & { seat: number })[] {
    return [...this.#members.values()]
      .filter((member): member is Member & { seat: number } => member.seat !== null)
      .sort((a, b) => a.seat - b.seat);
  }

  #openSeat(): number {
    const occupied = new Set(this.#seats().map((member) => member.seat));
    for (let seat = 0; seat < seatLimit; seat++) {
      if (!occupied.has(seat)) return seat;
    }
    throw new RoomError('There are no open seats.', 409);
  }

  /** Players the next automatic hand would include. Empty when the table should wait for the host. */
  autoDealPlayers(): string[] {
    if (!this.#settings.autoDeal || this.#hand?.street !== 'complete') return [];
    // Stop when every action in the last hand was a timeout, so an unattended table does not play itself.
    const actions = this.#history.completed.at(-1)?.actions ?? [];
    if (actions.length > 0 && actions.every(({ timedOut }) => timedOut)) return [];
    return this.#planDeal()?.players.map(({ id }) => id) ?? [];
  }

  autoDeal(now = Date.now()): void {
    if (this.autoDealPlayers().length === 0) return;
    this.#deal(now);
    this.#version++;
  }

  get lastHand(): { id: string; showdown: boolean; boards: number; bountyShown: boolean } | null {
    return this.#hand && {
      id: this.#hand.id, showdown: this.#hand.showdown, boards: Math.max(1, this.#hand.runs.length), bountyShown: this.#bounty.result !== null,
    };
  }

  view(memberId: string, nextDealMs: number | null = null): RoomView | null {
    const member = this.#members.get(memberId);
    if (!member) return null;
    if (!member.admitted) return { status: this.#ended ? 'closed' : 'pending' };

    const isHost = member === this.#host;
    const members = [...this.#members.values()];
    const active = this.#activeHand();
    const request = ({ id, nickname }: Member) => ({ id, nickname });
    const players = this.#seats().map((entry): Player => {
      const stack = active?.players.find((player) => player.id === entry.id)?.stack ?? entry.stack;
      let status: Player['status'] = 'ready';
      if (entry.leaving) status = 'leaving';
      else if (entry.stack === 0) status = 'needs-chips';
      else if (entry.entry === 'out') status = 'sitting-out';
      else if (entry.entry === 'waiting') status = 'waiting-for-blind';
      return { ...request(entry), seat: entry.seat, stack, status, buyInRequested: entry.buyInRequest !== null };
    });

    const { amount, claimant, result } = this.#bounty;
    const hand = this.#hand && playerView(this.#hand, member.id);
    for (const player of hand?.players ?? []) {
      // A paid bounty turns the winning cards face up.
      if (result?.winners.includes(player.id)) player.cards = [...this.#hand!.players.find(({ id }) => id === player.id)!.cards];
    }

    return {
      status: 'admitted', version: this.#version, viewerId: member.id, isHost, players,
      joinRequests: isHost ? members.filter((entry) => !entry.admitted).map(request) : [],
      buyInRequests: isHost ? members.flatMap((entry) => entry.buyInRequest === null
        ? [] : [{ ...request(entry), amount: entry.buyInRequest }]) : [],
      ledger: { balances: this.#balances(active), entries: [...this.#ledger] },
      seatLimit, canDeal: isHost && this.#planDeal() !== null, nextDealMs,
      canTakeSeat: !this.#ended && member.seat === null && this.#hasUnreservedSeat(),
      settings: { ...this.#settings }, buyInRange: this.#buyInRange(), denominationLocked: this.#denominationLocked(), handNumber: this.#handNumber,
      ended: this.#ended,
      clock: {
        turnSeconds: active ? this.#handTurnSeconds : this.#settings.turnSeconds,
        paused: this.#paused, recovered: this.#recovered, deadline: this.#deadline,
        remainingMs: this.#remainingMs(Date.now()),
      },
      bounty: {
        amount: active || result ? amount : this.#settings.sevenDeuceBounty, result,
        claim: claimant === member.id && !this.#ended ? this.#bountyFor([[claimant]]).collected[claimant] ?? null : null,
      },
      lastTimeout: this.#lastTimeout,
      history: {
        latest: this.#history.completed.at(-1)?.number ?? null,
        count: this.#history.completed.length,
        earlierUnavailable: this.#handNumber - (active ? 1 : 0) > this.#history.completed.length,
      },
      hand,
    };
  }

  /** The deck is dead once a hand is over, and the next hand has its own shuffle. */
  rabbitHunt(memberId: string, handId: unknown): Card[] {
    if (!this.#members.get(memberId)?.admitted) throw new RoomError('The host must approve your seat first.', 403);
    if (this.#hand?.street !== 'complete' || this.#hand.id !== handId) throw new RoomError('Those cards are gone.', 409);
    return undealtBoard(this.#hand);
  }

  readHistory(memberId: string, before: number | null): Extract<HistoryResult, { ok: true }> {
    if (!this.#members.get(memberId)?.admitted) throw new RoomError('The host must approve your seat first.', 403);
    if (before !== null && (!Number.isSafeInteger(before) || before < 1)) throw new RoomError('Invalid history cursor.');
    const records = this.#history.completed.toReversed().filter((hand) => before === null || hand.number < before);
    const hands = records.slice(0, historyPageSize).map((hand) => historyForViewer(hand, memberId));
    return { ok: true, hands, nextBefore: records.length > hands.length ? hands.at(-1)!.number : null };
  }

  #balances(active: HandState | null): LedgerBalance[] {
    const balances = new Map<string, LedgerBalance>();
    for (const entry of this.#ledger) {
      let balance = balances.get(entry.playerId);
      if (!balance) {
        const member = this.#members.get(entry.playerId)!;
        const inHand = active?.players.find((player) => player.id === member.id);
        balance = {
          playerId: member.id, nickname: member.nickname, boughtIn: 0, cashedOut: 0,
          stack: inHand?.stack ?? member.stack, committed: inHand?.committed ?? 0, profitLoss: null,
        };
        balances.set(entry.playerId, balance);
      }
      if (entry.type === 'cash-out') balance.cashedOut += entry.amount;
      else balance.boughtIn += entry.amount;
    }
    for (const balance of balances.values()) {
      if (!active) balance.profitLoss = balance.stack + balance.cashedOut - balance.boughtIn;
    }
    return [...balances.values()];
  }

  execute(memberId: string, command: RoomCommand, now = Date.now()): void {
    const member = this.#members.get(memberId);
    if (!member?.admitted) throw new RoomError('The host must approve your seat first.', 403);

    const key = memberId + ':' + command.requestId;
    const payload = JSON.stringify(command);
    const previous = this.#accepted.get(key);
    if (previous !== undefined) {
      if (previous !== payload) throw new RoomError('This request ID was already used.');
      return;
    }
    if (this.#ended) throw new RoomError('This session has ended.', 409);
    if (command.expectedVersion !== this.#version) {
      throw new RoomError('The table has changed. Try again with the current state.', 409);
    }

    switch (command.type) {
      case 'approve':
      case 'decline':
        this.#requireHost(member);
        this.#resolveJoin(command.guestId, command.type === 'approve');
        break;
      case 'approve-buy-in':
      case 'decline-buy-in':
        this.#requireHost(member);
        this.#resolveBuyIn(command.playerId, command.type === 'approve-buy-in');
        break;
      case 'take-seat':
        if (member.seat !== null) throw new RoomError('You already have a seat.', 409);
        if (!this.#hasUnreservedSeat()) throw new RoomError('There are no unreserved seats.', 409);
        member.seat = this.#openSeat();
        break;
      case 'request-buy-in':
        this.#requestBuyIn(member, command.amount ?? this.#settings.buyIn);
        break;
      case 'sit-out':
        this.#setSitOut(member, command.sitOut);
        break;
      case 'claim-bounty':
        if (this.#bounty.claimant !== member.id) throw new RoomError('There is no bounty to collect.', 409);
        this.#payBounty([[member.id]]);
        break;
      case 'cash-out':
        this.#requireSeat(member);
        if (this.#activeHand()) {
          member.leaving = true;
          member.buyInRequest = null;
        } else {
          this.#cashOut(member);
        }
        break;
      case 'update-settings':
        this.#requireHost(member);
        if (command.settings.precision !== this.#settings.precision && this.#denominationLocked()) {
          throw new RoomError('Denomination is locked while a buy-in is pending or chips have been issued.', 409);
        }
        this.#settings = { ...command.settings };
        break;
      case 'deal':
        this.#requireHost(member);
        this.#deal(now);
        break;
      case 'act':
        if (this.#paused) throw new RoomError('The table is paused.', 409);
        if (this.#deadline !== null && now >= this.#deadline) throw new RoomError('That turn has expired.', 409);
        if (!this.#hand || this.#hand.id !== command.handId) throw new RoomError('That hand has ended.', 409);
        this.#act(this.#hand, member.id, command.action, now);
        this.#lastTimeout = null;
        break;
      case 'choose-runs':
        if (this.#paused) throw new RoomError('The table is paused.', 409);
        if (!this.#hand || this.#hand.id !== command.handId) throw new RoomError('That hand has ended.', 409);
        if (this.#deadline !== null && now >= this.#deadline) throw new RoomError('Time to choose has run out.', 409);
        this.#chooseRuns(this.#hand, member.id, command.count, now);
        break;
      case 'pause':
        this.#requireHost(member);
        if (this.#paused) throw new RoomError('The table is already paused.', 409);
        this.#paused = true;
        this.#pausedRemaining = this.#deadline === null ? null : Math.max(0, this.#deadline - now);
        this.#deadline = null;
        break;
      case 'resume':
        this.#requireHost(member);
        if (!this.#paused) throw new RoomError('The table is already running.', 409);
        this.#paused = false;
        this.#recovered = false;
        this.#deadline = this.#pausedRemaining === null ? null : now + this.#pausedRemaining;
        this.#pausedRemaining = null;
        break;
      case 'end-session':
        this.#requireHost(member);
        if (this.#activeHand()) throw new RoomError('End the session after the hand settles.', 409);
        for (const entry of this.#seats()) this.#cashOut(entry, member);
        this.#ended = true;
        this.#paused = false;
        break;
    }

    // Commands run synchronously. A version can be consumed by only one successful command.
    this.#version++;
    this.#accepted.set(key, payload);
    if (this.#accepted.size > rememberedCommands) this.#accepted.delete(this.#accepted.keys().next().value!);
  }

  expireTurn(now = Date.now()): boolean {
    const hand = this.#activeHand();
    if (!hand || this.#deadline === null || now < this.#deadline) return false;
    if (choosingRuns(hand)) {
      this.#advance(closeRunChoice(hand), now);
      this.#version++;
      return true;
    }
    if (!hand.actor) return false;
    const type = legalActions(hand, hand.actor).check ? 'check' : 'fold';
    this.#act(hand, hand.actor, { type }, now, true);
    this.#lastTimeout = { playerId: hand.actor, action: type };
    this.#version++;
    return true;
  }

  #requireHost(member: Member): void {
    if (member !== this.#host) throw new RoomError('Only the host can do that.', 403);
  }

  #requireSeat(member: Member): void {
    if (member.seat === null) throw new RoomError('Take a seat first.', 409);
    if (member.leaving) throw new RoomError('Your cash-out is already queued.', 409);
  }

  #resolveJoin(guestId: string, approved: boolean): void {
    const guest = this.#members.get(guestId);
    if (!guest || guest.admitted) throw new RoomError('That request is no longer pending.', 409);
    if (approved) {
      guest.seat = this.#openSeat();
      guest.admitted = true;
    } else {
      this.#members.delete(guestId);
    }
  }

  #buyInRange(): { min: number; max: number } {
    const { bigBlind, ante, buyIn } = this.#settings;
    return { min: bigBlind + ante, max: Math.min(buyIn * maxBuyInMultiple, maxChipAmount) };
  }

  #requestBuyIn(member: Member, amount: number): void {
    this.#requireSeat(member);
    if (member.stack > 0) throw new RoomError('You already have chips at the table.', 409);
    if (member.buyInRequest !== null) throw new RoomError('Your buy-in is already pending.', 409);
    const { min, max } = this.#buyInRange();
    if (amount < min) throw new RoomError('The buy-in must cover the big blind and ante.');
    if (amount > max) throw new RoomError(`The buy-in cannot exceed ${maxBuyInMultiple} times the default.`);
    if (member === this.#host) this.#fund(member, amount);
    else member.buyInRequest = amount;
  }

  #resolveBuyIn(playerId: string, approved: boolean): void {
    const member = this.#members.get(playerId);
    if (!member || member.buyInRequest === null) throw new RoomError('That buy-in is no longer pending.', 409);
    if (approved) {
      // Safe during a hand: only a seat without chips can ask, so its owner was not dealt in.
      this.#fund(member, member.buyInRequest);
    } else {
      member.buyInRequest = null;
    }
  }

  #fund(member: Member, buyIn: number): void {
    const rebuy = this.#ledger.some((entry) => entry.playerId === member.id && entry.type !== 'cash-out');
    this.#record(member, this.#host, rebuy ? 'rebuy' : 'buy-in', buyIn);
    member.stack = buyIn;
    member.entry = this.#hand ? 'waiting' : 'ready';
    member.buyInRequest = null;
  }

  #record(member: Member, actor: Member, type: LedgerEntry['type'], amount: number): void {
    this.#ledger.push({
      id: randomUUID(), playerId: member.id, actorId: actor.id, type, amount,
      timestamp: new Date().toISOString(),
    });
  }

  #setSitOut(member: Member, sitOut: boolean): void {
    this.#requireSeat(member);
    if (member.stack === 0) throw new RoomError('Buy in before changing your play status.', 409);
    if (sitOut) member.entry = 'out';
    else if (member.entry === 'out') member.entry = this.#hand ? 'waiting' : 'ready';
  }

  #cashOut(member: Member, actor = member): void {
    if (member.stack > 0) this.#record(member, actor, 'cash-out', member.stack);
    if (this.#bounty.claimant === member.id) this.#bounty.claimant = null;
    member.stack = 0;
    member.seat = null;
    member.entry = 'out';
    member.buyInRequest = null;
    member.leaving = false;
  }

  #planDeal(): DealPlan | null {
    if (this.#activeHand() || this.#paused || this.#ended) return null;
    const available = this.#seats().filter((member) => member.stack > 0 && member.entry !== 'out' && !member.leaving);
    if (available.length < 2) return null;

    const previous = this.#hand;
    const ready = available.filter((member) => member.entry === 'ready');
    if (!previous || ready.length === 0) {
      return { players: available, positions: firstPositions(available, available[0]!.seat) };
    }

    const next = clockwise(available, previous.positions.bigBlind);
    const bigBlindSeat = next[0]!;
    if (ready.length === 1 && bigBlindSeat === ready[0]) {
      // Let a waiting player post the big blind when the alternative is a stopped table.
      const entrant = next.find((member) => member.entry === 'waiting')!;
      return {
        players: [ready[0]!, entrant],
        positions: { button: ready[0]!.seat, smallBlind: ready[0]!.seat, bigBlind: entrant.seat },
      };
    }

    const players = bigBlindSeat.entry === 'waiting' ? [...ready, bigBlindSeat] : ready;
    return { players, positions: nextPositions(players, previous.positions.bigBlind) };
  }

  #deal(now: number): void {
    if (this.#paused) throw new RoomError('Resume the table before dealing.', 409);
    const plan = this.#planDeal();
    if (!plan) {
      if (this.#activeHand()) throw new RoomError('The current hand is still in progress.', 409);
      throw new RoomError('At least two players need chips and must be ready to play.', 409);
    }
    const { players, positions } = plan;
    const { smallBlind, bigBlind, ante, turnSeconds, sevenDeuceBounty, maxRuns } = this.#settings;
    const hand = createHand({
      id: randomUUID(), players: players.map(({ id, seat, stack }) => ({ id, seat, stack })),
      smallBlind, bigBlind, ante, deck: createShuffledDeck(), button: positions.button, positions, runLimit: maxRuns,
    });
    for (const player of players) this.#members.get(player.id)!.entry = 'ready';
    this.#hand = hand;
    this.#handNumber++;
    this.#bounty = { amount: sevenDeuceBounty, claimant: null, result: null };
    this.#history.activeActions = [];
    this.#history.fullActionLog = true;
    this.#lastTimeout = null;
    this.#handTurnSeconds = turnSeconds;
    if (hand.street === 'complete') this.#settle(hand, now);
    this.#startTurn(now);
  }

  #act(current: HandState, playerId: string, action: Action, now: number, timedOut = false): void {
    let hand: HandState;
    try {
      hand = applyAction(current, playerId, action);
    } catch (error) {
      throw new RoomError(error instanceof Error ? error.message : 'Invalid action.');
    }
    this.#history.activeActions.push(recordAction(current, playerId, action, timedOut));
    this.#advance(hand, now);
  }

  #chooseRuns(current: HandState, playerId: string, count: number, now: number): void {
    let hand: HandState;
    try {
      hand = chooseRuns(current, playerId, count);
    } catch (error) {
      throw new RoomError(error instanceof Error ? error.message : 'Invalid choice.');
    }
    // Players who are still choosing keep the time they had.
    if (choosingRuns(hand)) this.#hand = hand;
    else this.#advance(hand, now);
  }

  #advance(hand: HandState, now: number): void {
    this.#hand = hand;
    if (hand.street === 'complete') this.#settle(hand, now);
    this.#startTurn(now);
  }

  #startTurn(now: number): void {
    const hand = this.#activeHand();
    if (hand && choosingRuns(hand)) this.#deadline = now + runChoiceMs;
    else this.#deadline = hand && this.#handTurnSeconds > 0 ? now + this.#handTurnSeconds * 1000 : null;
  }

  /** Each entry is a board's 7-2 winners. A hand dealt once has one board. */
  #bountyFor(boards: string[][]): BountyResult {
    // Chips bought after the hand are not at risk, and a player who has cashed out has none left to pay.
    const players = this.#hand!.players.map(({ id, stack }) => ({ id, stack: Math.min(stack, this.#members.get(id)!.stack) }));
    return boards.length === 1 ? settleBounty(this.#bounty.amount, boards[0]!, players) : settleBoardBounties(this.#bounty.amount, boards, players);
  }

  #payBounty(boards: string[][]): void {
    const result = this.#bountyFor(boards);
    this.#bounty.result = result;
    this.#bounty.claimant = null;
    const record = this.#history.completed.at(-1)!;
    record.bounty = result;
    for (const player of record.players) {
      const change = (result.collected[player.id] ?? 0) - (result.paid[player.id] ?? 0);
      this.#members.get(player.id)!.stack += change;
      player.stack += change;
    }
  }

  #settle(hand: HandState, now: number): void {
    this.#history.completed.push(completedHand(hand, this.#handNumber, new Date(now).toISOString(), this.#history, (id) => this.#nickname(id)));
    if (this.#history.completed.length > historyLimit) this.#history.completed.shift();
    this.#history.activeActions = [];
    for (const player of hand.players) this.#members.get(player.id)!.stack = player.stack;
    const boards = this.#bounty.amount > 0 ? sevenDeuceBoards(hand) : [];
    if (hand.showdown && boards.some((winners) => winners.length > 0)) this.#payBounty(boards);
    else this.#bounty.claimant = hand.showdown ? null : boards[0]?.[0] ?? null;
    // Queued cash-outs come last so a player who is leaving still pays or collects.
    for (const member of this.#members.values()) {
      if (member.leaving) this.#cashOut(member);
    }
  }
}
