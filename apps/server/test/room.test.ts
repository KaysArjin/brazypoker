import { randomUUID } from 'node:crypto';
import { createDeck, type Action, type Card } from '@brazypoker/engine';
import type { RoomOperation } from '@brazypoker/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Room } from '../src/room.js';
import { commandFrom } from '../src/room-input.js';

const { shuffle } = vi.hoisted(() => ({ shuffle: vi.fn<() => Card[]>() }));
vi.mock('../src/shuffle.js', () => ({ createShuffledDeck: shuffle }));

function view(room: Room, player: string) {
  const snapshot = room.view(player);
  if (snapshot?.status !== 'admitted') throw new Error('Player is not admitted');
  return snapshot;
}

function send(room: Room, sender: string, operation: RoomOperation) {
  room.execute(sender, { ...operation, requestId: randomUUID(), expectedVersion: view(room, sender).version });
}

function guestSeat(room: Room, host: string, nickname: string) {
  const token = room.join(nickname, undefined);
  const guest = room.authenticate(token)!;
  send(room, host, { type: 'approve', guestId: guest });
  return guest;
}

function fund(room: Room, host: string, player: string) {
  send(room, player, { type: 'request-buy-in' });
  if (player !== host) send(room, host, { type: 'approve-buy-in', playerId: player });
}

function table(seats: number) {
  const room = new Room('Host');
  const host = room.authenticate(room.hostToken)!;
  const players = [host];
  for (let seat = 1; seat < seats; seat++) players.push(guestSeat(room, host, `Player ${seat}`));
  for (const player of players) fund(room, host, player);
  return { room, host, players };
}

function act(room: Room, host: string, action: Action) {
  const hand = view(room, host).hand;
  if (!hand?.actor) throw new Error('No acting player');
  send(room, hand.actor, { type: 'act', handId: hand.id, action });
}

function foldToWinner(room: Room, host: string) {
  while (view(room, host).hand?.actor) act(room, host, { type: 'fold' });
}

function riggedDeck(prefix: string): Card[] {
  const cards = prefix.split(' ') as Card[];
  return [...cards, ...createDeck().filter((card) => !cards.includes(card))];
}

