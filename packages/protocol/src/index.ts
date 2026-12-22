import type { Action, BountyResult, Card, Pot, Run, Street, playerView } from '@brazypoker/engine';

export interface Player {
  id: string;
  nickname: string;
  seat: number;
  stack: number;
  status: 'ready' | 'waiting-for-blind' | 'sitting-out' | 'needs-chips' | 'leaving';
  buyInRequested: boolean;
}

interface Request { id: string; nickname: string }

export interface TableSettings {
  smallBlind: number;
  bigBlind: number;
  ante: number;
  buyIn: number;
  precision: 0 | 2;
  turnSeconds: number;
  /** Chips each player pays when someone wins with 7-2. Zero turns the bounty off. */
  sevenDeuceBounty: number;
  /** Deal the next hand after a short pause. The host always deals the first one. */
  autoDeal: boolean;
  /** Most boards players may agree to deal after an all-in. One turns the choice off. */
  maxRuns: 1 | 2 | 3;
}

export interface LedgerEntry {
  id: string;
  playerId: string;
  actorId: string;
  type: 'buy-in' | 'rebuy' | 'cash-out';
  amount: number;
  timestamp: string;
}

export interface LedgerBalance {
  playerId: string;
  nickname: string;
  boughtIn: number;
  cashedOut: number;
  stack: number;
  committed: number;
  profitLoss: number | null;
}

export interface HistoryAction {
  playerId: string;
  street: Exclude<Street, 'complete'>;
  type: 'check' | 'fold' | 'call' | 'bet' | 'raise' | 'all-in';
  amount: number | null;
  timedOut: boolean;
}

export interface HistoryHand {
  id: string;
  number: number;
  completedAt: string | null;
  smallBlind: number;
  bigBlind: number;
  ante: number;
  board: Card[];
  showdown: boolean;
  players: { id: string; nickname: string; folded: boolean; cards: Card[]; stack: number }[];
  actions: HistoryAction[];
  fullActionLog: boolean;
  pots: Pot[];
  payouts: Record<string, number>;
  refunds: Record<string, number>;
  bounty?: BountyResult;
  /** Every board, when the hand was run more than once. */
  runs?: Run[];
}

export type HistoryResult = { ok: true; hands: HistoryHand[]; nextBefore: number | null } | { ok: false; error: string };

export type RabbitResult = { ok: true; cards: Card[] } | { ok: false; error: string };

export type RoomView =
  | { status: 'pending' }
  | { status: 'closed' }
  | {
      status: 'admitted';
      version: number;
      viewerId: string;
      isHost: boolean;
      players: Player[];
      joinRequests: Request[];
      buyInRequests: (Request & { amount: number })[];
      ledger: { balances: LedgerBalance[]; entries: LedgerEntry[] };
      seatLimit: number;
      canDeal: boolean;
      /** Time until the next hand is dealt automatically, or null when nothing is scheduled. */
      nextDealMs: number | null;
      canTakeSeat: boolean;
      settings: TableSettings;
      buyInRange: { min: number; max: number };
      denominationLocked: boolean;
      ended: boolean;
      clock: { turnSeconds: number; deadline: number | null; paused: boolean; recovered: boolean; remainingMs: number | null };
      /** `claim` is what the viewer would collect by showing a 7-2 that won without a showdown. Only that player sees it. */
      bounty: { amount: number; claim: number | null; result: BountyResult | null };
      lastTimeout: { playerId: string; action: 'check' | 'fold' } | null;
      handNumber: number;
      history: { latest: number | null; count: number; earlierUnavailable: boolean };
      hand: ReturnType<typeof playerView> | null;
    };

export type RoomOperation =
  | { type: 'approve' | 'decline'; guestId: string }
  | { type: 'approve-buy-in' | 'decline-buy-in'; playerId: string }
  | { type: 'take-seat' | 'cash-out' | 'claim-bounty' }
  /** Omitting the amount requests the table's default buy-in. */
  | { type: 'request-buy-in'; amount?: number }
  | { type: 'sit-out'; sitOut: boolean }
  | { type: 'update-settings'; settings: TableSettings }
  | { type: 'pause' | 'resume' | 'end-session' }
  | { type: 'deal' }
  | { type: 'act'; handId: string; action: Action }
  | { type: 'choose-runs'; handId: string; count: number };

export type RoomCommand = RoomOperation & { requestId: string; expectedVersion: number };
export type CommandResult = { ok: true } | { ok: false; error: string };

export interface ClientEvents {
  'room:command': (command: RoomCommand, acknowledge: (result: CommandResult) => void) => void;
  /** Answers only the asking player and changes nothing at the table. */
  'room:rabbit-hunt': (handId: string, acknowledge: (result: RabbitResult) => void) => void;
  'room:history': (before: number | null, acknowledge: (result: HistoryResult) => void) => void;
}

export interface ServerEvents {
  'server:ready': (message: { protocolVersion: number }) => void;
  'room:state': (view: RoomView) => void;
  'room:declined': () => void;
}
