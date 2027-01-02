import { cardPortfolio, type CardLimit } from '@folio/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Miniflare } from 'miniflare';
import type {
  Account,
  Backup,
  Dataset,
  Transaction,
  AccountDetail,
  Page,
  TransactionWithBalances,
  YearlyReport,
} from '@folio/shared';
import { applyMigrations, testDatabase } from './database';
import { client, memberCredentials, ownerCredentials } from './client';
import type { overview } from '../src/data';

let mf: Miniflare, db: D1Database;
beforeEach(async () => {
  ({ mf, db } = await testDatabase());
  await applyMigrations(db);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2025-01-31T12:00:00Z'));
});
afterEach(async () => {
  vi.useRealTimers();
  await mf?.dispose();
});

const terms = {
  credit_limit: 50000,
  statement_day: 15,
  due_day: 5,
  opening_date: '2025-01-01',
  last_four: '0024',
};
const input = { name: 'Everyday', type: 'credit_card', opening_balance: -1000, card: terms };
async function setup() {
  const user = client(db);
  await user.signIn(ownerCredentials);
  const card = await user.data<Account>('/accounts', 'POST', input);
  const bank = await user.data<Account>('/accounts', 'POST', {
    name: 'Main',
    type: 'bank',
    opening_balance: 100000,
  });
  const charge = {
    type: 'expense',
    amount: 30000,
    category_id: 'cat_food',
    date: '2025-01-12',
    account_id: card.id,
  };
  const refund = { ...charge, type: 'refund', amount: 4000, date: '2025-01-18' };
  const payment = {
    type: 'transfer',
    account_id: bank.id,
    to_account_id: card.id,
    date: '2025-01-19',
    amount: 10000,
  };
  const view = () =>
    user.data<ReturnType<typeof overview>>('/overview?month=2025-01&today=2025-01-31');
  return { card, bank, user, charge, refund, payment, view };
}
it('counts purchases once, nets refunds against spending and moves cash only on bill payment', async () => {
  const { card, bank, user, charge, refund, payment, view } = await setup();
  await user.data('/budgets', 'POST', { category_id: 'cat_food', amount: 30000, month: '2025-01' });
  await user.data('/transactions', 'POST', charge);
  const credit = await user.data<Transaction>('/transactions', 'POST', refund);
  expect(await view()).toMatchObject({
    net_worth: 73000,
    card_outstanding: 27000,
    expense: 26000,
    income: 0,
  });
  const paid = await user.data<Transaction>('/transactions', 'POST', payment);
  const result = await view();
  expect(result).toMatchObject({
    net_worth: 73000,
    card_outstanding: 17000,
    expense: 26000,
    income: 0,
    budgets: [{ spent: 26000, remaining: 4000 }],
  });
  expect(result.history.at(-2)?.net_worth).toBe(0);
  expect(result.history.at(-1)).toMatchObject({ net_worth: 73000, expense: 26000, income: 0 });
  expect(result.accounts.find((a) => a.id === bank.id)?.balance).toBe(90000);
  const report = await user.data<YearlyReport>('/reports?year=2025');
  expect(report).toMatchObject({ expense: 26000, income: 0 });
  expect(report.history).toHaveLength(12);
  expect(report.history[0]).toEqual({ month: '2025-01', income: 0, expense: 26000 });
  expect(report.history[11]).toEqual({ month: '2025-12', income: 0, expense: 0 });
  const detail = () => user.data<AccountDetail>('/accounts/' + card.id);
  expect(await detail()).toMatchObject({
    account: { card: terms, balance: -17000 },
    stats: { expense: 26000, income: 0, transfer_in: 10000 },
  });
  const history = await user.data<Page<TransactionWithBalances>>(
    '/transactions?account_id=' + card.id,
  );
  expect(history.data[0]).toMatchObject({ to_balance_before: -27000, to_balance_after: -17000 });
  expect(history.data[1]).toMatchObject({ balance_before: -31000, balance_after: -27000 });
  await user.data('/transactions/' + credit.id, 'PUT', { ...refund, type: 'expense' });
  expect((await view()).expense).toBe(34000);
  await user.data('/transactions/' + credit.id, 'PUT', refund);
  await user.data('/transactions/' + paid.id, 'DELETE');
  expect(await view()).toMatchObject({ net_worth: 73000, card_outstanding: 27000 });
  await user.data('/transactions/' + credit.id, 'DELETE');
  expect((await detail()).account.balance).toBe(-31000);
});
it('validates card terms, date bounds, eligible sources and archived history', async () => {
  const { card, bank, user, charge, refund, payment } = await setup();
  for (const bad of [
    { card: undefined },
    { card: { ...terms, credit_limit: 0 } },
    { card: { ...terms, due_day: 32 } },
    { card: { ...terms, last_four: '12345' } },
    { card: { ...terms, opening_date: '2099-01-01' } },
    { type: 'bank' },
    { opening_balance: 1 },
    { name: '1234 5678 0123 4567' },
    { card: { ...terms, cvv: '123' } },
  ])
    expect((await user.request('/accounts', 'POST', { ...input, ...bad })).status).toBe(400);
  for (const bad of [
    { ...charge, date: '2024-12-31' },
    { ...charge, type: 'income', category_id: 'cat_salary' },
    { ...refund, account_id: bank.id },
    { ...refund, date: '2099-01-01' },
    { ...payment, date: '2099-01-01' },
    { ...payment, account_id: card.id, to_account_id: bank.id },
  ])
    expect((await user.request('/transactions', 'POST', bad)).status).toBe(400);
  const path = '/accounts/' + card.id;
  expect((await user.request(path, 'PUT', { ...input, archived: true })).status).toBe(400);
  const paid = await user.data<Transaction>('/transactions', 'POST', { ...payment, amount: 1000 });
  await user.data(path, 'PUT', { ...input, archived: true });
  expect((await user.request('/transactions', 'POST', charge)).status).toBe(400);
  expect((await user.request('/transactions/' + paid.id, 'DELETE')).status).toBe(400);
  expect((await user.request(path, 'DELETE')).status).toBe(409);
  await user.data(path, 'PUT', { ...input, card: { ...terms, credit_limit: 75000 } });
  expect(await user.data(path)).toMatchObject({
    account: { card: { credit_limit: 75000 }, archived: false },
  });
});
it('round trips mixed ledgers through CSV, portable JSON, merge and replace with owner isolation', async () => {
  const { card, bank, user, charge, refund, payment } = await setup();
  const other = client(db);
  await other.signIn(memberCredentials);
  expect((await other.request('/accounts/' + card.id)).status).toBe(404);
  expect((await other.request('/transactions', 'POST', charge)).status).toBe(400);
  await user.data('/import/csv', 'POST', {
    transactions: [charge, refund, payment],
    confirmation: 'IMPORT',
  });
  expect(await (await user.request('/export/transactions.csv?type=refund')).text()).toContain(
    '"refund"',
  );
  const backup = await user.data<Backup>('/export');
  for (const mode of ['replace', 'merge']) {
    await other.data('/import', 'POST', { mode, confirmation: mode.toUpperCase(), backup });
    const restored = await other.data<Dataset>('/snapshot');
    expect(restored.accounts).toEqual(expect.arrayContaining([card, bank]));
    expect(restored.transactions).toHaveLength(3);
    expect(restored.transactions).toEqual(expect.arrayContaining(backup.data.transactions));
  }
  const foreign = backup.data.transactions.find((t) => t.type === 'refund')!;
  await other.data('/transactions/' + foreign.id, 'DELETE');
  expect((await user.data<Dataset>('/snapshot')).transactions).toHaveLength(3);
  foreign.account_id = bank.id;
  expect(
    (await user.request('/import', 'POST', { mode: 'replace', confirmation: 'REPLACE', backup }))
      .status,
  ).toBe(400);
  expect((await user.data<Dataset>('/snapshot')).transactions).toHaveLength(3);
  expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
});

