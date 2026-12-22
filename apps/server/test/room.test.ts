import { randomUUID } from 'node:crypto';
import { createDeck, type Action, type Card } from '@brazypoker/engine';
import type { RoomOperation } from '@brazypoker/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  const { room, token } = Room.create('Host');
  const host = room.authenticate(token)!;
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
  afterEach(() => vi.useRealTimers());

  it('locks denomination and honors the original amount on a pending buy-in', () => {
    const { room, token } = Room.create('Host');
    const host = room.authenticate(token)!;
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

  it('funds custom buy-in and rebuy amounts and rejects invalid ones', () => {
    const { room, token } = Room.create('Host');
    const host = room.authenticate(token)!;
    const guest = guestSeat(room, host, 'Guest');
    for (const amount of [0, -50, 10.5, '500', null, 1_000_000_001]) {
      expect(() => commandFrom({ type: 'request-buy-in', requestId: 'bad', expectedVersion: 0, amount })).toThrow('Buy-in');
    }
    expect(commandFrom({ type: 'request-buy-in', requestId: 'ok', expectedVersion: 0, amount: 750 })).toMatchObject({ amount: 750 });
    expect(() => send(room, guest, { type: 'request-buy-in', amount: 9 })).toThrow('must cover');
    expect(view(room, guest).buyInRange).toEqual({ min: 10, max: 10_000 });
    for (const player of [host, guest]) {
      expect(() => send(room, player, { type: 'request-buy-in', amount: 10_001 })).toThrow('cannot exceed 10 times');
    }

    send(room, guest, { type: 'request-buy-in', amount: 750 });
    expect(view(room, host).buyInRequests).toEqual([{ id: guest, nickname: 'Guest', amount: 750 }]);
    send(room, host, { type: 'approve-buy-in', playerId: guest });
    send(room, host, { type: 'request-buy-in', amount: 2500 });
    expect(view(room, host).players.map(({ stack }) => stack)).toEqual([2500, 750]);
    expect(() => send(room, guest, { type: 'request-buy-in', amount: 500 })).toThrow('already have chips');

    shuffle.mockReturnValue(riggedDeck('Ks As Kh Ah 2c 3d 7c 8s 2d 9h 3c 4s'));
    send(room, host, { type: 'deal' });
    act(room, host, { type: 'all-in' });
    act(room, host, { type: 'call' });
    expect(view(room, host).players.map(({ stack }) => stack)).toEqual([3250, 0]);
    send(room, guest, { type: 'request-buy-in', amount: 4000 });
    send(room, host, { type: 'approve-buy-in', playerId: guest });
    expect(view(room, host).ledger.entries.at(-1)).toMatchObject({ type: 'rebuy', playerId: guest, amount: 4000 });
    const { balances } = view(room, host).ledger;
    expect(balances.reduce((total, row) => total + row.profitLoss!, 0)).toBe(0);
  });

  it('moves the buy-in limit with the default and keeps a pending amount', () => {
    const { room, token } = Room.create('Host');
    const host = room.authenticate(token)!;
    const guest = guestSeat(room, host, 'Guest');
    const { settings } = view(room, host);
    send(room, guest, { type: 'request-buy-in', amount: 10_000 });
    send(room, host, { type: 'update-settings', settings: { ...settings, buyIn: 500 } });
    expect(() => send(room, host, { type: 'request-buy-in', amount: 5001 })).toThrow('cannot exceed');
    send(room, host, { type: 'approve-buy-in', playerId: guest });
    send(room, host, { type: 'request-buy-in', amount: 5000 });
    expect(view(room, host).players.map(({ stack }) => stack)).toEqual([5000, 10_000]);
    send(room, host, { type: 'update-settings', settings: { ...settings, buyIn: 1_000_000_000 } });
    expect(view(room, host).buyInRange.max).toBe(1_000_000_000);
  });

  // Three seats are dealt in the order first guest, second guest, host.
  function bountyTable(amount = 20) {
    const { room, host, players } = table(3);
    send(room, host, { type: 'update-settings', settings: { ...view(room, host).settings, sevenDeuceBounty: amount } });
    return { room, host, first: players[1]!, second: players[2]! };
  }
  const stacks = (room: Room, player: string) => view(room, player).players.map(({ stack }) => stack);

  it('pays a 7-2 bounty at showdown from everyone dealt in, including folded and leaving players', () => {
    const { room, host, first, second } = bountyTable();
    shuffle.mockReturnValue(riggedDeck('7s Ah Kc 2d Qh Kd 3c 7h 2h 9s 4c Tc 5d Jd'));
    send(room, host, { type: 'deal' });
    act(room, host, { type: 'fold' });
    send(room, host, { type: 'cash-out' });
    act(room, host, { type: 'call' });
    while (view(room, host).hand?.actor) act(room, host, { type: 'check' });
    const after = view(room, second);
    expect(after.hand).toMatchObject({ showdown: true, payouts: { [first]: 20 } });
    expect(after.bounty).toEqual({ amount: 20, claim: null,
      result: { winners: [first], paid: { [host]: 20, [second]: 20 }, collected: { [first]: 40 } } });
    expect(stacks(room, second)).toEqual([1050, 970]);
    expect(after.ledger.entries.at(-1)).toMatchObject({ type: 'cash-out', playerId: host, amount: 980 });
    expect(after.ledger.balances.reduce((total, row) => total + row.profitLoss!, 0)).toBe(0);
    const record = room.readHistory(second, null).hands[0]!;
    expect(record.bounty?.collected).toEqual({ [first]: 40 });
    expect(record.players.map(({ stack }) => stack).sort()).toEqual([1050, 970, 980]);
  });

  it('lets only the winner of a folded 7-2 hand show it, once, and before the next deal', () => {
    const { room, host, first, second } = bountyTable();
    shuffle.mockReturnValue(riggedDeck('Ah 7s Kc Qh 2s Kd'));
    send(room, host, { type: 'deal' });
    foldToWinner(room, host);
    for (const player of [host, first]) {
      const other = view(room, player);
      expect(other.bounty).toEqual({ amount: 20, claim: null, result: null });
      expect(other.hand!.players.find(({ id }) => id === second)!.cards).toEqual([]);
      expect(room.readHistory(player, null).hands[0]!.players.find(({ id }) => id === second)!.cards).toEqual([]);
      expect(JSON.stringify(other)).not.toContain('7s');
      expect(() => send(room, player, { type: 'claim-bounty' })).toThrow('no bounty');
    }
    expect(view(room, second).bounty.claim).toBe(40);

    const restored = Room.recover(room.snapshot());
    send(restored, second, { type: 'claim-bounty' });
    expect(stacks(restored, host)).toEqual([980, 975, 1045]);
    expect(view(restored, first).hand!.players.find(({ id }) => id === second)!.cards).toEqual(['7s', '2s']);
    expect(view(restored, first).hand!.players.find(({ id }) => id === host)!.cards).toEqual([]);
    expect(restored.readHistory(first, null).hands[0]!.players.find(({ id }) => id === second)!.cards).toEqual(['7s', '2s']);
    expect(() => send(restored, second, { type: 'claim-bounty' })).toThrow('no bounty');

    send(room, host, { type: 'deal' });
    expect(view(room, second).bounty).toEqual({ amount: 20, claim: null, result: null });
    expect(() => send(room, second, { type: 'claim-bounty' })).toThrow('no bounty');
  });

  it('leaves a missed claim unpaid and never charges chips bought after the hand', () => {
    const { room, host, first, second } = bountyTable(5000);
    shuffle.mockReturnValue(riggedDeck('Ah 7s Kc Qh 2s Kd'));
    send(room, host, { type: 'deal' });
    foldToWinner(room, host);
    send(room, first, { type: 'cash-out' });
    send(room, first, { type: 'take-seat' });
    fund(room, host, first);
    expect(view(room, second).bounty.claim).toBe(1995);
    send(room, second, { type: 'claim-bounty' });
    expect(stacks(room, host)).toEqual([0, 5, 3000]);
    expect(view(room, host).ledger.balances.reduce((total, row) => total + row.profitLoss!, 0)).toBe(0);
  });

  it('keeps the bounty off by default, captures it at the deal and accepts older settings', () => {
    const { room, host } = table(2);
    const { settings } = view(room, host);
    expect(settings.sevenDeuceBounty).toBe(0);
    shuffle.mockReturnValue(riggedDeck('7s Ah 2d Kh'));
    send(room, host, { type: 'deal' });
    send(room, host, { type: 'update-settings', settings: { ...settings, sevenDeuceBounty: 50 } });
    expect(view(room, host).bounty.amount).toBe(0);
    foldToWinner(room, host);
    expect(view(room, view(room, host).players[1]!.id).bounty.claim).toBeNull();

    const { sevenDeuceBounty: _, ...older } = settings;
    const message = { type: 'update-settings', requestId: 'old', expectedVersion: 0 };
    expect(commandFrom({ ...message, settings: older })).toMatchObject({ settings: { sevenDeuceBounty: 0 } });
    expect(() => commandFrom({ ...message, settings: { ...settings, sevenDeuceBounty: -5 } })).toThrow('7-2 bounty');
    const { bounty: __, ...saved } = room.snapshot();
    const restored = Room.recover({ ...saved, settings: older as typeof settings });
    expect(view(restored, host).settings.sevenDeuceBounty).toBe(0);
    send(restored, host, { type: 'deal' });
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

  it('pauses a turn, resumes its remaining time, and applies the next timer setting on the next deal', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1000);
    const { room, host, players } = table(2);
    const guest = players[1]!;
    const settings = { ...view(room, host).settings, turnSeconds: 5 };
    send(room, host, { type: 'update-settings', settings });
    send(room, host, { type: 'deal' });
    vi.setSystemTime(2000);
    act(room, host, { type: 'call' });
    expect(room.turnDeadline).toBe(7000);
    vi.setSystemTime(4000);
    send(room, host, { type: 'pause' });
    expect(view(room, guest).clock).toMatchObject({ deadline: null, remainingMs: 3000, paused: true });
    expect(() => act(room, host, { type: 'check' })).toThrow('paused');
    expect(() => send(room, guest, { type: 'resume' })).toThrow('Only the host');
    vi.setSystemTime(25_000);
    expect(room.expireTurn()).toBe(false);
    send(room, host, { type: 'update-settings', settings: { ...settings, turnSeconds: 0 } });
    send(room, host, { type: 'resume' });
    expect(room.turnDeadline).toBe(28_000);
    vi.setSystemTime(27_999);
    expect(room.expireTurn()).toBe(false);
    vi.setSystemTime(28_000);
    expect(() => act(room, host, { type: 'check' })).toThrow('expired');
    expect(room.expireTurn()).toBe(true);
    expect(room.expireTurn()).toBe(false);
    expect(view(room, host).lastTimeout).toEqual({ playerId: guest, action: 'check' });
    expect(view(room, host).hand?.street).toBe('flop');
    expect(room.turnDeadline).toBe(33_000);
    foldToWinner(room, host);
    send(room, host, { type: 'deal' });
    expect(room.turnDeadline).toBeNull();
  });

  it('folds an expired call and closes the session with exactly one cash-out per funded seat', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1000);
    const { room, host, players } = table(2);
    const guest = players[1]!;
    send(room, host, { type: 'update-settings', settings: { ...view(room, host).settings, turnSeconds: 5 } });
    send(room, host, { type: 'deal' });
    expect(() => send(room, host, { type: 'end-session' })).toThrow('after the hand');
    vi.setSystemTime(6000);
    expect(room.expireTurn()).toBe(true);
    expect(view(room, guest).lastTimeout).toEqual({ playerId: host, action: 'fold' });
    expect(view(room, guest).hand?.street).toBe('complete');
    expect(room.readHistory(guest, null).hands[0]?.actions).toEqual([
      { playerId: host, street: 'preflop', type: 'fold', amount: null, timedOut: true },
    ]);
    expect(room.turnDeadline).toBeNull();
    expect(() => send(room, guest, { type: 'end-session' })).toThrow('Only the host');
    const command = { type: 'end-session', expectedVersion: view(room, host).version, requestId: 'close' } as const;
    room.execute(host, command);
    room.execute(host, command);
    const closed = view(room, guest);
    expect(closed.ended).toBe(true);
    expect(closed.canTakeSeat).toBe(false);
    expect(closed.players).toEqual([]);
    expect(closed.ledger.entries.filter(({ type }) => type === 'cash-out')).toHaveLength(2);
    expect(closed.ledger.balances.map(({ cashedOut, profitLoss }) => [cashedOut, profitLoss])).toEqual([[995, -5], [1005, 5]]);
    expect(() => room.join('Late guest', undefined)).toThrow('session has ended');
    expect(() => send(room, host, { type: 'deal' })).toThrow('session has ended');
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

  it('shows undealt cards to any admitted player only after the hand and without changing the table', () => {
    const { room, host, players } = table(2);
    const guest = players[1]!;
    shuffle.mockReturnValueOnce(riggedDeck('Ah 7s Kc Qh 3c 4d 5d 6d 8c 9d Tc Jd'));
    send(room, host, { type: 'deal' });
    const { id } = view(room, host).hand!;
    expect(() => room.rabbitHunt(host, id)).toThrow('gone');
    act(room, host, { type: 'fold' });
    const before = room.snapshot();
    for (const player of [host, guest]) expect(room.rabbitHunt(player, id)).toEqual(['4d', '5d', '6d', '9d', 'Jd']);
    expect(room.snapshot()).toEqual(before);
    expect(JSON.stringify(view(room, guest))).not.toContain('Jd');
    const waiting = room.authenticate(room.join('Waiting', undefined))!;
    expect(() => room.rabbitHunt(waiting, id)).toThrow('approve');
    send(room, host, { type: 'deal' });
    expect(() => room.rabbitHunt(host, id)).toThrow('gone');
    expect(() => room.rabbitHunt(host, view(room, host).hand!.id)).toThrow('gone');
  });

  it('deals automatically only after a finished hand with players who are playing', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1000);
    const { room, host, players } = table(2);
    const guest = players[1]!;
    const settings = { ...view(room, host).settings, turnSeconds: 5 };
    expect(settings.autoDeal).toBe(true);
    send(room, host, { type: 'update-settings', settings });
    expect(room.autoDealPlayers()).toEqual([]);
    send(room, host, { type: 'deal' });
    expect(room.autoDealPlayers()).toEqual([]);
    const { version } = view(room, host);
    room.autoDeal();
    expect(view(room, host).version).toBe(version);

    act(room, host, { type: 'fold' });
    expect(room.autoDealPlayers().sort()).toEqual([host, guest].sort());
    for (const [stop, start] of [
      [{ type: 'pause' }, { type: 'resume' }],
      [{ type: 'sit-out', sitOut: true }, { type: 'sit-out', sitOut: false }],
      [{ type: 'update-settings', settings: { ...settings, autoDeal: false } }, { type: 'update-settings', settings }],
    ] as [RoomOperation, RoomOperation][]) {
      send(room, host, stop);
      expect(room.autoDealPlayers()).toEqual([]);
      send(room, host, start);
      expect(room.autoDealPlayers()).toHaveLength(2);
    }
    room.autoDeal();
    expect(view(room, host)).toMatchObject({ handNumber: 2, hand: { street: 'preflop' } });

    // Nobody acted in this hand, so the table waits for the host.
    vi.setSystemTime(6000);
    expect(room.expireTurn()).toBe(true);
    expect(view(room, host).hand?.street).toBe('complete');
    expect(room.autoDealPlayers()).toEqual([]);
    send(room, host, { type: 'deal' });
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
    // Funding a seat that was not dealt in leaves the live hand alone.
    send(room, host, { type: 'approve-buy-in', playerId: newcomer });
    expect(view(room, host).hand).toEqual(firstHand);
    expect(view(room, host).players.find(({ id }) => id === newcomer)).toMatchObject({ stack: 1000, status: 'waiting-for-blind' });
    foldToWinner(room, host);
    expect(view(room, host).players.reduce((total, { stack }) => total + stack, 0)).toBe(4000);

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

  it('retains fifty hands and paginates them without repeats', () => {
    const { room, host } = table(2);
    const pendingToken = room.join('Pending guest', undefined);
    const pending = room.authenticate(pendingToken)!;
    expect(() => room.readHistory(pending, null)).toThrow('approve');
    expect(() => room.readHistory(host, 1.5)).toThrow('Invalid history cursor');
    for (let number = 1; number <= 51; number++) {
      send(room, host, { type: 'deal' });
      foldToWinner(room, host);
    }
    expect(view(room, host).history).toEqual({ latest: 51, count: 50, earlierUnavailable: true });
    let before: number | null = null;
    const numbers: number[] = [];
    do {
      const page = room.readHistory(host, before);
      numbers.push(...page.hands.map(({ number }) => number));
      before = page.nextBefore;
    } while (before !== null);
    expect(numbers).toEqual(Array.from({ length: 50 }, (_, index) => 51 - index));
  });

  it('opens a pre-history snapshot and preserves the last result without inventing actions', () => {
    const { room, host, players } = table(2);
    const guest = players[1]!;
    send(room, host, { type: 'deal' });
    foldToWinner(room, host);
    const snapshot = room.snapshot();
    delete snapshot.history;
    const restored = Room.recover(snapshot);
    const { hands } = restored.readHistory(guest, null);
    expect(hands).toHaveLength(1);
    expect(hands[0]).toMatchObject({ number: 1, completedAt: null, fullActionLog: false, actions: [], showdown: false });
    expect(hands[0]?.players.find(({ id }) => id === host)?.cards).toEqual([]);
    expect(hands[0]?.players.find(({ id }) => id === guest)?.cards).toHaveLength(2);
  });
});

