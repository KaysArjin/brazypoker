import { randomInt } from 'node:crypto';
import { createDeck, shuffleDeck, type Card } from '@brazypoker/engine';

export function createShuffledDeck(): Card[] {
  return shuffleDeck(createDeck(), randomInt);
}