it('links existing cards atomically, preserves per-card bills and never counts the shared limit twice', async () => {
  const { user, card, bank, charge, payment, refund, view } = await setup();
  const second = await user.data<Account>('/accounts', 'POST', {
    ...input,
    name: 'Second',
    opening_balance: 0,
    card: { ...terms, statement_day: 20, credit_limit: 70000 },
  });
  const shared = { name: 'Travel', card_ids: [card.id, second.id], credit_limit: 50000 };
  await user.data('/transactions', 'POST', charge);
  await user.data('/transactions', 'POST', {
    ...charge,
    account_id: second.id,
    date: '2025-01-22',
    amount: 22000,
  });
  const before = await view();
  const group = await user.data<CardLimit>('/card-limits', 'POST', shared);
  const snapshot = () => user.data<Dataset>('/snapshot');
  const portfolio = async () => cardPortfolio(await snapshot(), '2025-01-31');
  const linked = await portfolio();
  expect(linked.totalLimit).toBe(50000);
  expect(linked.totalAvailable).toBe(0);
  expect(linked.shared[0]).toMatchObject({ used: 53000, overLimit: 3000 });
  for (const c of linked.cards)
    expect(c.summary).toMatchObject({ available: 0, overLimit: 3000, utilization: 106 });
  expect(linked.cards.find((c) => c.account.id === card.id)?.summary).toMatchObject({
    outstanding: 31000,
    billed: 31000,
  });
  expect(linked.cards.find((c) => c.account.id === second.id)?.summary).toMatchObject({
    outstanding: 22000,
    billed: 0,
  });
  expect((await view()).net_worth).toBe(before.net_worth);
  await user.data('/transactions', 'POST', payment);
  await user.data('/transactions', 'POST', {
    ...refund,
    account_id: second.id,
    date: '2025-01-24',
  });
  expect(await portfolio()).toMatchObject({ totalAvailable: 11000, shared: [{ used: 39000 }] });
  await user.data('/transactions', 'POST', { ...payment, amount: 30000 });
  expect(await portfolio()).toMatchObject({ totalAvailable: 32000, shared: [{ used: 18000 }] });
  const path = '/card-limits/' + group.id;
  for (const bad of [
    { card_ids: [card.id, bank.id] },
    { card_ids: [card.id, card.id] },
    { credit_limit: 0 },
  ]) {
    expect((await user.request(path, 'PUT', { ...shared, ...bad })).status).toBe(400);
  }
  expect((await portfolio()).shared[0].members).toHaveLength(2);
  await user.data(path, 'PUT', { ...shared, credit_limit: 60000 });
  expect((await portfolio()).totalAvailable).toBe(42000);
  await user.data(path, 'PUT', { ...shared, card_ids: [second.id] });
  expect((await portfolio()).totalLimit).toBe(100000);
  const history = (await snapshot()).transactions;
  await user.data(path, 'DELETE');
  expect(await portfolio()).toMatchObject({
    totalLimit: 120000,
    totalAvailable: 102000,
    shared: [],
  });
  expect((await snapshot()).transactions).toEqual(history);
});

