import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  registrationInput,
  loginInput,
  profileInput,
  passwordChangeInput,
  listQuery,
  type AuthStatus,
} from '@folio/shared';
import type { Env } from './types';
import {
  hashPassword,
  verifyPassword,
  sign,
  createSession,
  readSession,
  clearSession,
} from './auth';

export function createAuthRoutes(env: Env) {
  const routes = Router({ caseSensitive: true, strict: true });
  const fields = 'id,name,email,role,created_at,last_login_at';
  const empty = z.object({}).strict();
  const now = () => new Date().toISOString();
  const fail = (res: Response, code: string, message: string, status: number) =>
    res.status(status).json({ error: { code, message } });
  const defaults = [
    ['cat_salary', 'Salary', 'income'],
    ['cat_freelance', 'Freelance', 'income'],
    ['cat_interest', 'Interest', 'income'],
    ['cat_income_other', 'Other', 'income'],
    ['cat_rent', 'Rent', 'expense'],
    ['cat_food', 'Food', 'expense'],
    ['cat_transport', 'Transport', 'expense'],
    ['cat_utilities', 'Utilities', 'expense'],
    ['cat_shopping', 'Shopping', 'expense'],
    ['cat_health', 'Health', 'expense'],
    ['cat_education', 'Education', 'expense'],
    ['cat_entertainment', 'Entertainment', 'expense'],
    ['cat_emi', 'EMI', 'expense'],
    ['cat_expense_other', 'Other', 'expense'],
  ];
  async function attemptKey(req: Request, scope: string) {
    return sign(`auth:${scope}:${req.get('CF-Connecting-IP') ?? 'local'}`, env.SESSION_SECRET);
  }
  async function checkLock(req: Request, res: Response, scope: string) {
    const row = await env.DB.prepare('SELECT locked_until FROM login_attempts WHERE key=?')
      .bind(await attemptKey(req, scope))
      .first<{ locked_until: number }>();
    if (row && row.locked_until > Date.now()) {
      res.set('Retry-After', String(Math.ceil((row.locked_until - Date.now()) / 1000)));
      return false;
    }
    return true;
  }
  async function recordAttempt(req: Request, scope: string, limit = 5) {
    const t = Date.now();
    await env.DB.prepare(
      `INSERT INTO login_attempts(key,failures,window_start,locked_until) VALUES(?,1,?,0)
     ON CONFLICT(key) DO UPDATE SET failures=CASE WHEN window_start<? THEN 1 ELSE failures+1 END,
     window_start=CASE WHEN window_start<? THEN ? ELSE window_start END,
     locked_until=CASE WHEN window_start>=? AND failures+1>=? THEN ? ELSE 0 END`,
    )
      .bind(
        await attemptKey(req, scope),
        t,
        t - 900000,
        t - 900000,
        t,
        t - 900000,
        limit,
        t + 900000,
      )
      .run();
  }
  const locked = (res: Response) =>
    fail(res, 'LOCKED', 'Too many attempts. Try again in 15 minutes.', 429);

  routes.get('/auth/status', async (req, res) => {
    const owner = await env.DB.prepare('SELECT email FROM users WHERE id=1').first<{
      email: string | null;
    }>();
    const session = await readSession(req, res, env);
    return res.json({
      needs_setup: !owner,
      legacy_owner: !!owner && owner.email === null,
      registration_open: !!owner?.email,
      authenticated: !!session,
      user: session?.user ?? null,
    } satisfies AuthStatus);
  });

  routes.post('/auth/setup', async (req, res) => {
    if (!(await checkLock(req, res, 'setup'))) return locked(res);
    const body = registrationInput.parse(req.body);
    if (await env.DB.prepare('SELECT id FROM users WHERE id=1').first())
      return fail(res, 'SETUP_COMPLETE', 'The owner account is already configured', 409);
    await recordAttempt(req, 'setup');
    const stamp = now();
    await env.DB.prepare(
      "INSERT INTO users(id,name,email,role,password_hash,created_at,last_login_at) VALUES(1,?,?,'admin',?,?,?)",
    )
      .bind(body.name, body.email, await hashPassword(body.password), stamp, stamp)
      .run();
    await createSession(res, env, 1);
    return res.status(201).json({ ok: true });
  });

  routes.post('/auth/register', async (req, res) => {
    if (!(await checkLock(req, res, 'register'))) return locked(res);
    const body = registrationInput.parse(req.body);
    const owner = await env.DB.prepare('SELECT email FROM users WHERE id=1').first<{
      email: string | null;
    }>();
    if (!owner?.email)
      return fail(
        res,
        'SETUP_REQUIRED',
        'The owner must finish account setup before registration opens.',
        409,
      );
    await recordAttempt(req, 'register');
    const stamp = now();
    // User creation and private default categories commit together. No owner data is copied.
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO users(name,email,role,password_hash,created_at,last_login_at) VALUES(?,?,'user',?,?,?)",
      ).bind(body.name, body.email, await hashPassword(body.password), stamp, stamp),
      env.DB.prepare(
        `INSERT INTO categories(id,user_id,name,type,created_at)
       SELECT u.id||':'||json_extract(d.value,'$[0]'),u.id,
         json_extract(d.value,'$[1]'),json_extract(d.value,'$[2]'),?
       FROM users u,json_each(?) d WHERE u.email=?`,
      ).bind(stamp, JSON.stringify(defaults), body.email),
    ]);
    const user = await env.DB.prepare('SELECT id FROM users WHERE email=?')
      .bind(body.email)
      .first<{ id: number }>();
    await createSession(res, env, user!.id);
    return res.status(201).json({ ok: true });
  });

  routes.post('/auth/login', async (req, res) => {
    const body = loginInput.parse(req.body);
    const scope = `login:${body.email ?? 'legacy-owner'}`;
    if (!(await checkLock(req, res, scope)) || !(await checkLock(req, res, 'login-ip')))
      return locked(res);
    await recordAttempt(req, 'login-ip', 30);
    const user = await env.DB.prepare(
      body.email
        ? 'SELECT id,password_hash FROM users WHERE email=?'
        : 'SELECT id,password_hash FROM users WHERE id=1 AND email IS NULL',
    )
      .bind(...(body.email ? [body.email] : []))
      .first<{ id: number; password_hash: string }>();
    // Unknown emails perform the same expensive password work as known accounts.
    const dummy = `pbkdf2-chain-sha256$6$100000$${'0'.repeat(48)}$${'0'.repeat(64)}`;
    const valid = await verifyPassword(body.password, user?.password_hash ?? dummy);
    if (!user || !valid) {
      await recordAttempt(req, scope);
      return fail(res, 'INVALID_CREDENTIALS', 'Email or password is incorrect', 401);
    }
    await env.DB.batch([
      env.DB.prepare('DELETE FROM login_attempts WHERE key=?').bind(await attemptKey(req, scope)),
      env.DB.prepare('UPDATE users SET last_login_at=? WHERE id=?').bind(now(), user.id),
    ]);
    await createSession(res, env, user.id);
    return res.json({ ok: true });
  });

  routes.post('/auth/profile', async (req, res) => {
    const body = profileInput.parse(req.body);
    const user = res.locals.user;
    if (user.id !== 1 || user.email !== null)
      return fail(res, 'PROFILE_COMPLETE', 'Your account already has a login email', 409);
    const result = await env.DB.prepare(
      'UPDATE users SET name=?,email=? WHERE id=? AND email IS NULL',
    )
      .bind(body.name, body.email, user.id)
      .run();
    if (!result.meta.changes)
      return fail(res, 'PROFILE_COMPLETE', 'Your account already has a login email', 409);
    return res.json({ ok: true });
  });

  routes.post('/auth/logout', async (req, res) => {
    empty.parse(req.body);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash=? AND user_id=?')
      .bind(res.locals.session, res.locals.user.id)
      .run();
    clearSession(res, env);
    return res.json({ ok: true });
  });
  routes.post('/auth/logout-all', async (req, res) => {
    empty.parse(req.body);
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(res.locals.user.id).run();
    clearSession(res, env);
    return res.json({ ok: true });
  });
  routes.post('/auth/password', async (req, res) => {
    const id = res.locals.user.id,
      scope = `password:${id}`;
    if (!(await checkLock(req, res, scope))) return locked(res);
    const body = passwordChangeInput.parse(req.body);
    const user = await env.DB.prepare('SELECT password_hash FROM users WHERE id=?')
      .bind(id)
      .first<{ password_hash: string }>();
    if (!user || !(await verifyPassword(body.current_password, user.password_hash))) {
      await recordAttempt(req, scope);
      return fail(res, 'INVALID_CREDENTIALS', 'Current password is incorrect', 401);
    }
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET password_hash=? WHERE id=?').bind(
        await hashPassword(body.new_password),
        id,
      ),
      env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id),
      env.DB.prepare('DELETE FROM login_attempts WHERE key=?').bind(await attemptKey(req, scope)),
    ]);
    await createSession(res, env, id);
    return res.json({ ok: true });
  });

  routes.get('/admin/users', async (req, res) => {
    if (res.locals.user.role !== 'admin')
      return fail(res, 'FORBIDDEN', 'Administrator access is required', 403);
    const q = listQuery.extend({ search: z.string().trim().max(120).default('') }).parse(req.query);
    const search = q.search.toLowerCase(),
      t = Math.floor(Date.now() / 1000);
    const where = "instr(lower(name),?)>0 OR instr(lower(COALESCE(email,'')),?)>0";
    const [list, count, stats] = await env.DB.batch<Record<string, unknown>>([
      env.DB.prepare(
        `SELECT ${fields},(SELECT COUNT(*) FROM sessions s WHERE s.user_id=users.id
        AND s.expires_at>? AND s.absolute_expires_at>?) AS active_sessions
       FROM users WHERE ${where} ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`,
      ).bind(t, t, search, search, q.limit, (q.page - 1) * q.limit),
      env.DB.prepare(`SELECT COUNT(*) AS total FROM users WHERE ${where}`).bind(search, search),
      env.DB.prepare(
        `SELECT COUNT(*) AS users,SUM(CASE WHEN role='admin' THEN 1 ELSE 0 END) AS admins,
       (SELECT COUNT(DISTINCT user_id) FROM sessions WHERE expires_at>? AND absolute_expires_at>?) AS signed_in_users FROM users`,
      ).bind(t, t),
    ]);
    return res.json({
      data: list.results,
      total: count.results[0].total,
      page: q.page,
      limit: q.limit,
      stats: stats.results[0],
    });
  });

  return routes;
}
