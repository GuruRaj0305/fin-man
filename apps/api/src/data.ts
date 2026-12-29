import {
  datasetSchema,
  type Dataset,
  type Account,
  type Transaction,
  monthlyInterest,
  MAX_MONEY,
  calculateEmi,
  estimateLoanRate,
  loanTrackingStart,
  openingPrincipal,
  nextLoanDue,
  amortization,
  investmentSummary,
  xirr,
  goalProgress,
  budgetProgress,
  accountBalance,
  cardPaymentSource,
  netExpense,
  EXPENSE_DATE_ERROR,
  personalLoanTotals,
  privateLoanTransactions,
} from '@folio/shared';
import {
  collectionBalances,
  collectionSummary,
  loanLedger,
  collectionsForPlans,
} from './loan-collections';

export const tables = [
  'card_limits',
  'accounts',
  'categories',
  'transactions',
  'holdings',
  'investment_entries',
  'valuations',
  'goals',
  'contributions',
  'budgets',
  'loan_payments',
  'loan_collections',
  'cash_losses',
  'private_loans',
  'private_repayments',
  'private_corrections',
] as const;
export type Table = (typeof tables)[number];
export type Row = Record<string, unknown>;
const referenceKeys = new Set([
  'id',
  'account_id',
  'to_account_id',
  'proceeds_account_id',
  'sent_account_id',
  'limit_id',
  'category_id',
  'loan_id',
  'repayment_id',
  'transaction_id',
  'holding_id',
  'goal_id',
]);
// The owner's existing IDs stay unchanged. Other workspaces use a storage-only
// namespace, so portable backups and default category IDs can safely overlap.
export function storageId(userId: number, id: string): string {
  return userId === 1 ? id : `${userId}:${id}`;
}
function encode(userId: number, row: Row): Row {
  return Object.fromEntries([
    ...Object.entries(row).map(([key, value]) => [
      key,
      referenceKeys.has(key) && typeof value === 'string' ? storageId(userId, value) : value,
    ]),
    ['user_id', userId],
  ]);
}
export function decode(table: Table, row: Row, userId: number): Row {
  delete row.user_id;
  if (row.payment_reference === null) delete row.payment_reference;
  if (userId !== 1)
    for (const key of referenceKeys)
      if (typeof row[key] === 'string') row[key] = row[key].slice(`${userId}:`.length);
  if (table === 'accounts' || table === 'categories') row.archived = !!row.archived;
  if (table === 'accounts') {
    if (row.account_last_four == null) delete row.account_last_four;
    row.rate_estimated = !!row.rate_estimated;
    row.flexible_cash = !!row.flexible_cash;
    if (row.credit_limit != null) {
      row.type = 'credit_card';
      row.card = {
        credit_limit: row.credit_limit,
        ...(row.limit_id ? { limit_id: row.limit_id } : {}),
        statement_day: row.statement_day,
        due_day: row.due_day,
        opening_date: row.opening_date,
        last_four: row.last_four,
      };
    }
    for (const key of [
      'credit_limit',
      'statement_day',
      'due_day',
      'opening_date',
      'last_four',
      'limit_id',
    ])
      delete row[key];
  }
  if (table === 'transactions') {
    row.tags = JSON.parse(String(row.tags));
    if (row.refund_id) row.type = 'refund';
    delete row.refund_id;
  }
  if (table === 'private_repayments') row.reversed = !!row.reversed;
  return row;
}
export async function loadData(db: D1Database, userId: number): Promise<Dataset> {
  const results = await db.batch<Row>([
    ...tables.map((t) => {
      const sql =
        t === 'accounts'
          ? 'SELECT a.*, e.last_four AS account_last_four, c.credit_limit, c.statement_day, c.due_day, c.opening_date, c.last_four, c.limit_id FROM accounts a LEFT JOIN credit_cards c ON a.id=c.id LEFT JOIN account_endings e ON e.account_id=a.id WHERE a.user_id=?'
          : t === 'transactions'
            ? 'SELECT t.*, r.id AS refund_id, pr.reference AS payment_reference FROM transactions t LEFT JOIN card_refunds r ON t.id=r.id LEFT JOIN payment_references pr ON pr.movement_id=t.id AND pr.user_id=t.user_id WHERE t.user_id=?'
            : t === 'investment_entries' || t === 'loan_collections'
              ? `SELECT t.*, pr.reference AS payment_reference FROM ${t} t LEFT JOIN payment_references pr ON pr.${referenceColumn(t)}=t.id AND pr.user_id=t.user_id WHERE t.user_id=?`
              : `SELECT * FROM ${t} WHERE user_id=?`;
      return db.prepare(sql).bind(userId);
    }),
    db.prepare('SELECT currency FROM users WHERE id=?').bind(userId),
    db.prepare('SELECT * FROM personal_loan_entries WHERE user_id=?').bind(userId),
    db
      .prepare(
        `SELECT id, CASE WHEN lender_id=? THEN plan_id END AS plan_id, amount, date, status,
      CASE WHEN borrower_id=? AND borrower_account_id IS NOT NULL THEN disbursed ELSE 0 END AS cash_received
      FROM personal_loans WHERE plan_id IS NOT NULL AND status IN ('pending','accepted')
      AND (lender_id=? OR borrower_id=?)`,
      )
      .bind(userId, userId, userId, userId),
  ]);
  const data = datasetSchema.parse({
    ...Object.fromEntries(
      tables.map((t, i) => [t, results[i].results.map((r) => decode(t, r, userId))]),
    ),
    currency: results[tables.length].results[0]?.currency ?? 'INR',
    plan_links: results[tables.length + 2].results.map((r) => ({
      ...r,
      plan_id:
        !r.plan_id || userId === 1 ? r.plan_id : String(r.plan_id).slice(`${userId}:`.length),
    })),
  });
  data.transactions.push(
    ...privateLoanTransactions(data),
    ...results[tables.length + 1].results.map((row) => ({
      id: String(row.id),
      created_at: String(row.created_at),
      date: String(row.date),
      type: row.type as Transaction['type'],
      amount: Number(row.amount),
      account_id:
        userId === 1 ? String(row.account_id) : String(row.account_id).slice(`${userId}:`.length),
      to_account_id: null,
      category_id: null,
      note: String(row.note).trim(),
      tags: [],
      personal_loan_id: String(row.loan_id),
    })),
  );
  return data;
}
export function accountDeletionReason(data: Dataset, id: string): string | null {
  if (data.cash_losses.some((l) => l.account_id === id))
    return 'This wallet has recorded losses. Archive it to keep its history.';
  if (data.plan_links.some((l) => l.plan_id === id)) return 'This plan has a shared agreement.';
  if (data.accounts.some((a) => a.proceeds_account_id === id || a.sent_account_id === id))
    return 'This account has loan funding history. Archive it instead of deleting it.';
  if (data.loan_collections.some((c) => c.account_id === id || c.loan_id === id))
    return 'This account has recorded loan collections and cannot be deleted.';
  if (data.transactions.some((t) => t.account_id === id || t.to_account_id === id))
    return 'This account has transactions. Archive it instead of deleting it.';
  if (data.goals.some((goal) => goal.account_id === id))
    return 'This account is linked to a savings goal. Unlink the goal before deleting it.';
  if (data.loan_payments.some((payment) => payment.loan_id === id))
    return 'This loan has recorded payments and cannot be deleted.';
  return null;
}
export function insert(
  db: D1Database,
  userId: number,
  table: Table,
  row: Row,
  upsert = false,
): D1PreparedStatement {
  row = encode(userId, row);
  const keys = Object.keys(row),
    values = keys.map((k) =>
      typeof row[k] === 'boolean'
        ? Number(row[k])
        : Array.isArray(row[k])
          ? JSON.stringify(row[k])
          : row[k],
    );
  return db
    .prepare(
      `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})${
        upsert
          ? ` ON CONFLICT(id) DO UPDATE SET ${keys
              .filter((k) => k !== 'id')
              .map((k) => `${k}=excluded.${k}`)
              .join(',')} WHERE ${table}.user_id=excluded.user_id`
          : ''
      }`,
    )
    .bind(...values);
}
function referenceColumn(table: Table) {
  if (table === 'transactions') return 'movement_id';
  if (table === 'loan_collections') return 'collection_id';
  if (table === 'investment_entries') return 'investment_id';
  throw new Error('Unsupported payment reference');
}

