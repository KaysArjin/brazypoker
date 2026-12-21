import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { createShuffledDeck } from '../apps/server/dist/shuffle.js';
import { backupDatabase } from './backup.mjs';

const directory = mkdtempSync(join(tmpdir(), 'brazypoker-smoke-'));
let databasePath = join(directory, 'rooms.sqlite');
const publicOrigin = 'https://poker.example.test';
let server;
let socket;
const clients = new Set();
const views = new WeakMap();

function startServer() {
  const child = spawn(process.execPath, ['apps/server/dist/index.js'], {
    env: { ...process.env, NODE_ENV: 'production', PUBLIC_ORIGIN: publicOrigin, HOST: '127.0.0.1',
      PORT: '0', POKER_DB_PATH: databasePath, COOKIE_SECURE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server = child;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Server startup timed out')), 10_000);
    child.once('error', (error) => { clearTimeout(timeout); reject(error); });
    child.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`Server exited: ${code}`)); });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/listening on (\d+)/);
      if (match) { clearTimeout(timeout); resolve(Number(match[1])); }
    });
    child.stderr.on('data', (chunk) => {
      if (!chunk.toString().includes('smoke test blocked a save')) process.stderr.write(chunk);
    });
  });
}

async function stopServer() {
  if (!server || server.exitCode !== null || server.signalCode !== null || !server.pid) return;
  const stopped = once(server, 'exit');
  server.kill('SIGKILL');
  await stopped;
}

function readSnapshot(roomId) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return JSON.parse(database.prepare('SELECT snapshot FROM rooms WHERE id = ?').get(roomId).snapshot);
  } finally {
    database.close();
  }
}

function waitForView(client, matches = () => true, timeout = 5000) {
  const current = views.get(client);
  if (current && matches(current)) return Promise.resolve(current);
  return new Promise((resolve, reject) => {
    function received(view) {
      if (!matches(view)) return;
      clearTimeout(timer);
      client.off('room:state', received);
      resolve(view);
    }
    const timer = setTimeout(() => {
      client.off('room:state', received);
      reject(new Error('Timed out waiting for room state'));
    }, timeout);
    client.on('room:state', received);
  });
}

function connect(baseUrl, roomId, cookie) {
  const client = io(baseUrl, {
    auth: { roomId }, extraHeaders: { Origin: publicOrigin, ...(cookie ? { Cookie: cookie } : {}) },
    forceNew: true, reconnection: false, autoConnect: false, timeout: 5000,
  });
  clients.add(client);
  client.on('room:state', (view) => views.set(client, view));
  return client;
}

function connectSeated(baseUrl, roomId, cookie) {
  const client = connect(baseUrl, roomId, cookie);
  const state = waitForView(client);
  client.connect();
  return state.then(() => client);
}

async function postRoom(baseUrl, path, nickname, origin = publicOrigin) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ nickname }),
  });
}

