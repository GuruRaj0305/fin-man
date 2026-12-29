import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import { CASH_SHORTCUT, type Account, type AuthStatus, type Dataset } from '@folio/shared';
import { applyMigrations, testDatabase } from './database';
import { client, ownerCredentials } from './client';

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
  await user.data('/auth/setup', 'POST', ownerCredentials);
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
