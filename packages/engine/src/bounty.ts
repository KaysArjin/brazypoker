import type { Card } from './cards.js';
import type { HandState } from './hand.js';

export interface BountyResult {
  winners: string[];
  paid: Record<string, number>;
  collected: Record<string, number>;
}

function holdsSevenDeuce(cards: readonly Card[]): boolean {
  return cards.length === 2 && cards.some((card) => card[0] === '7') && cards.some((card) => card[0] === '2');
}

/**
 * Players who won the main pot with a seven and a deuce, suited or not.
 * A pot split with any other hand is not a win, so nobody qualifies.
 */
export function sevenDeuceWinners(state: HandState): string[] {
  if (state.street !== 'complete') return [];
  const winners = state.pots[0]?.winners ?? [];
  const qualified = winners.every((id) => holdsSevenDeuce(state.players.find((player) => player.id === id)!.cards));
  return qualified ? [...winners] : [];
}

/** Each other player pays the bounty, or whatever they have left. Winners who tie share it, with odd chips in winner order. */
export function settleBounty(amount: number, winners: readonly string[], players: readonly { id: string; stack: number }[]): BountyResult {
  const paid: Record<string, number> = {};
  const collected: Record<string, number> = {};
  let total = 0;
  for (const { id, stack } of players) {
    const payment = winners.includes(id) ? 0 : Math.min(amount, stack);
    if (payment > 0) paid[id] = payment;
    total += payment;
  }
  winners.forEach((id, index) => {
    const share = Math.floor(total / winners.length) + (index < total % winners.length ? 1 : 0);
    if (share > 0) collected[id] = share;
  });
  return { winners: [...winners], paid, collected };
}
