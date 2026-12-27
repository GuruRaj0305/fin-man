import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Miniflare } from 'miniflare';
import {
  type Account,
  type Backup,
  type Dataset,
  type Payment,
  estimateLoanRate,
} from '@folio/shared';
import { applyMigrations, testDatabase } from './database';
import { client, memberCredentials, ownerCredentials } from './client';
import type { loanDetails, overview } from '../src/data';

let mf: Miniflare, db: D1Database, user: ReturnType<typeof client>, bank: Account;
beforeEach(async () => {
  ({ mf, db } = await testDatabase());
  await applyMigrations(db);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-27T12:00:00Z'));
  user = client(db);
  await user.data('/auth/setup', 'POST', ownerCredentials);
  bank = await user.data<Account>('/accounts', 'POST', {
    name: 'Main',
    type: 'bank',
    opening_balance: 5000000,
  });
});
afterEach(async () => {
  vi.useRealTimers();
  await mf?.dispose();
});
const plan = {
  name: 'June withdrawal',
  lender: 'Slice',
  principal: 3106200,
  financed_fee: 106200,
  emi: 291223,
  start_date: '2026-06-23',
  balance_date: '2026-11-27',
  opening_paid: 1485666,
  first_due_date: '2026-12-29',
};
const detail = (a: Account) => user.data<ReturnType<typeof loanDetails>>('/loans/' + a.id);
const snapshot = () => user.data<Dataset>('/snapshot');
const view = () =>
  user.data<ReturnType<typeof overview>>('/overview?month=2026-12&today=2026-12-27');
const payment = () => ({ amount: 300000, account_id: bank.id, date: '2026-12-27', kind: 'emi' });

it('tracks several plans from one lender independently, including a financed fee and a carried balance', async () => {
  const first = await user.data<Account>('/loans', 'POST', plan);
  const other = await user.data<Account>('/accounts', 'POST', {
    type: 'loan',
    name: 'Tablet',
    lender: 'Slice',
    principal: 1200000,
    rate_bps: 0,
    tenure_months: 12,
    start_date: '2026-12-01',
  });
  expect(first.rate_bps).toBeNull();
  expect(other.emi).toBe(100000);
  expect(await detail(first)).toMatchObject({
    outstanding: 1620534,
    remaining_months: null,
    schedule: [],
    next_due: '2026-12-29',
  });
  const opening = await view();
  expect(opening).toMatchObject({ loan_outstanding: 2820534, net_worth: 2179466, expense: 0 });
  expect(opening.history.at(-2)?.net_worth).toBe(-1620534);
  expect(opening.history.at(-3)?.net_worth).toBe(0);
  const path = '/loans/' + first.id + '/payments';
  const paid = await user.data<Payment>(path, 'POST', { ...payment(), interest: 12500 });
  expect(paid).toMatchObject({ principal: 287500, interest: 12500, allocation: 'manual' });
  expect(await detail(first)).toMatchObject({
    outstanding: 1333034,
    interest_paid: 12500,
    next_due: '2027-01-29',
    schedule: [{ actual: true, balance: 1333034 }],
  });
  expect(await detail(other)).toMatchObject({
    outstanding: 1200000,
    remaining_months: 12,
    interest_paid: 0,
  });
  const latest = await view();
  expect(latest).toMatchObject({ loan_outstanding: 2533034, net_worth: 2166966, expense: 300000 });
  expect(latest.history.at(-1)?.net_worth).toBe(latest.net_worth);
  const backup = await user.data<Backup>('/export');
  const otherUser = client(db);
  await otherUser.data('/auth/register', 'POST', memberCredentials);
  for (const mode of ['replace', 'merge']) {
    await otherUser.data('/import', 'POST', { mode, confirmation: mode.toUpperCase(), backup });
    expect(await otherUser.data('/loans/' + first.id)).toMatchObject({
      outstanding: 1333034,
      payments: [paid],
    });
  }
  await user.data(path + '/' + paid.id, 'DELETE');
  expect((await snapshot()).transactions).toHaveLength(0);
  expect((await detail(first)).outstanding).toBe(1620534);
  expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
});

