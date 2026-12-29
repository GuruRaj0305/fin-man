import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from 'vitest';
import { type Miniflare } from 'miniflare';
import {
  backupSchema,
  PERSON_SEARCH_EMAIL_ERROR,
  type Account,
  type Dataset,
  type Backup,
  type PersonalLoan,
  type Connection,
  type Person,
  type TransactionWithBalances,
} from '@folio/shared';
import { testDatabase, applyMigrations } from './database';
import { client, ownerCredentials } from './client';
import { storageId } from '../src/data';

let mf: Miniflare, db: D1Database;
type Actor = ReturnType<typeof client> & { userId: number; bank: Account; email: string };
let a: Actor, b: Actor, c: Actor;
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
    const api = client(db),
      email = `${crypto.randomUUID()}@example.test`;
    await api.data('/auth/register', 'POST', {
      name,
      email,
      password: 'a private connection test password',
    });
    const status = await api.data<{ user: { id: number } }>('/auth/status');
    const bank = await api.data<Account>('/accounts', 'POST', {
      name: `${name} private bank`,
      type: 'bank',
      opening_balance: 1000000,
    });
    return Object.assign(api, { userId: status.user.id, bank, email });
  };
  a = await actor('Lender');
  b = await actor('Borrower');
  c = await actor('Unrelated');
});
async function connect() {
  const link = await a.data<{ id: string }>('/connections', 'POST', { user_id: b.userId });
  await b.data(`/connections/${link.id}/accept`, 'POST');
  return link.id;
}
async function propose(connectionId: string, extra: Record<string, unknown> = {}) {
  return a.data<PersonalLoan>('/personal-loans', 'POST', {
    id: crypto.randomUUID(),
    connection_id: connectionId,
    direction: 'lend',
    amount: 200000,
    account_id: a.bank.id,
    date,
    due_date: '2026-02-10',
    note: 'Shared test loan',
    ...extra,
  });
}
async function accept(l: PersonalLoan) {
  return b.data<PersonalLoan>(`/personal-loans/${l.id}/accept`, 'POST', { account_id: b.bank.id });
}
async function repayment(l: PersonalLoan, amount = 50000, extra: Record<string, unknown> = {}) {
  const result = await b.data<PersonalLoan>(`/personal-loans/${l.id}/repayments`, 'POST', {
    id: crypto.randomUUID(),
    amount,
    date: '2026-01-11',
    account_id: b.bank.id,
    ...extra,
  });
  return result.repayments.at(-1)!;
}
async function overview(who: Actor) {
  return who.data<{
    accounts: (Account & { balance: number })[];
    net_worth: number;
    income: number;
    expense: number;
    personal_lent: number;
    personal_borrowed: number;
    history: { month: string; net_worth: number }[];
  }>('/overview?month=2026-01&today=2026-01-31');
}
describe('connections and private discovery', () => {
  it('requires sign in and exact email lookup, exposes only identity, and rate limits searches', async ({
    onTestFinished,
  }) => {
    // Keep all 31 searches in one rate limit window, even across a minute boundary.
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    onTestFinished(() => {
      clock.mockRestore();
    });
    expect((await client(db).request(`/people/search?email=${b.email}`)).status).toBe(401);
    for (const email of ['', 'arvind@gmail', 'arvind@', 'arvind']) {
      const invalid = await a.request(`/people/search?${new URLSearchParams({ email })}`);
      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toMatchObject({ error: { message: PERSON_SEARCH_EMAIL_ERROR } });
    }
    const result = await a.data<{ data: Person[] }>(
      `/people/search?email=${b.email.toUpperCase()}`,
    );
    expect(result.data).toEqual([{ id: b.userId, name: 'Borrower', email: b.email }]);
    expect(await a.data(`/people/search?email=${a.email}`)).toEqual({ data: [] });
    expect((await a.request('/people/search?search=Borr')).status).toBe(400);
    for (let i = 0; i < 28; i++) await a.data(`/people/search?email=${b.email}`);
    expect((await a.request(`/people/search?email=${b.email}`)).status).toBe(429);
    clock.mockReturnValue(now + 60_000);
    expect((await a.request(`/people/search?email=${b.email}`)).status).toBe(200);
  });
  it('requires recipient approval, prevents duplicates and unwanted retries, and enforces membership', async () => {
    expect((await a.request('/connections', 'POST', { user_id: a.userId })).status).toBe(400);
    const l = await a.data<{ id: string }>('/connections', 'POST', { user_id: b.userId });
    expect(await a.data('/connections', 'POST', { user_id: b.userId })).toEqual(l);
    expect((await b.request('/connections', 'POST', { user_id: a.userId })).status).toBe(400);
    expect((await a.request(`/connections/${l.id}/accept`, 'POST')).status).toBe(400);
    expect((await c.request(`/connections/${l.id}/accept`, 'POST')).status).toBe(404);
    await b.data(`/connections/${l.id}/reject`, 'POST');
    expect((await a.request('/connections', 'POST', { user_id: b.userId })).status).toBe(400);
    await a.data(`/connections/${l.id}/block`, 'POST');
    await a.data(`/connections/${l.id}/unblock`, 'POST');
    expect((await a.request('/connections', 'POST', { user_id: b.userId })).status).toBe(400);
    await b.data('/connections', 'POST', { user_id: a.userId });
    await a.data(`/connections/${l.id}/accept`, 'POST');
    expect((await a.data<{ data: Connection[] }>('/connections')).data[0].status).toBe('accepted');
    expect((await c.data<{ data: Connection[] }>('/connections')).data).toHaveLength(0);
  });
});
describe('shared personal loans', () => {
  it('posts once to each chosen account only after approval and preserves net worth without income or expense', async () => {
    const connectionId = await connect(),
      l = await propose(connectionId);
    expect((await overview(a)).accounts[0].balance).toBe(1000000);
    expect(l.outstanding).toBe(0);
    expect(
      (await a.request(`/personal-loans/${l.id}/accept`, 'POST', { account_id: a.bank.id })).status,
    ).toBe(400);
    expect(
      (await b.request(`/personal-loans/${l.id}/accept`, 'POST', { account_id: a.bank.id })).status,
    ).toBe(400);
    const activity = await b.data<{ version: number; connections: number; loans: number }>(
      '/social/activity',
    );
    expect(activity.version).toBeGreaterThan(0);
    expect(activity.loans).toBe(1);
    const accepted = await accept(l);
    expect((await b.data<{ loans: number }>('/social/activity')).loans).toBe(0);
    expect(accepted.outstanding).toBe(200000);
    expect(accepted.own_account_id).toBe(b.bank.id);
    expect(JSON.stringify(accepted)).not.toContain(a.bank.id);
    await accept(l);
    const av = await overview(a),
      bv = await overview(b);
    expect(av.accounts[0].balance).toBe(800000);
    expect(av.personal_lent).toBe(200000);
    expect(bv.accounts[0].balance).toBe(1200000);
    expect(bv.personal_borrowed).toBe(200000);
    expect(av.net_worth).toBe(1000000);
    expect(bv.net_worth).toBe(1000000);
    expect(av.income + av.expense + bv.income + bv.expense).toBe(0);
    expect(await a.data('/reports?year=2026')).toMatchObject({ income: 0, expense: 0 });
    expect(av.history.at(-1)?.net_worth).toBe(1000000);
    const tx = await a.data<{ data: TransactionWithBalances[] }>('/transactions?type=loan_lent');
    expect(tx.data).toHaveLength(1);
    expect(tx.data[0].balance_after).toBe(800000);
    expect((await c.request(`/personal-loans/${l.id}`)).status).toBe(404);
    expect((await c.data<{ data: PersonalLoan[] }>('/personal-loans')).data).toHaveLength(0);
    expect((await a.data<Dataset>('/snapshot')).transactions).toHaveLength(1);
  });
  it('supports requests initiated by the borrower and idempotent retries with immutable terms', async () => {
    const connectionId = await connect();
    const body = {
      id: crypto.randomUUID(),
      connection_id: connectionId,
      direction: 'borrow',
      amount: 12345,
      account_id: a.bank.id,
      date,
    };
    const l = await a.data<PersonalLoan>('/personal-loans', 'POST', body);
    expect(l.borrower.id).toBe(a.userId);
    await a.data('/personal-loans', 'POST', body);
    expect((await a.request('/personal-loans', 'POST', { ...body, amount: 12346 })).status).toBe(
      400,
    );
    await b.data(`/personal-loans/${l.id}/accept`, 'POST', { account_id: b.bank.id });
    expect((await overview(a)).accounts[0].balance).toBe(1012345);
    expect((await overview(b)).accounts[0].balance).toBe(987655);
  });
  it('rejects invalid dates, amounts, currencies and foreign accounts before any posting', async () => {
    const connectionId = await connect();
    const base = {
      id: crypto.randomUUID(),
      connection_id: connectionId,
      direction: 'lend',
      amount: 200000,
      account_id: a.bank.id,
      date,
    };
    for (const change of [
      { date: '9999-01-01' },
      { amount: 0 },
      { amount: -1 },
      { amount: 1.5 },
      { due_date: '2026-01-09' },
      { date: '2026-02-30' },
      { account_id: b.bank.id },
    ])
      expect((await a.request('/personal-loans', 'POST', { ...base, ...change })).status).toBe(400);
    await b.data('/settings/currency', 'PUT', { currency: 'USD' });
    expect((await a.request('/personal-loans', 'POST', base)).status).toBe(400);
    await b.data('/settings/currency', 'PUT', { currency: 'INR' });
    const l = await propose(connectionId);
    expect((await a.request('/settings/currency', 'PUT', { currency: 'USD' })).status).toBe(409);
    await a.data(`/accounts/${a.bank.id}`, 'PUT', {
      name: a.bank.name,
      type: 'bank',
      opening_balance: 1000000,
      archived: true,
    });
    expect(
      (await b.request(`/personal-loans/${l.id}/accept`, 'POST', { account_id: b.bank.id })).status,
    ).toBe(409);
    expect((await a.data<Dataset>('/snapshot')).transactions).toHaveLength(0);
    await a.data(`/personal-loans/${l.id}/cancel`, 'POST');
    expect(
      (await b.request(`/personal-loans/${l.id}/accept`, 'POST', { account_id: b.bank.id })).status,
    ).toBe(400);
    await a.data('/settings/currency', 'PUT', { currency: 'USD' });
  });
  it('leaves balances unchanged when declined or cancelled, including disconnected pending loans', async () => {
    const connectionId = await connect(),
      l = await propose(connectionId);
    await b.data(`/personal-loans/${l.id}/reject`, 'POST');
    await b.data(`/personal-loans/${l.id}/reject`, 'POST');
    const second = await propose(connectionId);
    await b.data(`/connections/${connectionId}/remove`, 'POST');
    expect((await a.data<PersonalLoan>(`/personal-loans/${second.id}`)).status).toBe('cancelled');
    expect((await overview(a)).accounts[0].balance).toBe(1000000);
    expect(
      (
        await a.request('/personal-loans', 'POST', {
          id: crypto.randomUUID(),
          connection_id: connectionId,
          direction: 'lend',
          amount: 1,
          account_id: a.bank.id,
          date,
        })
      ).status,
    ).toBe(400);
  });
  it('records partial and full repayments into separately selected accounts with no duplicate postings', async () => {
    const l = await accept(await propose(await connect())),
      p = await repayment(l);
    expect((await overview(b)).accounts[0].balance).toBe(1200000);
    const other = await a.data<Account>('/accounts', 'POST', {
      name: 'Repayment cash',
      type: 'cash',
    });
    await a.data(`/personal-loans/${l.id}/repayments/${p.id}/accept`, 'POST', {
      account_id: other.id,
    });
    await a.data(`/personal-loans/${l.id}/repayments/${p.id}/accept`, 'POST', {
      account_id: other.id,
    });
    const updated = await a.data<PersonalLoan>(`/personal-loans/${l.id}`);
    expect(updated.outstanding).toBe(150000);
    expect(updated.repaid).toBe(50000);
    expect((await overview(b)).accounts[0].balance).toBe(1150000);
    const receive = await a.data<{ data: TransactionWithBalances[] }>(
      '/transactions?type=loan_repayment_in',
    );
    expect(receive.data).toHaveLength(1);
    expect(receive.data[0].account_id).toBe(other.id);
    expect(
      (
        await b.request(`/personal-loans/${l.id}/repayments`, 'POST', {
          id: crypto.randomUUID(),
          amount: 150001,
          account_id: b.bank.id,
          date: '2026-01-12',
        })
      ).status,
    ).toBe(409);
    const final = await repayment(l, 150000, { date: '2026-01-12' });
    await a.data(`/personal-loans/${l.id}/repayments/${final.id}/accept`, 'POST', {
      account_id: a.bank.id,
    });
    expect((await a.data<PersonalLoan>(`/personal-loans/${l.id}`)).outstanding).toBe(0);
    expect((await overview(a)).net_worth).toBe(1000000);
    expect(
      (
        await b.request(`/personal-loans/${l.id}/repayments`, 'POST', {
          id: crypto.randomUUID(),
          amount: 1,
          account_id: b.bank.id,
          date: '2026-01-13',
        })
      ).status,
    ).toBe(409);
  });
  it('enforces one pending repayment, chronology, approval ownership, rejection and cancellation', async () => {
    const l = await accept(await propose(await connect(), { note: 'n'.repeat(1000) }));
    expect(backupSchema.safeParse(await a.data('/export')).success).toBe(true);
    const p = await repayment(l);
    expect(
      (
        await b.request(`/personal-loans/${l.id}/repayments`, 'POST', {
          id: crypto.randomUUID(),
          amount: 100,
          account_id: b.bank.id,
          date: '2026-01-12',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await b.request(`/personal-loans/${l.id}/repayments/${p.id}/accept`, 'POST', {
          account_id: b.bank.id,
        })
      ).status,
    ).toBe(400);
    expect(
      (await c.request(`/personal-loans/${l.id}/repayments/${p.id}/reject`, 'POST')).status,
    ).toBe(404);
    await a.data(`/personal-loans/${l.id}/repayments/${p.id}/reject`, 'POST');
    const cancelled = await repayment(l);
    await b.data(`/personal-loans/${l.id}/repayments/${cancelled.id}/cancel`, 'POST');
    const confirmed = await repayment(l);
    await a.data(`/personal-loans/${l.id}/repayments/${confirmed.id}/accept`, 'POST', {
      account_id: a.bank.id,
    });
    expect(
      (
        await b.request(`/personal-loans/${l.id}/repayments`, 'POST', {
          id: crypto.randomUUID(),
          amount: 1,
          account_id: b.bank.id,
          date,
        })
      ).status,
    ).toBe(409);
    expect((await a.data<PersonalLoan>(`/personal-loans/${l.id}`)).outstanding).toBe(150000);
  });
  it('handles concurrent approvals and competing repayments atomically', async () => {
    const l = await propose(await connect());
    const responses = await Promise.all([accept(l), accept(l)]);
    expect(responses.every((r) => r.status === 'accepted')).toBe(true);
    const posts = () =>
      b.request(`/personal-loans/${l.id}/repayments`, 'POST', {
        id: crypto.randomUUID(),
        amount: 150000,
        date: '2026-01-11',
        account_id: b.bank.id,
      });
    const created = await Promise.all([posts(), posts()]);
    expect(created.map((r) => r.status).sort()).toEqual([201, 409]);
    const p = (await a.data<PersonalLoan>(`/personal-loans/${l.id}`)).repayments[0];
    const approved = await Promise.all(
      [1, 2].map(() =>
        a.request(`/personal-loans/${l.id}/repayments/${p.id}/accept`, 'POST', {
          account_id: a.bank.id,
        }),
      ),
    );
    expect(approved.every((r) => r.status === 200 || r.status === 400)).toBe(true);
    expect((await a.data<Dataset>('/snapshot')).transactions).toHaveLength(2);
    expect((await b.data<Dataset>('/snapshot')).transactions).toHaveLength(2);
  });
  it('requires mutual corrections, preserves history, and reverses repayments before the original loan', async () => {
    const l = await accept(await propose(await connect())),
      p = await repayment(l);
    await a.data(`/personal-loans/${l.id}/repayments/${p.id}/accept`, 'POST', {
      account_id: a.bank.id,
    });
    expect(
      (
        await a.request(`/personal-loans/${l.id}/corrections`, 'POST', {
          id: crypto.randomUUID(),
          repayment_id: null,
          reason: 'Wrong loan',
        })
      ).status,
    ).toBe(409);
    const result = await b.data<PersonalLoan>(`/personal-loans/${l.id}/corrections`, 'POST', {
      id: crypto.randomUUID(),
      repayment_id: p.id,
      reason: 'Duplicate repayment',
    });
    const r = result.reversals[0];
    expect(
      (await b.request(`/personal-loans/${l.id}/corrections/${r.id}/accept`, 'POST')).status,
    ).toBe(400);
    expect(
      (
        await a.request(`/personal-loans/${l.id}/repayments`, 'POST', {
          id: crypto.randomUUID(),
          amount: 1,
          account_id: a.bank.id,
          date: '2026-01-12',
        })
      ).status,
    ).toBe(409);
    await a.data(`/personal-loans/${l.id}/corrections/${r.id}/accept`, 'POST');
    await a.data(`/personal-loans/${l.id}/corrections/${r.id}/accept`, 'POST');
    expect((await a.data<PersonalLoan>(`/personal-loans/${l.id}`)).outstanding).toBe(200000);
    const undo = await a.data<PersonalLoan>(`/personal-loans/${l.id}/corrections`, 'POST', {
      id: crypto.randomUUID(),
      repayment_id: null,
      reason: 'Original payment entered twice',
    });
    await b.data(`/personal-loans/${l.id}/corrections/${undo.reversals.at(-1)!.id}/accept`, 'POST');
    expect((await overview(a)).accounts[0].balance).toBe(1000000);
    expect((await overview(b)).accounts[0].balance).toBe(1000000);
    expect((await a.data<PersonalLoan>(`/personal-loans/${l.id}`)).status).toBe('reversed');
    expect((await a.data<Dataset>('/snapshot')).transactions).toHaveLength(4);
  });
  it('keeps confirmed loans repayable after removing or blocking a connection', async () => {
    const connectionId = await connect(),
      l = await accept(await propose(connectionId));
    await b.data(`/connections/${connectionId}/block`, 'POST');
    expect(await a.data(`/people/search?email=${b.email}`)).toEqual({ data: [] });
    expect((await a.request('/connections', 'POST', { user_id: b.userId })).status).toBe(409);
    expect((await a.request(`/connections/${connectionId}/unblock`, 'POST')).status).toBe(400);
    const p = await repayment(l);
    await a.data(`/personal-loans/${l.id}/repayments/${p.id}/accept`, 'POST', {
      account_id: a.bank.id,
    });
    await b.data(`/connections/${connectionId}/unblock`, 'POST');
    await a.data('/connections', 'POST', { user_id: b.userId });
    expect((await a.data<{ data: Connection[] }>('/connections')).data[0].status).toBe('pending');
    expect((await a.data<PersonalLoan>(`/personal-loans/${l.id}`)).outstanding).toBe(150000);
  });
  it('protects managed entries, account references, currency and shared history during backup imports', async () => {
    const l = await accept(await propose(await connect()));
    const snapshot = await a.data<Dataset>('/snapshot'),
      entry = snapshot.transactions[0];
    expect((await a.request(`/transactions/${entry.id}`, 'DELETE')).status).toBe(409);
    expect(
      (
        await a.request(`/transactions/${entry.id}`, 'PUT', {
          date,
          type: 'expense',
          amount: 1,
          account_id: a.bank.id,
          category_id: 'cat_food',
        })
      ).status,
    ).toBe(409);
    expect((await a.request(`/accounts/${a.bank.id}`, 'DELETE')).status).toBe(409);
    expect(
      (
        await a.request(`/accounts/${a.bank.id}`, 'PUT', {
          name: a.bank.name,
          type: 'cash',
          opening_balance: 1000000,
        })
      ).status,
    ).toBe(400);
    expect((await a.request('/settings/currency', 'PUT', { currency: 'USD' })).status).toBe(409);
    const backup = await a.data<Backup>('/export');
    expect(
      (await c.request('/import', 'POST', { mode: 'replace', confirmation: 'REPLACE', backup }))
        .status,
    ).toBe(400);
    expect(
      (
        await a.request('/import', 'POST', {
          mode: 'merge',
          confirmation: 'MERGE',
          backup: {
            ...backup,
            data: {
              ...backup.data,
              transactions: backup.data.transactions.map((t) => ({ ...t, amount: t.amount + 1 })),
            },
          },
        })
      ).status,
    ).toBe(400);
    await a.data('/import', 'POST', { mode: 'replace', confirmation: 'REPLACE', backup });
    await a.data('/import', 'POST', { mode: 'merge', confirmation: 'MERGE', backup });
    expect((await a.data<Dataset>('/snapshot')).transactions).toHaveLength(1);
    expect((await overview(a)).accounts[0].balance).toBe(800000);
    expect(
      (
        await a.request('/import', 'POST', {
          mode: 'replace',
          confirmation: 'REPLACE',
          backup: { ...backup, data: { ...backup.data, accounts: [], transactions: [] } },
        })
      ).status,
    ).toBe(400);
    expect((await a.data<PersonalLoan>(`/personal-loans/${l.id}`)).outstanding).toBe(200000);
    await expect(
      db.prepare('DELETE FROM personal_loan_entries WHERE user_id=?').bind(a.userId).run(),
    ).rejects.toThrow(/immutable/);
    await expect(
      db
        .prepare('UPDATE personal_loan_entries SET account_id=? WHERE user_id=?')
        .bind(storageId(b.userId, b.bank.id), a.userId)
        .run(),
    ).rejects.toThrow(/immutable/);
  });
  it('keeps opposite loans separate and calculates historical principal without treating it as spending', async () => {
    const connectionId = await connect(),
      l = await accept(await propose(connectionId));
    const reverse = await propose(connectionId, {
      direction: 'borrow',
      amount: 100000,
      note: 'Separate agreement',
    });
    await b.data(`/personal-loans/${reverse.id}/accept`, 'POST', { account_id: b.bank.id });
    const view = await overview(a);
    expect(view.accounts[0].balance).toBe(900000);
    expect(view.personal_lent).toBe(200000);
    expect(view.personal_borrowed).toBe(100000);
    expect(view.net_worth).toBe(1000000);
    const p = await repayment(l);
    await a.data(`/personal-loans/${l.id}/repayments/${p.id}/accept`, 'POST', {
      account_id: a.bank.id,
    });
    const past = await a.data<{
      personal_lent: number;
      personal_borrowed: number;
      net_worth: number;
      accounts: { balance: number }[];
    }>('/overview?month=2026-01&today=2026-01-10');
    expect(past.personal_lent).toBe(200000);
    expect(past.personal_borrowed).toBe(100000);
    expect(past.accounts[0].balance).toBe(900000);
    expect(past.net_worth).toBe(1000000);
    expect((await a.data<PersonalLoan>(`/personal-loans/${reverse.id}`)).outstanding).toBe(100000);
  });
  it('keeps balances unchanged for declined and cancelled corrections and rejects overlapping corrections', async () => {
    const l = await accept(await propose(await connect()));
    const request = () =>
      a.data<PersonalLoan>(`/personal-loans/${l.id}/corrections`, 'POST', {
        id: crypto.randomUUID(),
        repayment_id: null,
        reason: 'Check the original entry',
      });
    const first = await request();
    expect(
      (
        await a.request(`/personal-loans/${l.id}/corrections`, 'POST', {
          id: crypto.randomUUID(),
          repayment_id: null,
          reason: 'Another correction',
        })
      ).status,
    ).toBe(409);
    await b.data(`/personal-loans/${l.id}/corrections/${first.reversals[0].id}/reject`, 'POST');
    const second = await request();
    await a.data(
      `/personal-loans/${l.id}/corrections/${second.reversals.at(-1)!.id}/cancel`,
      'POST',
    );
    expect((await a.data<Dataset>('/snapshot')).transactions).toHaveLength(1);
    expect((await overview(a)).accounts[0].balance).toBe(800000);
    expect((await a.data<PersonalLoan>(`/personal-loans/${l.id}`)).outstanding).toBe(200000);
  });
  it('scopes selected accounts correctly when both people imported the same portable account IDs', async () => {
    for (const who of [a, b]) {
      const backup = await who.data<Backup>('/export');
      backup.data.accounts[0].id = 'same_bank';
      await who.data('/import', 'POST', { mode: 'replace', confirmation: 'REPLACE', backup });
      who.bank = { ...who.bank, id: 'same_bank' };
    }
    const l = await accept(await propose(await connect()));
    expect(l.own_account_id).toBe('same_bank');
    expect((await overview(a)).accounts[0].balance).toBe(800000);
    expect((await overview(b)).accounts[0].balance).toBe(1200000);
    const rows = await db
      .prepare(
        'SELECT user_id,account_id FROM personal_loan_entries WHERE loan_id=? ORDER BY user_id',
      )
      .bind(l.id)
      .all<{ user_id: number; account_id: string }>();
    expect(rows.results).toEqual([
      { user_id: a.userId, account_id: `${a.userId}:same_bank` },
      { user_id: b.userId, account_id: `${b.userId}:same_bank` },
    ]);
  });
});
