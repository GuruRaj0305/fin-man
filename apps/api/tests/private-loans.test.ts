import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import type { Account, AuthStatus, Backup, Dataset, PersonalLoan } from '@folio/shared';
import { applyMigrations, testDatabase } from './database';
import { client, ownerCredentials } from './client';
import { storageId } from '../src/data';

let mf: Miniflare, db: D1Database;
type Actor = ReturnType<typeof client> & { userId: number; bank: Account };
let owner: Actor, other: Actor;
const date = '2026-01-10';
beforeAll(async () => {
  ({ mf, db } = await testDatabase());
  await applyMigrations(db);
  await client(db).data('/auth/setup', 'POST', ownerCredentials);
});
afterAll(async () => {
  await mf?.dispose();
});
beforeEach(async () => {
  await db.prepare('DELETE FROM login_attempts').run();
  const actor = async (name: string): Promise<Actor> => {
    const api = client(db);
    await api.data('/auth/register', 'POST', {
      name,
      email: `${crypto.randomUUID()}@example.test`,
      password: 'a private loan test password',
    });
    const auth = await api.data<AuthStatus>('/auth/status');
    const bank = await api.data<Account>('/accounts', 'POST', {
      name: 'Private bank',
      type: 'bank',
      opening_balance: 1000000,
    });
    await db
      .prepare("UPDATE accounts SET created_at='2026-01-01T00:00:00.000Z' WHERE id=?")
      .bind(storageId(auth.user!.id, bank.id))
      .run();
    return Object.assign(api, { userId: auth.user!.id, bank });
  };
  owner = await actor('Record owner');
  other = await actor('Other person');
});
function body(extra: Record<string, unknown> = {}) {
  return {
    id: crypto.randomUUID(),
    direction: 'lend',
    counterparty_name: 'Neighbour',
    counterparty_kind: 'person',
    contact: '',
    amount: 200000,
    funding: 'payment',
    account_id: owner.bank.id,
    date,
    note: 'Private loan',
    ...extra,
  };
}
async function loan(extra: Record<string, unknown> = {}) {
  return owner.data<PersonalLoan>('/private-loans', 'POST', body(extra));
}
async function pay(l: PersonalLoan, amount = 50000, extra: Record<string, unknown> = {}) {
  return owner.data<PersonalLoan>(`/private-loans/${l.id}/repayments`, 'POST', {
    id: crypto.randomUUID(),
    amount,
    account_id: owner.bank.id,
    date: '2026-01-11',
    ...extra,
  });
}
async function correct(l: PersonalLoan, repayment_id: string | null) {
  return owner.data<PersonalLoan>(`/private-loans/${l.id}/corrections`, 'POST', {
    id: crypto.randomUUID(),
    repayment_id,
    reason: 'Recorded by mistake',
  });
}
async function summary(actor = owner) {
  return actor.data<{
    accounts: (Account & { balance: number })[];
    net_worth: number;
    income: number;
    expense: number;
    personal_lent: number;
    personal_borrowed: number;
    history: { net_worth: number }[];
  }>('/overview?month=2026-01&today=2026-01-31');
}
it('tracks money lent privately without a connection, disclosing nothing to another user', async () => {
  const l = await loan(),
    view = await summary();
  expect(l).toMatchObject({
    tracking: 'private',
    status: 'accepted',
    outstanding: 200000,
    lender: { id: owner.userId },
    borrower: { id: null, name: 'Neighbour' },
  });
  expect(view.accounts[0].balance).toBe(800000);
  expect(view.personal_lent).toBe(200000);
  expect(view.net_worth).toBe(1000000);
  expect(view.income + view.expense).toBe(0);
  expect(view.history.at(-1)?.net_worth).toBe(1000000);
  expect((await other.data<{ data: PersonalLoan[] }>('/personal-loans')).data).toHaveLength(0);
  expect((await other.request(`/private-loans/${l.id}`)).status).toBe(404);
  expect(
    (
      await other.request(`/private-loans/${l.id}/repayments`, 'POST', {
        id: crypto.randomUUID(),
        amount: 1,
        account_id: other.bank.id,
        date,
      })
    ).status,
  ).toBe(404);
  expect((await owner.data<{ data: PersonalLoan[] }>('/personal-loans')).data).toHaveLength(1);
  expect((await owner.data<{ loans: number }>('/social/activity')).loans).toBe(0);
});
it('tracks borrowing from a business as debt rather than income', async () => {
  const l = await loan({
      direction: 'borrow',
      counterparty_name: 'Local cooperative',
      counterparty_kind: 'business',
      contact: 'Office reference 42',
    }),
    view = await summary();
  expect(l.borrower.id).toBe(owner.userId);
  expect(l.lender.id).toBeNull();
  expect(view.accounts[0].balance).toBe(1200000);
  expect(view.personal_borrowed).toBe(200000);
  expect(view.net_worth).toBe(1000000);
  expect(view.income + view.expense).toBe(0);
  await pay(l);
  expect((await summary()).accounts[0].balance).toBe(1150000);
});
it('opening balances track existing debt without changing cash, even when no account exists', async () => {
  await owner.data(`/accounts/${owner.bank.id}`, 'DELETE');
  const l = await loan({ direction: 'borrow', funding: 'opening', account_id: null });
  expect((await owner.data<Dataset>('/snapshot')).transactions).toHaveLength(0);
  expect(await summary()).toMatchObject({ net_worth: -200000, personal_borrowed: 200000 });
  const bank = await owner.data<Account>('/accounts', 'POST', {
    name: 'Later account',
    type: 'cash',
    opening_balance: 300000,
  });
  await pay(l, 50000, { account_id: bank.id });
  const view = await summary();
  expect(view.accounts[0].balance).toBe(250000);
  expect(view.personal_borrowed).toBe(150000);
  expect(view.net_worth).toBe(100000);
});
it('opening receivables affect historical net worth, and correction removes no cash', async () => {
  const l = await loan({ funding: 'opening', account_id: null });
  const view = await summary();
  expect(view.accounts[0].balance).toBe(1000000);
  expect(view.net_worth).toBe(1200000);
  expect(
    (await owner.data<{ personal_lent: number }>('/overview?month=2025-12&today=2026-01-31'))
      .personal_lent,
  ).toBe(0);
  await correct(l, null);
  expect((await summary()).net_worth).toBe(1000000);
  expect((await owner.data<Dataset>('/snapshot')).transactions).toHaveLength(0);
});
it('repayments settle immediately, reject overpayment and invalid dates, and retry without duplicating cash', async () => {
  const l = await loan(),
    input = {
      id: crypto.randomUUID(),
      amount: 50000,
      account_id: owner.bank.id,
      date: '2026-01-11',
    };
  const path = `/private-loans/${l.id}/repayments`;
  await owner.data(path, 'POST', input);
  await owner.data(path, 'POST', input);
  expect((await summary()).accounts[0].balance).toBe(850000);
  expect((await owner.request(path, 'POST', { ...input, amount: 1 })).status).toBe(400);
  for (const extra of [
    { amount: 150001 },
    { date: '2026-01-09' },
    { date: '9999-01-01' },
    { date: '2026-02-30' },
    { amount: 0 },
    { account_id: other.bank.id },
  ])
    expect(
      (await owner.request(path, 'POST', { ...input, id: crypto.randomUUID(), ...extra })).status,
    ).toBe(400);
  const settled = await pay(l, 150000);
  expect(settled.outstanding).toBe(0);
  expect((await summary()).accounts[0].balance).toBe(1000000);
  expect((await owner.request(path, 'POST', { ...input, id: crypto.randomUUID() })).status).toBe(
    400,
  );
});
it('concurrent repayments cannot overpay at the database boundary', async () => {
  const l = await loan({ amount: 100000 }),
    path = `/private-loans/${l.id}/repayments`;
  const responses = await Promise.all(
    [1, 2].map(() =>
      owner.request(path, 'POST', {
        id: crypto.randomUUID(),
        amount: 60000,
        account_id: owner.bank.id,
        date: '2026-01-11',
      }),
    ),
  );
  expect(responses.filter((r) => r.ok)).toHaveLength(1);
  expect((await owner.data<PersonalLoan>(`/private-loans/${l.id}`)).outstanding).toBe(40000);
  expect((await summary()).accounts[0].balance).toBe(960000);
});
it('corrections undo the latest repayment first and preserve every original posting', async () => {
  const l = await loan(),
    first = (await pay(l)).repayments[0],
    second = (await pay(l, 25000, { date: '2026-01-12' })).repayments[1];
  const correctionPath = `/private-loans/${l.id}/corrections`;
  for (const repayment_id of [null, first.id])
    expect(
      (
        await owner.request(correctionPath, 'POST', {
          id: crypto.randomUUID(),
          repayment_id,
          reason: 'Wrong order',
        })
      ).status,
    ).toBe(400);
  const input = { id: crypto.randomUUID(), repayment_id: second.id, reason: 'Duplicate repayment' };
  await owner.data(correctionPath, 'POST', input);
  await owner.data(correctionPath, 'POST', input);
  expect((await summary()).accounts[0].balance).toBe(850000);
  await correct(l, first.id);
  await correct(l, null);
  expect((await summary()).accounts[0].balance).toBe(1000000);
  const final = await owner.data<PersonalLoan>(`/private-loans/${l.id}`);
  expect(final.status).toBe('reversed');
  expect(final.repayments.every((p) => p.reversed)).toBe(true);
  expect((await owner.data<Dataset>('/snapshot')).transactions).toHaveLength(6);
});
it('creation validates accounts, amount, opening mode and dates; identical retries remain safe', async () => {
  const input = body();
  await owner.data('/private-loans', 'POST', input);
  await owner.data('/private-loans', 'POST', input);
  expect((await owner.data<Dataset>('/snapshot')).transactions).toHaveLength(1);
  expect((await owner.request('/private-loans', 'POST', { ...input, amount: 1 })).status).toBe(400);
  for (const extra of [
    { amount: 0 },
    { amount: 1.5 },
    { date: '9999-01-01' },
    { due_date: '2026-01-09' },
    { date: '2026-02-30' },
    { account_id: other.bank.id },
    { funding: 'opening' },
    { funding: 'payment', account_id: null },
    { counterparty_name: '  ' },
  ])
    expect((await owner.request('/private-loans', 'POST', body(extra))).status).toBe(400);
  await owner.data(`/accounts/${owner.bank.id}`, 'PUT', {
    ...owner.bank,
    id: undefined,
    created_at: undefined,
    archived: true,
  });
  expect((await owner.request('/private-loans', 'POST', body())).status).toBe(400);
  expect((await owner.request('/private-loans', 'POST', input)).status).toBe(200);
});
it('protects account history, currency and projected transactions while allowing archived-account corrections', async () => {
  const l = await loan(),
    snapshot = await owner.data<Dataset>('/snapshot');
  expect(
    (await owner.request(`/transactions/${snapshot.transactions[0].id}`, 'DELETE')).status,
  ).toBe(409);
  expect((await owner.request(`/accounts/${owner.bank.id}`, 'DELETE')).status).toBe(409);
  expect((await owner.request('/settings/currency', 'PUT', { currency: 'USD' })).status).toBe(409);
  await owner.data(`/accounts/${owner.bank.id}`, 'PUT', {
    ...owner.bank,
    id: undefined,
    created_at: undefined,
    archived: true,
  });
  await correct(l, null);
  expect((await summary()).accounts[0].balance).toBe(1000000);
  await expect(
    db.prepare('DELETE FROM private_loans WHERE id=?').bind(storageId(owner.userId, l.id)).run(),
  ).rejects.toThrow(/immutable/);
  await expect(
    db
      .prepare('UPDATE private_loans SET amount=1 WHERE id=?')
      .bind(storageId(owner.userId, l.id))
      .run(),
  ).rejects.toThrow(/immutable/);
});
it('exports portable private loan history and restores it once in another workspace', async () => {
  const l = await loan(),
    payment = (await pay(l)).repayments[0];
  await correct(l, payment.id);
  const backup = await owner.data<Backup>('/export');
  expect(backup.data.private_loans).toHaveLength(1);
  expect(backup.data.private_corrections).toHaveLength(1);
  await other.data('/import', 'POST', { mode: 'replace', confirmation: 'REPLACE', backup });
  await other.data('/import', 'POST', { mode: 'merge', confirmation: 'MERGE', backup });
  const restored = await other.data<PersonalLoan>(`/private-loans/${l.id}`);
  expect(restored.outstanding).toBe(200000);
  expect(restored.lender.id).toBe(other.userId);
  expect((await summary(other)).accounts[0].balance).toBe(800000);
  expect((await other.data<Dataset>('/snapshot')).transactions).toEqual(backup.data.transactions);
  expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
});
it('restoring an older backup preserves newer private events and rejects altered history atomically', async () => {
  const l = await loan(),
    backup = await owner.data<Backup>('/export');
  await pay(l);
  await owner.data('/import', 'POST', { mode: 'replace', confirmation: 'REPLACE', backup });
  expect((await owner.data<PersonalLoan>(`/private-loans/${l.id}`)).outstanding).toBe(150000);
  const before = await owner.data<Dataset>('/snapshot'),
    changed = structuredClone(backup);
  changed.data.private_loans[0].amount = 1;
  expect(
    (
      await owner.request('/import', 'POST', {
        mode: 'merge',
        confirmation: 'MERGE',
        backup: changed,
      })
    ).status,
  ).toBe(400);
  expect(await owner.data<Dataset>('/snapshot')).toEqual(before);
});
it('connecting later keeps existing private records private and separate from shared loans', async () => {
  const l = await loan({ counterparty_name: 'Other person' }),
    link = await owner.data<{ id: string }>('/connections', 'POST', { user_id: other.userId });
  await other.data(`/connections/${link.id}/accept`, 'POST');
  expect((await other.data<{ data: PersonalLoan[] }>('/personal-loans')).data).toHaveLength(0);
  expect((await owner.data<PersonalLoan>(`/private-loans/${l.id}`)).tracking).toBe('private');
  expect(
    (await other.request(`/personal-loans/${l.id}/accept`, 'POST', { account_id: other.bank.id }))
      .status,
  ).toBe(404);
});
