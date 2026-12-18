import { expect, it } from 'vitest';
import { serverConfig } from '../src/config.js';

it('requires explicit HTTPS origin and persistent storage for a public production server', () => {
  const env = { NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://poker.example.com', POKER_DB_PATH: '/data/rooms.sqlite' };
  expect(serverConfig(env)).toMatchObject({ secureCookies: true, host: '0.0.0.0', origin: env.PUBLIC_ORIGIN });
  expect(() => serverConfig({ ...env, PUBLIC_ORIGIN: '' })).toThrow('PUBLIC_ORIGIN');
  expect(() => serverConfig({ ...env, PUBLIC_ORIGIN: 'http://poker.example.com' })).toThrow('HTTPS');
  expect(() => serverConfig({ ...env, PUBLIC_ORIGIN: 'https://poker.example.com/path' })).toThrow('origin');
  expect(() => serverConfig({ ...env, COOKIE_SECURE: '0' })).toThrow('secure cookies');
  expect(() => serverConfig({ ...env, POKER_DB_PATH: ':memory:' })).toThrow('persistent storage');
  expect(() => serverConfig({ ...env, PORT: 'nonsense' })).toThrow('PORT');
});
