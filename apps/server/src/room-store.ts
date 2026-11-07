import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RoomError } from './room-input.js';
import { Room, roomIdPattern, type RoomSnapshot } from './room.js';

export interface RoomStorage {
  load(): RoomSnapshot[];
  save(snapshot: RoomSnapshot, previousVersion: number | null): void;
}

export class SqliteRoomStore implements RoomStorage {
  readonly #database: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.#database = new DatabaseSync(path, { timeout: 1000 });
    this.#database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        snapshot TEXT NOT NULL
      ) STRICT;
    `);
  }

  load(): RoomSnapshot[] {
    const rows = this.#database.prepare('SELECT id, version, snapshot FROM rooms').all();
    return rows.map(({ id, version, snapshot }) => {
      if (typeof snapshot !== 'string') throw new Error('Saved room snapshot is missing.');
      let room: RoomSnapshot | null;
      try {
        room = JSON.parse(snapshot) as RoomSnapshot | null;
      } catch {
        throw new Error('Saved room snapshot contains invalid JSON.');
      }
      if (!room || room.format !== 1 || room.id !== id || !roomIdPattern.test(room.id)
        || room.version !== version || !Number.isSafeInteger(room.version) || room.version < 0) {
        throw new Error('Saved room snapshot has an unsupported format or version.');
      }
      return room;
    });
  }

  save(room: RoomSnapshot, previousVersion: number | null): void {
    const snapshot = JSON.stringify(room);
    if (previousVersion === null) {
      this.#database.prepare('INSERT INTO rooms (id, version, snapshot) VALUES (?, ?, ?)')
        .run(room.id, room.version, snapshot);
      return;
    }
    const result = this.#database.prepare('UPDATE rooms SET version = ?, snapshot = ? WHERE id = ? AND version = ?')
      .run(room.version, snapshot, room.id, previousVersion);
    if (result.changes !== 1) throw new Error('Saved room changed outside this server.');
  }

  close(): void {
    this.#database.close();
  }
}

export class RoomSaveError extends RoomError {
  constructor(cause: unknown) {
    super('The room could not be saved. Try again.', 503);
    this.cause = cause;
  }
}

export class RoomDirectory {
  readonly #rooms = new Map<string, Room>();
  readonly #storage: RoomStorage;

  constructor(storage: RoomStorage) {
    this.#storage = storage;
    for (const snapshot of storage.load()) {
      const room = Room.recover(snapshot);
      if (room.version !== snapshot.version) this.#save(room, snapshot.version);
      this.#rooms.set(room.id, room);
    }
  }

  get size(): number {
    return this.#rooms.size;
  }

  get(id: string): Room | undefined {
    return this.#rooms.get(id);
  }

  create(nickname: string): { room: Room; token: string } {
    const { room, token } = Room.create(nickname);
    this.#save(room, null);
    this.#rooms.set(room.id, room);
    return { room, token };
  }

  change<T>(id: string, apply: (room: Room) => T): { room: Room; result: T; changed: boolean } {
    const current = this.#rooms.get(id);
    if (!current) throw new RoomError('Room not found.', 404);
    const draft = current.fork();
    const result = apply(draft);
    if (draft.version === current.version) return { room: current, result, changed: false };

    // Keep the live room untouched until SQLite has committed the entire update.
    this.#save(draft, current.version);
    this.#rooms.set(id, draft);
    return { room: draft, result, changed: true };
  }

  checkpointClocks(now: number): void {
    for (const room of this.#rooms.values()) {
      if (room.turnDeadline !== null) this.#save(room, room.version, now);
    }
  }

  #save(room: Room, previousVersion: number | null, now?: number): void {
    try {
      this.#storage.save(room.snapshot(now), previousVersion);
    } catch (error) {
      throw new RoomSaveError(error);
    }
  }
}
