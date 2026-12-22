import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Server } from 'socket.io';
import type { ClientEvents, ServerEvents } from '@brazypoker/protocol';
import { commandFrom, nicknameFrom, RoomError } from './room-input.js';
import { RoomDirectory, RoomSaveError, SqliteRoomStore } from './room-store.js';
import { roomIdPattern, type Room } from './room.js';
import { serverConfig } from './config.js';
import { responseHeaders, webHandler } from './web.js';
import { RateLimit } from './rate-limit.js';

const config = serverConfig();
const serveWeb = config.webRoot ? webHandler(config.webRoot) : null;
const storage = new SqliteRoomStore(config.databasePath);
const rooms = new RoomDirectory(storage);
const roomLimit = 100;
const timers = new Map<string, { deadline: number; handle: NodeJS.Timeout }>();
// Kept in memory only. After a restart the pause starts again once players reconnect.
const deals = new Map<string, { handId: string; bountyShown: boolean; at: number; handle: NodeJS.Timeout }>();
const foldPauseMs = 5000;
// Leaves time for an all-in board to turn over before players read the result.
const showdownPauseMs = 8000;
const bountyPauseMs = 4000;
// Each extra board turns over after the first.
const extraBoardPauseMs = 3000;
let stopping = false;
const admissions = new RateLimit(60, 60_000);
const connections = new RateLimit(120, 60_000);
const messages = new RateLimit(60, 10_000);

function requireMessageBudget(roomId: string, memberId: string): void {
  if (!messages.allow(roomId + ':' + memberId)) throw new RoomError('Too many requests. Wait a moment and try again.', 429);
}

function sameOrigin(request: IncomingMessage): boolean {
  const { origin, host } = request.headers;
  if (!origin) return true;
  return origin === (config.origin ?? `${config.secureCookies ? 'https' : 'http'}://${host}`);
}

function cookieName(room: Room): string {
  return `poker_${room.id}`;
}

function tokenFrom(request: IncomingMessage, room: Room): string | undefined {
  const prefix = `${cookieName(room)}=`;
  return request.headers.cookie?.split(';').map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(prefix))?.slice(prefix.length);
}

function setRoomCookie(response: ServerResponse, room: Room, token: string): void {
  const secure = config.secureCookies ? '; Secure' : '';
  response.setHeader('Set-Cookie', `${cookieName(room)}=${token}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict${secure}`);
}

async function readNickname(request: IncomingMessage): Promise<string> {
  if (request.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') {
    throw new RoomError('Expected a JSON request.', 415);
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    length += chunk.length;
    if (length > 1024) throw new RoomError('Request is too large.', 413);
    chunks.push(chunk);
  }
  let input: unknown;
  try {
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RoomError('Invalid JSON.');
  }
  return nicknameFrom(input);
}

async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader('Content-Type', 'application/json');
  response.setHeader('Cache-Control', 'no-store');
  responseHeaders(response, config.production);
  if (request.method === 'GET' && request.url === '/health') {
    response.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  const create = request.url === '/api/rooms';
  const invite = request.url?.match(/^\/api\/rooms\/([0-9a-f]{24})\/join$/)?.[1];
  if (request.method !== 'POST' || (!create && !invite)) {
    if (serveWeb && await serveWeb(request, response)) return;
    response.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
    return;
  }

  try {
    if (stopping) throw new RoomError('The server is restarting. Try again.', 503);
    if (!sameOrigin(request)) throw new RoomError('This request came from another site.', 403);
    if (!admissions.allow(request.socket.remoteAddress ?? 'unknown')) {
      response.setHeader('Retry-After', '60');
      throw new RoomError('Too many room requests. Try again in a minute.', 429);
    }
    const nickname = await readNickname(request);
    if (stopping) throw new RoomError('The server is restarting. Try again.', 503);
    if (create) {
      if (rooms.size >= roomLimit) throw new RoomError('The server has reached its room limit.', 503);
      const { room, token } = rooms.create(nickname);
      setRoomCookie(response, room, token);
      response.writeHead(201).end(JSON.stringify({ roomId: room.id }));
      return;
    }

    const joined = rooms.change(invite!, (room) => room.join(nickname, tokenFrom(request, room)));
    setRoomCookie(response, joined.room, joined.result);
    if (joined.changed) broadcast(joined.room);
    response.writeHead(200).end(JSON.stringify({ roomId: joined.room.id }));
  } catch (error) {
    if (!(error instanceof RoomError) || error instanceof RoomSaveError) console.error(error);
    const status = error instanceof RoomError ? error.status : 500;
    const message = error instanceof RoomError ? error.message : 'Unable to process the room request.';
    response.writeHead(status).end(JSON.stringify({ error: message }));
  }
}