it('counts a limit only while it has active cards and preserves links on older account edits', async () => {
  const { user, card } = await setup();
  const options = { name: 'Rewards', credit_limit: 80000, card_ids: [] };
  const group = await user.data<CardLimit>('/card-limits', 'POST', options);
  const portfolio = async () => cardPortfolio(await user.data<Dataset>('/snapshot'), '2025-01-31');
  const individual = card.card!.credit_limit;
  expect(await portfolio()).toMatchObject({ totalLimit: individual, shared: [{ active: false }] });
  const extra = { ...input, name: 'Extra', opening_balance: 0 };
  const member = await user.data<Account>('/accounts', 'POST', {
    ...extra,
    card: { ...terms, limit_id: group.id },
  });
  expect((await portfolio()).totalLimit).toBe(individual + group.credit_limit);
  const path = '/accounts/' + member.id;
  await user.data(path, 'PUT', { ...extra, archived: true });
  expect(await portfolio()).toMatchObject({ totalLimit: individual, shared: [{ active: false }] });
  await user.data(path, 'PUT', extra);
  expect((await portfolio()).totalLimit).toBe(individual + group.credit_limit);
  await user.data(path, 'PUT', { ...extra, card: { ...terms, limit_id: null } });
  expect(await portfolio()).toMatchObject({
    totalLimit: individual * 2,
    shared: [{ members: [] }],
  });
});

it('scopes group references and restores shared limits, including non-owner IDs and old backups', async () => {
  const { user, card } = await setup(),
    other = client(db);
  await other.signIn(memberCredentials);
  const options = { name: 'Rewards', card_ids: [card.id], credit_limit: 80000 };
  const group = await user.data<CardLimit>('/card-limits', 'POST', options);
  const memberInput = { ...input, name: 'Rewards B', card: { ...terms, limit_id: group.id } };
  await user.data('/accounts', 'POST', memberInput);
  expect((await other.request('/accounts', 'POST', memberInput)).status).toBe(400);
  expect((await other.request('/card-limits', 'POST', options)).status).toBe(400);
  expect((await other.request('/card-limits/' + group.id, 'DELETE')).status).toBe(404);
  expect((await user.request('/card-limits', 'POST', { ...options, name: 'Another' })).status).toBe(
    400,
  );
  const backup = await user.data<Backup>('/export');
  for (const mode of ['replace', 'merge']) {
    await other.data('/import', 'POST', { mode, confirmation: mode.toUpperCase(), backup });
    const restored = await other.data<Dataset>('/snapshot');
    expect(restored.card_limits).toEqual([group]);
    const portfolio = cardPortfolio(restored, '2025-01-31');
    expect(portfolio.shared[0].members).toHaveLength(2);
    expect(portfolio.totalLimit).toBe(80000);
  }
  await other.data('/card-limits/' + group.id, 'DELETE');
  expect((await user.data<Dataset>('/snapshot')).card_limits).toHaveLength(1);
  const { card_limits, ...legacy } = backup.data;
  expect(card_limits).toHaveLength(1);
  const restore = () =>
    other.request('/import', 'POST', {
      mode: 'replace',
      confirmation: 'REPLACE',
      backup: { ...backup, data: legacy },
    });
  expect((await restore()).status).toBe(400);
  for (const a of legacy.accounts) if (a.card) delete a.card.limit_id;
  expect((await restore()).status).toBe(200);
  expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
});
