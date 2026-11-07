import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import { createShuffledDeck } from '../apps/server/dist/shuffle.js';

const server = spawn(process.execPath, ['apps/server/dist/index.js'], {
  env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'],
});
let socket;
const clients = new Set();
const views = new WeakMap();

function waitForView(client, matches = () => true) {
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
    }, 5000);
    client.on('room:state', received);
  });
}

function connect(baseUrl, roomId, cookie) {
  const client = io(baseUrl, {
    auth: { roomId }, extraHeaders: cookie ? { Cookie: cookie } : {},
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

async function postRoom(baseUrl, path, nickname, origin = baseUrl) {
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
  const guest = await connectSeated(baseUrl, roomId, guestCookie);
  assert.deepEqual(views.get(guest), { status: 'pending' });
  const request = await waitForView(host, (view) => view.joinRequests?.some((entry) => entry.nickname === 'Guest'));

  const send = (client, command) => client.timeout(5000).emitWithAck('room:command', command);
  const command = (view, operation) => ({ requestId: crypto.randomUUID(), expectedVersion: view.version, ...operation });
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

  assert.deepEqual(await send(host, command(views.get(host), { type: 'deal' })), { ok: true });
  const first = await waitForView(host, (view) => view.handNumber === 1);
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
  const restored = await connectSeated(baseUrl, roomId, hostCookie);
  assert.deepEqual(views.get(restored), afterCall);
  let current = afterCall;
  for (let step = 0; step < 8 && current.hand.street !== 'complete'; step++) {
    const actingClient = current.hand.actor === current.viewerId ? restored : guest;
    const acting = await waitForView(actingClient, (view) => view.version === current.version);
    assert.equal(acting.hand.legal.check, true);
    assert.deepEqual(await send(actingClient, act(acting, { type: 'check' })), { ok: true });
    current = await waitForView(restored, (view) => view.version > current.version);
  }
  assert.equal(current.hand.street, 'complete');
  assert.equal(current.hand.board.length, 5);
  assert.equal(current.players.reduce((sum, player) => sum + player.stack, 0), 2000);
  assert.equal(current.ledger.balances.reduce((sum, balance) => sum + balance.profitLoss, 0), 0);
  assert.equal(Object.values(current.hand.payouts).reduce((sum, chips) => sum + chips, 0), 20);
  assert.equal(cardsOf(current, false).length, 2);

  assert.deepEqual(await send(restored, command(current, { type: 'deal' })), { ok: true });
  const second = await waitForView(guest, (view) => view.handNumber === 2);
  assert.notEqual(second.hand.id, first.hand.id);
  assert.equal(second.hand.actor, second.viewerId);
  assert.equal(second.hand.positions.button, 1);
  assert.equal((await send(guest, { ...act(second, { type: 'fold' }), handId: first.hand.id })).ok, false);
  assert.deepEqual(await send(guest, act(second, { type: 'fold' })), { ok: true });
  const ended = await waitForView(restored, (view) => view.handNumber === 2 && view.hand.street === 'complete');
  assert.deepEqual(cardsOf(ended, false), []);
}

try {
  const port = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Server startup timed out')), 10_000);
    server.once('error', reject);
    server.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`Server exited: ${code}`)); });
    let output = '';
    server.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/listening on (\d+)/);
      if (match) { clearTimeout(timeout); resolve(Number(match[1])); }
    });
    server.stderr.on('data', (chunk) => process.stderr.write(chunk));
  });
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
          assert.deepEqual(JSON.parse(data.slice(2)), ['server:ready', { protocolVersion: 3 }]);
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
  console.log('Smoke passed: HTTP, Socket.IO, deck generation, room admission, private cards, duplicate and stale commands, reconnect, payout, and next hand.');
} finally {
  for (const client of clients) client.disconnect();
  socket?.close();
  server.kill();
}
