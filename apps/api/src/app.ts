import {
  approvalInput,
  approvedDraftIds,
  checkWorkspace,
  movementGuard,
  capturedBody,
  checkCapture,
} from './activity';
import express, { type ErrorRequestHandler, type Request, type Response } from 'express';
import { z, ZodError, type ZodTypeAny } from 'zod';
import {
  accountInput,
  cashLossInput,
  CASH_SHORTCUT,
  cardLimitInput,
  categoryInput,
  transactionInput,
  holdingInput,
  entryInput,
  valuationInput,
  goalInput,
  contributionInput,
  budgetInput,
  collectionInput,
  paymentInput,
  isIncoming,
  type LoanCollection,
  currencyInput,
  importSchema,
  transactionQuery,
  tagSearchQuery,
  listQuery,
  monthSchema,
  idSchema,
  dateSchema,
  monthlyInterest,
  loanTrackingStart,
  netExpense,
  accountBalance,
  transactionBalanceHistory,
  decimalMoney,
  escapeCsv,
  localDate,
  privateLoanTransactions,
  type Dataset,
  type Account,
  type AccountDetail,
  type YearlyReport,
  type Transaction,
  type Payment,
} from '@folio/shared';
import type { Env } from './types';
import { readSession } from './auth';
import { createAuthRoutes } from './auth-routes';
import { approvalWrites, createInboxRoutes } from './inbox';
import { createConnectionRoutes } from './connections';
import { createPrivateLoanRoutes, privateTables } from './private-loans';
import { canonicalizeTags, searchTags } from './tags';
import {
  loadData,
  activityLedger,
  accountDeletionReason,
  storageId,
  insert,
  bulkInsert,
  writeRows,
  referenceWrites,
  validateCardDates,
  tables,
  assert,
  DomainError,
  validateAccount,
  prepareLoan,
  validateTransaction,
  validateExpenseDate,
  validateDataset,
  validateCollections,
  validatePrivateLoans,
  loanDetails,
  holdingDetails,
  overview,
  type Table,
  type Row,
} from './data';

const prefix = '/api/v1';
const open = new Set([
  `${prefix}/auth/status`,
  `${prefix}/auth/otp/request`,
  `${prefix}/auth/otp/verify`,
  `${prefix}/auth/register`,
]);
const fail = (res: Response, code: string, message: string, status: number, details?: unknown) =>
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });
const now = () => new Date().toISOString();
const record = (body: Row): Row & { id: string; created_at: string } => ({
  ...body,
  id: crypto.randomUUID(),
  created_at: now(),
});
const parseId = (req: Request) => idSchema.parse(req.params.id);

