import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import type { Miniflare } from 'miniflare';
import type {
  Account,
  Backup,
  Connection,
  Dataset,
  LoanCollection,
  PersonalLoan,
} from '@folio/shared';
import { applyMigrations, testDatabase } from './database';
import { client, ownerCredentials, memberCredentials } from './client';
import type { loanDetails, overview } from '../src/data';

let mf: Miniflare,
  db: D1Database,
  owner: ReturnType<typeof client>,
  friend: ReturnType<typeof client>,
  bank: Account,
  savings: Account;
const date = '2026-11-15';
const plan = {
  name: 'Private plan',
  lender: 'My lender',
  principal: 100000,
  start_date: '2026-10-01',
  rate_bps: 1200,
  emi: 51000,
  on_behalf_of: 'Ravi',
};
const view = (actor = owner) =>
  actor.data<ReturnType<typeof overview>>('/overview?month=2026-11&today=' + date);
const snapshot = (actor = owner) => actor.data<Dataset>('/snapshot');
beforeEach(async () => {
  ({ mf, db } = await testDatabase());
  await applyMigrations(db);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(date + 'T12:00:00Z'));
  owner = client(db);
  friend = client(db);
  await owner.data('/auth/setup', 'POST', ownerCredentials);
  await friend.data('/auth/register', 'POST', memberCredentials);
  bank = await owner.data<Account>('/accounts', 'POST', {
    type: 'bank',
    name: 'Private bank',
    opening_balance: 200000,
  });
  savings = await owner.data<Account>('/accounts', 'POST', { type: 'savings', name: 'Savings' });
});
afterEach(async () => {
  vi.useRealTimers();
  await mf?.dispose();
});

it('separates private advances and late collections from actual EMIs, including interest and payoff', async () => {
  const loan = await owner.data<Account>('/loans', 'POST', plan);
  const path = '/loans/' + loan.id;
  const detail = () => owner.data<ReturnType<typeof loanDetails>>(path);
  const collect = (amount: number) =>
    owner.data<LoanCollection>(path + '/collections', 'POST', {
      account_id: savings.id,
      date,
      amount,
    });
  const pay = (amount: number) =>
    owner.data(path + '/payments', 'POST', { account_id: bank.id, kind: 'emi', amount, date });
  expect(await view()).toMatchObject({
    lender_receivable: 100000,
    loan_outstanding: 100000,
    net_worth: 200000,
  });
  await collect(20000);
  expect((await detail()).coverage).toMatchObject({
    received: 20000,
    in_hand: 20000,
    to_collect: 31000,
  });
  expect((await detail()).outstanding).toBe(100000);
  await pay(51000);
  expect((await detail()).coverage).toMatchObject({ covered: 31000, balance: 81000, paid: 51000 });
  await collect(31000);
  await collect(50500);
  expect(await view()).toMatchObject({ lender_advance_credit: 500, net_worth: 200000 });
  await pay(50500);
  const { coverage, outstanding } = await detail();
  expect(coverage).toMatchObject({ covered: 0, received: 101500, paid: 101500, balance: 0 });
  expect(outstanding).toBe(0);
  const v = await view();
  expect(v).toMatchObject({
    net_worth: 200000,
    expense: 0,
    income: 0,
    loan_outstanding: 0,
    lender_receivable: 0,
  });
  expect(v.history.at(-1)?.net_worth).toBe(v.net_worth);
  expect(v.accounts.find((a) => a.id === bank.id)?.balance).toBe(98500);
  expect(v.accounts.find((a) => a.id === savings.id)?.balance).toBe(101500);
  expect(await owner.data('/reports?year=2026')).toMatchObject({ income: 0, expense: 0 });
  expect(
    (await owner.request(path + '/collections', 'POST', { account_id: bank.id, amount: 1, date }))
      .ok,
  ).toBe(false);
  const backup = await owner.data<Backup>('/export');
  for (const mode of ['replace', 'merge']) {
    await friend.data('/import', 'POST', { mode, confirmation: mode.toUpperCase(), backup });
    expect(await view(friend)).toMatchObject({ net_worth: 200000, expense: 0, income: 0 });
    expect((await snapshot(friend)).transactions).toHaveLength(5);
  }
});

