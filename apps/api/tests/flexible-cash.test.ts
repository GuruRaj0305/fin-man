import { beforeEach, afterEach, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import {
  CASH_SHORTCUT,
  type Account,
  type Backup,
  type Dataset,
  type Page,
  type TransactionWithBalances,
} from '@folio/shared';
import { applyMigrations, testDatabase } from './database';
import { client, ownerCredentials, memberCredentials } from './client';
import type { overview } from '../src/data';

let mf: Miniflare,
  db: D1Database,
  user: ReturnType<typeof client>,
  other: ReturnType<typeof client>;
const date = '2025-04-17';
const snapshot = (actor = user) => actor.data<Dataset>('/snapshot');
const view = (actor = user) =>
  actor.data<ReturnType<typeof overview>>('/overview?month=2025-04&today=2025-04-30');
const activity = async () => (await user.data<Page<TransactionWithBalances>>('/transactions')).data;
const expense = {
  account_id: CASH_SHORTCUT,
  amount: 5010,
  type: 'expense',
  date,
  category_id: 'cat_food',
};
beforeEach(async () => {
  ({ mf, db } = await testDatabase());
  await applyMigrations(db);
  user = client(db);
  other = client(db);
  await user.data('/auth/setup', 'POST', ownerCredentials);
  await other.data('/auth/register', 'POST', memberCredentials);
});
afterEach(async () => {
  await mf?.dispose();
});

it('logs optional cash spending, income and losses without inventing assets or debt', async () => {
  expect(
    (await user.request('/transactions', 'POST', { ...expense, category_id: 'unknown' })).ok,
  ).toBe(false);
  expect((await snapshot()).accounts).toHaveLength(0);
  await user.data('/transactions', 'POST', expense);
  await user.data('/transactions', 'POST', {
    ...expense,
    type: 'income',
    category_id: 'cat_salary',
    amount: 400,
  });
  await user.data('/cash-losses', 'POST', {
    date,
    amount: 2000,
    account_id: CASH_SHORTCUT,
    note: 'Missing',
  });
  const data = await snapshot(),
    wallet = data.accounts[0];
  expect(data.accounts).toHaveLength(1);
  expect(wallet).toMatchObject({ name: 'Cash', type: 'cash', flexible_cash: true });
  expect(await user.data('/accounts/' + wallet.id)).toMatchObject({
    account: { balance: null },
    stats: { expense: 5010, income: 400, cash_lost: 2000, loan_out: 0, transaction_count: 3 },
  });
  await user.data('/budgets', 'POST', { category_id: 'cat_food', month: '2025-04', amount: 10000 });
  const summary = await view();
  expect(summary).toMatchObject({
    income: 400,
    expense: 5010,
    net_worth: 0,
    breakdown: { negative_accounts: 0, cash: 0 },
  });
  expect(summary.budgets[0].spent).toBe(5010);
  expect(summary.history.at(-1)).toMatchObject({ expense: 5010, income: 400, net_worth: 0 });
  expect(await user.data('/reports?year=2025')).toMatchObject({ income: 400, expense: 5010 });
  for (const t of await activity())
    expect(t).toMatchObject({ balance_before: null, balance_after: null });
  expect((await snapshot(other)).accounts).toHaveLength(0);
  const backup = await user.data<Backup>('/export');
  expect(backup.data.transactions).toHaveLength(2);
  for (const mode of ['replace', 'merge']) {
    await other.data('/import', 'POST', { mode, confirmation: mode.toUpperCase(), backup });
    expect(await view(other)).toMatchObject({ net_worth: 0, expense: 5010 });
    expect((await snapshot(other)).transactions.filter((t) => t.type === 'cash_loss')).toHaveLength(
      1,
    );
  }
});

it('updates only the tracked side of transfers and preserves an exact wallet when switching modes', async () => {
  const bank = await user.data<Account>('/accounts', 'POST', {
    name: 'Bank',
    type: 'bank',
    opening_balance: 50000,
  });
  await user.data('/transactions', 'POST', {
    type: 'transfer',
    date,
    amount: 5000,
    account_id: bank.id,
    to_account_id: CASH_SHORTCUT,
  });
  const cash = (await snapshot()).accounts.find((a) => a.type === 'cash')!;
  await user.data('/transactions', 'POST', {
    type: 'transfer',
    date: '2025-04-18',
    amount: 2000,
    account_id: cash.id,
    to_account_id: bank.id,
  });
  const [deposit, withdrawal] = await activity();
  expect(withdrawal).toMatchObject({
    balance_before: 50000,
    balance_after: 45000,
    to_balance_before: null,
    to_balance_after: null,
  });
  expect(deposit).toMatchObject({
    balance_before: null,
    balance_after: null,
    to_balance_before: 45000,
    to_balance_after: 47000,
  });
  const summary = await view();
  expect(summary).toMatchObject({ net_worth: 47000, income: 0, expense: 0 });
  expect(summary.history.at(-1)?.net_worth).toBe(47000);
  const loss = await user.data<{ id: string }>('/cash-losses', 'POST', {
    date,
    amount: 1100,
    account_id: cash.id,
  });
  const terms = { type: 'cash', name: 'Cash', opening_balance: 4000 };
  await user.data('/accounts/' + cash.id, 'PUT', { ...terms, flexible_cash: false });
  expect(await view()).toMatchObject({ net_worth: 52900, breakdown: { cash: 5900 } });
  await user.data('/cash-losses/' + loss.id, 'PUT', { date, amount: 900, account_id: cash.id });
  expect(await view()).toMatchObject({ net_worth: 53100, expense: 0 });
  await user.data('/accounts/' + cash.id, 'PUT', { ...terms, flexible_cash: true });
  await user.data('/accounts/' + cash.id, 'PUT', terms);
  expect(await view()).toMatchObject({ net_worth: 47000 });
  await user.data('/cash-losses/' + loss.id, 'DELETE');
  expect(await activity()).toHaveLength(2);
});

it('protects wallet ownership, date bounds, archived wallets and legacy tracked cash', async () => {
  const terms = { name: 'Old cash', type: 'cash', opening_balance: 20000 };
  const wallet = await user.data<Account>('/accounts', 'POST', terms);
  const bank = await user.data<Account>('/accounts', 'POST', { name: 'Personal', type: 'bank' });
  expect(wallet.flexible_cash).toBe(false);
  expect(
    (await user.request('/accounts', 'POST', { name: 'Bad', type: 'bank', flexible_cash: true }))
      .ok,
  ).toBe(false);
  const input = { account_id: wallet.id, date, amount: 500 };
  for (const overrides of [{ amount: 0 }, { date: '2099-01-01' }, { account_id: bank.id }]) {
    expect((await user.request('/cash-losses', 'POST', { ...input, ...overrides })).ok).toBe(false);
  }
  expect((await other.request('/cash-losses', 'POST', input)).ok).toBe(false);
  const loss = await user.data<{ id: string }>('/cash-losses', 'POST', input);
  expect((await other.request('/cash-losses/' + loss.id, 'DELETE')).ok).toBe(false);
  expect((await user.request('/accounts/' + wallet.id, 'DELETE')).ok).toBe(false);
  await user.data('/accounts/' + wallet.id, 'PUT', { ...terms, archived: true });
  expect((await user.request('/cash-losses', 'POST', input)).ok).toBe(false);
  expect(await view()).toMatchObject({ net_worth: 19500, expense: 0 });
  expect((await activity())[0]).toMatchObject({
    type: 'cash_loss',
    balance_before: 20000,
    balance_after: 19500,
  });
});