async function verifyMultiplayer(baseUrl) {
  assert.equal((await postRoom(baseUrl, '/api/rooms', 'Host', 'https://another-site.example')).status, 403);
  const created = await postRoom(baseUrl, '/api/rooms', 'Host');
  assert.equal(created.status, 201);
  const { roomId } = await created.json();
  const setCookie = created.headers.get('set-cookie');
  assert.match(setCookie, /; HttpOnly; SameSite=Strict/);
  assert.match(setCookie, /; Secure/);
  const hostCookie = setCookie.split(';')[0];
  const host = await connectSeated(baseUrl, roomId, hostCookie);

  const visitor = connect(baseUrl, roomId);
  await new Promise((resolve, reject) => {
    visitor.once('connect_error', (error) => {
      if (error.message === 'JOIN_REQUIRED') resolve();
      else reject(error);
    });
    visitor.once('connect', () => reject(new Error('Unauthenticated socket entered room')));
    visitor.connect();
  });

  const joinPath = `/api/rooms/${roomId}/join`;
  assert.equal((await postRoom(baseUrl, joinPath, 'host')).status, 409);
  const joined = await postRoom(baseUrl, joinPath, 'Guest');
  assert.equal(joined.status, 200);
  const guestCookie = joined.headers.get('set-cookie').split(';')[0];
  assert.notEqual(hostCookie, guestCookie);
  let guest = await connectSeated(baseUrl, roomId, guestCookie);
  assert.deepEqual(views.get(guest), { status: 'pending' });
  const request = await waitForView(host, (view) => view.joinRequests?.some((entry) => entry.nickname === 'Guest'));

  const send = (client, command) => client.timeout(5000).emitWithAck('room:command', command);
  const history = (client, before = null) => client.timeout(5000).emitWithAck('room:history', before);
  const command = (view, operation) => ({ requestId: crypto.randomUUID(), expectedVersion: view.version, ...operation });
  assert.equal((await history(guest)).ok, false);
  assert.equal((await send(guest, command(request, { type: 'deal' }))).ok, false);
  assert.equal((await send(host, command(request, { type: 'deal' }))).ok, false);
  assert.deepEqual(await send(host, command(request, { type: 'approve', guestId: request.joinRequests[0].id })), { ok: true });
  const approved = await waitForView(guest, (view) => view.status === 'admitted');
  assert.equal(approved.isHost, false);
  assert.equal(approved.players.length, 2);
  assert.equal((await send(guest, command(approved, { type: 'deal' }))).ok, false);
  assert.equal((await send(host, command(views.get(host), { type: 'deal' }))).ok, false);

  assert.deepEqual(await send(host, command(views.get(host), { type: 'request-buy-in' })), { ok: true });
  const fundedHost = views.get(host);
  const waitingGuest = await waitForView(guest, (view) => view.version === fundedHost.version);
  assert.deepEqual(await send(guest, command(waitingGuest, { type: 'request-buy-in' })), { ok: true });
  const buyInRequest = await waitForView(host, (view) => view.buyInRequests?.length === 1);
  const unfundedGuest = views.get(guest);
  const buyIn = { type: 'approve-buy-in', playerId: approved.viewerId };
  assert.equal((await send(guest, command(unfundedGuest, buyIn))).ok, false);
  const approveBuyIn = command(buyInRequest, buyIn);
  assert.deepEqual(await send(host, approveBuyIn), { ok: true });
  assert.deepEqual(await send(host, approveBuyIn), { ok: true });
  assert.equal(views.get(host).ledger.entries.length, 2);

  const beforeSettings = views.get(host);
  assert.deepEqual(await send(host, command(beforeSettings, {
    type: 'update-settings', settings: { ...beforeSettings.settings, turnSeconds: 30 },
  })), { ok: true });

  const beforeDeal = views.get(host);
  const deal = command(beforeDeal, { type: 'deal' });
  const database = new DatabaseSync(databasePath);
  try {
    database.exec(`CREATE TRIGGER smoke_fail_save BEFORE UPDATE ON rooms
      BEGIN SELECT RAISE(ABORT, 'smoke test blocked a save'); END;`);
    assert.deepEqual(await send(host, deal), { ok: false, error: 'The room could not be saved. Try again.' });
    assert.deepEqual(views.get(host), beforeDeal);
    assert.equal(views.get(guest).hand, null);
    assert.equal(readSnapshot(roomId).version, beforeDeal.version);
  } finally {
    database.exec('DROP TRIGGER IF EXISTS smoke_fail_save');
    database.close();
  }
  assert.deepEqual(await send(host, deal), { ok: true });
  const first = await waitForView(host, (view) => view.handNumber === 1);
  assert.deepEqual(await history(host), { ok: true, hands: [], nextBefore: null });
  const guestFirst = await waitForView(guest, (view) => view.handNumber === 1);
  const cardsOf = (view, own) => view.hand.players.find((player) => (player.id === view.viewerId) === own).cards;
  assert.equal(first.hand.actor, first.viewerId);
  for (const view of [first, guestFirst]) {
    assert.equal(cardsOf(view, true).length, 2);
    assert.deepEqual(cardsOf(view, false), []);
    assert.equal(Object.hasOwn(view.hand, 'deck'), false);
    assert.equal(Object.hasOwn(view.hand, 'burns'), false);
  }

  const act = (view, action) => command(view, { type: 'act', handId: view.hand.id, action });
  assert.equal((await send(guest, act(guestFirst, { type: 'call' }))).ok, false);
  assert.equal((await send(host, act(first, { type: 'raise', to: 12.5 }))).ok, false);
  const call = act(first, { type: 'call' });
  assert.deepEqual(await send(host, call), { ok: true });
  const afterCall = views.get(host);
  assert.equal(afterCall.version, first.version + 1);
  assert.deepEqual(await send(host, call), { ok: true });
  assert.deepEqual(views.get(host), afterCall);
  assert.equal((await send(host, { ...call, action: { type: 'fold' } })).ok, false);
  assert.equal((await send(guest, act(guestFirst, { type: 'check' }))).ok, false);

  host.disconnect();
  const liveReconnect = await connectSeated(baseUrl, roomId, hostCookie);
  assert.deepEqual(views.get(liveReconnect).hand, afterCall.hand);
  assert.equal(views.get(liveReconnect).clock.deadline, afterCall.clock.deadline);

  const initialRemaining = readSnapshot(roomId).clock.remainingMs;
  let checkpoint = initialRemaining;
  for (let tries = 0; tries < 30 && checkpoint >= initialRemaining - 500; tries++) {
    await delay(75);
    checkpoint = readSnapshot(roomId).clock.remainingMs;
  }
  assert.ok(checkpoint < initialRemaining - 500 && checkpoint > 0, 'Live clock checkpoint should capture elapsed time');

  const guestBeforeRestart = views.get(guest);
  guest.disconnect();
  liveReconnect.disconnect();
  await stopServer();
  const saved = readSnapshot(roomId);
  assert.ok(saved.members.every((member) => /^[a-f0-9]{64}$/.test(member.tokenHash)));
  const savedJson = JSON.stringify(saved);
  assert.ok(!savedJson.includes(hostCookie.split('=')[1]));
  assert.ok(!savedJson.includes(guestCookie.split('=')[1]));
  const { deck, cursor } = saved.hand;
  const expectedBoard = [deck[cursor + 1], deck[cursor + 2], deck[cursor + 3], deck[cursor + 5], deck[cursor + 7]];

  baseUrl = `http://127.0.0.1:${await startServer()}`;
  const restored = await connectSeated(baseUrl, roomId, hostCookie);
  guest = await connectSeated(baseUrl, roomId, guestCookie);
  const recovered = views.get(restored);
  assert.deepEqual(recovered.hand, afterCall.hand);
  assert.deepEqual(recovered.ledger, afterCall.ledger);
  assert.deepEqual(recovered.players, afterCall.players);
  assert.deepEqual(views.get(guest).hand, guestBeforeRestart.hand);
  assert.equal(recovered.version, afterCall.version + 1);
  assert.deepEqual(recovered.clock, { turnSeconds: 30, paused: true, recovered: true, deadline: null,
    remainingMs: saved.clock.remainingMs });
  assert.deepEqual(await send(restored, call), { ok: true });
  assert.deepEqual(await send(restored, approveBuyIn), { ok: true });
  assert.equal((await send(guest, act(views.get(guest), { type: 'check' }))).ok, false);
  assert.deepEqual(views.get(restored), recovered);
  assert.deepEqual(await send(restored, command(recovered, { type: 'resume' })), { ok: true });
  let current = views.get(restored);
  assert.equal(current.clock.recovered, false);
  assert.ok(current.clock.remainingMs > 0 && current.clock.remainingMs <= saved.clock.remainingMs);
  for (let step = 0; step < 8 && current.hand.street !== 'complete'; step++) {
    const actingClient = current.hand.actor === current.viewerId ? restored : guest;
    const acting = await waitForView(actingClient, (view) => view.version === current.version);
    assert.equal(acting.hand.legal.check, true);
    assert.deepEqual(await send(actingClient, act(acting, { type: 'check' })), { ok: true });
    current = await waitForView(restored, (view) => view.version > current.version);
  }
  assert.equal(current.hand.street, 'complete');
  assert.deepEqual(current.hand.board, expectedBoard);
  assert.equal(current.players.reduce((sum, player) => sum + player.stack, 0), 2000);
  assert.equal(current.ledger.balances.reduce((sum, balance) => sum + balance.profitLoss, 0), 0);
  assert.equal(Object.values(current.hand.payouts).reduce((sum, chips) => sum + chips, 0), 20);
  assert.equal(cardsOf(current, false).length, 2);
  const firstHistory = await history(restored);
  assert.equal(firstHistory.hands.length, 1);
  assert.deepEqual(firstHistory.hands[0].board, expectedBoard);
  assert.deepEqual(firstHistory.hands[0].actions.filter((action) => action.type === 'call'), [
    { playerId: current.viewerId, street: 'preflop', type: 'call', amount: 5, timedOut: false },
  ]);
  assert.equal(firstHistory.hands[0].actions.length, 8);
  assert.ok(firstHistory.hands[0].players.every(({ cards }) => cards.length === 2));
  assert.equal(Object.hasOwn(firstHistory.hands[0], 'deck'), false);
  assert.equal(Object.hasOwn(firstHistory.hands[0], 'burns'), false);

  assert.deepEqual(await send(restored, command(current, { type: 'deal' })), { ok: true });
  const second = await waitForView(guest, (view) => view.handNumber === 2);
  assert.notEqual(second.hand.id, first.hand.id);
  assert.equal(second.hand.actor, second.viewerId);
  assert.equal(second.hand.positions.button, 1);
  assert.equal((await send(guest, { ...act(second, { type: 'fold' }), handId: first.hand.id })).ok, false);
  assert.deepEqual(await send(guest, act(second, { type: 'fold' })), { ok: true });
  const ended = await waitForView(restored, (view) => view.handNumber === 2 && view.hand.street === 'complete');
  assert.deepEqual(cardsOf(ended, false), []);
  // The pause stops while a player is away and starts again when they return.
  assert.ok(ended.nextDealMs > 4000 && ended.nextDealMs <= 5000);
  guest.disconnect();
  await waitForView(restored, (view) => view.nextDealMs === null);
  guest = await connectSeated(baseUrl, roomId, guestCookie);
  await waitForView(restored, (view) => view.nextDealMs > 4000);
  const third = await waitForView(restored, (view) => view.handNumber === 3, 7000);
  assert.equal(third.nextDealMs, null);
  assert.equal(third.hand.actor, third.viewerId);
  assert.deepEqual(await send(restored, act(third, { type: 'fold' })), { ok: true });
  const finished = await waitForView(restored, (view) => view.handNumber === 3 && view.hand.street === 'complete');
  const historyBeforeRestart = await history(guest);
  assert.deepEqual(historyBeforeRestart.hands.map(({ number }) => number), [3, 2, 1]);
  assert.deepEqual(historyBeforeRestart.hands[1].players.map(({ cards }) => cards.length), [0, 2]);
  assert.equal((await history(guest, -1)).ok, false);
  assert.deepEqual((await history(guest, 2)).hands.map(({ number }) => number), [1]);
  assert.deepEqual(await send(restored, command(finished, { type: 'end-session' })), { ok: true });

  const backupPath = join(directory, 'restored.sqlite');
  const savedBeforeBackup = readSnapshot(roomId);
  await backupDatabase(databasePath, backupPath);
  await assert.rejects(() => backupDatabase(databasePath, backupPath));
  await assert.rejects(() => backupDatabase(databasePath, databasePath));
  await stopServer();
  databasePath = backupPath;
  assert.deepEqual(readSnapshot(roomId), savedBeforeBackup);
  baseUrl = `http://127.0.0.1:${await startServer()}`;
  const finalGuest = await connectSeated(baseUrl, roomId, guestCookie);
  assert.equal(views.get(finalGuest).ended, true);
  assert.deepEqual(await history(finalGuest), historyBeforeRestart);
  for (let index = 0; index < 62; index++) {
    await history(finalGuest);
  }
  assert.deepEqual(await history(finalGuest), { ok: false, error: 'Too many requests. Wait a moment and try again.' });
}

