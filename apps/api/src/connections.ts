import { Router } from 'express';
import { z } from 'zod';
import {
  connectionInput,
  personSearch,
  positiveMinor,
  PERSON_SEARCH_MOBILE_ERROR,
  personalLoanInput,
  personalRepaymentInput,
  loanAcceptInput,
  reversalInput,
  idSchema,
  type Connection,
  type Person,
  type PersonalLoan,
} from '@folio/shared';
import type { Env } from './types';
import { assert, DomainError, storageId } from './data';
import { getPrivateLoans } from './private-loans';

type LinkRow = {
  id: string;
  requester_id: number;
  recipient_id: number;
  status: Connection['status'];
  blocked_by: number | null;
  declined_by: number | null;
  created_at: string;
  updated_at: string;
};
type LoanRow = {
  id: string;
  connection_id: string;
  creator_id: number;
  lender_id: number;
  borrower_id: number;
  amount: number;
  currency: string;
  date: string;
  due_date: string | null;
  note: string;
  lender_account_id: string | null;
  borrower_account_id: string | null;
  plan_id: string | null;
  disbursed: number | null;
  status: PersonalLoan['status'];
  created_at: string;
  responded_at: string | null;
};
type RepaymentRow = {
  id: string;
  loan_id: string;
  proposer_id: number;
  amount: number;
  date: string;
  note: string;
  payer_account_id: string | null;
  receiver_account_id: string | null;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  reversed: number;
  created_at: string;
  responded_at: string | null;
};
type ReversalRow = {
  id: string;
  loan_id: string;
  requester_id: number;
  repayment_id: string | null;
  reason: string;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  created_at: string;
  responded_at: string | null;
};
const empty = z.object({}).strict();
const stamp = () => new Date().toISOString();
const portable = (id: string | null, userId: number) =>
  id === null ? null : userId === 1 ? id : id.slice(`${userId}:`.length);