export function createApp(env: Env) {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.enable('case sensitive routing');
  app.enable('strict routing');

  app.use(async (req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Frame-Options', 'DENY');
    res.set(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    );
    res.set('Cache-Control', 'no-store');
    if (env.ENVIRONMENT !== 'development') res.set('Strict-Transport-Security', 'max-age=31536000');
    if (!req.path.startsWith('/api/')) return fail(res, 'NOT_FOUND', 'API route not found', 404);
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)
      return fail(res, 'CONFIGURATION', 'Server secret is not configured', 500);
    try {
      res.locals.today = localDate(new Date(), req.get('X-Finance-Timezone') ?? 'UTC');
    } catch {
      return fail(res, 'VALIDATION', 'Use a valid IANA time zone in X-Finance-Timezone', 400);
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (req.get('X-Finance-Client') !== 'web')
        return fail(res, 'CSRF', 'Missing application request header', 403);
      const origin = req.get('Origin');
      if (origin && origin !== env.APP_ORIGIN)
        return fail(res, 'CSRF', 'Request origin is not allowed', 403);
      if (!req.get('Content-Type')?.startsWith('application/json'))
        return fail(res, 'CONTENT_TYPE', 'Use application/json', 400);
    }
    if (!open.has(req.path)) {
      const session = await readSession(req, res, env);
      if (!session) return fail(res, 'UNAUTHORIZED', 'Please sign in', 401);
      if (
        !session.user.mobile &&
        req.path !== prefix + '/auth/logout' &&
        req.path !== prefix + '/auth/logout-all'
      )
        return fail(res, 'MOBILE_REQUIRED', 'Verify your mobile number to continue.', 403);
      res.locals.session = session.key;
      res.locals.user = session.user;
    }
    next();
  });
  app.use(express.json({ limit: 20 * 1024 * 1024, strict: false }));
  app.use(prefix, createAuthRoutes(env));
  app.use(prefix, createInboxRoutes(env.DB));
  app.use(prefix, createConnectionRoutes(env));
  app.use(prefix, createPrivateLoanRoutes(env));

  function page<T>(rows: T[], query: { page: number; limit: number }) {
    return {
      data: rows.slice((query.page - 1) * query.limit, query.page * query.limit),
      total: rows.length,
      ...query,
    };
  }
  const ledger = async (userId: number) => activityLedger(await loadData(env.DB, userId));
  app.get(`${prefix}/snapshot`, async (req, res) => res.json(await ledger(res.locals.user.id)));
  app.get(`${prefix}/tags`, async (req, res) => {
    const { exclude, ...params } = req.query;
    const query = tagSearchQuery.parse({
      ...params,
      exclude: exclude === undefined ? [] : Array.isArray(exclude) ? exclude : [exclude],
    });
    return res.json({ data: await searchTags(env.DB, res.locals.user.id, query) });
  });
  app.get(`${prefix}/accounts/:id`, async (req, res) => {
    const id = parseId(req),
      data = await ledger(res.locals.user.id),
      account = data.accounts.find((account) => account.id === id);
    if (!account) return fail(res, 'NOT_FOUND', 'Account not found', 404);
    const stats = {
      income: 0,
      expense: 0,
      transfer_in: 0,
      transfer_out: 0,
      loan_in: 0,
      loan_out: 0,
      ...(account.type === 'cash' ? { cash_lost: 0 } : {}),
      transaction_count: 0,
    };
    const recorded = data.transactions.filter((t) => t.date <= res.locals.today);
    for (const transaction of recorded) {
      if (transaction.account_id === id) {
        stats.transaction_count++;
        if (transaction.type === 'income') stats.income += transaction.amount;
        else if (transaction.type === 'expense' || transaction.type === 'refund')
          stats.expense += netExpense(transaction);
        else if (transaction.type === 'transfer') stats.transfer_out += transaction.amount;
        else if (transaction.type === 'cash_loss')
          stats.cash_lost = (stats.cash_lost ?? 0) + transaction.amount;
        else if (isIncoming(transaction.type)) stats.loan_in += transaction.amount;
        else stats.loan_out += transaction.amount;
      } else if (transaction.type === 'transfer' && transaction.to_account_id === id) {
        stats.transaction_count++;
        stats.transfer_in += transaction.amount;
      }
    }
    return res.json({
      account: {
        ...account,
        balance:
          account.type === 'loan'
            ? loanDetails(data, id, res.locals.today).outstanding
            : account.flexible_cash
              ? null
              : accountBalance(account, recorded),
      },
      stats,
      goals: data.goals.filter((goal) => goal.account_id === id),
      delete_reason: accountDeletionReason(data, id),
    } satisfies AccountDetail);
  });
  app.put(`${prefix}/settings/currency`, async (req, res) => {
    const { currency } = currencyInput.parse(req.body),
      userId = res.locals.user.id;
    // One atomic batch changes the workspace unit, including archived accounts and loans.
    // Monetary values and payment allocations are deliberately left untouched.
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET currency=? WHERE id=?').bind(currency, userId),
      env.DB.prepare('UPDATE accounts SET currency=? WHERE user_id=?').bind(currency, userId),
    ]);
    return res.json({ currency });
  });
  app.get(`${prefix}/overview`, async (req, res) => {
    const q = z.object({ month: monthSchema, today: dateSchema }).parse(req.query);
    return res.json(
      overview(
        await loadData(env.DB, res.locals.user.id),
        q.month,
        q.today < res.locals.today ? q.today : res.locals.today,
      ),
    );
  });
  app.get(`${prefix}/reports`, async (req, res) => {
    const q = z
      .object({ year: z.coerce.number().int().min(1900).max(9999), month: monthSchema.optional() })
      .parse(req.query);
    const data = await ledger(res.locals.user.id),
      ids = new Set(data.accounts.filter((a) => a.currency === data.currency).map((a) => a.id));
    const tx = data.transactions.filter(
      (t) =>
        ids.has(t.account_id) &&
        t.date <= res.locals.today &&
        (t.type === 'income' || t.type === 'expense' || t.type === 'refund') &&
        (q.month ? t.date.startsWith(q.month) : t.date.startsWith(String(q.year))),
    );
    const report = {
      currency: data.currency,
      income: tx.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0),
      expense: tx.reduce((s, t) => s + netExpense(t), 0),
      categories: data.categories.map((c) => ({
        ...c,
        amount: tx
          .filter((t) => t.category_id === c.id)
          .reduce((s, t) => s + (c.type === 'income' ? t.amount : netExpense(t)), 0),
      })),
    };
    if (q.month) return res.json(report);

    const history = Array.from({ length: 12 }, (_, index) => ({
      month: `${q.year}-${String(index + 1).padStart(2, '0')}`,
      income: 0,
      expense: 0,
    }));
    for (const entry of tx) {
      const bucket = history[Number(entry.date.slice(5, 7)) - 1];
      if (entry.type === 'income') bucket.income += entry.amount;
      else bucket.expense += netExpense(entry);
    }
    return res.json({ ...report, history } satisfies YearlyReport);
  });

  // Link several existing cards in one transaction. Their individual limits
  // remain available if the owner later separates them.
  async function saveCardLimit(req: Request, res: Response) {
    const userId = res.locals.user.id;
    const { card_ids, ...terms } = cardLimitInput.parse(req.body);
    const data = await loadData(env.DB, userId);
    const id = req.method === 'PUT' ? parseId(req) : crypto.randomUUID();
    const old = data.card_limits.find((l) => l.id === id);
    if (req.method === 'PUT' && !old) return fail(res, 'NOT_FOUND', 'Shared limit not found', 404);
    const limit = { ...terms, id, created_at: old?.created_at ?? now() };
    const accounts = new Map(data.accounts.map((a) => [a.id, a]));
    for (const cardId of card_ids) {
      const a = accounts.get(cardId);
      assert(
        a?.card && a.currency === data.currency && (!a.archived || a.card.limit_id === id),
        'Choose a credit card in this workspace',
      );
      assert(
        !a.card.limit_id || a.card.limit_id === id,
        'Remove the card from its current shared limit first',
      );
    }
    validateDataset({
      ...data,
      card_limits: [...data.card_limits.filter((l) => l.id !== id), limit],
    });
    const stored = storageId(userId, id);
    await env.DB.batch([
      insert(env.DB, userId, 'card_limits', limit, !!old),
      env.DB.prepare(
        'UPDATE credit_cards SET limit_id=NULL WHERE limit_id=? AND id IN (SELECT id FROM accounts WHERE user_id=?)',
      ).bind(stored, userId),
      env.DB.prepare(
        `UPDATE credit_cards SET limit_id=? WHERE id IN (
        SELECT a.id FROM json_each(?) j CROSS JOIN accounts a ON a.id=j.value WHERE a.user_id=?
      )`,
      ).bind(stored, JSON.stringify(card_ids.map((k) => storageId(userId, k))), userId),
    ]);
    return res.status(old ? 200 : 201).json(limit);
  }
  app.post(`${prefix}/card-limits`, saveCardLimit);
  app.put(`${prefix}/card-limits/:id`, saveCardLimit);
  app.delete(`${prefix}/card-limits/:id`, async (req, res) => {
    z.object({}).strict().parse(req.body);
    const userId = res.locals.user.id;
    const result = await env.DB.prepare('DELETE FROM card_limits WHERE id=? AND user_id=?')
      .bind(storageId(userId, parseId(req)), userId)
      .run();
    if (!result.meta.changes) return fail(res, 'NOT_FOUND', 'Shared limit not found', 404);
    return res.json({ ok: true });
  });

  // Resolve the cash shortcut in the same batch as the first transaction.
  // Opening or cancelling the dialog never creates a wallet.
  function prepareCash(data: Dataset, table: Table, body: Row, userId: number, today: string) {
    if (table !== 'transactions' && table !== 'cash_losses') return [];
    const setup: D1PreparedStatement[] = [];
    if (body.account_id === CASH_SHORTCUT || body.to_account_id === CASH_SHORTCUT) {
      const active = data.accounts.find(
        (a) => a.flexible_cash && !a.archived && a.currency === data.currency,
      );
      let id = 'flexible_cash';
      for (let i = 2; data.accounts.some((a) => a.id === id); i++) id = 'flexible_cash_' + i;
      const wallet = active ?? {
        ...accountInput.parse({
          type: 'cash',
          name: 'Cash',
          currency: data.currency,
          flexible_cash: true,
        }),
        id,
        created_at: now(),
      };
      if (body.account_id === CASH_SHORTCUT) body.account_id = wallet.id;
      if (body.to_account_id === CASH_SHORTCUT) body.to_account_id = wallet.id;
      if (!active) {
        data.accounts.push(wallet);
        setup.push(insert(env.DB, userId, 'accounts', wallet));
      }
    }
    if (table === 'cash_losses') {
      assert(String(body.date) <= today, 'Cash loss date must be today or earlier');
      assert(
        data.accounts.some((a) => a.type === 'cash' && !a.archived && a.id === body.account_id),
        'Choose an active cash wallet',
      );
    }
    return setup;
  }
  const walletRef = z.union([idSchema, z.literal(CASH_SHORTCUT)]);
  const resources: [string, Table, ZodTypeAny][] = [
    ['accounts', 'accounts', accountInput],
    ['categories', 'categories', categoryInput],
    [
      'transactions',
      'transactions',
      transactionInput.extend({
        account_id: walletRef,
        to_account_id: walletRef.nullable().default(null),
      }),
    ],
    ['cash-losses', 'cash_losses', cashLossInput.extend({ account_id: walletRef })],
    ['investments', 'holdings', holdingInput],
    ['goals', 'goals', goalInput],
    ['budgets', 'budgets', budgetInput],
  ];
  for (const [path, table, schema] of resources) {
    app.get(`${prefix}/${path}`, async (req, res) => {
      const data = await ledger(res.locals.user.id),
        q =
          table === 'transactions' ? transactionQuery.parse(req.query) : listQuery.parse(req.query);
      let rows: Row[] = [...data[table]];
      if (table === 'accounts')
        rows = data.accounts.map((a) => ({
          ...a,
          balance: a.flexible_cash
            ? null
            : accountBalance(
                a,
                data.transactions.filter((t) => t.date <= res.locals.today),
              ),
        }));
      if (table === 'transactions') {
        const f = transactionQuery.parse(req.query);
        rows = transactionBalanceHistory(data.accounts, data.transactions, res.locals.today)
          .filter(
            (t) =>
              (!f.from || t.date >= f.from) &&
              (!f.to || t.date <= f.to) &&
              (!f.account_id ||
                t.account_id === f.account_id ||
                t.to_account_id === f.account_id) &&
              (!f.category_id || t.category_id === f.category_id) &&
              (!f.type || t.type === f.type) &&
              (!f.search ||
                [
                  t.note,
                  t.payment_reference,
                  ...t.tags,
                  data.categories.find((c) => c.id === t.category_id)?.name ?? '',
                ]
                  .join(' ')
                  .toLowerCase()
                  .includes(f.search.toLowerCase())),
          )
          .reverse();
      }
      return res.json(page(rows, { page: q.page, limit: q.limit }));
    });
    app.post(`${prefix}/${path}`, async (req, res) => {
      const input = req.body,
        body = schema.parse(input) as Row;
      if (table === 'transactions')
        body.tags = await canonicalizeTags(env.DB, res.locals.user.id, body.tags as string[]);
      const data = await loadData(env.DB, res.locals.user.id);
      const setup = prepareCash(data, table, body, res.locals.user.id, res.locals.today);
      const row = record(body);
      if (table === 'accounts') {
        assert(!input.currency || input.currency === data.currency, 'Change currency in Settings');
        row.currency = data.currency;
        prepareLoan(row as Account, res.locals.today);
        validateAccount(row as Account, data);
      }
      if (table === 'transactions') {
        validateExpenseDate(row as Transaction, res.locals.today);
        validateTransaction(row as Transaction, data);
      }
      if (table === 'goals' && body.account_id)
        assert(
          !data.accounts.find((a) => a.id === body.account_id)?.archived,
          'Choose an active account',
        );
      const candidate = { ...data, [table]: [...data[table], row] } as Dataset;
      if (table === 'accounts') validateCardDates([row as Account], [], res.locals.today);
      if (table === 'transactions')
        validateCardDates(data.accounts, [row as Transaction], res.locals.today);
      validateDataset(candidate);
      await env.DB.batch([...setup, ...writeRows(env.DB, res.locals.user.id, table, [row])]);
      return res.status(201).json(row);
    });
    app.put(`${prefix}/${path}/:id`, async (req, res) => {
      const id = parseId(req),
        input = req.body,
        body = schema.parse(input) as Row,
        data = await loadData(env.DB, res.locals.user.id),
        old = data[table].find((r) => r.id === id);
      if (!old) return fail(res, 'NOT_FOUND', 'Record not found', 404);
      if (table === 'transactions' && (old as Transaction).personal_loan_id)
        throw new DomainError(
          'Loan entries can only be corrected on the loan detail page. Shared records require both participants’ approval.',
          409,
        );
      if (table === 'transactions')
        body.tags = await canonicalizeTags(env.DB, res.locals.user.id, body.tags as string[]);
      if (table === 'transactions' && data.loan_payments.some((p) => p.transaction_id === id))
        throw new DomainError('Remove the latest loan payment and record it again to change it');
      if (table === 'accounts') {
        assert(!input.currency || input.currency === data.currency, 'Change currency in Settings');
        body.currency = data.currency;
        if (
          (body.type === 'bank' || body.type === 'savings') &&
          input.account_last_four === undefined &&
          (old as Account).account_last_four
        )
          body.account_last_four = (old as Account).account_last_four;
        if (body.type === 'cash' && input.flexible_cash === undefined)
          body.flexible_cash = (old as Account).flexible_cash;
        // Older clients omit this field. Explicit null detaches a card.
        const terms = body.card as Account['card'];
        const previous = (old as Account).card;
        if (terms && previous?.limit_id && terms.limit_id === undefined)
          terms.limit_id = previous.limit_id;
        if (body.type === 'loan' && (old as Account).type === 'loan')
          for (const key of [
            'on_behalf_of',
            'proceeds_account_id',
            'sent_account_id',
            'sent_date',
            'financed_fee',
            'opening_paid',
            'balance_date',
            'first_due_date',
            'rate_estimated',
          ] as const)
            if (input[key] === undefined) body[key] = (old as Account)[key];
      }
      const setup = prepareCash(data, table, body, res.locals.user.id, res.locals.today);
      const row = { ...body, id, created_at: old.created_at };
      if (table === 'accounts') {
        prepareLoan(row as Account, res.locals.today);
        validateAccount(row as Account, data, true);
      }
      if (table === 'transactions') {
        validateExpenseDate(row as Transaction, res.locals.today);
        validateTransaction(row as Transaction, data);
      }
      const candidate = {
        ...data,
        [table]: data[table].map((r) => (r.id === id ? row : r)),
      } as Dataset;
      if (table === 'accounts') validateCardDates([row as Account], [], res.locals.today);
      if (table === 'transactions')
        validateCardDates(data.accounts, [row as Transaction], res.locals.today);
      validateDataset(candidate);
      await env.DB.batch([...setup, ...writeRows(env.DB, res.locals.user.id, table, [row], true)]);
      return res.json(row);
    });
    app.delete(`${prefix}/${path}/:id`, async (req, res) => {
      z.object({}).strict().parse(req.body);
      const id = parseId(req),
        data = await loadData(env.DB, res.locals.user.id);
      if (!data[table].some((r) => r.id === id))
        return fail(res, 'NOT_FOUND', 'Record not found', 404);
      if (table === 'accounts') {
        const reason = accountDeletionReason(data, id);
        if (reason) throw new DomainError(reason, 409);
      }
      if (
        table === 'categories' &&
        (data.transactions.some((t) => t.category_id === id) ||
          data.budgets.some((b) => b.category_id === id))
      ) {
        throw new DomainError(
          'This category is used by transactions or budgets. Archive it to hide it without losing history.',
          409,
        );
      }
      if (table === 'transactions') {
        if (data.transactions.find((t) => t.id === id)?.personal_loan_id)
          throw new DomainError(
            'Loan entries can only be corrected on the loan detail page. Shared records require both participants’ approval.',
            409,
          );
        const target = data.transactions.find((t) => t.id === id)!;
        assert(
          !data.accounts.some(
            (a) =>
              a.card && a.archived && (a.id === target.account_id || a.id === target.to_account_id),
          ),
          'Restore this card before deleting transactions',
        );
        const payment = data.loan_payments.find((p) => p.transaction_id === id);
        if (payment) {
          const detail = loanDetails(data, payment.loan_id);
          assert(!detail.loan.on_behalf_of, 'Remove this payment from the lender plan');
          const payments = detail.payments;
          assert(
            payments.at(-1)?.id === payment.id,
            'Remove newer loan payments first to preserve interest allocation',
          );
        }
      }
      // Cascades intentionally remove detail records with a holding or goal.
      await env.DB.prepare(`DELETE FROM ${table} WHERE id=? AND user_id=?`)
        .bind(storageId(res.locals.user.id, id), res.locals.user.id)
        .run();
      return res.json({ ok: true });
    });
  }

  app.get(`${prefix}/loans`, async (req, res) => {
    const q = listQuery.parse(req.query),
      data = await loadData(env.DB, res.locals.user.id);
    return res.json(
      page(
        data.accounts
          .filter((a) => a.type === 'loan')
          .map((a) => loanDetails(data, a.id, res.locals.today)),
        q,
      ),
    );
  });
  app.post(`${prefix}/loans`, async (req, res) => {
    const input = req.body as Row,
      row = record(accountInput.parse({ ...input, type: 'loan' })),
      data = await loadData(env.DB, res.locals.user.id);
    assert(!input.currency || input.currency === data.currency, 'Change currency in Settings');
    row.currency = data.currency;
    prepareLoan(row as Account, res.locals.today);
    validateAccount(row as Account, data);
    await insert(env.DB, res.locals.user.id, 'accounts', row).run();
    return res.status(201).json(row);
  });
  app.get(`${prefix}/loans/:id`, async (req, res) =>
    res.json(
      loanDetails(await loadData(env.DB, res.locals.user.id), parseId(req), res.locals.today),
    ),
  );
  app.get(`${prefix}/loans/:id/schedule`, async (req, res) =>
    res.json(
      loanDetails(await loadData(env.DB, res.locals.user.id), parseId(req), res.locals.today)
        .schedule,
    ),
  );
  app.post(`${prefix}/loans/:id/collections`, async (req, res) => {
    const userId = res.locals.user.id,
      id = parseId(req),
      data = await loadData(env.DB, userId),
      capture = capturedBody(req.body, userId, data),
      b = collectionInput.parse(capture.body),
      detail = loanDetails(data, id, res.locals.today);
    assert(
      detail.coverage && !detail.loan.archived,
      'Choose an active loan taken for someone else',
    );
    assert(!detail.agreement, 'Use the shared agreement to confirm collections');
    assert(b.date <= res.locals.today, 'Use today or an earlier date');
    assert(
      data.accounts.some((a) => a.id === b.account_id && !a.archived),
      'Choose an active account',
    );
    if (b.kind === 'returned')
      assert(b.amount <= detail.coverage.in_hand, 'Return only money held for this loan');
    else if (!detail.outstanding)
      assert(b.amount <= detail.coverage.covered, 'Collect only the remaining shortfall');
    checkCapture(data, capture, b, b.kind === 'received' ? 'emi_collection' : 'emi_return');
    const collection = record({ ...b, loan_id: id }) as LoanCollection;
    if (capture.id) collection.id = capture.id;
    if (capture.reference) collection.payment_reference = capture.reference;
    validateDataset({ ...data, loan_collections: [...data.loan_collections, collection] });
    // Check both histories in the write so two simultaneous returns cannot
    // spend the same advance, even if their reads saw identical balances.
    const storedLoan = storageId(userId, id);
    const statement = env.DB.prepare(
      `INSERT INTO loan_collections
      (id,user_id,loan_id,account_id,date,kind,amount,note,created_at)
      SELECT ?,?,?,?,?,?,?,?,?
      WHERE (SELECT count(*) FROM loan_collections WHERE loan_id=?)=?
        AND (SELECT count(*) FROM loan_payments WHERE loan_id=?)=?
        AND EXISTS(SELECT 1 FROM accounts WHERE id=? AND archived=0)
        AND EXISTS(SELECT 1 FROM accounts WHERE id=? AND archived=0)`,
    ).bind(
      storageId(userId, collection.id),
      userId,
      storedLoan,
      storageId(userId, b.account_id),
      b.date,
      b.kind,
      b.amount,
      b.note,
      collection.created_at,
      storedLoan,
      detail.collections.length,
      storedLoan,
      data.loan_payments.filter((p) => p.loan_id === id).length,
      storedLoan,
      storageId(userId, b.account_id),
    );
    const [result] = await env.DB.batch([
      statement,
      ...referenceWrites(env.DB, userId, 'loan_collections', [collection]),
      ...(await approvalWrites(env.DB, userId, data.currency, capture.inboxRevision, [
        { id: capture.draftId ?? '', kind: 'collection', account: b.account_id },
      ])),
    ]);
    assert(result.meta.changes, 'Refresh the loan and check the latest payments');
    return res.status(201).json(collection);
  });
  app.delete(`${prefix}/loans/:id/collections/:collectionId`, async (req, res) => {
    z.object({}).strict().parse(req.body);
    const userId = res.locals.user.id,
      id = parseId(req),
      collectionId = idSchema.parse(req.params.collectionId);
    const data = await loadData(env.DB, userId);
    const remaining = data.loan_collections.filter(
      (c) => c.loan_id !== id || c.id !== collectionId,
    );
    if (remaining.length === data.loan_collections.length)
      return fail(res, 'NOT_FOUND', 'Collection not found', 404);
    validateCollections({ ...data, loan_collections: remaining });
    const storedLoan = storageId(userId, id);
    const result = await env.DB.prepare(
      `DELETE FROM loan_collections WHERE id=? AND loan_id=? AND user_id=?
      AND (SELECT count(*) FROM loan_collections WHERE loan_id=?)=?`,
    )
      .bind(
        storageId(userId, collectionId),
        storedLoan,
        userId,
        storedLoan,
        data.loan_collections.filter((c) => c.loan_id === id).length,
      )
      .run();
    assert(result.meta.changes, 'Refresh the loan and check the latest collections');
    return res.json({ ok: true });
  });
  app.post(`${prefix}/loans/:id/payments`, async (req, res) => {
    const id = parseId(req),
      data = await loadData(env.DB, res.locals.user.id),
      capture = capturedBody(req.body, res.locals.user.id, data),
      b = paymentInput.parse(capture.body),
      detail = loanDetails(data, id);
    checkCapture(data, capture, b, 'expense');
    validateExpenseDate({ type: 'expense', date: b.date }, res.locals.today);
    const source = data.accounts.find((a) => a.id === b.account_id);
    assert(
      source &&
        !source.archived &&
        source.type !== 'loan' &&
        !source.card &&
        source.currency === detail.loan.currency,
      'Choose an active payment account in the same currency',
    );
    assert(
      b.date >= (detail.payments.at(-1)?.date ?? loanTrackingStart(detail.loan)),
      'Record loan payments in date order',
    );
    assert(detail.outstanding > 0, 'This loan is paid off');
    const manual = b.interest !== undefined;
    assert(!manual || b.kind === 'emi', 'Prepayments must be principal only');
    const rate = detail.loan.rate_bps;
    assert(
      b.kind === 'prepayment' || manual || rate !== null,
      'Enter the interest portion or choose principal only when the rate is unknown',
    );
    const interest =
      b.kind === 'prepayment' ? 0 : (b.interest ?? monthlyInterest(detail.outstanding, rate!));
    const principal = b.amount - interest;
    assert(
      (manual ? principal >= 0 : principal > 0) && principal <= detail.outstanding,
      'Payment must cover interest and cannot exceed the outstanding amount',
    );
    const cat =
      data.categories.find(
        (c) => c.type === 'expense' && !c.archived && c.name.toLowerCase() === 'emi',
      ) ?? data.categories.find((c) => c.type === 'expense' && !c.archived);
    assert(cat, 'Create an expense category first');
    const tx = record(
      transactionInput.parse({
        date: b.date,
        type: 'expense',
        amount: b.amount,
        account_id: b.account_id,
        category_id: cat.id,
        note: `${b.kind === 'prepayment' ? 'Prepayment' : 'EMI'} · ${detail.loan.name}`,
      }),
    );
    if (capture.id) tx.id = capture.id;
    if (capture.reference) tx.payment_reference = capture.reference;
    const payment = record({
      loan_id: id,
      transaction_id: tx.id,
      date: b.date,
      kind: b.kind,
      allocation: manual ? 'manual' : 'auto',
      amount: b.amount,
      principal,
      interest,
    }) as Payment;
    await env.DB.batch([
      ...writeRows(env.DB, res.locals.user.id, 'transactions', [tx]),
      insert(env.DB, res.locals.user.id, 'loan_payments', payment),
      ...(await approvalWrites(env.DB, res.locals.user.id, data.currency, capture.inboxRevision, [
        { id: capture.draftId ?? '', kind: 'emi', account: b.account_id },
      ])),
    ]);
    return res.status(201).json(payment);
  });
  app.delete(`${prefix}/loans/:id/payments/:paymentId`, async (req, res) => {
    z.object({}).strict().parse(req.body);
    const data = await loadData(env.DB, res.locals.user.id),
      details = loanDetails(data, parseId(req));
    const p = details.payments.find((p) => p.id === idSchema.parse(req.params.paymentId));
    assert(p, 'Payment not found');
    assert(details.payments.at(-1)?.id === p.id, 'Remove newer payments first');
    await env.DB.prepare('DELETE FROM transactions WHERE id=? AND user_id=?')
      .bind(storageId(res.locals.user.id, p.transaction_id), res.locals.user.id)
      .run();
    return res.json({ ok: true });
  });
  app.get(`${prefix}/investments/:id`, async (req, res) =>
    res.json(holdingDetails(await loadData(env.DB, res.locals.user.id), parseId(req))),
  );
  for (const [path, table, schema, parentTable, parentKey] of [
    ['investments', 'investment_entries', entryInput, 'holdings', 'holding_id'],
    ['investments', 'valuations', valuationInput, 'holdings', 'holding_id'],
    ['goals', 'contributions', contributionInput, 'goals', 'goal_id'],
  ] as const) {
    const suffix = table === 'investment_entries' ? 'entries' : table;
    app.get(`${prefix}/${path}/:id/${suffix}`, async (req, res) => {
      const id = parseId(req),
        q = listQuery.parse(req.query),
        data = await loadData(env.DB, res.locals.user.id);
      if (!data[parentTable].some((row) => row.id === id))
        return fail(res, 'NOT_FOUND', 'Parent record not found', 404);
      return res.json(
        page(
          data[table].filter((r) => r[parentKey as keyof typeof r] === id),
          q,
        ),
      );
    });
    app.post(`${prefix}/${path}/:id/${suffix}`, async (req, res) => {
      const id = parseId(req),
        data = await loadData(env.DB, res.locals.user.id),
        capture = capturedBody(req.body, res.locals.user.id, data),
        body = schema.parse(capture.body);
      assert(
        data[parentTable].some((r) => r.id === id),
        'Parent record not found',
      );
      const row = record({ ...body, [parentKey]: id });
      if (capture.id) {
        assert(
          table === 'investment_entries' &&
            'kind' in body &&
            body.kind === 'buy' &&
            body.date <= res.locals.today,
          'Choose a completed investment purchase',
        );
        assert(
          capture.distinct ||
            !data.investment_entries.some(
              (e) =>
                e.holding_id === id &&
                e.date === body.date &&
                e.kind === 'buy' &&
                'amount' in body &&
                e.amount === body.amount,
            ),
          'Review this possible duplicate investment first.',
        );
        row.id = capture.id;
        if (capture.reference) row.payment_reference = capture.reference;
      }
      validateDataset({ ...data, [table]: [...data[table], row] } as Dataset);
      await env.DB.batch([
        ...writeRows(env.DB, res.locals.user.id, table, [row]),
        ...(await approvalWrites(env.DB, res.locals.user.id, data.currency, capture.inboxRevision, [
          { id: capture.draftId ?? '', kind: 'buy', account: '' },
        ])),
      ]);
      return res.status(201).json(row);
    });
    app.delete(`${prefix}/${path}/:id/${suffix}/:childId`, async (req, res) => {
      z.object({}).strict().parse(req.body);
      const id = parseId(req),
        child = idSchema.parse(req.params.childId);
      const result = await env.DB.prepare(
        `DELETE FROM ${table} WHERE id=? AND ${parentKey}=? AND user_id=?`,
      )
        .bind(
          storageId(res.locals.user.id, child),
          storageId(res.locals.user.id, id),
          res.locals.user.id,
        )
        .run();
      if (!result.meta.changes) return fail(res, 'NOT_FOUND', 'Record not found', 404);
      return res.json({ ok: true });
    });
  }

  app.get(`${prefix}/export`, async (req, res) => {
    res.set(
      'Content-Disposition',
      `attachment; filename="folio-backup-${now().slice(0, 10)}.json"`,
    );
    return res.json({
      version: 1,
      exported_at: now(),
      data: await loadData(env.DB, res.locals.user.id),
    });
  });
  app.get(`${prefix}/export/transactions.csv`, async (req, res) => {
    const data = await ledger(res.locals.user.id),
      f = transactionQuery.parse(req.query);
    const rows = data.transactions.filter(
      (t) =>
        (!f.from || t.date >= f.from) &&
        (!f.to || t.date <= f.to) &&
        (!f.type || t.type === f.type) &&
        (!f.account_id || t.account_id === f.account_id || t.to_account_id === f.account_id) &&
        (!f.category_id || t.category_id === f.category_id) &&
        (!f.search ||
          [
            t.note,
            t.payment_reference,
            ...t.tags,
            data.categories.find((c) => c.id === t.category_id)?.name ?? '',
          ]
            .join(' ')
            .toLowerCase()
            .includes(f.search.toLowerCase())),
    );
    const header = [
      'date',
      'type',
      'amount',
      'currency',
      'account',
      'to_account',
      'category',
      'note',
      'tags',
      'payment_reference',
    ];
    const csv = [
      header.map(escapeCsv).join(','),
      ...rows.map((t) =>
        [
          t.date,
          t.type,
          decimalMoney(t.amount),
          data.accounts.find((a) => a.id === t.account_id)?.currency ?? data.currency,
          data.accounts.find((a) => a.id === t.account_id)?.name ?? '',
          data.accounts.find((a) => a.id === t.to_account_id)?.name ?? '',
          data.categories.find((a) => a.id === t.category_id)?.name ?? '',
          t.note,
          t.tags.join('|'),
          t.payment_reference ?? '',
        ]
          .map(escapeCsv)
          .join(','),
      ),
    ].join('\r\n');
    res.set('Content-Disposition', 'attachment; filename="folio-transactions.csv"');
    return res.type('text/csv; charset=utf-8').send(`\uFEFF${csv}`);
  });
  app.post(`${prefix}/import`, async (req, res) => {
    const b = importSchema.parse(req.body);
    b.backup.data.transactions.forEach((t) => validateExpenseDate(t, res.locals.today));
    const existing = await loadData(env.DB, res.locals.user.id),
      currency = b.mode === 'replace' ? b.backup.data.currency : existing.currency;
    validatePrivateLoans(b.backup.data);
    assert(
      b.backup.data.plan_links.every((link) =>
        existing.plan_links.some((l) => l.id === link.id && l.plan_id === link.plan_id),
      ),
      'Shared loan agreements must stay in their original workspaces',
    );
    b.backup.data.plan_links = existing.plan_links;
    for (const loss of b.backup.data.cash_losses)
      assert(loss.date <= res.locals.today, 'Cash loss date must be today or earlier');
    for (const c of b.backup.data.loan_collections)
      assert(c.date <= res.locals.today, 'Collections cannot be future dated');
    for (const a of b.backup.data.accounts)
      assert(
        !a.sent_date || a.sent_date <= res.locals.today,
        'Loan transfer dates cannot be in the future',
      );
    for (const row of [...b.backup.data.private_loans, ...b.backup.data.private_repayments])
      assert(
        row.date <= res.locals.today,
        'Private loan payment and opening dates must be today or earlier',
      );
    const expectedPrivate = new Map(privateLoanTransactions(b.backup.data).map((t) => [t.id, t]));
    const managed = existing.transactions.filter(
      (t) => t.personal_loan_id && t.loan_mode !== 'private',
    );
    const managedById = new Map(managed.map((t) => [t.id, t]));
    for (const entry of b.backup.data.transactions.filter(
      (t) => t.personal_loan_id || t.type.startsWith('loan_'),
    )) {
      const live =
        entry.loan_mode === 'private' ? expectedPrivate.get(entry.id) : managedById.get(entry.id);
      assert(
        live &&
          live.personal_loan_id === entry.personal_loan_id &&
          live.loan_mode === entry.loan_mode &&
          live.account_id === entry.account_id &&
          live.type === entry.type &&
          live.amount === entry.amount &&
          live.date === entry.date &&
          live.note === entry.note,
        entry.loan_mode === 'private'
          ? 'This backup contains private loan postings that do not match its loan history.'
          : 'This backup contains shared loan history that does not match this workspace. Shared loans must remain on their original server and cannot be restored or changed through a private backup.',
      );
    }
    // Shared records belong to both participants. A private backup cannot rewrite them.
    const privateExisting = {
      ...existing,
      transactions: existing.transactions.filter((t) => !t.personal_loan_id),
    };
    let data = {
      ...b.backup.data,
      transactions: b.backup.data.transactions.filter(
        (t) => !t.personal_loan_id && !t.type.startsWith('loan_'),
      ),
    };
    if (b.mode === 'merge') {
      data = {
        ...data,
        ...Object.fromEntries(
          tables.map((t) => [
            t,
            [...new Map([...privateExisting[t], ...data[t]].map((r) => [r.id, r])).values()],
          ]),
        ),
      };
    }
    // Immutable private histories can be restored on another workspace and appended locally.
    // Restore never silently erases or rewrites an already recorded payment.
    for (const table of privateTables) {
      const before = new Map(existing[table].map((r) => [r.id, r]));
      for (const row of b.backup.data[table]) {
        const old = before.get(row.id);
        if (old)
          assert(
            Object.entries(row).every(
              ([key, value]) =>
                key === 'status' || key === 'reversed' || old[key as keyof typeof old] === value,
            ),
            'This backup changes an existing private loan record. Use a correction instead',
          );
      }
      Object.assign(data, {
        [table]: [
          ...new Map([...existing[table], ...b.backup.data[table]].map((r) => [r.id, r])).values(),
        ],
      });
    }
    const correctedLoans = new Set(
        data.private_corrections.filter((c) => c.repayment_id === null).map((c) => c.loan_id),
      ),
      correctedPayments = new Set(data.private_corrections.map((c) => c.repayment_id));
    data.private_loans = data.private_loans.map((l) => ({
      ...l,
      status: correctedLoans.has(l.id) ? 'reversed' : 'accepted',
    }));
    data.private_repayments = data.private_repayments.map((p) => ({
      ...p,
      reversed: correctedPayments.has(p.id),
    }));
    data = { ...data, currency, accounts: data.accounts.map((a) => ({ ...a, currency })) };
    validateCardDates(data.accounts, data.transactions, res.locals.today);
    for (const a of data.accounts)
      assert(
        !a.balance_date || a.balance_date <= res.locals.today,
        'Balance date cannot be in the future',
      );
    validateDataset({
      ...data,
      transactions: [...data.transactions, ...managed, ...privateLoanTransactions(data)],
    });
    const userId = res.locals.user.id;
    const protectedRows = await env.DB.batch<{ account_id: string | null }>([
      env.DB.prepare(
        `SELECT DISTINCT account_id FROM personal_loan_entries WHERE user_id=?
      UNION SELECT lender_account_id FROM personal_loans WHERE lender_id=? AND status='pending'
      UNION SELECT borrower_account_id FROM personal_loans WHERE borrower_id=? AND status='pending'
      UNION SELECT payer_account_id FROM personal_repayments p JOIN personal_loans l ON l.id=p.loan_id WHERE l.borrower_id=? AND p.status='pending'
      UNION SELECT receiver_account_id FROM personal_repayments p JOIN personal_loans l ON l.id=p.loan_id WHERE l.lender_id=? AND p.status='pending'`,
      ).bind(userId, userId, userId, userId, userId),
      env.DB.prepare(
        'SELECT account_id FROM private_loans WHERE user_id=? UNION SELECT account_id FROM private_repayments WHERE user_id=?',
      ).bind(userId, userId),
    ]);
    const protectedIds = [
      ...existing.plan_links.flatMap((l) => (l.plan_id ? [storageId(userId, l.plan_id)] : [])),
      ...new Set(
        protectedRows
          .flatMap((r) => r.results)
          .filter((r) => r.account_id)
          .map((r) => r.account_id!),
      ),
    ];
    for (const locked of protectedIds)
      assert(
        data.accounts.some((a) => storageId(res.locals.user.id, a.id) === locked),
        'This backup must retain accounts used by shared loans or pending requests',
      );
    // D1 batch is atomic: either all deletes/upserts commit or the existing data remains.
    const statements: D1PreparedStatement[] = [
      env.DB.prepare('UPDATE users SET currency=? WHERE id=?').bind(currency, res.locals.user.id),
    ];
    if (b.mode === 'replace')
      for (const t of [...tables].reverse().filter((t) => !privateTables.some((p) => p === t)))
        statements.push(
          t === 'accounts' && protectedIds.length
            ? env.DB.prepare(
                `DELETE FROM accounts WHERE user_id=? AND id NOT IN (SELECT value FROM json_each(?))`,
              ).bind(res.locals.user.id, JSON.stringify(protectedIds))
            : env.DB.prepare(`DELETE FROM ${t} WHERE user_id=?`).bind(res.locals.user.id),
        );
    for (const t of tables.filter((t) => !privateTables.some((p) => p === t)))
      statements.push(
        ...writeRows(
          env.DB,
          res.locals.user.id,
          t,
          [...data[t]].sort((a, b) =>
            t === 'loan_payments'
              ? String((a as Payment).date).localeCompare(String((b as Payment).date)) ||
                a.created_at.localeCompare(b.created_at)
              : 0,
          ),
          b.mode === 'merge' || (t === 'accounts' && protectedIds.length > 0),
        ),
      );
    statements.push(
      ...bulkInsert(
        env.DB,
        res.locals.user.id,
        'private_loans',
        data.private_loans
          .filter((loan) => !existing.private_loans.some((l) => l.id === loan.id))
          .map((loan) => ({ ...loan, status: 'accepted' })),
      ),
    );
    const events = [
      ...data.private_repayments
        .filter((p) => !existing.private_repayments.some((r) => r.id === p.id))
        .map((row) => ({ table: 'private_repayments' as const, row: { ...row, reversed: false } })),
      ...data.private_corrections
        .filter((p) => !existing.private_corrections.some((r) => r.id === p.id))
        .map((row) => ({ table: 'private_corrections' as const, row })),
    ].sort(
      (a, b) =>
        a.row.created_at.localeCompare(b.row.created_at) || a.row.id.localeCompare(b.row.id),
    );
    let eventTable: 'private_repayments' | 'private_corrections' = 'private_repayments',
      eventRows: Row[] = [];
    for (const event of events) {
      if (event.table !== eventTable && eventRows.length) {
        statements.push(...bulkInsert(env.DB, res.locals.user.id, eventTable, eventRows));
        eventRows = [];
      }
      eventTable = event.table;
      eventRows.push(event.row);
    }
    statements.push(...bulkInsert(env.DB, res.locals.user.id, eventTable, eventRows));
    if (statements.length) await env.DB.batch(statements);
    return res.json({ ok: true, records: tables.reduce((n, t) => n + data[t].length, 0) });
  });
  app.post(`${prefix}/activity/approve`, async (req, res) => {
    const userId = res.locals.user.id;
    const approval = approvalInput.parse(req.body);
    const data = await loadData(env.DB, userId);
    checkWorkspace(approval, userId, data);
    const guard = movementGuard(data);
    const existingIds = approvedDraftIds(data);
    const setup: D1PreparedStatement[] = [];
    const rows = approval.items.map(
      ({ id, transaction, distinct, reference, accountEnding }): Transaction => {
        assert(
          !distinct || approval.items.length === 1,
          'Review a possible duplicate individually',
        );
        const row = {
          ...transaction,
          ...(reference && { payment_reference: reference }),
          id: 'smart_' + id,
          created_at: now(),
        };
        assert(
          approval.items.length === 1 || row.type === 'income' || row.type === 'expense',
          'Review transfers and refunds individually',
        );
        assert(!existingIds.has(row.id), 'This draft was already approved.');
        existingIds.add(row.id);
        assert(row.date <= res.locals.today, 'Only approve completed transactions');
        setup.push(...prepareCash(data, 'transactions', row, userId, res.locals.today));
        const account = data.accounts.find((a) => a.id === row.account_id);
        assert(account?.currency === data.currency, 'Choose an account in the workspace currency');
        // An Android rule may predate edits made to the account on another device.
        // Reject stale or ambiguous matches so the phone returns them to review.
        if (accountEnding) {
          assert(
            (account.type === 'bank' || account.type === 'savings') &&
              (!account.account_last_four || account.account_last_four === accountEnding) &&
              !data.accounts.some(
                (a) =>
                  a.id !== account.id &&
                  !a.archived &&
                  (a.account_last_four === accountEnding || a.card?.last_four === accountEnding),
              ),
            'Review the payment account before recording.',
          );
        }
        guard(row, distinct);
        validateTransaction(row, data);
        return row;
      },
    );
    validateDataset({ ...data, transactions: [...data.transactions, ...rows] });
    validateCardDates(data.accounts, rows, res.locals.today);
    await env.DB.batch([
      ...setup,
      ...writeRows(env.DB, userId, 'transactions', rows),
      ...(await approvalWrites(
        env.DB,
        userId,
        data.currency,
        approval.inboxRevision,
        approval.items.map(({ id, transaction: t }) => ({
          id,
          kind: t.type,
          account: t.account_id,
          category: t.category_id,
        })),
      )),
    ]);
    return res.status(201).json({ records: rows.length });
  });
  app.post(`${prefix}/import/csv`, async (req, res) => {
    const b = z
      .object({
        transactions: z.array(transactionInput).min(1).max(500),
        confirmation: z.literal('IMPORT'),
      })
      .strict()
      .parse(req.body);
    const data = await loadData(env.DB, res.locals.user.id),
      rows = b.transactions.map((t) => record(t));
    rows.forEach((t) => {
      validateExpenseDate(t as Transaction, res.locals.today);
      validateTransaction(t as Transaction, data);
    });
    validateDataset({ ...data, transactions: [...data.transactions, ...(rows as Transaction[])] });
    validateCardDates(data.accounts, rows as Transaction[], res.locals.today);
    await env.DB.batch(writeRows(env.DB, res.locals.user.id, 'transactions', rows));
    return res.status(201).json({ ok: true, records: rows.length });
  });

  app.use((_req, res) => fail(res, 'NOT_FOUND', 'API route not found', 404));
  const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (typeof err === 'object' && err !== null && 'type' in err && err.type === 'entity.too.large')
      return fail(res, 'TOO_LARGE', 'Import exceeds 20 MB', 413);
    if (err instanceof ZodError)
      return fail(res, 'VALIDATION', 'Check the submitted values', 400, err.flatten());
    if (err instanceof SyntaxError) return fail(res, 'INVALID_JSON', 'Invalid JSON request', 400);
    if (err instanceof DomainError)
      return fail(res, err.status === 404 ? 'NOT_FOUND' : 'VALIDATION', err.message, err.status);
    // Never echo DB errors, request bodies, secrets, or financial records.
    const message = err instanceof Error ? err.message : '';
    if (/activity inbox changed/i.test(message))
      return fail(
        res,
        'CONFLICT',
        'Smart Activity changed. Refresh and review the latest payments.',
        409,
      );
    if (/UNIQUE constraint failed: payment_references\./i.test(message))
      return fail(
        res,
        'DUPLICATE_REFERENCE',
        'This transaction ID is already recorded. Check the original payment.',
        409,
      );
    if (/UNIQUE constraint failed: users\.mobile/i.test(message))
      return fail(res, 'MOBILE_IN_USE', 'This number is already linked to a workspace.', 409);
    if (/loan collection|one_live_plan_agreement/i.test(message))
      return fail(
        res,
        'CONFLICT',
        'Check the loan, collection account and any shared agreement.',
        409,
      );
    if (/personal loan currency/i.test(message))
      return fail(
        res,
        'CONFLICT',
        'Shared loans require matching currencies. Currency cannot change while loan requests or shared loan history exist.',
        409,
      );
    if (/private loan|private repayment|private correction/i.test(message))
      return fail(
        res,
        'CONFLICT',
        'This loan record conflicts with its history, account or currency. Refresh and check the outstanding amount. Recorded loan history can only be changed through a correction.',
        409,
      );
    if (/personal loan correction|personal_reversals.loan_id/i.test(message))
      return fail(
        res,
        'CONFLICT',
        'Correct the latest confirmed repayment first. Resolve any pending repayment or correction before continuing.',
        409,
      );
    if (
      /personal repayment/i.test(message) ||
      /personal_repayments_pending|personal_repayments.loan_id/i.test(message)
    )
      return fail(
        res,
        'CONFLICT',
        'Repayment exceeds the outstanding amount, precedes a confirmed payment, or conflicts with a pending request. Check the accounts and resolve pending requests first.',
        409,
      );
    if (/personal loan/i.test(message))
      return fail(
        res,
        'CONFLICT',
        'This shared loan changed or its account or connection is unavailable. Refresh and resolve pending requests before continuing.',
        409,
      );
    if (/card limit .*conflict/i.test(message))
      return fail(
        res,
        'CONFLICT',
        'Shared limits changed. Refresh and check the cards in this group.',
        409,
      );
    if (/constraint|UNIQUE|FOREIGN KEY|loan payment/i.test(message))
      return fail(
        res,
        'CONFLICT',
        'This change conflicts with existing records. Check references, duplicate names, or loan payments.',
        409,
      );
    return fail(res, 'INTERNAL', 'The request could not be completed', 500);
  };
  app.use(errorHandler);
  return app;
}
