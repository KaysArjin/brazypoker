import { useEffect, useState } from 'react';
import type { Hand } from './table';

const flipMs = 480;
const flopGapMs = 120;
const streetGapMs = 700;
const showdownMs = 550;
const nextBoardMs = 900;

export interface Reveal {
  /** Delay for each community card that is new in this update. Cards already on the board have none. */
  board: (number | undefined)[];
  /** The same for each board after the first, by position on that board. */
  runs: (number | undefined)[][];
  ownCards: boolean;
  showdown: boolean;
  /** True while the last cards are still turning over, so the result is not shown before them. */
  hidingResult: boolean;
  /** True while any newly dealt card is still turning over. */
  revealing: boolean;
}

interface Seen { handId: string; cards: number; showdown: boolean }
interface Step extends Seen { board: (number | undefined)[]; runs: (number | undefined)[][]; ownCards: boolean; newShowdown: boolean; duration: number }

/** Boards after the first, and how many cards they share with it. */
export function extraBoards(hand: Hand | null): { shared: number; boards: string[][] } {
  const boards = hand?.runout?.runs.slice(1).map((run) => run.board) ?? [];
  let shared = 0;
  while (boards[0] && shared < 5 && boards[0][shared] === hand!.board[shared]) shared++;
  return { shared, boards };
}

function visibleCards(hand: Hand | null): number {
  const { shared, boards } = extraBoards(hand);
  return (hand?.board.length ?? 0) + boards.length * (5 - shared);
}

function nextStep(previous: Seen | null, hand: Hand | null, shown: boolean): Step {
  const seen = { handId: hand?.id ?? '', cards: visibleCards(hand), showdown: shown };
  // The first view after opening or refreshing the page shows the table as it stands.
  if (!previous || !hand) return { ...seen, board: [], runs: [], ownCards: false, newShowdown: false, duration: 0 };

  const sameHand = previous.handId === hand.id;
  const newShowdown = shown && !(sameHand && previous.showdown);
  // Cards in dealing order: the first board, then each later board from where they part.
  const { shared, boards } = extraBoards(hand);
  const order: [number, number][] = hand.board.map((_, index) => [0, index]);
  boards.forEach((_, run) => { for (let index = shared; index < 5; index++) order.push([run + 1, index]); });
  const delays: (number | undefined)[][] = [[], ...boards.map(() => [])];
  // In an all-in, players show their cards before the rest of the board is dealt.
  let delay = newShowdown ? showdownMs : 0;
  // A hand shown after everyone folded turns over without hiding the result already on the table.
  let duration = newShowdown && hand.showdown ? flipMs : 0;
  let first = true;
  for (const [run, index] of order.slice(sameHand ? previous.cards : 0)) {
    if (!first) delay += run > 0 && index === shared ? nextBoardMs : index >= 3 ? streetGapMs : flopGapMs;
    first = false;
    delays[run]![index] = delay;
    duration = delay + flipMs;
  }
  return { ...seen, board: delays[0]!, runs: delays.slice(1), ownCards: !sameHand, newShowdown, duration };
}

/** Works out which cards are newly visible. `hand` is undefined until the room has loaded. */
export function useReveal(hand: Hand | null | undefined, bountyShown: boolean): Reveal {
  // Cards in an all-in turn over while the players choose how many boards to deal.
  const shown = (hand?.showdown ?? false) || hand?.runout != null || bountyShown;
  const [step, setStep] = useState<Step | null>(null);
  const [finished, setFinished] = useState<Step | null>(null);
  let current = step;
  if (hand !== undefined && (!step || step.handId !== (hand?.id ?? '')
    || step.cards !== visibleCards(hand ?? null) || step.showdown !== shown)) {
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
    runs: current?.runs ?? [],
    ownCards: current?.ownCards ?? false,
    showdown: current?.newShowdown ?? false,
    hidingResult: hand?.street === 'complete' && !!current?.duration && finished !== current,
    revealing: !!current?.duration && finished !== current,
  };
}
