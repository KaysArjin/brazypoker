import { useEffect, useState } from 'react';
import type { Hand } from './table';

const flipMs = 480;
const flopGapMs = 120;
const streetGapMs = 700;
const showdownMs = 550;

export interface Reveal {
  /** Delay for each community card that is new in this update. Cards already on the board have none. */
  board: (number | undefined)[];
  ownCards: boolean;
  showdown: boolean;
  /** True while the last cards are still turning over, so the result is not shown before them. */
  hidingResult: boolean;
}

interface Seen { handId: string; cards: number; showdown: boolean }
interface Step extends Seen { board: (number | undefined)[]; ownCards: boolean; newShowdown: boolean; duration: number }

function nextStep(previous: Seen | null, hand: Hand | null, shown: boolean): Step {
  const seen = { handId: hand?.id ?? '', cards: hand?.board.length ?? 0, showdown: shown };
  // The first view after opening or refreshing the page shows the table as it stands.
  if (!previous || !hand) return { ...seen, board: [], ownCards: false, newShowdown: false, duration: 0 };

  const sameHand = previous.handId === hand.id;
  const newShowdown = shown && !(sameHand && previous.showdown);
  const from = sameHand ? previous.cards : 0;
  const board: (number | undefined)[] = [];
  // In an all-in, players show their cards before the rest of the board is dealt.
  let delay = newShowdown ? showdownMs : 0;
  // A hand shown after everyone folded turns over without hiding the result already on the table.
  let duration = newShowdown && hand.showdown ? flipMs : 0;
  for (let index = from; index < hand.board.length; index++) {
    if (index > from) delay += index >= 3 ? streetGapMs : flopGapMs;
    board[index] = delay;
    duration = delay + flipMs;
  }
  return { ...seen, board, ownCards: !sameHand, newShowdown, duration };
}

/** Works out which cards are newly visible. `hand` is undefined until the room has loaded. */
export function useReveal(hand: Hand | null | undefined, bountyShown: boolean): Reveal {
  const shown = (hand?.showdown ?? false) || bountyShown;
  const [step, setStep] = useState<Step | null>(null);
  const [finished, setFinished] = useState<Step | null>(null);
  let current = step;
  if (hand !== undefined && (!step || step.handId !== (hand?.id ?? '')
    || step.cards !== (hand?.board.length ?? 0) || step.showdown !== shown)) {
    current = nextStep(step, hand, shown);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) current.duration = 0;
    setStep(current);
  }

  useEffect(() => {
    if (!step?.duration) return;
    const timer = window.setTimeout(() => setFinished(step), step.duration);
    return () => window.clearTimeout(timer);
  }, [step]);

  return {
    board: current?.board ?? [],
    ownCards: current?.ownCards ?? false,
    showdown: current?.newShowdown ?? false,
    hidingResult: hand?.street === 'complete' && !!current?.duration && finished !== current,
  };
}
