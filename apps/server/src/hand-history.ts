import { legalActions, type Action, type HandState } from '@brazypoker/engine';
import type { HistoryAction, HistoryHand } from '@brazypoker/protocol';

export const historyLimit = 50;
export const historyPageSize = 10;

export interface SavedHistory {
  completed: HistoryHand[];
  activeActions: HistoryAction[];
  fullActionLog: boolean;
}

export function recordAction(hand: HandState, playerId: string, action: Action, timedOut: boolean): HistoryAction {
  if (hand.street === 'complete') throw new Error('Cannot record an action for a completed hand.');
  const entry: HistoryAction = { playerId, street: hand.street, type: action.type, amount: null, timedOut };
  if (action.type === 'raise') {
    entry.type = hand.currentBet === 0 ? 'bet' : 'raise';
    entry.amount = action.to;
  } else if (action.type === 'call') {
    entry.amount = legalActions(hand, playerId).call;
  } else if (action.type === 'all-in') {
    const player = hand.players.find((candidate) => candidate.id === playerId)!;
    entry.amount = player.streetBet + player.stack;
  }
  return entry;
}

export function completedHand(
  hand: HandState, number: number, completedAt: string | null, history: SavedHistory, nickname: (id: string) => string,
): HistoryHand {
  return {
    id: hand.id, number, completedAt, smallBlind: hand.smallBlind, bigBlind: hand.bigBlind, ante: hand.ante,
    board: [...hand.board], showdown: hand.showdown,
    players: hand.players.map((player) => ({
      id: player.id, nickname: nickname(player.id), folded: player.folded, cards: [...player.cards], stack: player.stack,
    })),
    actions: [...history.activeActions], fullActionLog: history.fullActionLog,
    pots: structuredClone(hand.pots), payouts: { ...hand.payouts }, refunds: { ...hand.refunds },
    ...(hand.runs.length > 0 && { runs: structuredClone(hand.runs) }),
  };
}

export function historyForViewer(hand: HistoryHand, viewerId: string): HistoryHand {
  return {
    ...hand,
    players: hand.players.map((player) => ({
      ...player,
      cards: player.id === viewerId || (hand.showdown && !player.folded) || hand.bounty?.winners.includes(player.id) ? player.cards : [],
    })),
  };
}
