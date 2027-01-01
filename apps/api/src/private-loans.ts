import { Router } from 'express';
import {
  privateLoanInput,
  privateLoanTransactions,
  privateLoanSchema,
  privateRepaymentSchema,
  privateCorrectionSchema,
  personalRepaymentInput,
  reversalInput,
  idSchema,
  type Dataset,
  type PersonalLoan,
  type User,
} from '@folio/shared';
import type { Env } from './types';
import {
  assert,
  decode,
  DomainError,
  insert,
  loadData,
  storageId,
  validateDataset,
  type Row,
} from './data';

export const privateTables = [
  'private_loans',
  'private_repayments',
  'private_corrections',
] as const;
export async function privateRecords(db: D1Database, userId: number) {
  const results = await db.batch<Row>(
    privateTables.map((t) => db.prepare(`SELECT * FROM ${t} WHERE user_id=?`).bind(userId)),
  );
  return {
    private_loans: results[0].results.map((r) =>
      privateLoanSchema.parse(decode('private_loans', r, userId)),
    ),
    private_repayments: results[1].results.map((r) =>
      privateRepaymentSchema.parse(decode('private_repayments', r, userId)),
    ),
    private_corrections: results[2].results.map((r) =>
      privateCorrectionSchema.parse(decode('private_corrections', r, userId)),
    ),
  };
}
export function privateLoanViews(
  data: Pick<Dataset, (typeof privateTables)[number]>,
  user: Pick<User, 'id' | 'name' | 'mobile'>,
  today: string,
): PersonalLoan[] {
  return data.private_loans.map((loan) => {
    const payments = data.private_repayments
      .filter((p) => p.loan_id === loan.id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    const repaid = payments.filter((p) => !p.reversed).reduce((n, p) => n + p.amount, 0);
    const own = { id: user.id, name: user.name, mobile: user.mobile },
      other = { id: null, name: loan.counterparty_name, mobile: null },
      outstanding = loan.status === 'accepted' ? loan.amount - repaid : 0;
    return {
      tracking: 'private',
      funding: loan.funding,
      counterparty_kind: loan.counterparty_kind,
      contact: loan.contact,
      id: loan.id,
      connection_id: null,
      creator_id: user.id,
      lender: loan.direction === 'lend' ? own : other,
      borrower: loan.direction === 'borrow' ? own : other,
      amount: loan.amount,
      currency: loan.currency,
      date: loan.date,
      due_date: loan.due_date,
      note: loan.note,
      status: loan.status,
      repaid,
      outstanding,
      overdue: outstanding > 0 && !!loan.due_date && loan.due_date < today,
      own_account_id: loan.account_id,
      created_at: loan.created_at,
      responded_at: loan.created_at,
      repayments: payments.map((p) => ({
        id: p.id,
        proposer_id: user.id,
        amount: p.amount,
        date: p.date,
        note: p.note,
        status: 'accepted',
        reversed: p.reversed,
        own_account_id: p.account_id,
        created_at: p.created_at,
        responded_at: p.created_at,
      })),
      reversals: data.private_corrections
        .filter((c) => c.loan_id === loan.id)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((c) => ({
          id: c.id,
          requester_id: user.id,
          repayment_id: c.repayment_id,
          reason: c.reason,
          status: 'accepted',
          created_at: c.created_at,
          responded_at: c.created_at,
        })),
    };
  });
}
export async function getPrivateLoans(
  db: D1Database,
  user: Pick<User, 'id' | 'name' | 'mobile'>,
  today: string,
) {
  return privateLoanViews(await privateRecords(db, user.id), user, today);
}
export function createPrivateLoanRoutes({ DB: db }: Env) {
  const routes = Router();
  async function appendRecord(userId: number, table: (typeof privateTables)[number], row: Row) {
    const data = await loadData(db, userId),
      candidate = { ...data, [table]: [...data[table], row] } as Dataset;
    if (table === 'private_corrections') {
      candidate.private_loans = candidate.private_loans.map((l) =>
        l.id === row.loan_id && row.repayment_id === null ? { ...l, status: 'reversed' } : l,
      );
      candidate.private_repayments = candidate.private_repayments.map((p) =>
        p.id === row.repayment_id ? { ...p, reversed: true } : p,
      );
    }
    validateDataset({
      ...candidate,
      transactions: [
        ...data.transactions.filter((t) => t.loan_mode !== 'private'),
        ...privateLoanTransactions(candidate),
      ],
    });
    await insert(db, userId, table, row).run();
  }
  async function activeAccount(id: string, userId: number, currency: string) {
    assert(
      await db
        .prepare(
          "SELECT id FROM accounts WHERE id=? AND user_id=? AND currency=? AND archived=0 AND type IN ('bank','savings','cash')",
        )
        .bind(storageId(userId, id), userId, currency)
        .first(),
      'Choose an active bank, savings or cash account in the loan currency',
    );
  }
  async function find(user: User, today: string, id: string) {
    const loan = (await getPrivateLoans(db, user, today)).find((l) => l.id === id);
    if (!loan) throw new DomainError('Loan not found', 404);
    return loan;
  }
  function nextStamp(loan: PersonalLoan) {
    const latest = [
      loan.created_at,
      ...loan.repayments.map((p) => p.created_at),
      ...loan.reversals.map((r) => r.created_at),
    ]
      .sort()
      .at(-1)!;
    return new Date(Math.max(Date.now(), Date.parse(latest) + 1)).toISOString();
  }
  routes.get('/private-loans/:id', async (req, res) =>
    res.json(await find(res.locals.user, res.locals.today, idSchema.parse(req.params.id))),
  );
  routes.post('/private-loans', async (req, res) => {
    const input = privateLoanInput.parse(req.body),
      user = res.locals.user;
    assert(
      input.date <= res.locals.today,
      'Use today or an earlier date for a payment or opening balance',
    );
    const prior = (await privateRecords(db, user.id)).private_loans.find((l) => l.id === input.id);
    if (prior) {
      assert(
        Object.entries(input).every(([key, value]) => prior[key as keyof typeof prior] === value),
        'This loan ID is already used with different details',
      );
      return res.json(await find(user, res.locals.today, input.id));
    }
    const currency = (await db
      .prepare('SELECT currency FROM users WHERE id=?')
      .bind(user.id)
      .first<{ currency: string }>())!.currency;
    if (input.account_id) await activeAccount(input.account_id, user.id, currency);
    await appendRecord(user.id, 'private_loans', {
      ...input,
      currency,
      status: 'accepted',
      created_at: new Date().toISOString(),
    });
    return res.status(201).json(await find(user, res.locals.today, input.id));
  });
  routes.post('/private-loans/:id/repayments', async (req, res) => {
    const input = personalRepaymentInput.parse(req.body),
      user = res.locals.user,
      id = idSchema.parse(req.params.id),
      loan = await find(user, res.locals.today, id);
    const prior = (await privateRecords(db, user.id)).private_repayments.find(
      (p) => p.id === input.id,
    );
    if (prior) {
      assert(
        prior.loan_id === id &&
          Object.entries(input).every(([key, value]) => prior[key as keyof typeof prior] === value),
        'This repayment ID is already used with different details',
      );
      return res.json(loan);
    }
    assert(
      loan.status === 'accepted' && input.amount <= loan.outstanding,
      'Repayment cannot exceed the outstanding amount of an active loan',
    );
    const minDate = loan.repayments
      .filter((p) => !p.reversed)
      .reduce((d, p) => (p.date > d ? p.date : d), loan.date);
    assert(
      input.date >= minDate && input.date <= res.locals.today,
      'Use the latest recorded payment date or later, and no later than today',
    );
    await activeAccount(input.account_id, user.id, loan.currency);
    await appendRecord(user.id, 'private_repayments', {
      ...input,
      loan_id: id,
      reversed: false,
      created_at: nextStamp(loan),
    });
    return res.status(201).json(await find(user, res.locals.today, id));
  });
  routes.post('/private-loans/:id/corrections', async (req, res) => {
    const input = reversalInput.parse(req.body),
      user = res.locals.user,
      id = idSchema.parse(req.params.id),
      loan = await find(user, res.locals.today, id);
    const prior = (await privateRecords(db, user.id)).private_corrections.find(
      (p) => p.id === input.id,
    );
    if (prior) {
      assert(
        prior.loan_id === id &&
          Object.entries(input).every(([key, value]) => prior[key as keyof typeof prior] === value),
        'This correction ID is already used with different details',
      );
      return res.json(loan);
    }
    assert(loan.status === 'accepted', 'Only active or settled loans can be corrected');
    const latest = loan.repayments.filter((p) => !p.reversed).at(-1);
    assert(input.repayment_id === (latest?.id ?? null), 'Correct the latest repayment first');
    await appendRecord(user.id, 'private_corrections', {
      ...input,
      loan_id: id,
      created_at: nextStamp(loan),
    });
    return res.status(201).json(await find(user, res.locals.today, id));
  });
  return routes;
}
