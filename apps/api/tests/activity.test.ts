import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import { CASH_SHORTCUT, type Account, type AuthStatus, type Dataset } from '@folio/shared';
import { applyMigrations, testDatabase } from './database';
import { client, memberCredentials, ownerCredentials } from './client';

let mf: Miniflare, db: D1Database;
beforeEach(async () => {
  ({ mf, db } = await testDatabase());
  await applyMigrations(db);
});
afterEach(async () => {
  await mf?.dispose();
});

async function workspace() {
  const user = client(db);
  await user.signIn(ownerCredentials);
  const userId = (await user.data<AuthStatus>('/auth/status')).user!.id;
  const bank = await user.data<Account>('/accounts', 'POST', { name: 'Bank', type: 'bank' });
  const identity = { userId, currency: 'INR' };
  const transaction = {
    date: '2025-12-01',
    amount: 15000,
    type: 'expense',
    account_id: bank.id,
    category_id: 'cat_food',
  };
  const row = (overrides = {}) => ({
    id: crypto.randomUUID(),
    transaction: { ...transaction, ...overrides },
  });
  const approve = (items: unknown[], who = identity) =>
    user.request('/activity/approve', 'POST', { ...who, items });
  const snapshot = () => user.data<Dataset>('/snapshot');
  return { user, identity, bank, transaction, row, approve, snapshot };
}

it('validates the entire approval before writing a cash wallet or changing the ledger', async () => {
  const { approve, row, snapshot, identity } = await workspace();
  const initial = await snapshot();
  const cash = row({ account_id: CASH_SHORTCUT });
  for (const wrong of [
    { ...identity, userId: identity.userId + 1 },
    { ...identity, currency: 'USD' },
  ]) {
    expect((await approve([cash], wrong)).status).toBe(400);
  }
  for (const invalid of [
    row({ category_id: 'cat_salary' }),
    row({ date: '2099-01-01' }),
    row({ account_id: 'missing' }),
    row({ account_id: CASH_SHORTCUT }),
    { ...row(), distinct: true },
  ]) {
    expect((await approve([cash, invalid])).status).toBe(400);
  }
  expect(await snapshot()).toEqual(initial);
  expect(
    (await approve([cash, row(), row({ account_id: CASH_SHORTCUT, amount: 100 })])).status,
  ).toBe(201);
  const data = await snapshot();
  expect(data.accounts.filter((a) => a.flexible_cash)).toHaveLength(1);
  expect(data.transactions).toHaveLength(3);
});

it('checks both sides of existing transfers and prevents repeated approvals even after an explicit override', async () => {
  const { user, approve, row, transaction, snapshot } = await workspace();
  const other = await user.data<Account>('/accounts', 'POST', { name: 'Other', type: 'savings' });
  await user.data('/transactions', 'POST', {
    ...transaction,
    type: 'transfer',
    to_account_id: other.id,
    category_id: null,
  });
  expect((await approve([row()])).status).toBe(400);
  expect(
    (await approve([row({ account_id: other.id, type: 'income', category_id: 'cat_salary' })]))
      .status,
  ).toBe(400);
  expect(
    (
      await approve([
        row({ amount: 1 }),
        row({ amount: 2, type: 'transfer', to_account_id: other.id, category_id: null }),
      ])
    ).status,
  ).toBe(400);
  const separate = { ...row(), distinct: true };
  expect((await approve([separate])).status).toBe(201);
  expect((await approve([separate])).status).toBe(400);
  expect((await snapshot()).transactions).toHaveLength(2);
});