it('tracks optional loan proceeds and forwarding, rejects invalid entries and lets you undo cash in order', async () => {
  const loan = await owner.data<Account>('/accounts', 'POST', {
    ...plan,
    type: 'loan',
    financed_fee: 5000,
    proceeds_account_id: bank.id,
    sent_account_id: savings.id,
    sent_date: '2026-11-01',
  });
  const path = '/loans/' + loan.id + '/collections';
  const collect = { date, account_id: bank.id, amount: 50000 };
  const opening = await view();
  expect(opening.history.at(-2)?.net_worth).toBe(195000);
  expect(opening.accounts.find((a) => a.id === savings.id)?.balance).toBe(-95000);
  expect(opening.accounts.find((a) => a.id === bank.id)?.balance).toBe(295000);
  expect(opening.net_worth).toBe(200000);
  for (const bad of [
    { date: '2026-10-30' },
    { date: '2026-11-16' },
    { account_id: loan.id },
    { kind: 'returned' },
  ])
    expect((await owner.request(path, 'POST', { ...collect, ...bad })).ok).toBe(false);
  expect((await friend.request(path, 'POST', collect)).ok).toBe(false);
  const c = await owner.data<LoanCollection>(path, 'POST', collect);
  expect((await owner.request('/transactions/' + c.id, 'DELETE')).ok).toBe(false);
  const r = await owner.data<LoanCollection>(path, 'POST', {
    ...collect,
    amount: 20000,
    kind: 'returned',
  });
  expect((await owner.request(path + '/' + c.id, 'DELETE')).ok).toBe(false);
  await owner.data(path + '/' + r.id, 'DELETE');
  await owner.data(path + '/' + c.id, 'DELETE');
  expect((await snapshot()).transactions.map((t) => t.type)).toEqual([
    'emi_proceeds',
    'emi_forwarded',
  ]);
  expect((await owner.request('/accounts/' + bank.id, 'DELETE')).ok).toBe(false);
});

it.each([true, false])(
  'a shared loan uses mutual confirmation, hides the plan and posts each collection once (opening %s)',
  async (opening) => {
    const loan = await owner.data<Account>('/loans', 'POST', plan);
    const other = await friend.data<Account>('/accounts', 'POST', {
      type: 'bank',
      name: 'Other bank',
    });
    const link = await owner.data<Connection>('/connections', 'POST', { user_id: 2 });
    await friend.data('/connections/' + link.id + '/accept', 'POST');
    const path = '/loans/' + loan.id;
    const share = {
      id: crypto.randomUUID(),
      connection_id: link.id,
      amount: 101500,
      note: 'Agreed total',
    };
    const request = await owner.data<PersonalLoan>(path + '/share', 'POST', share);
    const social = '/personal-loans/' + request.id;
    expect(request.installment?.plan_id).toBe(loan.id);
    const otherView = await friend.data<PersonalLoan>(social);
    expect(otherView.installment?.plan_id).toBeNull();
    expect(JSON.stringify(otherView)).not.toContain(loan.id);
    expect((await view(friend)).personal_borrowed).toBe(0);
    const payment = { account_id: bank.id, date, amount: 51000 };
    expect((await owner.request(path + '/collections', 'POST', payment)).ok).toBe(false);
    await friend.data(social + '/accept', 'POST', opening ? {} : { account_id: other.id });
    expect((await view(friend)).personal_borrowed).toBe(101500);
    expect((await view(friend)).accounts[0].balance).toBe(opening ? 0 : 100000);
    expect((await view()).personal_lent).toBe(0);
    const repayment = { id: crypto.randomUUID(), ...payment };
    await owner.data(social + '/repayments', 'POST', repayment);
    expect((await view()).accounts[0].balance).toBe(200000);
    const accept = social + '/repayments/' + repayment.id + '/accept';
    for (let i = 0; i < 2; i++) await friend.data(accept, 'POST', { account_id: other.id });
    expect((await view()).accounts[0].balance).toBe(251000);
    expect((await view(friend)).personal_borrowed).toBe(50500);
    await owner.data(path + '/payments', 'POST', { ...payment, kind: 'emi' });
    expect(await view()).toMatchObject({
      net_worth: 200000,
      personal_lent: 0,
      lender_receivable: 50000,
      expense: 0,
      income: 0,
    });
    expect(await owner.data(path)).toMatchObject({
      coverage: { paid: 51000, received: 51000, covered: 0, in_hand: 0 },
    });
    const backup = await owner.data<Backup>('/export');
    await owner.data('/import', 'POST', { mode: 'replace', confirmation: 'REPLACE', backup });
    expect((await snapshot()).transactions).toHaveLength(2);
    const correction = {
      id: crypto.randomUUID(),
      repayment_id: repayment.id,
      reason: 'Recorded by mistake',
    };
    await owner.data(social + '/corrections', 'POST', correction);
    await friend.data(social + '/corrections/' + correction.id + '/accept', 'POST');
    expect(await owner.data(path)).toMatchObject({ coverage: { received: 0, covered: 51000 } });
    expect((await view(friend)).personal_borrowed).toBe(101500);
    expect((await view()).net_worth).toBe(200000);
    const undo = { id: crypto.randomUUID(), repayment_id: null, reason: 'Wrong agreement' };
    await owner.data(social + '/corrections', 'POST', undo);
    await friend.data(social + '/corrections/' + undo.id + '/accept', 'POST');
    expect(await view(friend)).toMatchObject({ personal_borrowed: 0, net_worth: 0 });
    expect(await owner.data(path)).toMatchObject({
      agreement: null,
      coverage: { covered: 51000, received: 0 },
    });
    expect(await view()).toMatchObject({ net_worth: 200000, personal_lent: 0 });
  },
);