// Join to an owned parent in the same batch, including conditional loan inserts.
// The per-user unique constraint also protects concurrent Android and browser writes.
export function referenceWrites(
  db: D1Database,
  userId: number,
  table: Table,
  rows: Row[],
  upsert = false,
) {
  const entries = rows
    .filter((r) => r.payment_reference)
    .map((r) => [storageId(userId, String(r.id)), r.payment_reference]);
  const writes: D1PreparedStatement[] = [];
  if (!entries.length) return writes;
  const column = referenceColumn(table);
  for (let i = 0; i < entries.length; i += 5000) {
    writes.push(
      db
        .prepare(
          `INSERT INTO payment_references(user_id, reference, ${column})
      SELECT p.user_id, json_extract(j.value,'$[1]'), p.id
      FROM json_each(?) j CROSS JOIN ${table} p
      WHERE p.id=json_extract(j.value,'$[0]') AND p.user_id=?
      ${upsert ? `ON CONFLICT(${column}) DO UPDATE SET reference=excluded.reference WHERE payment_references.user_id=excluded.user_id` : ''}`,
        )
        .bind(JSON.stringify(entries.slice(i, i + 5000)), userId),
    );
  }
  return writes;
}

// D1's original type constraints are shared by the existing foreign keys and
// loan triggers. Store cards on the non-cash ledger and refunds as credits.
// The extension rows identify their public types and commit in the same batch.
export function writeRows(
  db: D1Database,
  userId: number,
  table: Table,
  rows: Row[],
  upsert = false,
) {
  if (!rows.length) return [];
  const ledger = rows.map((row) => {
    if ('payment_reference' in row || 'account_last_four' in row) {
      row = { ...row };
      delete row.payment_reference;
      delete row.account_last_four;
    }
    if (table === 'accounts' && row.card) {
      const base = { ...row, type: 'investment' } as Row;
      delete base.card;
      return base;
    }
    if (table === 'transactions' && row.type === 'refund') return { ...row, type: 'income' };
    return row;
  });
  const writes =
    ledger.length === 1
      ? [insert(db, userId, table, ledger[0], upsert)]
      : bulkInsert(db, userId, table, ledger, upsert);
  writes.push(...referenceWrites(db, userId, table, rows, upsert));
  if (table !== 'accounts' && table !== 'transactions') return writes;
  const extension = table === 'accounts' ? 'credit_cards' : 'card_refunds';
  // Bind only portable IDs and join back to an owned parent on every write.
  // Chunk to keep JSON values under D1's binding limit even on large restores.
  for (let start = 0; start < rows.length; start += 5000) {
    const chunk = rows.slice(start, start + 5000);
    if (table === 'accounts') {
      // Omitted values in older backups and clients leave existing endings alone.
      const endings = chunk
        .filter((r) => r.account_last_four !== undefined)
        .map((r) => [storageId(userId, String(r.id)), r.account_last_four]);
      if (endings.length) {
        const json = JSON.stringify(endings);
        if (upsert)
          writes.push(
            db
              .prepare(
                `DELETE FROM account_endings WHERE account_id IN (
             SELECT a.id FROM json_each(?) j CROSS JOIN accounts a
             ON a.id=json_extract(j.value,'$[0]') WHERE a.user_id=?
           )`,
              )
              .bind(json, userId),
          );
        writes.push(
          db
            .prepare(
              `INSERT INTO account_endings (account_id,last_four)
           SELECT a.id,json_extract(j.value,'$[1]') FROM json_each(?) j CROSS JOIN accounts a
           ON a.id=json_extract(j.value,'$[0]') WHERE a.user_id=? AND a.type IN ('bank','savings')
           AND json_extract(j.value,'$[1]')<>''`,
            )
            .bind(json, userId),
        );
      }
    }
    if (upsert)
      writes.push(
        db
          .prepare(
            `DELETE FROM ${extension} WHERE id IN (SELECT p.id FROM json_each(?) j CROSS JOIN ${table} p ON p.id=j.value WHERE p.user_id=?)`,
          )
          .bind(JSON.stringify(chunk.map((r) => storageId(userId, String(r.id)))), userId),
      );
    const details = chunk
      .filter((r) => (table === 'accounts' ? r.card : r.type === 'refund'))
      .map((r) => {
        const card = r.card as Account['card'];
        return {
          id: storageId(userId, String(r.id)),
          ...card,
          ...(card?.limit_id ? { limit_id: storageId(userId, card.limit_id) } : {}),
        };
      });
    if (!details.length) continue;
    const fields =
      table === 'accounts'
        ? ['credit_limit', 'statement_day', 'due_day', 'opening_date', 'last_four', 'limit_id']
        : [];
    writes.push(
      db
        .prepare(
          `INSERT INTO ${extension} (${['id', ...fields].join(',')})
       SELECT ${['p.id', ...fields.map((k) => `json_extract(j.value,'$.${k}')`)].join(',')}
       FROM json_each(?) j CROSS JOIN ${table} p ON p.id=json_extract(j.value,'$.id') WHERE p.user_id=?`,
        )
        .bind(JSON.stringify(details), userId),
    );
  }
  return writes;
}