describe('running it more than once', () => {
  beforeEach(() => shuffle.mockReset().mockImplementation(createDeck));
  afterEach(() => vi.useRealTimers());

  // Heads-up deals the guest first. The guest's kings win the first board and the host's aces the second.
  const kingsThenAces = 'Kh Ah Kd Ad 2c Ks 3d 8s 2d 9h 7h Jc 2h 3c 4h Td 2s 6d 7c Qh';

  function allInTable(maxRuns: 1 | 2 | 3, deck = kingsThenAces, bounty = 0) {
    const { room, host, players } = table(2);
    send(room, host, { type: 'update-settings', settings: { ...view(room, host).settings, maxRuns, sevenDeuceBounty: bounty } });
    shuffle.mockReturnValue(riggedDeck(deck));
    send(room, host, { type: 'deal' });
    act(room, host, { type: 'all-in' });
    act(room, host, { type: 'call' });
    return { room, host, guest: players[1]! };
  }
  const choose = (room: Room, player: string, count: number) =>
    send(room, player, { type: 'choose-runs', handId: view(room, player).hand!.id, count });

  it('asks the players, deals the agreed boards and records them', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1000);
    const { room, host, guest } = allInTable(2);
    const waiting = view(room, guest);
    expect(waiting.hand?.runout).toMatchObject({ limit: 2, count: null, waiting: [guest, host], choice: null });
    expect(waiting.hand?.players.find(({ id }) => id === host)?.cards).toEqual(['Ah', 'Ad']);
    expect(waiting.clock.deadline).toBe(11_000);
    expect(() => act(room, host, { type: 'fold' })).toThrow();
    vi.setSystemTime(5000);
    choose(room, host, 2);
    expect(view(room, host).clock.deadline).toBe(11_000);
    expect(() => choose(room, host, 2)).toThrow('no choice');
    choose(room, guest, 2);
    const done = view(room, guest);
    expect(done.hand?.street).toBe('complete');
    expect(done.hand?.runout?.runs.map(({ board }) => board.length)).toEqual([5, 5]);
    expect(done.players.map(({ stack }) => stack)).toEqual([1000, 1000]);
    expect(done.clock.deadline).toBeNull();
    expect(room.lastHand).toMatchObject({ showdown: true, boards: 2 });
    const record = room.readHistory(guest, null).hands[0]!;
    expect(record.runs?.map(({ pots }) => pots[0]!.winners)).toEqual([[guest], [host]]);
  });

  it('deals once when time runs out, and resumes the choice after a restart', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1000);
    const { room, host, guest } = allInTable(3);
    choose(room, guest, 3);
    vi.setSystemTime(4000);
    const restored = Room.recover(room.snapshot());
    expect(view(restored, host).clock).toMatchObject({ paused: true, remainingMs: 7000 });
    expect(() => choose(restored, host, 3)).toThrow('paused');
    vi.setSystemTime(50_000);
    send(restored, host, { type: 'resume' });
    expect(restored.turnDeadline).toBe(57_000);
    expect(restored.expireTurn(56_999)).toBe(false);
    expect(restored.expireTurn(57_000)).toBe(true);
    const done = view(restored, host);
    expect(done.hand?.runout).toMatchObject({ count: 1, runs: [] });
    expect(done.players.map(({ stack }) => stack)).toEqual([0, 2000]);
    expect(done.lastTimeout).toBeNull();
  });

  it('pays the 7-2 bounty for the share of boards it wins', () => {
    const { room, host, guest } = allInTable(2, '7h Ah 2h Ad 3s 7c 7d 2c 2d 9h 5s Jc 8h 3c 4h Td 8d 6d 8c Qh', 20);
    choose(room, guest, 2);
    choose(room, host, 2);
    const done = view(room, host);
    expect(done.bounty.result).toEqual({ winners: [guest], paid: { [host]: 10 }, collected: { [guest]: 10 } });
    expect(done.players.map(({ stack }) => stack)).toEqual([990, 1010]);
  });

  it('keeps the choice off by default and accepts older settings, commands and saved hands', () => {
    const { room, host } = allInTable(1);
    expect(view(room, host).hand).toMatchObject({ street: 'complete', runout: null });
    const { settings } = view(room, host);
    const { maxRuns: _, ...older } = settings;
    const message = { type: 'update-settings', requestId: 'old', expectedVersion: 0 };
    expect(commandFrom({ ...message, settings: older })).toMatchObject({ settings: { maxRuns: 1 } });
    expect(() => commandFrom({ ...message, settings: { ...settings, maxRuns: 4 } })).toThrow('three times');
    expect(() => commandFrom({ type: 'choose-runs', requestId: 'r', expectedVersion: 0, handId: 'h', count: 2.5 })).toThrow('three times');

    const fresh = table(2);
    send(fresh.room, fresh.host, { type: 'deal' });
    const saved = fresh.room.snapshot();
    const { runLimit: __, runChoices: ___, runCount: ____, runs: _____, ...hand } = saved.hand!;
    const restored = Room.recover({ ...saved, hand: hand as typeof saved.hand, settings: older as typeof settings });
    send(restored, fresh.host, { type: 'resume' });
    foldToWinner(restored, fresh.host);
    expect(view(restored, fresh.host).hand).toMatchObject({ street: 'complete', runout: null });
  });
});
