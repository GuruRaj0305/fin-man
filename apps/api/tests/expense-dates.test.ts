import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Miniflare } from 'miniflare';
import {
  EXPENSE_DATE_ERROR,
  type Account,
  type AccountDetail,
  type Backup,
  type Dataset,
  type Page,
  type Transaction,
  type TransactionWithBalances,
} from '@folio/shared';
import { insert } from '../src/data';
import { applyMigrations, testDatabase } from './database';
import { client, ownerCredentials } from './client';

let mf: Miniflare, db: D1Database;
const today = '2026-11-23';
const tomorrow = '2026-11-24';
beforeEach(async () => {
  ({ mf, db } = await testDatabase());
  await applyMigrations(db);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-23T12:00:00Z'));
});
afterEach(async () => {
  vi.useRealTimers();
  await mf?.dispose();
});

async function workspace() {
  const user = client(db);
  await user.data('/auth/setup', 'POST', ownerCredentials);
  const bank = await user.data<Account>('/accounts', 'POST', {
    name: 'Bank',
    type: 'bank',
    opening_balance: 100000,
  });
  const input = {
    date: today,
    type: 'expense',
    amount: 1000,
    account_id: bank.id,
    category_id: 'cat_food',
    note: 'Recorded spending',
  };
  return { user, bank, input };
}
async function rejected(response: Response) {
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({
    error: { code: 'VALIDATION', message: EXPENSE_DATE_ERROR },
  });
}

it('accepts today and past expenses, rejects future dates on create and edit, and keeps saved data unchanged', async () => {
  const { user, input } = await workspace();
  const saved = await user.data<Transaction>('/transactions', 'POST', input);
  await user.data('/transactions', 'POST', { ...input, date: '2024-02-29' });
  await rejected(await user.request('/transactions', 'POST', { ...input, date: tomorrow }));
  await rejected(
    await user.request(`/transactions/${saved.id}`, 'PUT', { ...input, date: tomorrow }),
  );
  expect(
    (await user.request('/transactions', 'POST', { ...input, date: '2026-02-30' })).status,
  ).toBe(400);
  const data = await user.data<Dataset>('/snapshot');
  expect(data.transactions).toHaveLength(2);
  expect(data.transactions.find((t) => t.id === saved.id)).toEqual(saved);
});

it('rejects an entire CSV or JSON import containing a future expense before any financial changes', async () => {
  const { user, input } = await workspace();
  await user.data('/transactions', 'POST', input);
  const before = await user.data<Dataset>('/snapshot');
  await rejected(
    await user.request('/import/csv', 'POST', {
      confirmation: 'IMPORT',
      transactions: [input, { ...input, date: tomorrow }],
    }),
  );
  const backup = await user.data<Backup>('/export');
  backup.data.transactions.push({
    ...backup.data.transactions[0],
    id: 'future_import',
    date: tomorrow,
  });
  backup.data.currency = 'USD';
  for (const mode of ['merge', 'replace']) {
    await rejected(
      await user.request('/import', 'POST', { mode, confirmation: mode.toUpperCase(), backup }),
    );
    expect(await user.data('/snapshot')).toEqual(before);
  }
});

it('uses the server clock in the browser time zone at both sides of midnight and rejects invalid time zones', async () => {
  const { user, input } = await workspace();
  vi.setSystemTime(new Date('2026-11-23T19:00:00Z'));
  await rejected(await user.request('/transactions', 'POST', { ...input, date: tomorrow }));
  const india = client(db, user.cookie, 'Asia/Kolkata');
  expect(await india.data('/social/activity')).toMatchObject({ today: '2026-11-24' });
  await india.data('/transactions', 'POST', { ...input, date: tomorrow });
  vi.setSystemTime(new Date('2026-11-23T01:00:00Z'));
  const hawaii = client(db, user.cookie, 'Pacific/Honolulu');
  expect(await hawaii.data('/social/activity')).toMatchObject({ today: '2026-11-22' });
  await rejected(await hawaii.request('/transactions', 'POST', input));
  await hawaii.data('/transactions', 'POST', { ...input, date: '2026-11-22' });
  await user.data('/transactions', 'POST', input);
  expect((await client(db, user.cookie, 'invalid/time-zone').request('/snapshot')).status).toBe(
    400,
  );
});