it('applies workspace, duplicate and retry checks to investment approvals', async () => {
  const { user, identity, snapshot, approve, row } = await workspace();
  const holding = await user.data<{ id: string }>('/investments', 'POST', {
    name: 'Index fund',
    asset_type: 'mutual_fund',
  });
  const purchase = (capture: unknown) =>
    user.request('/investments/' + holding.id + '/entries', 'POST', {
      date: '2025-01-01',
      amount: 20000,
      kind: 'buy',
      capture,
    });
  const meta = { ...identity, id: crypto.randomUUID() };
  expect((await purchase({ ...meta, currency: 'EUR' })).status).toBe(400);
  expect((await purchase(meta)).status).toBe(201);
  expect((await purchase({ ...meta, distinct: true })).status).toBe(400);
  expect((await approve([{ ...row(), id: meta.id }])).status).toBe(400);
  expect((await purchase({ ...meta, id: crypto.randomUUID() })).status).toBe(400);
  expect((await snapshot()).investment_entries).toHaveLength(1);
});

it('protects bank references across devices, edits, mixed batches, backup restore and deletion', async () => {
  const { user, approve, row, snapshot, transaction } = await workspace();
  const reference = '00ABC123XYZ';
  const item = { ...row(), reference: reference.toLowerCase() };
  expect((await approve([{ ...row({ amount: 122 }) }, item])).status).toBe(201);
  const id = 'smart_' + item.id;
  const original = async () => (await snapshot()).transactions.find((t) => t.id === id);
  expect(await original()).toMatchObject({ payment_reference: reference, note: '' });
  await user.data('/transactions/' + id, 'PUT', { ...transaction, note: 'Coffee' });
  expect(await original()).toMatchObject({ payment_reference: reference, note: 'Coffee' });
  expect(await (await user.request('/export/transactions.csv?search=abc123')).text()).toContain(
    reference,
  );
  const repeated = { ...row({ amount: 200, date: '2025-12-03' }), reference };
  expect((await approve([{ ...repeated, distinct: true }])).status).toBe(409);
  expect((await approve([row({ amount: 444 }), repeated])).status).toBe(409);
  expect((await approve([{ ...row(), reference: 'not an ID' }])).status).toBe(400);
  expect((await snapshot()).transactions).toHaveLength(2);
  const backup = await user.data('/export');
  for (const mode of ['replace', 'merge']) {
    await user.data('/import', 'POST', { backup, mode, confirmation: mode.toUpperCase() });
    expect((await original())?.payment_reference).toBe(reference);
  }
  await user.data('/transactions/' + id, 'DELETE');
  expect((await approve([repeated])).status).toBe(201);
});

it('atomically rejects simultaneous submissions with the same bank reference', async () => {
  const { approve, row, snapshot } = await workspace();
  const responses = await Promise.all(
    [600, 700].map((amount) => approve([{ ...row({ amount }), reference: '123400987654' }])),
  );
  expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
  expect((await snapshot()).transactions).toHaveLength(1);
});

it('keeps identical IDs independent across users', async () => {
  const { approve, row } = await workspace();
  const reference = '000112233440';
  expect((await approve([{ ...row(), reference }])).status).toBe(201);
  const member = client(db);
  await member.signIn(memberCredentials);
  const userId = (await member.data<AuthStatus>('/auth/status')).user!.id;
  const account = await member.data<Account>('/accounts', 'POST', {
    name: 'Other bank',
    type: 'bank',
  });
  const body = {
    userId,
    currency: 'INR',
    items: [{ ...row({ account_id: account.id, amount: 777 }), reference }],
  };
  expect((await member.request('/activity/approve', 'POST', body)).status).toBe(201);
  const data = await member.data<Dataset>('/snapshot');
  expect(data.transactions).toMatchObject([{ amount: 777, payment_reference: reference }]);
});

it('returns automatic payments to review when a saved ending changes or becomes ambiguous', async () => {
  const { user, bank, approve, row, snapshot } = await workspace();
  const auto = (accountEnding: string) => approve([{ ...row(), accountEnding }]);
  await user.data('/accounts/' + bank.id, 'PUT', {
    name: 'Bank',
    type: 'bank',
    account_last_four: '0067',
  });
  expect((await auto('67')).status).toBe(400);
  expect((await auto('9067')).status).toBe(400);
  const other = await user.data<Account>('/accounts', 'POST', {
    name: 'Other',
    type: 'savings',
    account_last_four: '0067',
  });
  expect((await auto('0067')).status).toBe(400);
  expect((await snapshot()).transactions).toHaveLength(0);
  await user.data('/accounts/' + other.id, 'DELETE');
  expect((await auto('0067')).status).toBe(201);
});