export function createConnectionRoutes(env: Env) {
  const routes = Router({ caseSensitive: true, strict: true }),
    db = env.DB;
  async function rate(userId: number, scope: string, limit: number, seconds: number) {
    const window = Math.floor(Date.now() / (seconds * 1000));
    const result = await db
      .prepare(
        `INSERT INTO social_rate_limits VALUES(?,?,?,1)
      ON CONFLICT(user_id,scope) DO UPDATE SET window=excluded.window,
      attempts=CASE WHEN social_rate_limits.window=excluded.window THEN attempts+1 ELSE 1 END
      RETURNING attempts`,
      )
      .bind(userId, scope, window)
      .first<{ attempts: number }>();
    return result!.attempts <= limit;
  }
  async function connection(id: string, userId: number) {
    const row = await db
      .prepare('SELECT * FROM connections WHERE id=? AND (requester_id=? OR recipient_id=?)')
      .bind(id, userId, userId)
      .first<LinkRow>();
    if (!row) throw new DomainError('Connection not found', 404);
    return row;
  }
  async function loan(id: string, userId: number) {
    const row = await db
      .prepare('SELECT * FROM personal_loans WHERE id=? AND (lender_id=? OR borrower_id=?)')
      .bind(id, userId, userId)
      .first<LoanRow>();
    if (!row) throw new DomainError('Personal loan not found', 404);
    return row;
  }
  async function account(id: string, userId: number, currency: string) {
    const row = await db
      .prepare(
        "SELECT id FROM accounts WHERE id=? AND user_id=? AND currency=? AND archived=0 AND type IN ('bank','savings','cash')",
      )
      .bind(storageId(userId, id), userId, currency)
      .first();
    assert(row, 'Choose an active bank, savings or cash account in the loan currency');
    return storageId(userId, id);
  }
  async function loans(userId: number, today: string, id?: string): Promise<PersonalLoan[]> {
    const restriction = id ? ' AND l.id=?' : '';
    const args = id ? [userId, userId, id] : [userId, userId];
    const result = await db.batch([
      db
        .prepare(
          `SELECT l.*,a.name AS lender_name,CASE WHEN a.mobile_verified_at IS NOT NULL THEN '•••• '||substr(a.mobile,-4) END AS lender_mobile,b.name AS borrower_name,CASE WHEN b.mobile_verified_at IS NOT NULL THEN '•••• '||substr(b.mobile,-4) END AS borrower_mobile
        FROM personal_loans l JOIN users a ON a.id=l.lender_id JOIN users b ON b.id=l.borrower_id
        WHERE (l.lender_id=? OR l.borrower_id=?)${restriction} ORDER BY l.created_at DESC,l.id DESC`,
        )
        .bind(...args),
      db
        .prepare(
          `SELECT p.* FROM personal_repayments p JOIN personal_loans l ON l.id=p.loan_id
        WHERE (l.lender_id=? OR l.borrower_id=?)${restriction} ORDER BY p.created_at,p.id`,
        )
        .bind(...args),
      db
        .prepare(
          `SELECT p.* FROM personal_reversals p JOIN personal_loans l ON l.id=p.loan_id
        WHERE (l.lender_id=? OR l.borrower_id=?)${restriction} ORDER BY p.created_at,p.id`,
        )
        .bind(...args),
    ]);
    return (result[0].results as unknown as (LoanRow & Record<string, string>)[]).map((l) => {
      const payments = (result[1].results as unknown as RepaymentRow[]).filter(
        (p) => p.loan_id === l.id,
      );
      const repaid = payments
        .filter((p) => p.status === 'accepted' && !p.reversed)
        .reduce((n, p) => n + p.amount, 0);
      const outstanding = l.status === 'accepted' ? l.amount - repaid : 0;
      return {
        tracking: 'shared',
        ...(l.plan_id
          ? {
              funding:
                userId === l.lender_id || (!l.borrower_account_id && l.status !== 'pending')
                  ? ('opening' as const)
                  : ('payment' as const),
              installment: {
                plan_id: userId === l.lender_id ? portable(l.plan_id, userId) : null,
                disbursed: l.disbursed!,
              },
            }
          : {}),
        id: l.id,
        connection_id: l.connection_id,
        creator_id: l.creator_id,
        lender: { id: l.lender_id, name: l.lender_name, mobile: l.lender_mobile },
        borrower: { id: l.borrower_id, name: l.borrower_name, mobile: l.borrower_mobile },
        amount: l.amount,
        currency: l.currency,
        date: l.date,
        due_date: l.due_date,
        note: l.note,
        status: l.status,
        repaid,
        outstanding,
        overdue: outstanding > 0 && !!l.due_date && l.due_date < today,
        own_account_id: portable(
          userId === l.lender_id ? l.lender_account_id : l.borrower_account_id,
          userId,
        ),
        created_at: l.created_at,
        responded_at: l.responded_at,
        repayments: payments.map((p) => ({
          id: p.id,
          proposer_id: p.proposer_id,
          amount: p.amount,
          date: p.date,
          note: p.note,
          status: p.status,
          reversed: !!p.reversed,
          own_account_id: portable(
            userId === l.borrower_id ? p.payer_account_id : p.receiver_account_id,
            userId,
          ),
          created_at: p.created_at,
          responded_at: p.responded_at,
        })),
        reversals: (result[2].results as unknown as ReversalRow[])
          .filter((r) => r.loan_id === l.id)
          .map((r) => ({
            id: r.id,
            requester_id: r.requester_id,
            repayment_id: r.repayment_id,
            reason: r.reason,
            status: r.status,
            created_at: r.created_at,
            responded_at: r.responded_at,
          })),
      };
    });
  }
  const respond = async (id: string, userId: number, today: string) =>
    (await loans(userId, today, id))[0];

  routes.get('/social/activity', async (_req, res) => {
    const userId = res.locals.user.id;
    const row = await db
      .prepare(
        `SELECT COALESCE((SELECT version FROM social_revisions WHERE user_id=?),0) AS version,
      (SELECT COUNT(*) FROM connections WHERE recipient_id=? AND status='pending') AS connections,
      (SELECT COUNT(*) FROM personal_loans WHERE creator_id<>? AND (lender_id=? OR borrower_id=?) AND status='pending') +
      (SELECT COUNT(*) FROM personal_repayments p JOIN personal_loans l ON l.id=p.loan_id WHERE p.proposer_id<>? AND (l.lender_id=? OR l.borrower_id=?) AND p.status='pending') +
      (SELECT COUNT(*) FROM personal_reversals p JOIN personal_loans l ON l.id=p.loan_id WHERE p.requester_id<>? AND (l.lender_id=? OR l.borrower_id=?) AND p.status='pending') AS loans`,
      )
      .bind(userId, userId, userId, userId, userId, userId, userId, userId, userId, userId, userId)
      .first();
    return res.json({ ...row, today: res.locals.today });
  });

  routes.post('/people/search', async (req, res) => {
    const parsed = personSearch.safeParse(req.body);
    if (!parsed.success) {
      if (parsed.error.issues.some((issue) => issue.path[0] === 'mobile'))
        throw new DomainError(PERSON_SEARCH_MOBILE_ERROR);
      throw parsed.error;
    }
    const q = parsed.data,
      userId = res.locals.user.id;
    if (!(await rate(userId, 'search', 30, 60)))
      return res.status(429).json({
        error: { code: 'RATE_LIMIT', message: 'Too many searches. Try again in a minute.' },
      });
    // Exact mobile lookup avoids exposing a searchable member directory or financial details.
    const person = await db
      .prepare(
        `SELECT u.id,u.name,u.mobile FROM users u WHERE u.mobile=? AND u.mobile_verified_at IS NOT NULL AND u.id<>?
      AND NOT EXISTS(SELECT 1 FROM connections c WHERE c.status='blocked' AND
        ((c.requester_id=u.id AND c.recipient_id=?) OR (c.recipient_id=u.id AND c.requester_id=?)))`,
      )
      .bind(q.mobile, userId, userId, userId)
      .first<Person>();
    return res.json({ data: person ? [person] : [] });
  });
  routes.get('/connections', async (_req, res) => {
    const userId = res.locals.user.id;
    const result = await db
      .prepare(
        `SELECT c.*,u.id AS person_id,u.name,
        CASE WHEN u.mobile_verified_at IS NOT NULL THEN '•••• '||substr(u.mobile,-4)
        ELSE 'Mobile verification pending' END AS mobile FROM connections c
      JOIN users u ON u.id=CASE WHEN c.requester_id=? THEN c.recipient_id ELSE c.requester_id END
      WHERE (c.requester_id=? OR c.recipient_id=?) AND (c.status<>'blocked' OR c.blocked_by=?)
      ORDER BY c.updated_at DESC,c.id DESC`,
      )
      .bind(userId, userId, userId, userId)
      .all<LinkRow & { person_id: number; name: string; mobile: string }>();
    return res.json({
      data: result.results.map((c) => ({
        id: c.id,
        requester_id: c.requester_id,
        recipient_id: c.recipient_id,
        status: c.status,
        can_request: c.status !== 'blocked' && (!c.declined_by || c.declined_by === userId),
        person: { id: c.person_id, name: c.name, mobile: c.mobile },
        created_at: c.created_at,
        updated_at: c.updated_at,
      })),
    });
  });
  routes.post('/connections', async (req, res) => {
    const body = connectionInput.parse(req.body),
      userId = res.locals.user.id;
    assert(body.user_id !== userId, 'You cannot connect with yourself');
    const person = await db
      .prepare('SELECT id FROM users WHERE id=? AND mobile_verified_at IS NOT NULL')
      .bind(body.user_id)
      .first();
    if (!person) throw new DomainError('Person not found', 404);
    const old = await db
      .prepare(
        'SELECT * FROM connections WHERE (requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)',
      )
      .bind(userId, body.user_id, body.user_id, userId)
      .first<LinkRow>();
    if (old?.status === 'blocked') throw new DomainError('This connection is unavailable', 409);
    if (old?.status === 'accepted' || (old?.status === 'pending' && old.requester_id === userId))
      return res.json({ id: old.id });
    assert(
      old?.status !== 'pending',
      'This person already sent you a request. Accept or reject it in Connections.',
    );
    assert(
      !old?.declined_by || old.declined_by === userId,
      'This request was declined. This person must initiate a new connection.',
    );
    if (!(await rate(userId, 'connection', 20, 3600)))
      return res.status(429).json({
        error: { code: 'RATE_LIMIT', message: 'Too many connection requests. Try again later.' },
      });
    const id = old?.id ?? crypto.randomUUID(),
      time = stamp();
    if (old) {
      const r = await db
        .prepare(
          "UPDATE connections SET requester_id=?,recipient_id=?,status='pending',blocked_by=NULL,declined_by=NULL,created_at=?,updated_at=? WHERE id=? AND status=?",
        )
        .bind(userId, body.user_id, time, time, id, old.status)
        .run();
      assert(r.meta.changes, 'The connection changed. Refresh and try again.');
    } else
      await db
        .prepare(
          "INSERT INTO connections(id,requester_id,recipient_id,status,created_at,updated_at) VALUES(?,?,?,'pending',?,?)",
        )
        .bind(id, userId, body.user_id, time, time)
        .run();
    return res.status(201).json({ id });
  });
  routes.post('/connections/:id/:action', async (req, res) => {
    empty.parse(req.body);
    const userId = res.locals.user.id,
      id = idSchema.parse(req.params.id),
      action = z
        .enum(['accept', 'reject', 'cancel', 'remove', 'block', 'unblock'])
        .parse(req.params.action),
      old = await connection(id, userId);
    const next = {
      accept: 'accepted',
      reject: 'rejected',
      cancel: 'cancelled',
      remove: 'removed',
      block: 'blocked',
      unblock: 'removed',
    }[action];
    if (old.status === next && action !== 'unblock') return res.json({ ok: true });
    if (action === 'accept' || action === 'reject')
      assert(
        old.status === 'pending' && old.recipient_id === userId,
        'Only the recipient can answer a pending connection request',
      );
    if (action === 'cancel')
      assert(
        old.status === 'pending' && old.requester_id === userId,
        'Only the sender can cancel a pending connection request',
      );
    if (action === 'remove')
      assert(old.status === 'accepted', 'Only an accepted connection can be removed');
    if (action === 'block') assert(old.status !== 'blocked', 'This connection is unavailable');
    if (action === 'unblock')
      assert(
        old.status === 'blocked' && old.blocked_by === userId,
        'Only the person who blocked this connection can unblock it',
      );
    const result = await db
      .prepare(
        'UPDATE connections SET status=?,blocked_by=?,declined_by=?,updated_at=? WHERE id=? AND status=?',
      )
      .bind(
        next,
        action === 'block' ? userId : null,
        action === 'reject' ? userId : old.declined_by,
        stamp(),
        id,
        old.status,
      )
      .run();
    assert(result.meta.changes, 'The connection changed. Refresh and try again.');
    return res.json({ ok: true });
  });

  routes.get('/personal-loans', async (_req, res) => {
    const shared = await loans(res.locals.user.id, res.locals.today),
      owned = await getPrivateLoans(db, res.locals.user, res.locals.today);
    return res.json({
      data: [...shared, ...owned].sort(
        (a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
      ),
    });
  });
  routes.get('/personal-loans/:id', async (req, res) => {
    const id = idSchema.parse(req.params.id),
      userId = res.locals.user.id;
    await loan(id, userId);
    return res.json(await respond(id, userId, res.locals.today));
  });
  routes.post('/loans/:id/share', async (req, res) => {
    const userId = res.locals.user.id;
    const b = z
      .object({
        id: z.string().uuid(),
        connection_id: idSchema,
        amount: positiveMinor,
        note: z.string().trim().max(1000).default(''),
      })
      .strict()
      .parse(req.body);
    const planId = storageId(userId, idSchema.parse(req.params.id));
    const plan = await db
      .prepare(
        `SELECT principal,opening_paid,financed_fee,balance_date,
      COALESCE((SELECT SUM(interest) FROM loan_payments WHERE loan_id=accounts.id),0) AS interest_paid,
      COALESCE(sent_date,balance_date,start_date) AS date,currency FROM accounts WHERE id=? AND user_id=?
      AND type='loan' AND on_behalf_of IS NOT NULL AND archived=0`,
      )
      .bind(planId, userId)
      .first<{
        principal: number;
        opening_paid: number;
        financed_fee: number;
        interest_paid: number;
        balance_date: string | null;
        date: string;
        currency: string;
      }>();
    assert(
      plan && plan.date <= res.locals.today,
      'Choose an active loan already taken for someone else',
    );
    assert(
      b.amount >= plan.principal - plan.opening_paid + plan.interest_paid,
      'Include the starting principal and interest already paid',
    );
    const link = await connection(b.connection_id, userId);
    assert(link.status === 'accepted', 'Choose a current connection');
    const borrower = link.requester_id === userId ? link.recipient_id : link.requester_id;
    const prior = await db
      .prepare('SELECT * FROM personal_loans WHERE id=?')
      .bind(b.id)
      .first<LoanRow>();
    if (prior) {
      assert(
        prior.plan_id === planId &&
          prior.borrower_id === borrower &&
          prior.amount === b.amount &&
          prior.note === b.note,
        'This request ID has already been used',
      );
      return res.json(await respond(b.id, userId, res.locals.today));
    }
    assert(
      await db
        .prepare('SELECT 1 FROM users WHERE id=? AND currency=?')
        .bind(borrower, plan.currency)
        .first(),
      'Both people must use the same currency for a shared loan',
    );
    if (!(await rate(userId, 'loan', 30, 3600)))
      return res.status(429).json({
        error: { code: 'RATE_LIMIT', message: 'Too many loan requests. Try again later.' },
      });
    await db
      .prepare(
        `INSERT INTO personal_loans
      (id,connection_id,creator_id,lender_id,borrower_id,amount,currency,date,note,status,created_at,plan_id,disbursed)
      VALUES(?,?,?,?,?,?,?,?,?,'pending',?,?,?)`,
      )
      .bind(
        b.id,
        link.id,
        userId,
        userId,
        borrower,
        b.amount,
        plan.currency,
        plan.date,
        b.note,
        stamp(),
        planId,
        plan.balance_date ? 0 : plan.principal - plan.financed_fee,
      )
      .run();
    return res.status(201).json(await respond(b.id, userId, res.locals.today));
  });
  routes.post('/personal-loans', async (req, res) => {
    const b = personalLoanInput.parse(req.body),
      userId = res.locals.user.id;
    assert(b.date <= res.locals.today, 'Use today or an earlier date for money already paid');
    const link = await connection(b.connection_id, userId);
    const lenderId =
      b.direction === 'lend'
        ? userId
        : link.requester_id === userId
          ? link.recipient_id
          : link.requester_id;
    const borrowerId =
      b.direction === 'borrow'
        ? userId
        : link.requester_id === userId
          ? link.recipient_id
          : link.requester_id;
    const accountId = storageId(userId, b.account_id);
    const prior = await db
      .prepare('SELECT * FROM personal_loans WHERE id=?')
      .bind(b.id)
      .first<LoanRow>();
    if (prior) {
      assert(
        prior.creator_id === userId &&
          prior.connection_id === b.connection_id &&
          prior.lender_id === lenderId &&
          prior.borrower_id === borrowerId &&
          prior.amount === b.amount &&
          prior.date === b.date &&
          prior.due_date === b.due_date &&
          prior.note === b.note &&
          (userId === lenderId ? prior.lender_account_id : prior.borrower_account_id) === accountId,
        'This request ID has already been used',
      );
      return res.json(await respond(b.id, userId, res.locals.today));
    }
    assert(link.status === 'accepted', 'Connect with this person before requesting a loan');
    const currencies = await db
      .prepare('SELECT currency FROM users WHERE id IN (?,?)')
      .bind(lenderId, borrowerId)
      .all<{ currency: string }>();
    assert(
      currencies.results.length === 2 &&
        currencies.results[0].currency === currencies.results[1].currency,
      'Both people must use the same currency for a shared loan',
    );
    const currency = currencies.results[0].currency;
    await account(b.account_id, userId, currency);
    if (!(await rate(userId, 'loan', 30, 3600)))
      return res.status(429).json({
        error: { code: 'RATE_LIMIT', message: 'Too many loan requests. Try again later.' },
      });
    await db
      .prepare(
        `INSERT INTO personal_loans(id,connection_id,creator_id,lender_id,borrower_id,amount,currency,date,due_date,note,lender_account_id,borrower_account_id,status,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'pending',?)`,
      )
      .bind(
        b.id,
        b.connection_id,
        userId,
        lenderId,
        borrowerId,
        b.amount,
        currency,
        b.date,
        b.due_date,
        b.note,
        userId === lenderId ? accountId : null,
        userId === borrowerId ? accountId : null,
        stamp(),
      )
      .run();
    return res.status(201).json(await respond(b.id, userId, res.locals.today));
  });
  routes.post('/personal-loans/:id/repayments', async (req, res) => {
    const id = idSchema.parse(req.params.id),
      userId = res.locals.user.id,
      old = await loan(id, userId),
      b = personalRepaymentInput.parse(req.body);
    const prior = await db
      .prepare('SELECT * FROM personal_repayments WHERE id=?')
      .bind(b.id)
      .first<RepaymentRow>();
    const accountId = storageId(userId, b.account_id);
    if (prior) {
      assert(
        prior.loan_id === id &&
          prior.proposer_id === userId &&
          prior.amount === b.amount &&
          prior.date === b.date &&
          prior.note === b.note &&
          (userId === old.borrower_id ? prior.payer_account_id : prior.receiver_account_id) ===
            accountId,
        'This request ID has already been used',
      );
      return res.json(await respond(id, userId, res.locals.today));
    }
    assert(old.status === 'accepted', 'Accept the loan before recording repayments');
    assert(
      b.date <= res.locals.today && b.date >= old.date,
      'Repayment date must be between the loan date and today',
    );
    await account(b.account_id, userId, old.currency);
    if (!(await rate(userId, 'repayment', 60, 3600)))
      return res.status(429).json({
        error: { code: 'RATE_LIMIT', message: 'Too many repayment requests. Try again later.' },
      });
    await db
      .prepare(
        `INSERT INTO personal_repayments(id,loan_id,proposer_id,amount,date,note,payer_account_id,receiver_account_id,status,created_at)
      VALUES(?,?,?,?,?,?,?,?,'pending',?)`,
      )
      .bind(
        b.id,
        id,
        userId,
        b.amount,
        b.date,
        b.note,
        userId === old.borrower_id ? accountId : null,
        userId === old.lender_id ? accountId : null,
        stamp(),
      )
      .run();
    return res.status(201).json(await respond(id, userId, res.locals.today));
  });
  routes.post('/personal-loans/:id/repayments/:paymentId/:action', async (req, res) => {
    const id = idSchema.parse(req.params.id),
      userId = res.locals.user.id,
      old = await loan(id, userId),
      paymentId = idSchema.parse(req.params.paymentId);
    const p = await db
      .prepare('SELECT * FROM personal_repayments WHERE id=? AND loan_id=?')
      .bind(paymentId, id)
      .first<RepaymentRow>();
    if (!p) throw new DomainError('Repayment not found', 404);
    const action = z.enum(['accept', 'reject', 'cancel']).parse(req.params.action),
      next = action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : 'cancelled';
    const b = action === 'accept' ? loanAcceptInput.parse(req.body) : empty.parse(req.body);
    assert(
      action === 'cancel' ? p.proposer_id === userId : p.proposer_id !== userId,
      'Only the other participant can confirm or reject a repayment; only its sender can cancel it',
    );
    if (p.status === next) {
      if (action === 'accept')
        assert(
          storageId(userId, (b as { account_id: string }).account_id) ===
            (userId === old.borrower_id ? p.payer_account_id : p.receiver_account_id),
          'This repayment was already accepted with another account',
        );
      return res.json(await respond(id, userId, res.locals.today));
    }
    assert(p.status === 'pending', 'This repayment has already been resolved');
    if (action === 'accept') {
      assert(p.date <= res.locals.today, 'The repayment date is in the future in your time zone');
      const accountId = await account(
        (b as { account_id: string }).account_id,
        userId,
        old.currency,
      );
      const column = userId === old.borrower_id ? 'payer_account_id' : 'receiver_account_id';
      const result = await db
        .prepare(
          `UPDATE personal_repayments SET ${column}=?,status='accepted',responded_at=? WHERE id=? AND status='pending'`,
        )
        .bind(accountId, stamp(), paymentId)
        .run();
      if (!result.meta.changes) {
        const fresh = await db
          .prepare(`SELECT status,${column} AS account_id FROM personal_repayments WHERE id=?`)
          .bind(paymentId)
          .first<{ status: string; account_id: string }>();
        if (fresh?.status !== 'accepted' || fresh.account_id !== accountId)
          throw new DomainError('This repayment changed. Refresh to see its current status.', 409);
      }
    } else {
      const result = await db
        .prepare(
          "UPDATE personal_repayments SET status=?,responded_at=? WHERE id=? AND status='pending'",
        )
        .bind(next, stamp(), paymentId)
        .run();
      assert(result.meta.changes, 'This repayment changed. Refresh to see its current status.');
    }
    return res.json(await respond(id, userId, res.locals.today));
  });
  routes.post('/personal-loans/:id/corrections', async (req, res) => {
    const id = idSchema.parse(req.params.id),
      userId = res.locals.user.id;
    await loan(id, userId);
    const b = reversalInput.parse(req.body),
      prior = await db
        .prepare('SELECT * FROM personal_reversals WHERE id=?')
        .bind(b.id)
        .first<ReversalRow>();
    if (prior) {
      assert(
        prior.loan_id === id &&
          prior.requester_id === userId &&
          prior.repayment_id === b.repayment_id &&
          prior.reason === b.reason,
        'This request ID has already been used',
      );
      return res.json(await respond(id, userId, res.locals.today));
    }
    await db
      .prepare(
        "INSERT INTO personal_reversals(id,loan_id,requester_id,repayment_id,reason,status,created_at) VALUES(?,?,?,?,?,'pending',?)",
      )
      .bind(b.id, id, userId, b.repayment_id, b.reason, stamp())
      .run();
    return res.status(201).json(await respond(id, userId, res.locals.today));
  });
  routes.post('/personal-loans/:id/corrections/:correctionId/:action', async (req, res) => {
    empty.parse(req.body);
    const id = idSchema.parse(req.params.id),
      userId = res.locals.user.id;
    await loan(id, userId);
    const correctionId = idSchema.parse(req.params.correctionId),
      r = await db
        .prepare('SELECT * FROM personal_reversals WHERE id=? AND loan_id=?')
        .bind(correctionId, id)
        .first<ReversalRow>();
    if (!r) throw new DomainError('Correction not found', 404);
    const action = z.enum(['accept', 'reject', 'cancel']).parse(req.params.action),
      next = action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : 'cancelled';
    assert(
      action === 'cancel' ? r.requester_id === userId : r.requester_id !== userId,
      'Only the other participant can approve or reject a correction; only its sender can cancel it',
    );
    if (r.status === next) return res.json(await respond(id, userId, res.locals.today));
    assert(r.status === 'pending', 'This correction has already been resolved');
    const result = await db
      .prepare(
        "UPDATE personal_reversals SET status=?,responded_at=? WHERE id=? AND status='pending'",
      )
      .bind(next, stamp(), correctionId)
      .run();
    assert(result.meta.changes, 'This correction changed. Refresh to see its current status.');
    return res.json(await respond(id, userId, res.locals.today));
  });
  routes.post('/personal-loans/:id/:action', async (req, res) => {
    const id = idSchema.parse(req.params.id),
      userId = res.locals.user.id,
      old = await loan(id, userId);
    const action = z.enum(['accept', 'reject', 'cancel']).parse(req.params.action),
      next = action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : 'cancelled';
    const opening = !!old.plan_id && !req.body?.account_id;
    const b =
      action === 'accept' && !opening ? loanAcceptInput.parse(req.body) : empty.parse(req.body);
    const chosen = opening ? null : (b as { account_id: string }).account_id;
    assert(
      action === 'cancel' ? old.creator_id === userId : old.creator_id !== userId,
      'Only the request recipient can accept or reject it; only its sender can cancel it',
    );
    if (old.status === next) {
      if (action === 'accept')
        assert(
          (chosen ? storageId(userId, chosen) : null) ===
            (userId === old.lender_id ? old.lender_account_id : old.borrower_account_id),
          'This request was already accepted with another account',
        );
      return res.json(await respond(id, userId, res.locals.today));
    }
    assert(old.status === 'pending', 'This loan request has already been resolved');
    if (action === 'accept') {
      assert(old.date <= res.locals.today, 'The payment date is in the future in your time zone');
      assert(
        !old.plan_id || !chosen || old.disbursed,
        'An existing balance has no new cash receipt',
      );
      const accountId = chosen ? await account(chosen, userId, old.currency) : null;
      const column = userId === old.lender_id ? 'lender_account_id' : 'borrower_account_id';
      const result = await db
        .prepare(
          `UPDATE personal_loans SET ${column}=?,status='accepted',responded_at=? WHERE id=? AND status='pending'`,
        )
        .bind(accountId, stamp(), id)
        .run();
      if (!result.meta.changes) {
        const fresh = await loan(id, userId);
        if (
          fresh.status !== 'accepted' ||
          (userId === fresh.lender_id ? fresh.lender_account_id : fresh.borrower_account_id) !==
            accountId
        )
          throw new DomainError('This request changed. Refresh to see its current status.', 409);
      }
    } else {
      const result = await db
        .prepare(
          "UPDATE personal_loans SET status=?,responded_at=? WHERE id=? AND status='pending'",
        )
        .bind(next, stamp(), id)
        .run();
      assert(result.meta.changes, 'This request changed. Refresh to see its current status.');
    }
    return res.json(await respond(id, userId, res.locals.today));
  });

  return routes;
}