it('credits split lender payments, prevents duplicate returns and preserves funding history on restore', async () => {
  const loan = await owner.data<Account>('/loans', 'POST', {
    ...plan,
    proceeds_account_id: bank.id,
    sent_account_id: savings.id,
    sent_date: plan.start_date,
  });
  const path = '/loans/' + loan.id;
  const cash = { date, account_id: bank.id };
  await owner.data(path + '/payments', 'POST', {
    ...cash,
    amount: 21000,
    interest: 1000,
    kind: 'emi',
  });
  await owner.data(path + '/collections', 'POST', { ...cash, amount: 31000 });
  expect(await owner.data(path)).toMatchObject({
    coverage: { next_amount: 30000, to_collect: 20000, in_hand: 10000 },
  });
  const sendBack = () =>
    owner.request(path + '/collections', 'POST', { ...cash, kind: 'returned', amount: 10000 });
  const results = await Promise.all([sendBack(), sendBack()]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  const backup = await owner.data<Backup>('/export');
  backup.data.accounts.reverse();
  for (const actor of [owner, friend]) {
    await actor.data('/import', 'POST', { mode: 'replace', confirmation: 'REPLACE', backup });
    expect(await view(actor)).toMatchObject({
      net_worth: 200000,
      expense: 0,
      income: 0,
      lender_receivable: 80000,
    });
    expect((await snapshot(actor)).transactions).toHaveLength(5);
  }
});

it('keeps the accepted total when the actual final interest differs and the friend pays first', async () => {
  const loan = await owner.data<Account>('/loans', 'POST', plan);
  const other = await friend.data<Account>('/accounts', 'POST', {
    type: 'bank',
    name: 'Other bank',
  });
  const link = await owner.data<Connection>('/connections', 'POST', { user_id: 2 });
  await friend.data('/connections/' + link.id + '/accept', 'POST');
  const path = '/loans/' + loan.id;
  const request = await owner.data<PersonalLoan>(path + '/share', 'POST', {
    id: crypto.randomUUID(),
    connection_id: link.id,
    amount: 101500,
  });
  const social = '/personal-loans/' + request.id;
  await friend.data(social + '/accept', 'POST');
  const id = crypto.randomUUID();
  await friend.data(social + '/repayments', 'POST', {
    id,
    account_id: other.id,
    amount: 101500,
    date,
  });
  await owner.data(social + '/repayments/' + id + '/accept', 'POST', { account_id: savings.id });
  await owner.data(path + '/payments', 'POST', {
    date,
    account_id: bank.id,
    amount: 101600,
    interest: 1600,
    kind: 'emi',
  });
  expect(await owner.data(path)).toMatchObject({
    coverage: { balance: 0, covered: 100, received: 101500 },
  });
  const v = await view();
  expect(v).toMatchObject({ net_worth: 199900, personal_lent: 0, lender_receivable: 0 });
  expect(v.history.at(-1)?.net_worth).toBe(199900);
  expect(await view(friend)).toMatchObject({ personal_borrowed: 0 });
});