const server = createServer((request, response) => {
  void handleRequest(request, response).catch((error: unknown) => {
    console.error(error);
    if (response.headersSent) response.destroy();
    else response.writeHead(500).end(JSON.stringify({ error: 'Unable to process the request.' }));
  });
});
const io = new Server<ClientEvents, ServerEvents, Record<never, never>, { roomId?: string; memberId?: string }>(server, {
  serveClient: false,
  maxHttpBufferSize: 4096,
  allowRequest: (request, accept) => accept(null, sameOrigin(request)
    && connections.allow(request.socket.remoteAddress ?? 'unknown')),
});

function viewFor(room: Room, memberId: string) {
  const deal = deals.get(room.id);
  return room.view(memberId, deal ? Math.max(0, deal.at - Date.now()) : null);
}

function broadcast(room: Room): void {
  for (const socketId of io.sockets.adapter.rooms.get(room.id) ?? []) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket?.data.memberId) continue;
    const view = viewFor(room, socket.data.memberId);
    if (view) {
      socket.emit('room:state', view);
    } else {
      socket.emit('room:declined');
      void socket.leave(room.id);
    }
  }
}

function connectedMembers(roomId: string): Set<string> {
  const members = new Set<string>();
  for (const socketId of io.sockets.adapter.rooms.get(roomId) ?? []) {
    const memberId = io.sockets.sockets.get(socketId)?.data.memberId;
    if (memberId) members.add(memberId);
  }
  return members;
}

/** Starts, keeps or cancels the pause before the next hand. Returns whether players need a new view. */
function scheduleDeal(room: Room): boolean {
  const roomId = room.id;
  const existing = deals.get(roomId);
  const connected = connectedMembers(roomId);
  const hand = room.lastHand;
  // Two people have to be here. Dealing to an empty table would also keep the server awake.
  const ready = !stopping && room.autoDealPlayers().filter((id) => connected.has(id)).length >= 2;
  if (!hand || !ready) {
    clearTimeout(existing?.handle);
    return deals.delete(roomId);
  }
  const { id: handId, showdown, boards, bountyShown } = hand;
  const sameHand = existing?.handId === handId;
  if (sameHand && existing.bountyShown === bountyShown) return false;
  const now = Date.now();
  const at = sameHand ? Math.max(existing.at, now + bountyPauseMs) : now + (showdown ? showdownPauseMs + (boards - 1) * extraBoardPauseMs : foldPauseMs);
  clearTimeout(existing?.handle);
  startDealTimer(roomId, { handId, bountyShown, at });
  return true;
}

function startDealTimer(roomId: string, deal: { handId: string; bountyShown: boolean; at: number }): void {
  const handle = setTimeout(() => {
    if (deals.get(roomId)?.handle !== handle) return;
    deals.delete(roomId);
    try {
      publish(rooms.change(roomId, (room) => room.autoDeal()).room);
    } catch (error) {
      console.error(error);
      if (error instanceof RoomSaveError) startDealTimer(roomId, { ...deal, at: Date.now() + 1000 });
    }
  }, deal.at - Date.now());
  handle.unref();
  deals.set(roomId, { ...deal, handle });
}

function publish(room: Room): void {
  scheduleDeal(room);
  broadcast(room);
  scheduleTurn(room);
}

function scheduleTurn(room: Room, retryDelay = 0): void {
  const roomId = room.id;
  const existing = timers.get(roomId);
  const deadline = room.turnDeadline;
  if (existing?.deadline === deadline) return;
  if (existing) {
    clearTimeout(existing.handle);
    timers.delete(roomId);
  }
  if (deadline === null || stopping) return;

  const handle = setTimeout(() => {
    if (timers.get(roomId)?.handle !== handle) return;
    timers.delete(roomId);
    try {
      advanceExpired(roomId, Date.now());
      scheduleTurn(rooms.get(roomId)!);
    } catch (error) {
      console.error(error);
      if (error instanceof RoomSaveError) scheduleTurn(rooms.get(roomId)!, 1000);
    }
  }, Math.max(retryDelay, deadline - Date.now()));
  handle.unref();
  timers.set(roomId, { deadline, handle });
}

