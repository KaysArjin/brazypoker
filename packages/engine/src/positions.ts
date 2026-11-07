export interface SeatedPlayer { id: string; seat: number; stack: number }
export interface Positions { button: number; smallBlind: number | null; bigBlind: number }

function validateSeats(players: readonly SeatedPlayer[]): void {
  if (players.length < 2 || players.length > 9 || new Set(players.map((p) => p.seat)).size !== players.length
    || players.some((p) => !Number.isInteger(p.seat) || p.seat < 0 || p.seat > 8)) throw new Error('Invalid participating seats');
}

export function clockwise<T extends { seat: number }>(players: readonly T[], after: number): T[] {
  return [...players].sort((a, b) => ((a.seat - after + 9) % 9 || 9) - ((b.seat - after + 9) % 9 || 9));
}

export function firstPositions(players: readonly SeatedPlayer[], button: number): Positions {
  validateSeats(players);
  if (!players.some((player) => player.seat === button)) throw new Error('First button must occupy a participating seat');
  const order = clockwise(players, button);
  return { button, smallBlind: players.length === 2 ? button : order[0]!.seat, bigBlind: order[players.length === 2 ? 0 : 1]!.seat };
}

export function nextPositions(players: readonly SeatedPlayer[], previousBigBlind: number): Positions {
  validateSeats(players);
  if (!Number.isInteger(previousBigBlind) || previousBigBlind < 0 || previousBigBlind > 8) throw new Error('Invalid previous big blind');
  const nextBigBlind = clockwise(players, previousBigBlind)[0]!.seat;
  if (players.length === 2) {
    const button = players.find((player) => player.seat !== nextBigBlind)!.seat;
    return { button, smallBlind: button, bigBlind: nextBigBlind };
  }
  const smallBlind = players.some((player) => player.seat === previousBigBlind) ? previousBigBlind : null;
  const before = [...players].filter((player) => player.seat !== previousBigBlind);
  const button = clockwise(before, previousBigBlind).at(-1)!.seat;
  return { button, smallBlind, bigBlind: nextBigBlind };
}
