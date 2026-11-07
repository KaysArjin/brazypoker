import { randomBytes, randomUUID } from 'node:crypto';
import { applyAction, createHand, nextPositions, playerView, type HandState } from '@brazypoker/engine';
import type { RoomCommand, RoomView } from '@brazypoker/protocol';
import { RoomError } from './room-input.js';
import { createShuffledDeck } from './shuffle.js';

const smallBlind = 5;
const bigBlind = 10;
const startingStack = 1000;
const rememberedCommands = 256;

export const roomIdPattern = /^[0-9a-f]{24}$/;

interface Member {
  id: string;
  token: string;
  nickname: string;
  seat: 0 | 1 | null;
}

function newMember(nickname: string, seat: Member['seat']): Member {
  return { id: randomUUID(), token: randomBytes(32).toString('hex'), nickname, seat };
}

export class Room {
  readonly id = randomBytes(12).toString('hex');
  readonly #host: Member;
  #guest: Member | null = null;
  #version = 0;
  #handNumber = 0;
  #hand: HandState | null = null;
  readonly #accepted = new Map<string, string>();

  constructor(nickname: string) {
    this.#host = newMember(nickname, 0);
  }

  get hostToken(): string {
    return this.#host.token;
  }

  #members(): Member[] {
    return this.#guest ? [this.#host, this.#guest] : [this.#host];
  }

  authenticate(token: string | undefined): string | undefined {
    return this.#members().find((member) => member.token === token)?.id;
  }

  join(nickname: string, token: string | undefined): string {
    if (token && this.authenticate(token)) return token;
    if (this.#guest) throw new RoomError('This room already has a guest or a pending request.', 409);
    if (nickname.toLowerCase() === this.#host.nickname.toLowerCase()) {
      throw new RoomError('That nickname is already in use.', 409);
    }
    this.#guest = newMember(nickname, null);
    this.#version++;
    return this.#guest.token;
  }

  view(memberId: string): RoomView | null {
    const member = this.#members().find((entry) => entry.id === memberId);
    if (!member) return null;
    if (member.seat === null) return { status: 'pending' };

    const isHost = member.id === this.#host.id;
    const request = isHost && this.#guest?.seat === null
      ? { id: this.#guest.id, nickname: this.#guest.nickname }
      : null;
    const players = this.#members().flatMap((entry) => {
      if (entry.seat === null) return [];
      const stack = this.#hand?.players.find((player) => player.id === entry.id)?.stack ?? startingStack;
      return [{ id: entry.id, nickname: entry.nickname, seat: entry.seat, stack }];
    });
    return {
      status: 'seated', version: this.#version, viewerId: member.id, isHost, players, request,
      smallBlind, bigBlind, startingStack, handNumber: this.#handNumber,
      hand: this.#hand && playerView(this.#hand, member.id),
    };
  }

  execute(memberId: string, command: RoomCommand): void {
    const member = this.#members().find((entry) => entry.id === memberId);
    if (!member || member.seat === null) throw new RoomError('The host must approve your seat first.', 403);

    const key = `${memberId}:${command.requestId}`;
    const payload = JSON.stringify(command);
    const previous = this.#accepted.get(key);
    if (previous !== undefined) {
      if (previous !== payload) throw new RoomError('This request ID was already used.');
      return;
    }
    if (command.expectedVersion !== this.#version) {
      throw new RoomError('The table has changed. Try again with the current state.', 409);
    }
    if (command.type !== 'act' && member.id !== this.#host.id) {
      throw new RoomError('Only the host can do that.', 403);
    }

    switch (command.type) {
      case 'approve':
      case 'decline':
        if (!this.#guest || this.#guest.seat !== null || this.#guest.id !== command.guestId) {
          throw new RoomError('That request is no longer pending.', 409);
        }
        if (command.type === 'approve') this.#guest.seat = 1;
        else this.#guest = null;
        break;
      case 'deal':
        this.#deal();
        break;
      case 'act':
        if (!this.#hand || this.#hand.id !== command.handId) throw new RoomError('That hand has ended.', 409);
        try {
          this.#hand = applyAction(this.#hand, member.id, command.action);
        } catch (error) {
          throw new RoomError(error instanceof Error ? error.message : 'Invalid action.');
        }
        break;
    }

    // Commands run synchronously. A version can be consumed by only one successful command.
    this.#version++;
    this.#accepted.set(key, payload);
    if (this.#accepted.size > rememberedCommands) this.#accepted.delete(this.#accepted.keys().next().value!);
  }

  #deal(): void {
    if (this.#guest?.seat !== 1) throw new RoomError('Approve a guest before dealing.', 409);
    const previous = this.#hand;
    if (previous && previous.street !== 'complete') throw new RoomError('The current hand is still in progress.', 409);
    const players = previous?.players.map(({ id, seat, stack }) => ({ id, seat, stack })) ?? [
      { id: this.#host.id, seat: 0, stack: startingStack },
      { id: this.#guest.id, seat: 1, stack: startingStack },
    ];
    if (players.some((player) => player.stack === 0)) throw new RoomError('A player is out of chips.', 409);

    const positions = previous && nextPositions(players, previous.positions.bigBlind);
    this.#hand = createHand({
      id: randomUUID(), players, smallBlind, bigBlind, deck: createShuffledDeck(),
      button: positions ? positions.button : 0,
      ...(positions ? { positions } : {}),
    });
    this.#handNumber++;
  }
}
