import type { Action } from '@brazypoker/engine';
import type { RoomCommand, TableSettings } from '@brazypoker/protocol';

export class RoomError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function fields(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RoomError('Expected an object.');
  }
  return value as Record<string, unknown>;
}

export function nicknameFrom(input: unknown): string {
  const { nickname } = fields(input);
  if (typeof nickname !== 'string') throw new RoomError('Enter a nickname.');
  const name = nickname.trim().normalize('NFC');
  if (name.length < 1 || name.length > 24 || /[\p{Cc}\p{Cf}]/u.test(name)) {
    throw new RoomError('Enter a nickname between 1 and 24 characters.');
  }
  return name;
}

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(value)) {
    throw new RoomError('Invalid identifier.');
  }
  return value;
}

function actionFrom(value: unknown): Action {
  const { type, to } = fields(value);
  switch (type) {
    case 'fold':
    case 'call':
    case 'check':
    case 'all-in':
      return { type };
    case 'raise':
      if (typeof to === 'number' && Number.isSafeInteger(to) && to > 0) return { type, to };
      break;
  }
  throw new RoomError('Invalid poker action.');
}

export const maxChipAmount = 1_000_000_000;

function chipAmount(value: unknown, label: string, minimum = 1): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maxChipAmount) {
    throw new RoomError(`${label} is out of range.`);
  }
  return value;
}

function settingsFrom(input: unknown): TableSettings {
  const settings = fields(input);
  const smallBlind = chipAmount(settings.smallBlind, 'Small blind');
  const bigBlind = chipAmount(settings.bigBlind, 'Big blind');
  const ante = chipAmount(settings.ante, 'Ante', 0);
  const buyIn = chipAmount(settings.buyIn, 'Buy-in');
  const { precision, turnSeconds } = settings;
  if (precision !== 0 && precision !== 2) throw new RoomError('Choose a supported denomination.');
  if (typeof turnSeconds !== 'number' || !Number.isInteger(turnSeconds)
    || (turnSeconds !== 0 && (turnSeconds < 5 || turnSeconds > 180))) {
    throw new RoomError('Turn time must be off or between 5 and 180 seconds.');
  }
  // A page loaded before these settings existed omits them.
  const sevenDeuceBounty = settings.sevenDeuceBounty === undefined ? 0 : chipAmount(settings.sevenDeuceBounty, '7-2 bounty', 0);
  const { autoDeal = true } = settings;
  if (typeof autoDeal !== 'boolean') throw new RoomError('Invalid dealing preference.');
  const { maxRuns = 1 } = settings;
  if (maxRuns !== 1 && maxRuns !== 2 && maxRuns !== 3) throw new RoomError('Boards can be dealt once, twice or three times.');
  if (smallBlind > bigBlind) throw new RoomError('The small blind cannot exceed the big blind.');
  if (buyIn < bigBlind + ante) throw new RoomError('The buy-in must cover the big blind and ante.');
  return { smallBlind, bigBlind, ante, buyIn, precision, turnSeconds, sevenDeuceBounty, autoDeal, maxRuns };
}

export function commandFrom(input: unknown): RoomCommand {
  const { type, requestId, expectedVersion, guestId, playerId, handId, action, sitOut, settings, amount, count } = fields(input);
  if (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
    throw new RoomError('Invalid table version.');
  }
  const metadata = { requestId: identifier(requestId), expectedVersion };
  switch (type) {
    case 'approve':
    case 'decline':
      return { ...metadata, type, guestId: identifier(guestId) };
    case 'approve-buy-in':
    case 'decline-buy-in':
      return { ...metadata, type, playerId: identifier(playerId) };
    case 'sit-out':
      if (typeof sitOut !== 'boolean') throw new RoomError('Invalid sit-out preference.');
      return { ...metadata, type, sitOut };
    case 'update-settings':
      return { ...metadata, type, settings: settingsFrom(settings) };
    case 'request-buy-in':
      return amount === undefined ? { ...metadata, type } : { ...metadata, type, amount: chipAmount(amount, 'Buy-in') };
    case 'take-seat':
    case 'cash-out':
    case 'claim-bounty':
    case 'pause':
    case 'resume':
    case 'end-session':
    case 'deal':
      return { ...metadata, type };
    case 'act':
      return { ...metadata, type, handId: identifier(handId), action: actionFrom(action) };
    case 'choose-runs':
      if (count !== 1 && count !== 2 && count !== 3) throw new RoomError('Choose once, twice or three times.');
      return { ...metadata, type, handId: identifier(handId), count };
    default:
      throw new RoomError('Unknown table command.');
  }
}