describe('room seats and ledger', () => {
  beforeEach(() => shuffle.mockReset().mockImplementation(createDeck));

  it('locks denomination and honors the original amount on a pending buy-in', () => {
    const room = new Room('Host');
    const host = room.authenticate(room.hostToken)!;
    const guest = guestSeat(room, host, 'Guest');
    const original = { ...view(room, host).settings, smallBlind: 25, bigBlind: 50, precision: 2 as const };
    expect(() => send(room, guest, { type: 'update-settings', settings: original })).toThrow('Only the host');
    send(room, host, { type: 'update-settings', settings: original });
    send(room, guest, { type: 'request-buy-in' });
    expect(view(room, host).denominationLocked).toBe(true);
    expect(() => send(room, host, { type: 'update-settings', settings: { ...original, precision: 0 } })).toThrow('Denomination is locked');
    send(room, host, { type: 'update-settings', settings: { ...original, buyIn: 2000 } });
    expect(view(room, host).buyInRequests).toEqual([{ id: guest, nickname: 'Guest', amount: 1000 }]);
    send(room, host, { type: 'approve-buy-in', playerId: guest });
    send(room, host, { type: 'request-buy-in' });
    expect(view(room, host).ledger.entries.map(({ amount }) => amount)).toEqual([1000, 2000]);
  });

  it('applies edited stakes on the next deal and rejects invalid wire amounts', () => {
    const { room, host } = table(2);
    send(room, host, { type: 'deal' });
    const previous = view(room, host).hand;
    const settings = { ...view(room, host).settings, smallBlind: 15, bigBlind: 30, ante: 2 };
    expect(() => commandFrom({ type: 'update-settings', requestId: 'bad', expectedVersion: 0,
      settings: { ...settings, smallBlind: 0.15 } })).toThrow('Small blind');
    expect(() => commandFrom({ type: 'update-settings', requestId: 'bad', expectedVersion: 0,
      settings: { ...settings, buyIn: 20 } })).toThrow('must cover');
    send(room, host, { type: 'update-settings', settings });
    expect(view(room, host).hand).toEqual(previous);
    foldToWinner(room, host);
    send(room, host, { type: 'deal' });
    expect(view(room, host).hand).toMatchObject({ smallBlind: 15, bigBlind: 30, ante: 2, currentBet: 30 });
  });

  it('deals nine seats, settles a multiway side pot, pays a queued cash-out and funds a rebuy', () => {
    const { room, host, players } = table(9);
    const [, rebuyer, mainWinner, sideWinner] = players as [string, string, string, string];
    expect(() => room.join('Tenth player', undefined)).toThrow('All seats');
    send(room, host, { type: 'deal' });
    expect(view(room, host).hand?.players).toHaveLength(9);
    expect(view(room, host).hand?.actor).toBe(sideWinner);
    act(room, host, { type: 'raise', to: 30 });
    foldToWinner(room, host);

    shuffle.mockReturnValueOnce(riggedDeck(
      'As Ks 2c 3c 4c 5c 6c 7c Qs Ad Kd 8c 9c Tc Jc Qc Kc Qd 2d 3h 8h Jd 3d 4s 4d 9s',
    ));
    send(room, host, { type: 'deal' });
    for (let index = 0; index < 6; index++) act(room, host, { type: 'fold' });
    expect(view(room, host).hand?.actor).toBe(rebuyer);
    act(room, host, { type: 'all-in' });
    act(room, host, { type: 'all-in' });
    send(room, sideWinner, { type: 'cash-out' });

    const during = view(room, host);
    expect(during.players.find(({ id }) => id === sideWinner)?.status).toBe('leaving');
    expect(during.hand?.actor).toBe(sideWinner);
    expect(during.ledger.entries).toHaveLength(9);
    expect(during.ledger.balances.every(({ profitLoss }) => profitLoss === null)).toBe(true);
    expect(during.ledger.balances.reduce((total, row) => total + row.stack + row.committed, 0)).toBe(9000);

    act(room, host, { type: 'call' });
    const settled = view(room, host);
    expect(settled.hand?.pots).toMatchObject([
      { amount: 2970, winners: [mainWinner] },
      { amount: 10, winners: [sideWinner] },
    ]);
    expect(settled.players.some(({ id }) => id === sideWinner)).toBe(false);
    expect(settled.ledger.entries.at(-1)).toMatchObject({ type: 'cash-out', playerId: sideWinner, amount: 30 });
    expect(settled.ledger.balances.find(({ playerId }) => playerId === sideWinner)).toMatchObject({
      boughtIn: 1000, cashedOut: 30, stack: 0, profitLoss: -970,
    });
    expect(settled.players.find(({ id }) => id === rebuyer)).toMatchObject({ status: 'needs-chips', stack: 0 });

    fund(room, host, rebuyer);
    const afterRebuy = view(room, host);
    expect(afterRebuy.ledger.entries.at(-1)).toMatchObject({ type: 'rebuy', playerId: rebuyer, amount: 1000 });
    expect(afterRebuy.ledger.balances.find(({ playerId }) => playerId === rebuyer)).toMatchObject({
      boughtIn: 2000, stack: 1000, profitLoss: -1000,
    });
    expect(afterRebuy.ledger.balances.reduce((total, row) => total + row.profitLoss!, 0)).toBe(0);
    expect(afterRebuy.players.reduce((total, player) => total + player.stack, 0)).toBe(9970);
    send(room, sideWinner, { type: 'take-seat' });
    expect(view(room, sideWinner).players.find(({ id }) => id === sideWinner)).toMatchObject({ seat: 3, stack: 0 });
  });

  it('admits late players without changing the live hand and deals them in at the big blind', () => {
    const { room, host, players } = table(3);
    const [, resting] = players as [string, string];
    send(room, host, { type: 'deal' });
    const firstHand = view(room, host).hand;
    const newcomer = guestSeat(room, host, 'Newcomer');
    const secondNewcomer = guestSeat(room, host, 'Another newcomer');
    send(room, newcomer, { type: 'request-buy-in' });
    send(room, secondNewcomer, { type: 'request-buy-in' });
    send(room, resting, { type: 'sit-out', sitOut: true });
    expect(view(room, host).hand).toEqual(firstHand);
    expect(view(room, newcomer).hand?.players.every(({ cards }) => cards.length === 0)).toBe(true);
    expect(() => send(room, host, { type: 'approve-buy-in', playerId: newcomer })).toThrow('between hands');
    expect(view(room, host).ledger.entries).toHaveLength(3);
    foldToWinner(room, host);

    send(room, host, { type: 'approve-buy-in', playerId: newcomer });
    send(room, host, { type: 'approve-buy-in', playerId: secondNewcomer });
    send(room, resting, { type: 'sit-out', sitOut: false });
    send(room, host, { type: 'deal' });
    const second = view(room, host);
    expect(second.hand?.positions.bigBlind).toBe(3);
    expect(second.hand?.players.map(({ id }) => id)).toContain(newcomer);
    expect(second.hand?.players.map(({ id }) => id)).not.toContain(secondNewcomer);
    expect(second.hand?.players.map(({ id }) => id)).not.toContain(resting);
    foldToWinner(room, host);
    send(room, host, { type: 'deal' });
    const third = view(room, host).hand;
    expect(third?.positions.bigBlind).toBe(4);
    expect(third?.players.map(({ id }) => id)).toContain(secondNewcomer);
  });

  it('resumes heads-up when the only other player is waiting for the blind', () => {
    const { room, host, players } = table(2);
    const guest = players[1]!;
    send(room, host, { type: 'deal' });
    foldToWinner(room, host);
    send(room, guest, { type: 'sit-out', sitOut: true });
    expect(view(room, host).canDeal).toBe(false);
    send(room, guest, { type: 'sit-out', sitOut: false });
    expect(view(room, host).canDeal).toBe(true);
    send(room, host, { type: 'deal' });
    expect(view(room, host).hand?.positions).toMatchObject({ button: 0, smallBlind: 0, bigBlind: 1 });
  });
});