/** JSON bulk inserts keep imports within Workers' D1 query limits. Bound JSON chunks
 * stay below D1's 2 MB value limit; all statements still commit in one atomic batch. */
export function bulkInsert(
  db: D1Database,
  userId: number,
  table: Table,
  rows: Row[],
  upsert = false,
): D1PreparedStatement[] {
  if (!rows.length) return [];
  rows = rows.map((row) => encode(userId, row));
  const keys = Object.keys(rows[0]),
    chunks: Row[][] = [];
  let chunk: Row[] = [],
    bytes = 2;
  const encoder = new TextEncoder();
  for (const row of rows) {
    const size = encoder.encode(JSON.stringify(row)).byteLength + 1;
    if (bytes + size > 1500000 && chunk.length) {
      chunks.push(chunk);
      chunk = [];
      bytes = 2;
    }
    chunk.push(row);
    bytes += size;
  }
  if (chunk.length) chunks.push(chunk);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) SELECT ${keys.map((k) => `json_extract(value,'$.${k}')`).join(',')} FROM json_each(?) WHERE 1${
    upsert
      ? ` ON CONFLICT(id) DO UPDATE SET ${keys
          .filter((k) => k !== 'id')
          .map((k) => `${k}=excluded.${k}`)
          .join(',')} WHERE ${table}.user_id=excluded.user_id`
      : ''
  }`;
  return chunks.map((rows) => db.prepare(sql).bind(JSON.stringify(rows)));
}
export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new DomainError(message);
}
export class DomainError extends Error {
  constructor(
    message: string,
    public status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}
export function findAccount(data: Dataset, id: string): Account {
  const a = data.accounts.find((a) => a.id === id);
  assert(a, 'Account not found');
  return a;
}
// Derive terms only when saving user input. Loading or importing a backup
// must never recalculate an existing agreement.
export function prepareLoan(a: Account, today: string) {
  if (a.type !== 'loan') return;
  assert(!a.sent_date || a.sent_date <= today, 'Use today or an earlier date for the transfer');
  assert(!a.balance_date || a.balance_date <= today, 'Balance date cannot be in the future');
  if (a.rate_estimated) {
    assert(
      a.principal && a.tenure_months && a.emi,
      'Enter the original tenure and EMI to estimate a rate',
    );
    a.rate_bps = estimateLoanRate(a.principal, a.tenure_months, a.emi);
    assert(
      a.rate_bps !== null,
      'These amounts do not give a rate between 0% and 100%. Leave the rate unknown to track actual payments.',
    );
  }
  if (a.principal && a.tenure_months && a.rate_bps !== null && !a.emi)
    a.emi = calculateEmi(a.principal, a.rate_bps, a.tenure_months);
  assert(!a.emi || a.emi <= MAX_MONEY, 'The calculated EMI exceeds the supported amount');
}

export function validateAccount(a: Account, data: Dataset, updating = false) {
  assert(
    a.account_last_four === undefined || a.type === 'bank' || a.type === 'savings',
    'Account endings apply only to bank and savings accounts',
  );
  assert(!a.flexible_cash || a.type === 'cash', 'Flexible tracking is only available for cash');
  try {
    const formatter = new Intl.NumberFormat('en-IN', { style: 'currency', currency: a.currency });
    assert(
      formatter.resolvedOptions().maximumFractionDigits === 2,
      'Use a currency with two decimal minor units',
    );
  } catch {
    throw new DomainError(
      'Use a valid currency with two decimal minor units, such as INR, USD or EUR',
    );
  }
  assert((a.type === 'credit_card') === !!a.card, 'Provide card terms only for a credit card');
  if (a.card) {
    if (a.card.limit_id)
      assert(
        data.card_limits.some((l) => l.id === a.card?.limit_id) && a.currency === data.currency,
        'Select an existing shared limit in your workspace currency',
      );
    assert(a.opening_balance <= 0, 'Card opening debt must be recorded as a negative balance');
    assert(
      !/\d{13,19}/.test(a.name.replace(/[ -]/g, '')),
      'Use a nickname and only the last four digits of the card',
    );
  }
  if (a.proceeds_account_id || a.sent_account_id || a.sent_date) {
    assert(
      a.type === 'loan' &&
        a.on_behalf_of &&
        !a.balance_date &&
        a.proceeds_account_id &&
        a.sent_account_id &&
        a.sent_date &&
        a.start_date &&
        a.sent_date >= a.start_date,
      'Check the loan proceeds, transfer accounts and date',
    );
    for (const key of ['proceeds_account_id', 'sent_account_id'] as const) {
      const source = findAccount(data, a[key]!);
      assert(
        source.type !== 'loan' && !source.card && source.currency === a.currency,
        'Choose an eligible account for loan proceeds',
      );
      const previous = data.accounts.find((old) => old.id === a.id);
      assert(
        !source.archived || previous?.[key] === a[key],
        'Choose an active account for loan proceeds',
      );
    }
  }
  if (a.type === 'loan') {
    assert(a.principal && a.start_date, 'Enter the loan amount and start date');
    assert(a.financed_fee < a.principal, 'The amount received must be positive');
    assert(
      a.opening_paid <= a.principal && (!a.opening_paid || a.balance_date),
      'Check the opening principal and balance date',
    );
    assert(
      !a.balance_date || a.balance_date >= a.start_date,
      'Balance date cannot precede the loan',
    );
    assert(
      !a.first_due_date || a.first_due_date >= loanTrackingStart(a),
      'The first unpaid EMI must be on or after tracking starts',
    );
    if (a.rate_estimated)
      assert(
        a.rate_bps !== null &&
          a.emi &&
          a.tenure_months &&
          estimateLoanRate(a.principal, a.tenure_months, a.emi) === a.rate_bps,
        'Invalid estimated loan rate',
      );
    assert(a.opening_balance === 0, 'Loan opening balance must be zero; use principal');
    if (a.emi && a.rate_bps !== null && openingPrincipal(a) > 0) {
      assert(
        a.emi > monthlyInterest(openingPrincipal(a), a.rate_bps),
        'EMI must exceed monthly interest',
      );
      try {
        amortization(
          openingPrincipal(a),
          a.rate_bps,
          a.tenure_months,
          a.emi,
          loanTrackingStart(a),
          [],
          a.first_due_date,
        );
      } catch {
        throw new DomainError('This EMI cannot repay the loan within 100 years');
      }
    }
  } else
    assert(
      !a.financed_fee &&
        !a.opening_paid &&
        !a.rate_estimated &&
        [
          a.on_behalf_of,
          a.principal,
          a.rate_bps,
          a.tenure_months,
          a.emi,
          a.start_date,
          a.lender,
          a.balance_date,
          a.first_due_date,
        ].every((v) => v === null),
      'Loan terms only belong to loan accounts',
    );
  if (updating) {
    const old = data.accounts.find((v) => v.id === a.id);
    assert(
      !!old?.card === !!a.card,
      'Create a separate credit card instead of changing the account type',
    );
    const referenced =
      data.accounts.some((v) => v.proceeds_account_id === a.id || v.sent_account_id === a.id) ||
      data.transactions.some((t) => t.account_id === a.id || t.to_account_id === a.id) ||
      data.loan_collections.some((c) => c.account_id === a.id) ||
      data.cash_losses.some((l) => l.account_id === a.id) ||
      data.goals.some((g) => g.account_id === a.id);
    if (referenced)
      assert(
        old?.currency === a.currency && old?.type === a.type,
        'Type and currency cannot change after this account is used',
      );
    const payments = data.loan_payments.filter((p) => p.loan_id === a.id);
    const collected = data.loan_collections.some((c) => c.loan_id === a.id);
    if (collected) assert(a.on_behalf_of, 'Remove the collections before unlinking this person');
    if (payments.length || collected) {
      assert(
        old &&
          (
            ['principal', 'financed_fee', 'opening_paid', 'balance_date', 'start_date'] as const
          ).every((k) => old[k] === a[k]),
        'Remove recorded payments and collections before changing the original loan or opening balance',
      );
      if (payments.some((p) => p.kind === 'emi' && p.allocation === 'auto'))
        assert(
          old.rate_bps === a.rate_bps && old.rate_estimated === a.rate_estimated,
          'Remove automatically split EMIs before changing the rate',
        );
    }
  }
}
export function validateTransaction(t: Transaction, data: Dataset, importing = false) {
  const a = findAccount(data, t.account_id);
  assert(t.type !== 'cash_loss', 'Use the cash loss record to manage missing cash');
  assert(!t.for_loan_id && !t.type.startsWith('emi_'), 'Use the lender loan to record collections');
  if (t.personal_loan_id) {
    assert(
      t.type.startsWith('loan_') &&
        ['bank', 'savings', 'cash'].includes(a.type) &&
        !t.category_id &&
        !t.to_account_id,
      'Invalid loan posting',
    );
    return;
  }
  assert(!t.type.startsWith('loan_'), 'Loan entries must come from a recorded loan');
  assert(a.type !== 'loan', 'Record loan repayments from the loan detail page');
  assert(
    !a.card || t.type === 'expense' || t.type === 'refund',
    'Use a credit card for expenses and refunds only',
  );
  assert(t.type !== 'refund' || a.card, 'Refunds require a credit card');
  if (a.card) assert(t.date >= a.card.opening_date, 'Transaction precedes the card opening date');
  if (!importing) assert(!a.archived, 'Choose an active account');
  if (t.type === 'transfer') {
    assert(
      t.to_account_id && t.to_account_id !== t.account_id && !t.category_id,
      'Transfers need two different accounts and no category',
    );
    const b = findAccount(data, t.to_account_id);
    assert(
      b.type !== 'loan' && b.currency === a.currency,
      'Transfer accounts must have the same currency and cannot be loans',
    );
    if (b.card) {
      assert(cardPaymentSource(a), 'Pay a credit card from a bank, savings or cash account');
      assert(t.date >= b.card.opening_date, 'Payment precedes the card opening date');
    }
    if (!importing) assert(!b.archived, 'Destination account is archived');
  } else {
    assert(!t.to_account_id, 'Only transfers have a destination account');
    const cat = data.categories.find((c) => c.id === t.category_id);
    assert(
      cat && cat.type === (t.type === 'refund' ? 'expense' : t.type),
      'Choose a matching category',
    );
    if (!importing) assert(!cat.archived, 'Choose an active category');
  }
}
// Validate writes separately so old future-dated rows remain readable and correctable.
export function validateExpenseDate(t: Pick<Transaction, 'type' | 'date'>, today: string) {
  assert(t.type !== 'expense' || t.date <= today, EXPENSE_DATE_ERROR);
  assert(t.type !== 'refund' || t.date <= today, 'Refund date must be today or earlier');
}
export function validateCardDates(accounts: Account[], transactions: Transaction[], today: string) {
  const cards = new Set<string>();
  for (const account of accounts)
    if (account.card) {
      assert(account.card.opening_date <= today, 'Card opening date must be today or earlier');
      cards.add(account.id);
    }
  for (const t of transactions)
    if (t.to_account_id && cards.has(t.to_account_id))
      assert(t.date <= today, 'Card payment date must be today or earlier');
}
export function validatePrivateLoans(
  d: Pick<
    Dataset,
    'private_loans' | 'private_repayments' | 'private_corrections' | 'accounts' | 'currency'
  >,
) {
  const loans = new Map(d.private_loans.map((l) => [l.id, l]));
  for (const p of [...d.private_repayments, ...d.private_corrections])
    assert(loans.has(p.loan_id), 'Missing private loan');
  const account = (id: string) => {
    const a = d.accounts.find((a) => a.id === id);
    assert(
      a && ['bank', 'savings', 'cash'].includes(a.type) && a.currency === d.currency,
      'Private loan account or currency mismatch',
    );
  };
  for (const loan of d.private_loans) {
    assert(
      loan.currency === d.currency && (!loan.due_date || loan.due_date >= loan.date),
      'Private loan currency or due date mismatch',
    );
    assert(
      (loan.funding === 'payment') === !!loan.account_id,
      'Private opening balances must not move cash',
    );
    if (loan.account_id) account(loan.account_id);
    const payments = d.private_repayments.filter((p) => p.loan_id === loan.id),
      corrections = d.private_corrections.filter((c) => c.loan_id === loan.id),
      events = [
        ...payments.map((p) => ({ kind: 'payment' as const, row: p })),
        ...corrections.map((c) => ({ kind: 'correction' as const, row: c })),
      ].sort(
        (a, b) =>
          a.row.created_at.localeCompare(b.row.created_at) || a.row.id.localeCompare(b.row.id),
      );
    let stamp = loan.created_at,
      remaining = loan.amount,
      reversed = false;
    const active: typeof payments = [],
      undone = new Set<string>();
    for (const event of events) {
      assert(!reversed && event.row.created_at > stamp, 'Invalid private loan event chronology');
      stamp = event.row.created_at;
      if (event.kind === 'payment') {
        const p = event.row;
        account(p.account_id);
        assert(
          p.amount <= remaining && p.date >= (active.at(-1)?.date ?? loan.date),
          'Private repayment exceeds the balance or precedes the latest payment',
        );
        active.push(p);
        remaining -= p.amount;
      } else {
        const correction = event.row,
          latest = active.at(-1);
        assert(
          correction.repayment_id === (latest?.id ?? null),
          'Correct the latest private repayment first',
        );
        if (latest) {
          active.pop();
          undone.add(latest.id);
          remaining += latest.amount;
        } else reversed = true;
      }
    }
    assert(
      (loan.status === 'reversed') === reversed &&
        payments.every((p) => p.reversed === undone.has(p.id)),
      'Private loan summary does not match its immutable history',
    );
  }
}
export function validateCollections(d: Dataset) {
  const accounts = new Map(d.accounts.map((a) => [a.id, a]));
  const ids = new Set(d.transactions.map((t) => t.id));
  for (const loss of d.cash_losses) {
    assert(accounts.get(loss.account_id)?.type === 'cash', 'Select a cash wallet for lost cash');
    assert(!ids.has(loss.id), 'Duplicate loss or transaction ID');
    ids.add(loss.id);
  }
  for (const loan of d.accounts) {
    if (!loan.proceeds_account_id) continue;
    for (const id of ['in_' + loan.id, 'out_' + loan.id]) {
      assert(!ids.has(id) && id.length <= 64, 'Invalid or duplicate loan transfer ID');
      ids.add(id);
    }
  }
  const totals = new Map<string, number>();
  for (const c of [...d.loan_collections].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.created_at.localeCompare(b.created_at) ||
      a.kind.localeCompare(b.kind),
  )) {
    const loan = accounts.get(c.loan_id),
      account = accounts.get(c.account_id);
    assert(loan?.type === 'loan' && loan.on_behalf_of, 'Choose a loan taken for someone else');
    assert(
      account && !account.card && account.type !== 'loan' && account.currency === loan.currency,
      'Choose a cash account in the loan currency',
    );
    assert(!ids.has(c.id), 'Duplicate collection or transaction ID');
    ids.add(c.id);
    assert(
      !d.plan_links.some((l) => l.plan_id === c.loan_id),
      'Use the shared agreement to record repayments',
    );
    assert(
      c.date >= (loan.sent_date ?? loanTrackingStart(loan)),
      'Collections cannot precede the tracking date',
    );
    const net = (totals.get(c.loan_id) ?? 0) + (c.kind === 'received' ? c.amount : -c.amount);
    assert(net >= 0, 'Returns cannot exceed collections. Correct any later returns first.');
    totals.set(c.loan_id, net);
  }
}
export function validateDataset(d: Dataset) {
  for (const table of tables)
    assert(
      new Set(d[table].map((r) => r.id)).size === d[table].length,
      `Duplicate IDs in ${table}`,
    );
  assert(d.accounts.length <= 2000, 'A workspace can have up to 2,000 accounts');
  assert(d.cash_losses.length <= 20000, 'A workspace can have up to 20,000 cash loss entries');
  assert(d.card_limits.length <= 2000, 'A workspace can have up to 2,000 shared limits');
  const names = d.card_limits.map((l) => l.name.toLowerCase());
  assert(new Set(names).size === names.length, 'Choose a different shared limit name');
  for (const limit of d.card_limits)
    assert(
      !/\d{13,19}/.test(limit.name.replace(/[ -]/g, '')),
      'Use a nickname for the shared limit',
    );
  validatePrivateLoans(d);
  validateCollections(d);
  const catKeys = d.categories.map((c) => `${c.type}:${c.name.toLowerCase()}`);
  assert(new Set(catKeys).size === catKeys.length, 'Duplicate category names');
  d.accounts.forEach((a) => validateAccount(a, d));
  d.transactions.forEach((t) => validateTransaction(t, d, true));
  const usedTransactions = new Set<string>();
  for (const loan of d.accounts.filter((a) => a.type === 'loan')) {
    let remaining = openingPrincipal(loan);
    for (const p of d.loan_payments
      .filter((p) => p.loan_id === loan.id)
      .sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at))) {
      const t = d.transactions.find((t) => t.id === p.transaction_id);
      assert(
        t && t.type === 'expense' && t.amount === p.amount && t.date === p.date,
        'Loan payment must match its expense transaction',
      );
      const source = findAccount(d, t.account_id);
      assert(!source.card, 'Credit cards cannot fund loan payments');
      assert(source.currency === loan.currency, 'Loan payment currency mismatch');
      assert(
        !usedTransactions.has(p.transaction_id),
        'A transaction cannot be linked to multiple payments',
      );
      usedTransactions.add(p.transaction_id);
      assert(
        p.date >= loanTrackingStart(loan) &&
          remaining > 0 &&
          p.principal <= remaining &&
          p.principal + p.interest === p.amount,
        'Invalid loan payment allocation',
      );
      if (p.kind === 'prepayment')
        assert(p.interest === 0 && p.allocation === 'auto', 'Prepayments must be principal only');
      else if (p.allocation === 'auto')
        assert(
          loan.rate_bps !== null &&
            p.principal > 0 &&
            p.interest === monthlyInterest(remaining, loan.rate_bps),
          'Invalid loan interest allocation',
        );
      remaining -= p.principal;
    }
  }
  for (const p of d.loan_payments)
    assert(
      d.accounts.some((a) => a.id === p.loan_id && a.type === 'loan'),
      'Missing loan',
    );
  for (const e of [...d.investment_entries, ...d.valuations])
    assert(
      d.holdings.some((h) => h.id === e.holding_id),
      'Missing holding',
    );
  for (const g of d.goals)
    if (g.account_id) {
      const a = findAccount(d, g.account_id);
      assert(
        a.type === 'savings' && a.currency === d.currency,
        'Goals link to savings accounts in your workspace currency',
      );
    }
  for (const c of d.contributions) {
    const g = d.goals.find((g) => g.id === c.goal_id);
    assert(g && !g.account_id, 'Contributions require a manual goal');
  }
  const budgetKeys = d.budgets.map((b) => `${b.category_id}:${b.month}`);
  assert(new Set(budgetKeys).size === budgetKeys.length, 'Duplicate category budgets for a month');
  for (const b of d.budgets)
    assert(
      d.categories.some((c) => c.id === b.category_id && c.type === 'expense'),
      'Budget requires an expense category',
    );
  // Bounding the sum of absolute monetary fields keeps every report's additions
  // exact in JavaScript, even when many individually valid records are imported.
  let magnitude = 0n;
  const moneyKeys = new Set([
    'opening_balance',
    'principal',
    'emi',
    'amount',
    'interest',
    'value',
    'target_amount',
  ]);
  for (const table of tables)
    for (const row of d[table])
      for (const [key, value] of Object.entries(row))
        if (moneyKeys.has(key) && typeof value === 'number') magnitude += BigInt(Math.abs(value));
  assert(
    magnitude <= BigInt(Number.MAX_SAFE_INTEGER),
    'Combined monetary values exceed the safe integer range',
  );
  for (const a of d.accounts) {
    const balance = accountBalance(a, d.transactions);
    if (a.card && a.archived)
      assert(
        balance === 0,
        'Settle the credit card balance before archiving it or restore the card to edit its history',
      );
  }
}
export function loanDetails(data: Dataset, id: string, asOf = '9999-12-31') {
  const loan = findAccount(data, id);
  assert(loan.type === 'loan', 'Not a loan');
  const payments = data.loan_payments
    .filter((p) => p.loan_id === id && p.date <= asOf)
    .sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at));
  const start = loanTrackingStart(loan);
  const schedule = amortization(
    openingPrincipal(loan),
    loan.rate_bps,
    loan.tenure_months,
    loan.emi,
    start,
    payments,
    loan.first_due_date,
  );
  const outstanding = openingPrincipal(loan) - payments.reduce((s, p) => s + p.principal, 0);
  const forecast = schedule.filter((s) => !s.actual);
  const collections = collectionsForPlans(data)
    .filter((c) => c.loan_id === id && c.date <= asOf)
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
  const agreement = data.plan_links.find((p) => p.plan_id === id && p.date <= asOf) ?? null;
  const due = nextLoanDue(start, loan.first_due_date, payments, loan.emi);
  const nextAmount =
    outstanding && loan.emi !== null
      ? Math.min(forecast[0]?.amount ?? loan.emi, loan.emi - due.partial)
      : null;
  return {
    loan,
    collections,
    agreement,
    coverage: loan.on_behalf_of
      ? collectionSummary(
          loan,
          payments,
          collections,
          nextAmount,
          agreement?.status === 'accepted' ? agreement.amount : undefined,
        )
      : null,
    payments,
    schedule,
    outstanding,
    interest_paid: payments.reduce((s, p) => s + p.interest, 0),
    remaining_months: outstanding ? forecast.length || null : 0,
    next_due:
      outstanding && (loan.first_due_date || loan.emi) ? (forecast[0]?.date ?? due.date) : null,
    progress: ((loan.principal! - outstanding) / loan.principal!) * 100,
  };
}
export function holdingDetails(data: Dataset, id: string, asOf = '9999-12-31') {
  const holding = data.holdings.find((h) => h.id === id);
  assert(holding, 'Holding not found');
  const entries = data.investment_entries
    .filter((e) => e.holding_id === id && e.date <= asOf)
    .sort((a, b) => a.date.localeCompare(b.date));
  const valuations = data.valuations
    .filter((v) => v.holding_id === id && v.date <= asOf)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.created_at.localeCompare(b.created_at) ||
        a.id.localeCompare(b.id),
    );
  const latest = valuations.at(-1),
    summary = investmentSummary(entries, latest?.value ?? 0);
  const valuationDate = latest?.date;
  const datedFlows = entries
    .filter((e) => valuationDate && e.date <= valuationDate)
    .map((e) => ({ date: e.date, amount: e.kind === 'buy' ? -e.amount : e.amount }));
  return {
    holding,
    entries,
    valuations,
    ...summary,
    valued: !!latest,
    last_updated: valuationDate ?? null,
    xirr: latest ? xirr([...datedFlows, { date: latest.date, amount: latest.value }]) : null,
    stale: !!latest && entries.some((e) => e.date > latest.date),
  };
}
// Public activity includes derived cash and loan movements. Keep one canonical
// record per event in the database and in portable backups.
export function activityLedger(data: Dataset): Dataset {
  const ledger = loanLedger(data);
  if (!data.cash_losses.length) return ledger;
  const losses = data.cash_losses.map(
    (loss): Transaction => ({
      ...loss,
      type: 'cash_loss',
      category_id: null,
      to_account_id: null,
      tags: [],
    }),
  );
  return { ...ledger, transactions: [...ledger.transactions, ...losses] };
}
export function overview(data: Dataset, month: string, today: string) {
  data = activityLedger(data);
  const currency = data.currency;
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0))
    .toISOString()
    .slice(0, 10);
  const asOf = end < today ? end : today;
  // An opening balance starts on account creation, or the first recorded date
  // when a user adds backdated history to a newly created account.
  const starts = new Map(
    data.accounts.map((a) => [a.id, a.card?.opening_date ?? a.created_at.slice(0, 10)]),
  );
  for (const t of data.transactions)
    for (const id of [t.account_id, t.to_account_id])
      if (id && t.date < (starts.get(id) ?? t.date)) starts.set(id, t.date);
  const tx = data.transactions.filter((t) => t.date <= asOf),
    baseIds = new Set(data.accounts.filter((a) => a.currency === currency).map((a) => a.id));
  const baseTx = tx.filter((t) => baseIds.has(t.account_id));
  const accounts = data.accounts.map((a) => ({
    ...a,
    balance: a.flexible_cash ? null : accountBalance(a, tx),
  }));
  const loans = data.accounts
    .filter((a) => a.type === 'loan')
    .map((a) => loanDetails(data, a.id, asOf));
  const holdings = data.holdings.map((h) => holdingDetails(data, h.id, asOf));
  const totalInvested = holdings.reduce((s, h) => s + h.invested, 0),
    investmentValue = holdings.reduce((s, h) => s + h.current, 0);
  const loanOutstanding = loans
    .filter((l) => l.loan.currency === currency && loanTrackingStart(l.loan) <= asOf)
    .reduce((s, l) => s + l.outstanding, 0);
  const personal = personalLoanTotals(baseTx, asOf, data.private_loans, data.plan_links);
  const coverage = collectionBalances(data, asOf);
  // Split by account before adding balances so an overdrawn account or
  // a card in credit stays visible. Use the same cutoff as net-worth history.
  const balances = {
    cash: 0,
    bank: 0,
    savings: 0,
    investment_cash: 0,
    card_credit: 0,
    negative_accounts: 0,
  };
  let cardOutstanding = 0;
  for (const a of accounts) {
    if (
      a.balance === null ||
      a.type === 'loan' ||
      a.currency !== currency ||
      starts.get(a.id)! > asOf
    )
      continue;
    if (a.type === 'credit_card') {
      if (a.balance < 0) cardOutstanding -= a.balance;
      else balances.card_credit += a.balance;
    } else if (a.balance < 0) balances.negative_accounts -= a.balance;
    else if (a.type === 'investment') balances.investment_cash += a.balance;
    else balances[a.type] += a.balance;
  }
  const money = balances.cash + balances.bank + balances.savings;
  const totalLoans = loanOutstanding + personal.borrowed;
  const assets =
    money +
    balances.investment_cash +
    investmentValue +
    personal.lent +
    balances.card_credit +
    coverage.owed;
  const debt = totalLoans + cardOutstanding + balances.negative_accounts + coverage.credit;
  const monthlyTx = baseTx.filter((t) => t.date.startsWith(month));
  const income = monthlyTx.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0),
    expense = monthlyTx.reduce((s, t) => s + netExpense(t), 0);
  const categories = data.categories.map((c) => ({
    ...c,
    total: monthlyTx
      .filter((t) => t.category_id === c.id)
      .reduce((s, t) => s + (c.type === 'income' ? t.amount : netExpense(t)), 0),
  }));
  const history = Array.from({ length: 12 }, (_, i) => {
    const date = new Date(
        Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 - (11 - i), 1),
      ),
      key = date.toISOString().slice(0, 7);
    const until = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))
      .toISOString()
      .slice(0, 10);
    const cutoff = until < today ? until : today,
      period = baseTx.filter((t) => t.date.startsWith(key) && t.date <= cutoff);
    const historicalCoverage = collectionBalances(data, cutoff);
    const currentHoldings = data.holdings.map((h) => holdingDetails(data, h.id, cutoff));
    const invested = currentHoldings.reduce((s, h) => s + h.invested, 0),
      value = currentHoldings.reduce((s, h) => s + h.current, 0);
    const relevant = data.accounts.filter(
      (a) =>
        a.currency === currency &&
        a.type !== 'loan' &&
        !a.flexible_cash &&
        starts.get(a.id)! <= cutoff,
    );
    const debt = data.accounts
      .filter((a) => a.currency === currency && a.type === 'loan' && loanTrackingStart(a) <= cutoff)
      .reduce(
        (s, a) =>
          s +
          openingPrincipal(a) -
          data.loan_payments
            .filter((p) => p.loan_id === a.id && p.date <= cutoff)
            .reduce((p, e) => p + e.principal, 0),
        0,
      );
    return {
      month: key,
      income: period.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0),
      expense: period.reduce((s, t) => s + netExpense(t), 0),
      net_worth:
        relevant.reduce(
          (s, a) =>
            s +
            accountBalance(
              a,
              tx.filter((t) => t.date <= cutoff),
            ),
          0,
        ) +
        value -
        debt +
        historicalCoverage.owed -
        historicalCoverage.credit +
        personalLoanTotals(baseTx, cutoff, data.private_loans, data.plan_links).lent -
        personalLoanTotals(baseTx, cutoff, data.private_loans, data.plan_links).borrowed,
      invested,
      value,
    };
  });
  const goals = data.goals.map((g) => {
    const saved = g.account_id
      ? (accounts.find((a) => a.id === g.account_id)?.balance ?? 0)
      : data.contributions
          .filter((c) => c.goal_id === g.id && c.date <= asOf)
          .reduce((s, c) => s + c.amount, 0);
    return { ...g, ...goalProgress(g.target_amount, saved, g.target_date, asOf) };
  });
  const budgets = data.budgets
    .filter((b) => b.month === month)
    .map((b) => ({
      ...b,
      ...budgetProgress(categories.find((c) => c.id === b.category_id)?.total ?? 0, b.amount),
    }));
  return {
    month,
    as_of: asOf,
    currency,
    net_worth: assets - debt,
    breakdown: { ...balances, money, total_loans: totalLoans, assets, debt },
    personal_lent: personal.lent,
    personal_borrowed: personal.borrowed,
    lender_receivable: coverage.owed,
    lender_advance_credit: coverage.credit,
    income,
    expense,
    savings_rate: income > 0 ? ((income - expense) / income) * 100 : 0,
    loan_outstanding: loanOutstanding,
    card_outstanding: cardOutstanding,
    investment_profit: investmentValue - totalInvested,
    investment_return:
      totalInvested > 0 ? ((investmentValue - totalInvested) / totalInvested) * 100 : null,
    total_invested: totalInvested,
    investment_value: investmentValue,
    accounts,
    loans,
    holdings,
    categories,
    history,
    goals,
    budgets,
    recent: [...monthlyTx]
      .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))
      .slice(0, 6),
  };
}
