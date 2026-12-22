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
 * For each board, the players who won its share of the main pot with a seven and a deuce, suited or not.
 * A share split with any other hand is not a win, so that board has nobody.
 */
export function sevenDeuceBoards(state: HandState): string[][] {
  if (state.street !== 'complete') return [];
  const boards = state.runs.length > 0 ? state.runs.map((run) => run.pots) : [state.pots];
  return boards.map((pots) => {
    const winners = pots[0]?.winners ?? [];
    return winners.every((id) => holdsSevenDeuce(state.players.find((player) => player.id === id)!.cards)) ? [...winners] : [];
  });
}

/** Players who won the main pot, or a board's share of it, with 7-2. */
export function sevenDeuceWinners(state: HandState): string[] {
  return [...new Set(sevenDeuceBoards(state).flat())];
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

/**
 * The bounty is shared between the boards, odd chips to the first, and each board won with 7-2 pays its part.
 * Payments come from what each player has left after the boards before it.
 */
export function settleBoardBounties(amount: number, boards: readonly (readonly string[])[], players: readonly { id: string; stack: number }[]): BountyResult {
  const stacks = new Map(players.map(({ id, stack }) => [id, stack]));
  const winners = new Set<string>();
  const paid: Record<string, number> = {};
  const collected: Record<string, number> = {};
  boards.forEach((boardWinners, board) => {
    if (boardWinners.length === 0) return;
    const share = Math.floor(amount / boards.length) + (board < amount % boards.length ? 1 : 0);
    const result = settleBounty(share, boardWinners, [...stacks].map(([id, stack]) => ({ id, stack })));
    for (const id of boardWinners) winners.add(id);
    for (const [id, chips] of Object.entries(result.paid)) {
      paid[id] = (paid[id] ?? 0) + chips;
      stacks.set(id, stacks.get(id)! - chips);
    }
    for (const [id, chips] of Object.entries(result.collected)) {
      collected[id] = (collected[id] ?? 0) + chips;
      stacks.set(id, stacks.get(id)! + chips);
    }
  });
  return { winners: [...winners], paid, collected };
}
