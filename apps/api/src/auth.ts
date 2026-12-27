import { parse } from 'cookie';
import type { CookieOptions, Request, Response } from 'express';
import type { Env } from './types';
import type { User } from '@folio/shared';

const enc = new TextEncoder();
function hex(bytes: ArrayBuffer | Uint8Array): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function unhex(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(value.match(/.{2}/g) ?? [], (b) => parseInt(b, 16));
}
export function constantEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
/** Workers caps PBKDF2 iterations per call. Six independent chained 100k rounds
 * keep each call compatible while requiring 600k sequential PBKDF2 work overall. */
export async function hashPassword(
  password: string,
  salt = hex(crypto.getRandomValues(new Uint8Array(24))),
): Promise<string> {
  let material = enc.encode(password);
  for (let round = 0; round < 6; round++) {
    const key = await crypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveBits']);
    material = new Uint8Array(
      await crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          hash: 'SHA-256',
          iterations: 100000,
          salt: unhex(salt + round.toString(16).padStart(2, '0')),
        },
        key,
        256,
      ),
    );
  }
  return `pbkdf2-chain-sha256$6$100000$${salt}$${hex(material)}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (
    parts.length !== 5 ||
    parts[0] !== 'pbkdf2-chain-sha256' ||
    parts[1] !== '6' ||
    parts[2] !== '100000' ||
    !/^[0-9a-f]{48}$/.test(parts[3])
  )
    return false;
  return constantEqual(await hashPassword(password, parts[3]), stored);
}
export async function digest(value: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(value)));
}
export async function sign(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(value)));
}
const IDLE = 7 * 86400,
  ABSOLUTE = 30 * 86400;
function cookieOptions(env: Env): CookieOptions {
  return {
    httpOnly: true,
    secure: env.ENVIRONMENT !== 'development',
    sameSite: 'strict',
    path: '/',
    maxAge: IDLE * 1000,
  };
}
function cookieName(env: Env) {
  return env.ENVIRONMENT === 'development' ? 'folio_session' : '__Host-folio_session';
}
export async function createSession(res: Response, env: Env, userId: number): Promise<void> {
  const token = hex(crypto.getRandomValues(new Uint8Array(32))),
    now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ? OR absolute_expires_at < ?').bind(
      now,
      now,
    ),
    env.DB.prepare(
      'INSERT INTO sessions(token_hash,user_id,expires_at,absolute_expires_at) VALUES(?,?,?,?)',
    ).bind(await digest(token), userId, now + IDLE, now + ABSOLUTE),
  ]);
  res.cookie(
    cookieName(env),
    `${token}.${await sign(token, env.SESSION_SECRET)}`,
    cookieOptions(env),
  );
}
export async function readSession(
  req: Request,
  res: Response,
  env: Env,
): Promise<{ key: string; user: User } | null> {
  const raw = parse(req.get('Cookie') ?? '')[cookieName(env)];
  if (!raw) return null;
  const [token, signature] = raw.split('.');
  if (
    !/^[a-f0-9]{64}$/.test(token) ||
    !signature ||
    !constantEqual(await sign(token, env.SESSION_SECRET), signature)
  )
    return null;
  const key = await digest(token),
    now = Math.floor(Date.now() / 1000);
  const s = await env.DB.prepare(
    `SELECT s.expires_at, s.absolute_expires_at, u.id, u.name, u.email, u.role,
      u.created_at, u.last_login_at FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.expires_at>? AND s.absolute_expires_at>?`,
  )
    .bind(key, now, now)
    .first<User & { expires_at: number; absolute_expires_at: number }>();
  if (!s) return null;
  const expires = Math.min(now + IDLE, s.absolute_expires_at);
  // Refresh at most once per hour to avoid writes on every authenticated read.
  if (expires - s.expires_at >= 3600) {
    await env.DB.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=?')
      .bind(expires, key)
      .run();
    res.cookie(cookieName(env), raw, { ...cookieOptions(env), maxAge: (expires - now) * 1000 });
  }
  const { expires_at: _idle, absolute_expires_at: _absolute, ...user } = s;
  void _idle;
  void _absolute;
  return { key, user };
}
export function clearSession(res: Response, env: Env): void {
  res.clearCookie(cookieName(env), {
    path: '/',
    secure: env.ENVIRONMENT !== 'development',
    sameSite: 'strict',
  });
}
