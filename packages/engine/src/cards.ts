export const RANKS = '23456789TJQKA';
export const SUITS = 'cdhs';
export type Card = `${string}${string}`;

export function assertCards(cards: readonly Card[]): void {
  if (new Set(cards).size !== cards.length || cards.some((card) => !/^[2-9TJQKA][cdhs]$/.test(card))) {
    throw new Error('Cards must be valid and unique');
  }
}

export function createDeck(): Card[] {
  return [...SUITS].flatMap((suit) => [...RANKS].map((rank) => `${rank}${suit}` as Card));
}

export function shuffleDeck(cards: readonly Card[], randomBelow: (exclusiveMax: number) => number): Card[] {
  assertCards(cards);
  const result = [...cards];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    if (!Number.isInteger(j) || j < 0 || j > i) throw new Error('Invalid random index');
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

export interface HandRank {
  category: number;
  name: string;
  kickers: number[];
}

export function compareRanks(a: HandRank, b: HandRank): number {
  if (a.category !== b.category) return a.category - b.category;
  for (let i = 0; i < a.kickers.length; i++) {
    const difference = a.kickers[i]! - b.kickers[i]!;
    if (difference) return difference;
  }
  return 0;
}

function rankFive(cards: readonly Card[]): HandRank {
  const values = cards.map((card) => RANKS.indexOf(card[0]!) + 2).sort((a, b) => b - a);
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const groups = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const unique = [...counts.keys()].sort((a, b) => b - a);
  const flush = cards.every((card) => card[1] === cards[0]![1]);
  const straight = unique.length === 5
    ? unique[0]! - unique[4]! === 4 ? unique[0]! : unique.join(',') === '14,5,4,3,2' ? 5 : 0
    : 0;
  const rank = (category: number, name: string, kickers: number[]): HandRank => ({ category, name, kickers });
  if (straight && flush) return rank(8, 'Straight flush', [straight]);
  if (groups[0]![1] === 4) return rank(7, 'Four of a kind', groups.map(([value]) => value));
  if (groups[0]![1] === 3 && groups[1]![1] === 2) return rank(6, 'Full house', groups.map(([value]) => value));
  if (flush) return rank(5, 'Flush', values);
  if (straight) return rank(4, 'Straight', [straight]);
  if (groups[0]![1] === 3) return rank(3, 'Three of a kind', groups.map(([value]) => value));
  if (groups[0]![1] === 2 && groups[1]![1] === 2) return rank(2, 'Two pair', groups.map(([value]) => value));
  if (groups[0]![1] === 2) return rank(1, 'Pair', groups.map(([value]) => value));
  return rank(0, 'High card', values);
}

export function evaluateHand(cards: readonly Card[]): HandRank {
  if (cards.length < 5 || cards.length > 7) throw new Error('Evaluate five to seven cards');
  assertCards(cards);
  let best: HandRank | undefined;
  for (let a = 0; a < cards.length - 4; a++)
    for (let b = a + 1; b < cards.length - 3; b++)
      for (let c = b + 1; c < cards.length - 2; c++)
        for (let d = c + 1; d < cards.length - 1; d++)
          for (let e = d + 1; e < cards.length; e++) {
            const candidate = rankFive([cards[a]!, cards[b]!, cards[c]!, cards[d]!, cards[e]!]);
            if (!best || compareRanks(candidate, best) > 0) best = candidate;
          }
  return best!;
}
