import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  registrationInput,
  profileInput,
  onboardingInput,
  otpRequestInput,
  otpVerifyInput,
  listQuery,
  type AuthStatus,
  type SessionSummary,
} from '@folio/shared';
import type { Env } from './types';
import { sign, createSession, readSession, clearSession } from './auth';
import { consumeOtp, localDevelopment, otpChannels, requestOtp } from './otp';

export function createAuthRoutes(env: Env) {
  const routes = Router({ caseSensitive: true, strict: true });
  const fields = 'id,name,mobile,role,created_at,last_login_at';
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
  routes.get('/auth/status', async (req, res) => {
    const session = await readSession(req, res, env);
    const preferences = session?.user.mobile
      ? await env.DB.prepare('SELECT onboarding FROM users WHERE id=?')
          .bind(session.user.id)
          .first<string>('onboarding')
      : null;
    return res.json({
      needs_setup: !session && !(await env.DB.prepare('SELECT id FROM users WHERE id=1').first()),
      authenticated: !!session,
      otp_channels: otpChannels(env),
      user:
        session && preferences
          ? { ...session.user, onboarding: onboardingInput.parse(JSON.parse(preferences)) }
          : (session?.user ?? null),
    } satisfies AuthStatus);
  });

  routes.post('/auth/otp/request', async (req, res) => {
    const { mobile, channel } = otpRequestInput.parse(req.body);
    const session = await readSession(req, res, env);
    if (session?.user.mobile)
      return fail(res, 'SIGNED_IN', 'Sign out before switching accounts.', 409);
    return requestOtp(env, req, res, mobile, session?.key ?? 'login', channel);
  });

  routes.post('/auth/otp/verify', async (req, res) => {
    const input = otpVerifyInput.parse(req.body);
    const { mobile, challenge_id } = input;
    const session = await readSession(req, res, env);
    if (session?.user.mobile)
      return fail(res, 'SIGNED_IN', 'Sign out before switching accounts.', 409);
    if (!(await consumeOtp(env, req, res, input, session?.key ?? 'login'))) return;
    const stamp = now();
    // Only an existing signed session or a trusted operator's number reservation
    // can enroll an old workspace. No public input selects a user ID.
    const account = await env.DB.prepare('SELECT id,mobile_verified_at FROM users WHERE mobile=?')
      .bind(mobile)
      .first<{ id: number; mobile_verified_at: string | null }>();
    if (session || (account && !account.mobile_verified_at)) {
      const id = session?.user.id ?? account!.id;
      const t = Math.floor(Date.now() / 1000);
      const linked = await env.DB.prepare(
        `UPDATE users SET mobile=?, mobile_verified_at=?, last_login_at=?, password_hash='', email=?
         WHERE id=? AND mobile_verified_at IS NULL AND
          ((mobile IS NULL AND EXISTS(SELECT 1 FROM sessions WHERE user_id=users.id AND token_hash=?
             AND expires_at>? AND absolute_expires_at>?)) OR mobile=?)`,
      )
        .bind(
          mobile,
          stamp,
          stamp,
          'mobile:' + crypto.randomUUID(),
          id,
          session?.key ?? '',
          t,
          t,
          mobile,
        )
        .run();
      if (!linked.meta.changes)
        return fail(
          res,
          'ENROLLMENT_FAILED',
          'Unable to link this number. Check your workspace or contact the administrator.',
          409,
        );
      await createSession(res, env, id);
    } else if (account) {
      await env.DB.prepare('UPDATE users SET last_login_at=? WHERE id=?')
        .bind(stamp, account.id)
        .run();
      await createSession(res, env, account.id);
    } else {
      // Reveal whether a workspace exists only after verifying the number.
      const ticket = crypto.randomUUID();
      const result = await env.DB.prepare(
        'UPDATE otp_challenges SET ticket_hash=?,expires_at=? WHERE mobile=? AND challenge_id=?',
      )
        .bind(
          await sign('register:' + ticket, env.SESSION_SECRET),
          Math.floor(Date.now() / 1000) + 300,
          mobile,
          challenge_id,
        )
        .run();
      if (!result.meta.changes) return fail(res, 'EXPIRED', 'Request a fresh code.', 401);
      return res.json({ ticket });
    }
    return res.json({ ok: true });
  });

  routes.post('/auth/register', async (req, res) => {
    const { mobile, ticket, name } = registrationInput.parse(req.body);
    if (await readSession(req, res, env))
      return fail(res, 'SIGNED_IN', 'Sign out before switching accounts.', 409);
    const used = await env.DB.prepare(
      'UPDATE otp_challenges SET ticket_hash=NULL WHERE mobile=? AND ticket_hash=? AND expires_at>?',
    )
      .bind(
        mobile,
        await sign('register:' + ticket, env.SESSION_SECRET),
        Math.floor(Date.now() / 1000),
      )
      .run();
    if (!used.meta.changes)
      return fail(res, 'EXPIRED', 'Verify your mobile number again to continue.', 401);
    const first = !(await env.DB.prepare('SELECT id FROM users WHERE id=1').first());
    if (
      first &&
      (!localDevelopment(env) || env.FOLIO_OWNER_MOBILE) &&
      env.FOLIO_OWNER_MOBILE !== mobile
    )
      return fail(res, 'SETUP_REQUIRED', 'The administrator must finish setup first.', 409);
    const stamp = now();
    // The old NOT NULL/CHECK constraints are still used by the other Worker.
    // An opaque non-address and empty hash cannot authenticate on that version.
    const create = env.DB.prepare(
      `INSERT INTO users(id,name,mobile,mobile_verified_at,email,role,password_hash,created_at,last_login_at,onboarding)
       VALUES(?,?,?,?,?,?,'',?,?,?) RETURNING id`,
    ).bind(
      first ? 1 : null,
      name,
      mobile,
      stamp,
      'mobile:' + crypto.randomUUID(),
      first ? 'admin' : 'user',
      stamp,
      stamp,
      JSON.stringify({ stage: 'interests', interests: [] }),
    );
    const statements = [create];
    // Initial migrations already seed the owner's categories.
    if (!first)
      statements.push(
        env.DB.prepare(
          `INSERT INTO categories(id,user_id,name,type,created_at)
       SELECT u.id||':'||json_extract(d.value,'$[0]'),u.id,
         json_extract(d.value,'$[1]'),json_extract(d.value,'$[2]'),?
       FROM users u,json_each(?) d WHERE u.mobile=?`,
        ).bind(stamp, JSON.stringify(defaults), mobile),
      );
    const [user] = await env.DB.batch<{ id: number }>(statements);
    await createSession(res, env, user.results[0].id);
    return res.status(201).json({ ok: true });
  });

  routes.put('/profile', async (req, res) => {
    const { name } = profileInput.parse(req.body);
    await env.DB.prepare('UPDATE users SET name=? WHERE id=?').bind(name, res.locals.user.id).run();
    return res.json({ name });
  });
  routes.put('/profile/onboarding', async (req, res) => {
    const preferences = onboardingInput.parse(req.body);
    await env.DB.prepare('UPDATE users SET onboarding=? WHERE id=?')
      .bind(JSON.stringify(preferences), res.locals.user.id)
      .run();
    return res.json(preferences);
  });
  routes.get('/profile/sessions', async (_req, res) => {
    const t = Math.floor(Date.now() / 1000);
    const other = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM sessions WHERE user_id=? AND token_hash<>?
       AND expires_at>? AND absolute_expires_at>?`,
    )
      .bind(res.locals.user.id, res.locals.session, t, t)
      .first<number>('total');
    return res.json({
      other_sessions: other ?? 0,
      last_login_at: res.locals.user.last_login_at,
    } satisfies SessionSummary);
  });
  routes.post('/auth/logout-others', async (req, res) => {
    empty.parse(req.body);
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?')
      .bind(res.locals.user.id, res.locals.session)
      .run();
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
  routes.get('/admin/users', async (req, res) => {
    if (res.locals.user.role !== 'admin')
      return fail(res, 'FORBIDDEN', 'Administrator access is required', 403);
    const q = listQuery.extend({ search: z.string().trim().max(120).default('') }).parse(req.query);
    const search = q.search.toLowerCase(),
      t = Math.floor(Date.now() / 1000);
    const where = "instr(lower(name),?)>0 OR instr(COALESCE(mobile,''),?)>0";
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