it('stores only four bank digits per user, keeps leading zeroes and supports editing, clearing and restore', async () => {
  const { user, bank, snapshot } = await workspace();
  const path = '/accounts/' + bank.id;
  const edit = (account_last_four?: string, type = 'bank') =>
    user.request(path, 'PUT', { name: 'Everyday', type, account_last_four });
  for (const invalid of ['67', '00000', '1x34', '1234567812345678'])
    expect((await edit(invalid)).status).toBe(400);
  expect((await edit('0067', 'cash')).status).toBe(400);
  expect((await edit('0067')).status).toBe(200);
  expect((await edit()).status).toBe(200);
  const savings = await user.data<Account>('/accounts', 'POST', {
    type: 'savings',
    name: 'Savings',
    account_last_four: '0067',
  });
  const saved = async () => (await snapshot()).accounts.find((a) => a.id === bank.id);
  expect((await saved())?.account_last_four).toBe('0067');
  const backup = await user.data('/export');
  expect((await edit('')).status).toBe(200);
  expect((await saved())?.account_last_four).toBeUndefined();
  for (const mode of ['merge', 'replace']) {
    await user.data('/import', 'POST', { mode, backup, confirmation: mode.toUpperCase() });
    expect((await saved())?.account_last_four).toBe('0067');
  }
  const member = client(db);
  await member.signIn(memberCredentials);
  expect((await member.data<Dataset>('/snapshot')).accounts).toHaveLength(0);
  await member.data('/import', 'POST', { mode: 'replace', backup, confirmation: 'REPLACE' });
  await member.data(path, 'PUT', { type: 'bank', name: 'Member', account_last_four: '4567' });
  expect((await saved())?.account_last_four).toBe('0067');
  await user.data('/accounts/' + savings.id, 'DELETE');
  expect(
    await db
      .prepare('SELECT count(*) AS n FROM account_endings WHERE account_id=?')
      .bind(savings.id)
      .first('n'),
  ).toBe(0);
  expect((await edit(undefined, 'cash')).status).toBe(200);
  expect((await saved())?.account_last_four).toBeUndefined();
});

const inboxPath = '/activity/inbox';
const pending = (account: string) => ({
  id: crypto.randomUUID(),
  source: 'screenshot',
  kind: 'expense',
  date: '2025-12-01',
  amount: 15000,
  account,
  category: 'cat_food',
  destination: '',
  related: '',
  note: 'Corner Cafe',
  merchant: 'corner cafe',
  mask: '0012',
  warning: '',
  recurring: false,
});