try {
  const port = await startServer();
  const baseUrl = `http://127.0.0.1:${port}`;
  const homepage = await fetch(baseUrl);
  assert.equal(homepage.status, 200);
  assert.match(homepage.headers.get('content-type'), /text\/html/);
  assert.match(homepage.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const html = await homepage.text();
  assert.match(html, /Brazy Poker/);
  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)[1];
  const javascript = await fetch(baseUrl + script);
  assert.equal(javascript.status, 200);
  assert.match(javascript.headers.get('content-type'), /javascript/);
  assert.match(javascript.headers.get('cache-control'), /immutable/);
  assert.equal((await fetch(baseUrl + script, { method: 'HEAD' })).status, 200);
  const deepLink = await fetch(baseUrl + '/room/' + 'a'.repeat(24));
  assert.equal(await deepLink.text(), html);
  for (const path of ['/package.json', '/.env', '/src/index.ts', '/data/rooms.sqlite', '/assets/rooms.sqlite', '/assets/missing.js']) {
    assert.equal((await fetch(baseUrl + path)).status, 404);
  }
  const health = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
  assert.equal((await fetch(`http://127.0.0.1:${port}/missing`)).status, 404);
  await new Promise((resolve, reject) => {
    socket = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
    const timeout = setTimeout(() => reject(new Error('Socket handshake timed out')), 5000);
    socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('WebSocket failed')); });
    socket.addEventListener('message', ({ data }) => {
      if (data.startsWith('0')) socket.send('40');
      if (data.startsWith('42')) {
        try {
          assert.deepEqual(JSON.parse(data.slice(2)), ['server:ready', { protocolVersion: 5 }]);
          clearTimeout(timeout); resolve();
        } catch (error) { clearTimeout(timeout); reject(error); }
      }
    });
  });
  for (let i = 0; i < 20; i++) {
    const deck = createShuffledDeck();
    assert.equal(deck.length, 52);
    assert.equal(new Set(deck).size, 52);
  }
  await verifyMultiplayer(`http://127.0.0.1:${port}`);
  console.log('Smoke passed: production pages, origin/cookies, private files, failed saves, restart recovery, backup restore and request limits.');
} finally {
  for (const client of clients) client.disconnect();
  socket?.close();
  await stopServer();
  rmSync(directory, { recursive: true, force: true });
}
