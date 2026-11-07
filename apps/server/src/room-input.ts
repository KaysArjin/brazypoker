import type { Action } from '@brazypoker/engine';
import type { RoomCommand } from '@brazypoker/protocol';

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

export function commandFrom(input: unknown): RoomCommand {
  const { type, requestId, expectedVersion, guestId, playerId, handId, action, sitOut } = fields(input);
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
    case 'take-seat':
    case 'request-buy-in':
    case 'cash-out':
    case 'deal':
      return { ...metadata, type };
    case 'act':
      return { ...metadata, type, handId: identifier(handId), action: actionFrom(action) };
    default:
      throw new RoomError('Unknown table command.');
  }
}
