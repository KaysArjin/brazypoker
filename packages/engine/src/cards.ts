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

const rankWords = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'];
const word = (value: number) => rankWords[value - 2]!;
const plural = (value: number) => (value === 6 ? 'sixes' : `${word(value)}s`);
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);

/** A plain description of a ranked hand, such as "Two pair, kings and sevens". */
export function describeRank({ category, kickers }: HandRank): string {
  const [first = 2, second = 2] = kickers;
  switch (category) {
    case 8: return first === 14 ? 'Royal flush' : `Straight flush, ${word(first)} high`;
    case 7: return `Four of a kind, ${plural(first)}`;
    case 6: return `Full house, ${plural(first)} full of ${plural(second)}`;
    case 5: return `Flush, ${word(first)} high`;
    case 4: return `Straight, ${word(first)} high`;
    case 3: return `Three of a kind, ${plural(first)}`;
    case 2: return `Two pair, ${plural(first)} and ${plural(second)}`;
    case 1: return `Pair of ${plural(first)}`;
    default: return capital(`${word(first)} high`);
  }
}

/** The best hand in one to seven cards. With fewer than five, only pairs, sets and quads count. */
function rankAny(cards: readonly Card[]): HandRank {
  if (cards.length >= 5) return evaluateHand(cards);
  if (cards.length < 1) throw new Error('Describe at least one card');
  assertCards(cards);
  const counts = new Map<number, number>();
  for (const card of cards) {
    const value = RANKS.indexOf(card[0]!) + 2;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const groups = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const [, size] = groups[0]!;
  const pairs = groups.filter(([, count]) => count === 2).length;
  const category = size === 4 ? 7 : size === 3 ? 3 : pairs === 2 ? 2 : pairs === 1 ? 1 : 0;
  return { category, name: '', kickers: groups.map(([value]) => value) };
}

/** Describes the best hand in one to seven cards, such as "Two pair, kings and sevens". */
export function describeHand(cards: readonly Card[]): string {
  return describeRank(rankAny(cards));
}

/** A short name for places with room for only a few words, such as "Full house", "Three kings" or "Pair of sevens". */
export function shortHand(cards: readonly Card[]): string {
  const rank = rankAny(cards);
  const first = rank.kickers[0] ?? 2;
  switch (rank.category) {
    case 8: return first === 14 ? 'Royal flush' : 'Straight flush';
    case 7: return `Four ${plural(first)}`;
    case 6: return 'Full house';
    case 5: return 'Flush';
    case 4: return 'Straight';
    case 3: return `Three ${plural(first)}`;
    case 2: return 'Two pair';
    case 1: return `Pair of ${plural(first)}`;
    default: return capital(`${word(first)} high`);
  }
}

/** The short name as it reads after "with", such as "a full house", "three kings" or "a pair of sevens". */
export function withHand(cards: readonly Card[]): string {
  const name = shortHand(cards);
  const text = name[0]!.toLowerCase() + name.slice(1);
  return /^(pair|flush|straight|full house|royal)/.test(text) ? `a ${text}` : text;
}