it('allows a balance alone, adding terms later, manual overrides, partial payments and payoff', async () => {
  const input = { type: 'loan', start_date: '2026-01-31', name: 'Balance only', principal: 100000 };
  const a = await user.data<Account>('/accounts', 'POST', input);
  expect(await detail(a)).toMatchObject({
    outstanding: 100000,
    next_due: null,
    schedule: [],
    remaining_months: null,
  });
  const path = '/loans/' + a.id + '/payments';
  await user.data(path, 'POST', { ...payment(), amount: 10000, interest: 0 });
  await user.data('/accounts/' + a.id, 'PUT', { ...input, rate_bps: 1200, emi: 20000 });
  expect((await detail(a)).schedule[1]).toMatchObject({ interest: 900, amount: 20000 });
  await user.data(path, 'POST', { ...payment(), amount: 11000, interest: 1000 });
  expect((await detail(a)).outstanding).toBe(80000);
  await user.data(path, 'POST', { ...payment(), amount: 10800 });
  expect((await detail(a)).outstanding).toBe(70000);
  expect((await user.request('/accounts/' + a.id, 'PUT', { ...input, rate_bps: 800 })).status).toBe(
    400,
  );
  await user.data(path, 'POST', { ...payment(), kind: 'prepayment', amount: 70000 });
  expect(await detail(a)).toMatchObject({
    outstanding: 0,
    next_due: null,
    remaining_months: 0,
    progress: 100,
  });
});

it('only estimates rates on request and keeps original dates anchored across short months', async () => {
  const input = { ...plan, tenure_months: 12, first_due_date: '2027-01-31' };
  const unknown = await user.data<Account>('/loans', 'POST', input);
  expect(unknown.rate_bps).toBeNull();
  const estimated = await user.data<Account>('/loans', 'POST', { ...input, rate_estimated: true });
  expect(estimated.rate_bps).toEqual(estimateLoanRate(plan.principal, 12, plan.emi));
  expect(estimated.rate_bps).toBeGreaterThan(0);
  const { schedule } = await detail(estimated);
  expect(schedule.slice(0, 3).map((r) => r.date)).toEqual([
    '2027-01-31',
    '2027-02-28',
    '2027-03-31',
  ]);
  expect(schedule.reduce((s, r) => s + r.principal, 0)).toBe(1620534);
  expect(schedule.at(-1)?.balance).toBe(0);
  expect(
    (await user.request('/loans', 'POST', { ...input, rate_estimated: true, emi: 500 })).status,
  ).toBe(400);
});

it('rejects impossible opening values, missing splits and overpayments without orphan expenses', async () => {
  for (const invalid of [
    { financed_fee: plan.principal },
    { opening_paid: plan.principal + 1 },
    { balance_date: null },
    { balance_date: '2027-01-01' },
    { balance_date: '2026-05-01' },
    { first_due_date: '2026-05-01' },
  ]) {
    expect((await user.request('/loans', 'POST', { ...plan, ...invalid })).status).toBe(400);
  }
  const a = await user.data<Account>('/loans', 'POST', plan);
  const path = '/loans/' + a.id + '/payments';
  for (const bad of [
    {},
    { interest: -1 },
    { interest: 310000 },
    { amount: 1620535, interest: 0 },
    { interest: 1, kind: 'prepayment' },
    { interest: 0, date: '2026-11-26' },
  ])
    expect((await user.request(path, 'POST', { ...payment(), ...bad })).status).toBe(400);
  expect((await snapshot()).transactions).toHaveLength(0);
  const pay = () => user.request(path, 'POST', { ...payment(), amount: 1000000, interest: 0 });
  const responses = await Promise.all([pay(), pay()]);
  expect(responses.filter((r) => r.ok)).toHaveLength(1);
  expect((await snapshot()).transactions).toHaveLength(1);
});
