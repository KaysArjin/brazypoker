import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export function serverConfig(env: NodeJS.ProcessEnv = process.env) {
  const production = env.NODE_ENV === 'production';
  const port = Number(env.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be between 0 and 65535.');

  let origin: string | null = null;
  if (env.PUBLIC_ORIGIN) {
    const url = new URL(env.PUBLIC_ORIGIN);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('PUBLIC_ORIGIN must contain only the site origin.');
    }
    origin = url.origin;
  }
  if (production && !origin) throw new Error('Set PUBLIC_ORIGIN before starting production.');
  if (production && origin?.startsWith('http:') && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)) {
    throw new Error('Production PUBLIC_ORIGIN must use HTTPS.');
  }
  if (env.COOKIE_SECURE !== undefined && !['0', '1'].includes(env.COOKIE_SECURE)) {
    throw new Error('COOKIE_SECURE must be 0 or 1.');
  }
  const secureCookies = env.COOKIE_SECURE === undefined ? origin?.startsWith('https:') === true : env.COOKIE_SECURE === '1';
  if (production && origin?.startsWith('https:') && !secureCookies) {
    throw new Error('HTTPS production requires secure cookies.');
  }

  const databasePath = env.POKER_DB_PATH ?? fileURLToPath(new URL('../data/rooms.sqlite', import.meta.url));
  if (production && (!env.POKER_DB_PATH || !isAbsolute(databasePath))) {
    throw new Error('Set POKER_DB_PATH to an absolute path on persistent storage.');
  }

  return {
    production, port, origin, secureCookies, databasePath,
    host: env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1'),
    webRoot: production ? fileURLToPath(new URL('../../web/dist/', import.meta.url)) : null,
  };
}