function advanceExpired(roomId: string, now: number): void {
  const deadline = rooms.get(roomId)?.turnDeadline;
  if (deadline == null || now < deadline) return;
  const expired = rooms.change(roomId, (room) => room.expireTurn(now));
  if (expired.changed) publish(expired.room);
}

io.use((socket, next) => {
  const roomId: unknown = socket.handshake.auth.roomId;
  // Unbound sockets can check transport health. They never receive room state.
  if (roomId === undefined) return next();
  if (typeof roomId !== 'string' || !roomIdPattern.test(roomId)) return next(new Error('ROOM_NOT_FOUND'));
  const room = rooms.get(roomId);
  if (!room) return next(new Error('ROOM_NOT_FOUND'));
  const memberId = room.authenticate(tokenFrom(socket.request, room));
  if (!memberId) return next(new Error('JOIN_REQUIRED'));
  socket.data = { roomId, memberId };
  next();
});

io.on('connection', (socket) => {
  socket.emit('server:ready', { protocolVersion: 5 });
  const { roomId, memberId } = socket.data;
  if (!roomId || !memberId) return;
  const room = rooms.get(roomId);
  const view = room && viewFor(room, memberId);
  if (!room || !view) {
    socket.emit('room:declined');
    return;
  }
  void socket.join(roomId);
  if (scheduleDeal(room)) broadcast(room);
  else socket.emit('room:state', view);
  socket.on('disconnect', () => {
    const current = rooms.get(roomId);
    if (current && scheduleDeal(current)) broadcast(current);
  });
  socket.on('room:history', (before, acknowledge) => {
    if (typeof acknowledge !== 'function') return;
    try {
      requireMessageBudget(roomId, memberId);
      const room = rooms.get(roomId);
      if (!room) throw new RoomError('Room not found.', 404);
      acknowledge(room.readHistory(memberId, before));
    } catch (error) {
      if (!(error instanceof RoomError)) console.error(error);
      acknowledge({ ok: false, error: error instanceof RoomError ? error.message : 'Hand history could not be loaded.' });
    }
  });
  socket.on('room:rabbit-hunt', (handId, acknowledge) => {
    if (typeof acknowledge !== 'function') return;
    try {
      requireMessageBudget(roomId, memberId);
      const room = rooms.get(roomId);
      if (!room) throw new RoomError('Room not found.', 404);
      acknowledge({ ok: true, cards: room.rabbitHunt(memberId, handId) });
    } catch (error) {
      if (!(error instanceof RoomError)) console.error(error);
      acknowledge({ ok: false, error: error instanceof RoomError ? error.message : 'The cards could not be shown.' });
    }
  });
  socket.on('room:command', (input, acknowledge) => {
    if (typeof acknowledge !== 'function') return;
    try {
      if (stopping) throw new RoomError('The server is restarting. Try again.', 503);
      requireMessageBudget(roomId, memberId);
      const now = Date.now();
      advanceExpired(roomId, now);
      const command = commandFrom(input);
      const updated = rooms.change(roomId, (room) => room.execute(memberId, command, now));
      if (updated.changed) publish(updated.room);
      acknowledge({ ok: true });
    } catch (error) {
      if (!(error instanceof RoomError) || error instanceof RoomSaveError) console.error(error);
      const room = rooms.get(roomId);
      const current = room && viewFor(room, memberId);
      if (current) socket.emit('room:state', current);
      acknowledge({ ok: false, error: error instanceof RoomError ? error.message : 'The action could not be processed.' });
    }
  });
});

server.listen(config.port, config.host, () => {
  const address = server.address();
  console.log(`Poker server listening on ${typeof address === 'object' ? address?.port : config.port}`);
});

const clockCheckpoint = setInterval(() => {
  if (timers.size === 0) return;
  try {
    rooms.checkpointClocks(Date.now());
  } catch (error) {
    console.error(error);
  }
}, 1000);
clockCheckpoint.unref();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    clearInterval(clockCheckpoint);
    for (const timer of [...timers.values(), ...deals.values()]) clearTimeout(timer.handle);
    deals.clear();
    try {
      rooms.checkpointClocks(Date.now());
    } catch (error) {
      console.error(error);
    }
    void io.close(() => {
      storage.close();
      process.exit(0);
    });
  });
}
