import { closeSync, openSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backup, DatabaseSync } from 'node:sqlite';

export async function backupDatabase(source, destination) {
  const input = resolve(source);
  const output = resolve(destination);
  if (input === output) throw new Error('Choose a separate backup file.');

  const database = new DatabaseSync(input, { readOnly: true, timeout: 1000 });
  let reserved = false;
  try {
    closeSync(openSync(output, 'wx', 0o600));
    reserved = true;
    await backup(database, output);
    const verification = new DatabaseSync(output, { readOnly: true });
    try {
      const result = verification.prepare('PRAGMA integrity_check').all();
      if (result.length !== 1 || Object.values(result[0])[0] !== 'ok') throw new Error('Backup integrity check failed.');
    } finally {
      verification.close();
    }
  } catch (error) {
    if (reserved) unlinkSync(output);
    throw error;
  } finally {
    database.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const source = process.env.POKER_DB_PATH ?? fileURLToPath(new URL('../apps/server/data/rooms.sqlite', import.meta.url));
  const destination = process.argv[2];
  if (!destination) {
    console.error('Usage: npm run backup -- /absolute/path/to/backup.sqlite');
    process.exitCode = 1;
  } else {
    try {
      await backupDatabase(source, destination);
      console.log('Database backup saved and verified.');
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'Backup failed.');
      process.exitCode = 1;
    }
  }
}
