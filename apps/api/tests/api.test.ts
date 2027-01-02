import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { Miniflare } from 'miniflare';
import { applyMigrations } from './database';
import { request } from './http';
import { ownerCredentials, client } from './client';
import { tables } from '../src/data';
import type { Backup, Account, Transaction, Payment, Holding, Dataset } from '@folio/shared';

let mf: Miniflare,
  db: D1Database,
  cookie = '';
const secret = 'unit-test-secret-at-least-thirty-two-characters';
const env = () => ({
  DB: db,
  SESSION_SECRET: secret,
  APP_ORIGIN: 'http://localhost:5173',
  ENVIRONMENT: 'development',
  OTP_MODE: 'test',
});
const { mobile } = ownerCredentials;
async function issue() {
  const issued = await json<{ challenge_id: string; test_code: string }>(
    '/auth/otp/request',
    'POST',
    { mobile },
  );
  return { mobile, challenge_id: issued.challenge_id, code: issued.test_code };
}
async function req(
  path: string,
  method = 'GET',
  body?: unknown,
  options: { cookie?: string; headers?: Record<string, string> } = {},
) {
  const response = await request(
    `http://localhost/api/v1${path}`,
    {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Finance-Client': 'web',
        Origin: 'http://localhost:5173',
        Cookie: options.cookie ?? cookie,
        ...options.headers,
      },
      ...(method !== 'GET' ? { body: JSON.stringify(body ?? {}) } : {}),
    },
    env(),
  );
  const set = response.headers.get('set-cookie');
  if (set && options.cookie === undefined) cookie = set.split(';')[0];
  return response;
}
async function json<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const r = await req(path, method, body);
  expect(r.status, await r.clone().text()).toBeLessThan(300);
  return r.json() as Promise<T>;
}
async function setup() {
  const { ticket } = await json<{ ticket: string }>('/auth/otp/verify', 'POST', await issue());
  await json('/auth/register', 'POST', { ...ownerCredentials, ticket });
}
async function bank(name = 'Checking', currency = 'INR') {
  return json<Account>('/accounts', 'POST', {
    name,
    type: 'bank',
    currency,
    opening_balance: 1000000,
  });
}
beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response("test")}}',
    compatibilityDate: '2025-10-01',
    d1Databases: ['DB'],
  });
  db = (await mf.getD1Database('DB')) as unknown as D1Database;
  await applyMigrations(db);
});
afterAll(async () => {
  await mf?.dispose();
});
beforeEach(async () => {
  cookie = '';
  await db.batch(
    [...tables]
      .reverse()
      .filter((t) => t !== 'categories')
      .map((t) => db.prepare(`DELETE FROM ${t}`))
      .concat([
        db.prepare('DELETE FROM sessions'),
        db.prepare('DELETE FROM users'),
        db.prepare('DELETE FROM login_attempts'),
        db.prepare('DELETE FROM otp_challenges'),
        db.prepare("DELETE FROM categories WHERE user_id<>1 OR id NOT LIKE 'cat_%'"),
        db.prepare('UPDATE categories SET archived=0'),
      ]),
  );
});
describe('authentication and security', () => {
  it('allows setup exactly once and protects resources', async () => {
    expect((await req('/accounts')).status).toBe(401);
    expect(await json('/auth/status')).toEqual({
      needs_setup: true,
      authenticated: false,
      user: null,
    });
    await setup();
    expect((await req('/auth/otp/request', 'POST', { mobile })).status).toBe(409);
    expect((await req('/auth/password', 'POST', {})).status).toBe(404);
    expect((await req('/accounts')).status).toBe(200);
    await json('/auth/logout', 'POST');
    expect((await req('/accounts')).status).toBe(401);
    expect((await req('/auth/login', 'POST', { password: 'obsolete' })).status).toBe(401);
    await json('/auth/otp/verify', 'POST', await issue());
    expect((await req('/accounts')).status).toBe(200);
  });
  it('rejects cross-origin writes, missing CSRF header and invalid JSON inputs', async () => {
    expect(
      (await req('/auth/otp/request', 'POST', { mobile }, { headers: { 'X-Finance-Client': '' } }))
        .status,
    ).toBe(403);
    expect(
      (
        await req(
          '/auth/otp/request',
          'POST',
          { mobile },
          {
            headers: { Origin: 'https://evil.example' },
          },
        )
      ).status,
    ).toBe(403);
    expect((await req('/auth/otp/request', 'POST', { password: 'short' })).status).toBe(400);
  });
  it('returns the API error envelope for malformed JSON over HTTP', async () => {
    const response = await request(
      'http://localhost/api/v1/auth/otp/request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Finance-Client': 'web' },
        body: '{"password":',
      },
      env(),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { code: 'INVALID_JSON', message: 'Invalid JSON request' },
    });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.has('X-Powered-By')).toBe(false);
  });
  it('allows JSON above 100 KB and rejects bodies above the existing 20 MB limit', async () => {
    for (const [size, status, code] of [
      [128 * 1024, 400, 'VALIDATION'],
      [20 * 1024 * 1024, 413, 'TOO_LARGE'],
    ] as const) {
      const response = await request(
        'http://localhost/api/v1/auth/otp/request',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Finance-Client': 'web' },
          body: JSON.stringify({ name: 'x'.repeat(size) }),
        },
        env(),
      );
      expect(response.status).toBe(status);
      const result = (await response.json()) as { error: { code: string } };
      expect(result.error.code).toBe(code);
    }
  });
  it('allows just one concurrent send and charges the mobile budget independently of IP', async () => {
    const send = (ip: number) =>
      req(
        '/auth/otp/request',
        'POST',
        { mobile },
        { headers: { 'CF-Connecting-IP': '192.0.2.' + ip } },
      );
    const results = await Promise.all([send(1), send(2)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 429]);
    for (let ip = 3; ip <= 7; ip++) {
      await db.prepare('UPDATE otp_challenges SET sent_at=0').run();
      expect((await send(ip)).status).toBe(ip === 7 ? 429 : 200);
    }
  });
  it('does not give an unlinked legacy workspace to a newly verified guest', async () => {
    await db
      .prepare(
        "INSERT INTO users(id,name,email,password_hash,role,created_at) VALUES(1,'Original Owner','old@example.test','legacy','admin','2026-01-01')",
      )
      .run();
    await setup();
    expect(await json('/auth/status')).toMatchObject({ user: { id: 2, mobile, role: 'user' } });
    expect(await db.prepare('SELECT mobile FROM users WHERE id=1').first('mobile')).toBeNull();
  });
  it('charges invalid attempts across resends and releases a lock only after timeout', async () => {
    const input = await issue();
    const wrong = (code: string) => (code === '000000' ? '000001' : '000000');
    for (let i = 0; i < 3; i++)
      expect(
        (await req('/auth/otp/verify', 'POST', { ...input, code: wrong(input.code) })).status,
      ).toBe(401);
    expect((await req('/auth/otp/request', 'POST', { mobile: '+91 ' + mobile })).status).toBe(429);
    await db.prepare('UPDATE otp_challenges SET sent_at=0').run();
    const newer = await issue();
    expect((await req('/auth/otp/verify', 'POST', input)).status).toBe(401);
    for (const status of [401, 429])
      expect(
        (await req('/auth/otp/verify', 'POST', { ...newer, code: wrong(newer.code) })).status,
      ).toBe(status);
    expect((await req('/auth/otp/verify', 'POST', newer)).ok).toBe(false);
    await db.prepare('UPDATE otp_challenges SET sent_at=0').run();
    expect((await req('/auth/otp/request', 'POST', { mobile })).status).toBe(429);
    await db.prepare('UPDATE otp_challenges SET last_failure=0').run();
    await setup();
  });
  it('rejects invalid, expired, cross-number and concurrently replayed codes', async () => {
    for (const number of ['1234567890', '999999999', '+1 9000000001', '9000000000,9100000000'])
      expect((await req('/auth/otp/request', 'POST', { mobile: number })).status).toBe(400);
    const input = await issue();
    expect((await req('/auth/otp/verify', 'POST', { ...input, mobile: '9000000002' })).status).toBe(
      401,
    );
    await db.prepare('UPDATE otp_challenges SET expires_at=0,sent_at=0').run();
    expect((await req('/auth/otp/verify', 'POST', input)).status).toBe(401);
    const current = await issue();
    const results = await Promise.all([
      req('/auth/otp/verify', 'POST', current),
      req('/auth/otp/verify', 'POST', current),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    const { ticket } = (await results.find((r) => r.ok)!.json()) as { ticket: string };
    expect(
      (await req('/auth/register', 'POST', { ticket, mobile: '9000000002', name: 'Another' }))
        .status,
    ).toBe(401);
    await db.prepare('UPDATE otp_challenges SET expires_at=0').run();
    expect((await req('/auth/register', 'POST', { ticket, ...ownerCredentials })).status).toBe(401);
    expect((await req('/accounts')).status).toBe(401);
  });
  it('preserves a signed-out account with an operator-reserved number', async () => {
    await db
      .prepare(
        "INSERT INTO users(id,name,email,password_hash,role,created_at,mobile) VALUES(1,'Owner','old@example.test','legacy','admin','2026-01-01',?)",
      )
      .bind(mobile)
      .run();
    const user = client(db);
    await user.signIn(ownerCredentials);
    expect(await user.data('/auth/status')).toMatchObject({
      user: { id: 1, name: 'Owner', mobile, role: 'admin' },
    });
    expect(await db.prepare('SELECT password_hash FROM users').first('password_hash')).toBe('');
  });
  it('signs cookies, rejects tampering and expires sessions', async () => {
    await setup();
    expect(cookie).toContain('folio_session=');
    const tampered = cookie.slice(0, -1) + (cookie.endsWith('a') ? 'b' : 'a');
    expect((await req('/accounts', 'GET', undefined, { cookie: tampered })).status).toBe(401);
    await db.prepare('UPDATE sessions SET expires_at=0').run();
    expect((await req('/accounts')).status).toBe(401);
  });
  it('routes WhatsApp and SMS separately while sharing the mobile cooldown', async ({
    onTestFinished,
  }) => {
    const origin = 'https://foliosmart.app';
    const prod = { ...env(), ENVIRONMENT: 'production', APP_ORIGIN: origin };
    const whatsapp = {
      ...prod,
      FAST2SMS_API_KEY: 'mock-secret',
      FAST2SMS_WHATSAPP_OTP_ID: 'wa-template',
    };
    const both = { ...whatsapp, FAST2SMS_OTP_ID: 'sms-template' };
    const status = async (config: typeof prod) =>
      (await request(origin + '/api/v1/auth/status', {}, config)).json();
    expect(await status(prod)).toMatchObject({ otp_channels: [] });
    expect(await status(whatsapp)).toMatchObject({ otp_channels: ['whatsapp'] });
    expect(await status(both)).toEqual({
      needs_setup: true,
      authenticated: false,
      user: null,
      otp_channels: ['whatsapp', 'sms'],
    });
    const send = (config: typeof prod, channel?: string) =>
      request(
        origin + '/api/v1/auth/otp/request',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Finance-Client': 'web',
            Origin: origin,
          },
          body: JSON.stringify({ mobile, channel }),
        },
        config,
      );
    const vendor = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ return: true }));
    onTestFinished(() => {
      vendor.mockRestore();
    });
    expect((await send(whatsapp, 'sms')).status).toBe(503);
    expect((await send(both, 'console')).status).toBe(400);
    expect(vendor).not.toHaveBeenCalled();
    const issued = await (await send(both)).json();
    expect(issued).toMatchObject({ delivery: 'whatsapp' });
    expect(issued).not.toHaveProperty('test_code');
    expect((await send(both, 'sms')).status).toBe(429);
    expect(vendor).toHaveBeenCalledTimes(1);
    await db.prepare('UPDATE otp_challenges SET sent_at=0').run();
    expect(await (await send(both, 'sms')).json()).toMatchObject({ delivery: 'sms' });
    expect(
      vendor.mock.calls.map(([, options]) => JSON.parse(String(options?.body)).otp_id),
    ).toEqual(['wa-template', 'sms-template']);
  });
  it('checks the provider contract and uses Secure, HttpOnly, Strict, host-only production cookies', async ({
    onTestFinished,
  }) => {
    const prod = {
      ...env(),
      ENVIRONMENT: 'production',
      APP_ORIGIN: 'https://foliosmart.app',
      FOLIO_OWNER_MOBILE: mobile,
    };
    const post = (path: string, body: unknown, config = prod) =>
      request(
        prod.APP_ORIGIN + '/api/v1/auth/' + path,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Finance-Client': 'web',
            Origin: prod.APP_ORIGIN,
          },
          body: JSON.stringify(body),
        },
        config,
      );
    const intruder = '8800000001';
    const first = await json<{ challenge_id: string; test_code: string }>(
      '/auth/otp/request',
      'POST',
      { mobile: intruder },
    );
    const grant = await json<{ ticket: string }>('/auth/otp/verify', 'POST', {
      mobile: intruder,
      challenge_id: first.challenge_id,
      code: first.test_code,
    });
    expect(
      (await post('register', { mobile: intruder, name: 'Guest', ticket: grant.ticket })).status,
    ).toBe(409);
    expect(await db.prepare('SELECT COUNT(*) as total FROM users').first('total')).toBe(0);
    const missing = await post('otp/request', { mobile });
    expect(missing.status).toBe(503);
    expect(await missing.text()).not.toContain('test_code');
    const sms = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ return: false }))
      .mockResolvedValueOnce(Response.json({ return: true }));
    onTestFinished(() => {
      sms.mockRestore();
    });
    const configured = {
      ...prod,
      FAST2SMS_API_KEY: 'mock-secret',
      FAST2SMS_OTP_ID: 'test-template',
    };
    await db.prepare('UPDATE otp_challenges SET sent_at=0').run();
    expect((await post('otp/request', { mobile }, configured)).status).toBe(503);
    await db.prepare('UPDATE otp_challenges SET sent_at=0').run();
    const sent = await post('otp/request', { mobile }, configured);
    expect(sent.status).toBe(200);
    const [url, options] = sms.mock.calls[1];
    expect(url).toBe('https://www.fast2sms.com/dev/otp/send');
    const payload = JSON.parse(String(options!.body));
    expect(payload).toMatchObject({
      mobile,
      otp_id: 'test-template',
      otp_expiry: 5,
      otp: expect.stringMatching(/^\d{6}$/),
    });
    const challenge = (await sent.json()) as { challenge_id: string };
    expect(challenge).not.toHaveProperty('test_code');
    const verified = await post(
      'otp/verify',
      { mobile, code: payload.otp, challenge_id: challenge.challenge_id },
      configured,
    );
    const { ticket } = (await verified.json()) as { ticket: string };
    const r = await post('register', { ...ownerCredentials, ticket }, configured);
    expect(r.status).toBe(201);
    const set = r.headers.get('set-cookie')!;
    for (const part of [
      '__Host-folio_session=',
      'HttpOnly',
      'Secure',
      'SameSite=Strict',
      'Path=/',
      'Max-Age=604800',
    ])
      expect(set).toContain(part);
    expect(set).not.toContain('Domain=');
    expect(r.headers.get('X-Frame-Options')).toBe('DENY');
  });
  it('slides idle expiry and respects absolute expiry', async () => {
    await setup();
    const t = Math.floor(Date.now() / 1000);
    await db
      .prepare('UPDATE sessions SET expires_at=?,absolute_expires_at=?')
      .bind(t + 60, t + 5000)
      .run();
    expect((await req('/accounts')).status).toBe(200);
    const s = await db.prepare('SELECT expires_at FROM sessions').first<{ expires_at: number }>();
    expect(s?.expires_at).toBe(t + 5000);
    await db.prepare('UPDATE sessions SET absolute_expires_at=0').run();
    expect((await req('/accounts')).status).toBe(401);
  });
  it('revokes all sessions on logout everywhere', async () => {
    await setup();
    const first = cookie;
    cookie = '';
    await json('/auth/otp/verify', 'POST', await issue());
    expect((await req('/accounts', 'GET', undefined, { cookie: first })).status).toBe(200);
    await json('/auth/logout-all', 'POST');
    expect((await req('/accounts')).status).toBe(401);
    expect((await req('/accounts', 'GET', undefined, { cookie: first })).status).toBe(401);
  });
});
describe('finance CRUD', () => {
  beforeEach(setup);
  it('creates, edits, archives and deletes accounts with integer amounts', async () => {
    const a = await bank();
    expect(
      (await req('/accounts', 'POST', { name: 'Invalid', type: 'cash', opening_balance: 1.2 }))
        .status,
    ).toBe(400);
    const { id, created_at, ...body } = a;
    void created_at;
    await json(`/accounts/${id}`, 'PUT', { ...body, name: 'Renamed', archived: true });
    const all = await json<{ data: Account[] }>('/accounts');
    expect(all.data[0].name).toBe('Renamed');
    expect(all.data[0].balance).toBe(1000000);
    await json(`/accounts/${id}`, 'DELETE');
    expect((await json<{ data: Account[] }>('/accounts')).data).toHaveLength(0);
  });
  it('handles income, expense, transfer, filters, pagination and reports', async () => {
    const a = await bank(),
      b = await bank('Savings');
    const tx = await json<Transaction>('/transactions', 'POST', {
      date: '2026-10-05',
      type: 'income',
      amount: 100000,
      account_id: a.id,
      category_id: 'cat_salary',
      note: 'Salary',
      tags: ['work'],
    });
    await json('/transactions', 'POST', {
      date: '2026-10-06',
      type: 'expense',
      amount: 25000,
      account_id: a.id,
      category_id: 'cat_food',
    });
    await json('/transactions', 'POST', {
      date: '2026-10-07',
      type: 'transfer',
      amount: 30000,
      account_id: a.id,
      to_account_id: b.id,
    });
    expect((await json<{ total: number }>('/transactions?search=work&limit=1')).total).toBe(1);
    expect(await (await req('/export/transactions.csv?search=work')).text()).toContain('Salary');
    const report = await json<{ income: number; expense: number }>(
      '/reports?year=2026&month=2026-10',
    );
    expect(report.income).toBe(100000);
    expect(report.expense).toBe(25000);
    const list = await json<{ data: Account[] }>('/accounts');
    expect(list.data.find((v) => v.id === a.id)?.balance).toBe(1045000);
    const { id, created_at, ...body } = tx;
    void created_at;
    await json(`/transactions/${id}`, 'PUT', { ...body, amount: 120000 });
    await json(`/transactions/${id}`, 'DELETE');
    expect((await req(`/accounts/${a.id}`, 'DELETE')).status).toBe(409);
  });
  it('rejects invalid dates, references, categories, currencies and self-transfers', async () => {
    const a = await bank(),
      b = await bank('Legacy USD account');
    // Old workspaces can contain mixed currencies until the global setting is applied.
    await db.prepare('UPDATE accounts SET currency=? WHERE id=?').bind('USD', b.id).run();
    expect(
      (await req('/accounts', 'POST', { name: 'USD account', type: 'bank', currency: 'USD' }))
        .status,
    ).toBe(400);
    for (const extra of [
      { date: '2026-02-30' },
      { category_id: 'cat_salary' },
      { account_id: 'missing' },
    ])
      expect(
        (
          await req('/transactions', 'POST', {
            date: '2026-10-01',
            type: 'expense',
            amount: 100,
            account_id: a.id,
            category_id: 'cat_food',
            ...extra,
          })
        ).status,
      ).toBe(400);
    for (const target of [a.id, b.id])
      expect(
        (
          await req('/transactions', 'POST', {
            date: '2026-10-01',
            type: 'transfer',
            amount: 100,
            account_id: a.id,
            to_account_id: target,
          })
        ).status,
      ).toBe(400);
  });
  it('records loan EMIs, splits interest, recomputes after prepayment and prevents invalid edits', async () => {
    const source = await bank(),
      loan = await json<Account>('/loans', 'POST', {
        name: 'Car',
        principal: 10000000,
        rate_bps: 1200,
        tenure_months: 12,
        emi: 888488,
        start_date: '2026-01-01',
        lender: 'Bank',
      });
    const first = await json<Payment>(`/loans/${loan.id}/payments`, 'POST', {
      date: '2026-02-01',
      amount: 888488,
      kind: 'emi',
      account_id: source.id,
    });
    expect(first.interest).toBe(100000);
    expect(first.principal).toBe(788488);
    const pre = await json<Payment>(`/loans/${loan.id}/payments`, 'POST', {
      date: '2026-02-02',
      amount: 2000000,
      kind: 'prepayment',
      account_id: source.id,
    });
    expect(pre.interest).toBe(0);
    const detail = await json<{ outstanding: number; remaining_months: number }>(
      `/loans/${loan.id}`,
    );
    expect(detail.outstanding).toBe(7211512);
    expect(detail.remaining_months).toBeLessThan(11);
    expect((await req(`/transactions/${first.transaction_id}`, 'DELETE')).status).toBe(400);
    expect(
      (
        await req(`/loans/${loan.id}/payments`, 'POST', {
          date: '2026-01-05',
          amount: 5000,
          kind: 'emi',
          account_id: source.id,
        })
      ).status,
    ).toBe(400);
    await json(`/loans/${loan.id}/payments/${pre.id}`, 'DELETE');
  });
  it('tracks investment entries, valuations, returns and valuation history', async () => {
    const h = await json<Holding>('/investments', 'POST', {
      name: 'Index',
      asset_type: 'mutual_fund',
    });
    await json(`/investments/${h.id}/entries`, 'POST', {
      date: '2025-01-01',
      kind: 'buy',
      amount: 100000,
    });
    await json(`/investments/${h.id}/valuations`, 'POST', { date: '2026-01-01', value: 120000 });
    const v = await json<{ profit: number; return_pct: number; xirr: number }>(
      `/investments/${h.id}`,
    );
    expect(v.profit).toBe(20000);
    expect(v.return_pct).toBe(20);
    expect(v.xirr).toBeCloseTo(0.2, 6);
    await json(`/investments/${h.id}`, 'DELETE');
    expect((await json<Dataset>('/snapshot')).investment_entries).toHaveLength(0);
  });
  it('supports categories, budgets, linked and manual savings goals', async () => {
    const c = await json<CategoryRecord>('/categories', 'POST', {
      name: 'Garden',
      type: 'expense',
    });
    await json('/budgets', 'POST', { category_id: c.id, month: '2026-10', amount: 10000 });
    const goal = await json<{ id: string }>('/goals', 'POST', {
      name: 'Holiday',
      target_amount: 100000,
      target_date: '2027-10-01',
    });
    await json(`/goals/${goal.id}/contributions`, 'POST', { date: '2026-10-01', amount: 25000 });
    const view = await json<{ goals: { saved: number; percent: number }[]; budgets: unknown[] }>(
      '/overview?month=2026-10&today=2026-10-21',
    );
    expect(view.goals[0].saved).toBe(25000);
    expect(view.goals[0].percent).toBe(25);
    expect(view.budgets).toHaveLength(1);
    await json(`/goals/${goal.id}`, 'DELETE');
    expect((await json<Dataset>('/snapshot')).contributions).toHaveLength(0);
  });
  it('exports a credential-free backup and atomically imports replace or merge', async () => {
    await bank();
    const backup = await json<Backup>('/export');
    expect(JSON.stringify(backup)).not.toContain('password');
    await bank('Second');
    await json('/import', 'POST', { mode: 'replace', confirmation: 'REPLACE', backup });
    expect((await json<Dataset>('/snapshot')).accounts).toHaveLength(1);
    await bank('Third');
    await json('/import', 'POST', { mode: 'merge', confirmation: 'MERGE', backup });
    expect((await json<Dataset>('/snapshot')).accounts).toHaveLength(2);
    expect(
      (await req('/import', 'POST', { mode: 'replace', confirmation: 'MERGE', backup })).status,
    ).toBe(400);
    const invalid = structuredClone(backup);
    invalid.data.accounts.push({ ...invalid.data.accounts[0] });
    expect(
      (await req('/import', 'POST', { mode: 'replace', confirmation: 'REPLACE', backup: invalid }))
        .status,
    ).toBe(400);
    expect((await json<Dataset>('/snapshot')).accounts).toHaveLength(2);
  });
  it('round-trips a backup larger than 4,000 records without partial imports', async () => {
    const a = await bank();
    const backup = await json<Backup>('/export');
    backup.data.transactions = Array.from({ length: 4500 }, (_, i) => ({
      id: `bulk_${i}`,
      created_at: '2026-10-01T00:00:00.000Z',
      date: '2026-10-01',
      type: 'expense',
      amount: 1,
      account_id: a.id,
      to_account_id: null,
      category_id: 'cat_food',
      note: `Entry ${i}`,
      tags: ['bulk'],
    }));
    await json('/import', 'POST', { mode: 'replace', confirmation: 'REPLACE', backup });
    const exported = await json<Backup>('/export');
    expect(exported.data.transactions).toHaveLength(4500);
    expect(exported.data.transactions[4499].tags).toEqual(['bulk']);
    await json('/import', 'POST', { mode: 'merge', confirmation: 'MERGE', backup: exported });
    expect((await json<{ data: Account[] }>('/accounts')).data[0].balance).toBe(995500);
  });
  it('prevents concurrent overpayments without leaving an orphan expense', async () => {
    const source = await bank(),
      loan = await json<Account>('/loans', 'POST', {
        name: 'Concurrent loan',
        principal: 100000,
        rate_bps: 1200,
        tenure_months: 12,
        emi: 8885,
        start_date: '2026-01-01',
      });
    const body = { date: '2026-02-01', amount: 70000, kind: 'prepayment', account_id: source.id };
    const results = await Promise.all([
      req(`/loans/${loan.id}/payments`, 'POST', body),
      req(`/loans/${loan.id}/payments`, 'POST', body),
    ]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 400 || r.status === 409)).toHaveLength(1);
    const data = await json<Dataset>('/snapshot');
    expect(data.loan_payments).toHaveLength(1);
    expect(data.transactions).toHaveLength(1);
  });
  it('imports CSV mapped transactions atomically and escapes exported formulas', async () => {
    const a = await bank();
    await json('/import/csv', 'POST', {
      confirmation: 'IMPORT',
      transactions: [
        {
          date: '2026-10-01',
          type: 'expense',
          amount: 12345,
          account_id: a.id,
          category_id: 'cat_food',
          note: '=HYPERLINK("evil")',
        },
      ],
    });
    const csv = await req('/export/transactions.csv');
    expect(csv.headers.get('Content-Type')).toContain('text/csv');
    expect(await csv.text()).toContain("'=HYPERLINK");
    const bad = await req('/import/csv', 'POST', {
      confirmation: 'IMPORT',
      transactions: [
        {
          date: '2026-10-01',
          type: 'expense',
          amount: 12345,
          account_id: 'missing',
          category_id: 'cat_food',
        },
      ],
    });
    expect(bad.status).toBe(400);
    expect((await json<Dataset>('/snapshot')).transactions).toHaveLength(1);
  });
});
type CategoryRecord = { id: string; name: string; type: string };