it('keeps the Smart inbox private across workspaces and currencies and rejects stale or raw data', async () => {
  const { user, identity, bank, snapshot } = await workspace();
  const other = client(db);
  await other.signIn(memberCredentials);
  const second = client(db);
  await second.signIn(ownerCredentials);
  const path = inboxPath + '?userId=' + identity.userId + '&currency=INR';
  const draft = pending(bank.id);
  const save = (revision: number, change: unknown) =>
    user.request(inboxPath, 'PUT', { ...identity, revision, change });
  const add = { action: 'add', drafts: [draft] };
  expect((await client(db).request(path)).status).toBe(401);
  expect(
    (await save(0, { action: 'add', drafts: [{ ...draft, rawText: 'original' }] })).status,
  ).toBe(400);
  expect((await save(0, { action: 'add', drafts: [{ ...draft, mask: '123456' }] })).status).toBe(
    400,
  );
  expect((await save(0, add)).status).toBe(200);
  expect(await second.data(path)).toMatchObject({ revision: 1, drafts: [draft] });
  expect((await other.request(path)).status).toBe(400);
  expect(
    (await other.request(inboxPath, 'PUT', { ...identity, revision: 1, change: add })).status,
  ).toBe(400);
  expect((await save(1, { action: 'edit', draft: { ...draft, note: 'Updated' } })).status).toBe(
    200,
  );
  expect(
    (
      await second.request(inboxPath, 'PUT', {
        ...identity,
        revision: 1,
        change: { action: 'remove', ids: [draft.id] },
      })
    ).status,
  ).toBe(409);
  expect((await snapshot()).transactions).toEqual([]);
  expect(JSON.stringify(await user.data('/export'))).not.toContain(draft.id);
  await user.data('/settings/currency', 'PUT', { currency: 'USD' });
  expect((await user.request(path)).status).toBe(409);
  expect(await user.data(path.replace('INR', 'USD'))).toMatchObject({ revision: 0, drafts: [] });
  await user.data('/settings/currency', 'PUT', { currency: 'INR' });
  expect(await second.data(path)).toMatchObject({ revision: 2, drafts: [{ note: 'Updated' }] });
});

it('learns from approvals even when an older workspace had learning turned off', async () => {
  const { user, identity, bank, row, snapshot } = await workspace();
  const path = inboxPath + '?userId=' + identity.userId + '&currency=INR';
  const save = (revision: number, change: unknown) =>
    user.data(inboxPath, 'PUT', { ...identity, revision, change });
  const a = pending(bank.id),
    b = { ...pending(bank.id), amount: 1000 };
  await save(0, { action: 'add', drafts: [a, b] });
  // Simulate an older workspace that had switched learning off.
  await db
    .prepare('UPDATE activity_inboxes SET learning=0 WHERE user_id=? AND currency=?')
    .bind(identity.userId, identity.currency)
    .run();
  expect(
    (
      await user.request(inboxPath, 'PUT', {
        ...identity,
        revision: 1,
        change: { action: 'settings', learning: false, forget: true },
      })
    ).status,
  ).toBe(400);
  const post = (inboxRevision: number, items: unknown[]) =>
    user.request('/activity/approve', 'POST', { ...identity, inboxRevision, items });
  const approved = { ...row({ category_id: 'cat_shopping' }), id: a.id };
  expect((await post(0, [approved])).status).toBe(409);
  expect((await post(1, [approved, row({ amount: 300, account_id: 'missing' })])).status).toBe(400);
  expect(await user.data(path)).toMatchObject({
    revision: 1,
    drafts: [a, b],
    memory: { accounts: {}, merchants: {} },
  });
  expect((await snapshot()).transactions).toHaveLength(0);
  expect((await post(1, [approved])).status).toBe(201);
  const second = client(db);
  await second.signIn(ownerCredentials);
  expect(await second.data(path)).toEqual({
    revision: 2,
    drafts: [b],
    memory: {
      accounts: { '0012': bank.id },
      merchants: { 'expense/corner cafe': { category: 'cat_shopping' } },
    },
  });
  expect((await post(2, [{ ...row({ amount: 1000 }), id: b.id }])).status).toBe(201);
  expect(await second.data(path)).toEqual({
    revision: 3,
    drafts: [],
    memory: {
      accounts: { '0012': bank.id },
      merchants: { 'expense/corner cafe': { category: 'cat_food' } },
    },
  });
  expect((await snapshot()).transactions).toHaveLength(2);
});

it('allows only one device to change the same inbox revision concurrently', async () => {
  const { user, identity, bank } = await workspace();
  const write = () =>
    user.request(inboxPath, 'PUT', {
      ...identity,
      revision: 0,
      change: { action: 'add', drafts: [pending(bank.id)] },
    });
  const responses = await Promise.all([write(), write()]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  const result = await user.data<{ drafts: unknown[] }>(
    inboxPath + '?userId=' + identity.userId + '&currency=INR',
  );
  expect(result.drafts).toHaveLength(1);
});