it('keeps legacy future entries visible and portable while excluding them from balances, statistics and reports', async () => {
  const { user, bank, input } = await workspace();
  await user.data('/transactions', 'POST', input);
  const wallet = await user.data<Account>('/accounts', 'POST', {
    name: 'Wallet',
    type: 'cash',
    opening_balance: 5000,
  });
  const future = {
    ...input,
    id: 'legacy_future',
    date: tomorrow,
    to_account_id: null,
    tags: [],
    created_at: new Date().toISOString(),
  };
  await db.batch([
    insert(db, 1, 'transactions', future),
    insert(db, 1, 'transactions', {
      ...future,
      id: 'future_income',
      type: 'income',
      category_id: 'cat_salary',
      amount: 3000,
    }),
    insert(db, 1, 'transactions', {
      ...future,
      id: 'future_transfer',
      type: 'transfer',
      category_id: null,
      to_account_id: wallet.id,
      amount: 4000,
    }),
  ]);
  const accounts = await user.data<Page<Account>>('/accounts');
  expect(accounts.data.find((a) => a.id === bank.id)?.balance).toBe(99000);
  expect(accounts.data.find((a) => a.id === wallet.id)?.balance).toBe(5000);
  const detail = await user.data<AccountDetail>(`/accounts/${bank.id}`);
  expect(detail.account.balance).toBe(99000);
  expect(detail.stats).toEqual({
    income: 0,
    expense: 1000,
    transfer_in: 0,
    transfer_out: 0,
    loan_in: 0,
    loan_out: 0,
    transaction_count: 1,
  });
  expect(await user.data('/reports?year=2026&month=2026-11')).toMatchObject({
    income: 0,
    expense: 1000,
  });
  expect(await user.data('/overview?month=2026-11&today=2099-01-01')).toMatchObject({
    as_of: today,
    income: 0,
    expense: 1000,
    net_worth: 104000,
  });
  const rows = await user.data<Page<TransactionWithBalances>>('/transactions');
  expect(rows.total).toBe(4);
  for (const row of rows.data.filter((t) => t.date === tomorrow))
    expect(row).toMatchObject({
      balance_before: null,
      balance_after: null,
      to_balance_before: null,
      to_balance_after: null,
    });
  const backup = await user.data<Backup>('/export');
  expect(backup.data.transactions).toContainEqual(future);
  // Legacy data must not lock unrelated writes or prevent correcting/deleting the bad date.
  await user.data('/accounts', 'POST', { name: 'Another account', type: 'cash' });
  await user.data(`/transactions/${future.id}`, 'PUT', input);
  await user.data('/transactions/future_income', 'DELETE');
  await user.data('/transactions/future_transfer', 'DELETE');
  expect((await user.data<AccountDetail>(`/accounts/${bank.id}`)).account.balance).toBe(98000);
});

it('blocks future loan repayments and keeps legacy future repayments removable without counting them as paid', async () => {
  const { user, bank, input } = await workspace();
  const loan = await user.data<Account>('/loans', 'POST', {
    name: 'Loan',
    principal: 100000,
    rate_bps: 1200,
    tenure_months: 12,
    emi: 10000,
    start_date: '2026-11-01',
  });
  const payment = { date: tomorrow, amount: 10000, kind: 'emi', account_id: bank.id };
  await rejected(await user.request(`/loans/${loan.id}/payments`, 'POST', payment));
  expect((await user.data<Dataset>('/snapshot')).transactions).toHaveLength(0);
  await db.batch([
    insert(db, 1, 'transactions', {
      ...input,
      id: 'legacy_payment_tx',
      date: tomorrow,
      amount: 10000,
      tags: [],
      to_account_id: null,
      created_at: new Date().toISOString(),
    }),
    insert(db, 1, 'loan_payments', {
      id: 'legacy_payment',
      loan_id: loan.id,
      transaction_id: 'legacy_payment_tx',
      date: tomorrow,
      amount: 10000,
      principal: 9000,
      interest: 1000,
      kind: 'emi',
      created_at: new Date().toISOString(),
    }),
  ]);
  expect(await user.data(`/loans/${loan.id}`)).toMatchObject({
    outstanding: 100000,
    interest_paid: 0,
    payments: [],
  });
  expect((await user.data<AccountDetail>(`/accounts/${bank.id}`)).account.balance).toBe(100000);
  expect((await user.data<Dataset>('/snapshot')).loan_payments).toHaveLength(1);
  await user.data(`/loans/${loan.id}/payments/legacy_payment`, 'DELETE');
  expect((await user.data<Dataset>('/snapshot')).transactions).toHaveLength(0);
  await user.data(`/loans/${loan.id}/payments`, 'POST', { ...payment, date: today });
});
