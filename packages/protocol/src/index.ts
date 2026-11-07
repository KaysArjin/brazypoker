import type { Action, playerView } from '@brazypoker/engine';

interface Player {
  id: string;
  nickname: string;
  seat: number;
  stack: number;
}

export type RoomView =
  | { status: 'pending' }
  | {
      status: 'seated';
      version: number;
      viewerId: string;
      isHost: boolean;
      players: Player[];
      request: { id: string; nickname: string } | null;
      smallBlind: number;
      bigBlind: number;
      startingStack: number;
      handNumber: number;
      hand: ReturnType<typeof playerView> | null;
    };

export type RoomOperation =
  | { type: 'approve' | 'decline'; guestId: string }
  | { type: 'deal' }
  | { type: 'act'; handId: string; action: Action };

export type RoomCommand = RoomOperation & { requestId: string; expectedVersion: number };
export type CommandResult = { ok: true } | { ok: false; error: string };

export interface ClientEvents {
  'room:command': (command: RoomCommand, acknowledge: (result: CommandResult) => void) => void;
}

export interface ServerEvents {
  'server:ready': (message: { protocolVersion: number }) => void;
  'room:state': (view: RoomView) => void;
  'room:declined': () => void;
}
