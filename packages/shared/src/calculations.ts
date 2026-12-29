import type {
  Account,
  Dataset,
  Transaction,
  TransactionWithBalances,
  Entry,
  Payment,
  PrivateLoanRecord,
} from './schemas';
import { MAX_MONEY } from './schemas';

/** Parse decimal currency text exactly; never multiply floating-point currency. */
export function toMinor(value: string): number {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error('Enter a number with at most two decimal places');
  const result =
    (BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'))) * (match[1] ? -1n : 1n);
  if (result > BigInt(MAX_MONEY) || result < -BigInt(MAX_MONEY))
    throw new Error('Amount is too large');
  return Number(result);
}
export function decimalMoney(value: number): string {
  if (!Number.isSafeInteger(value)) throw new Error('Money must be integer minor units');
  const n = BigInt(value),
    abs = n < 0n ? -n : n;
  return `${n < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}
export function formatMoney(value: number, currency = 'INR'): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(value / 100);
}
export function accountBalance(
  account: Pick<Account, 'id' | 'opening_balance'>,
  transactions: Pick<Transaction, 'account_id' | 'to_account_id' | 'type' | 'amount'>[],
): number {
  let n = BigInt(account.opening_balance);
  for (const t of transactions) {
    if (t.account_id === account.id) n += BigInt(t.amount) * (isIncoming(t.type) ? 1n : -1n);
    if (t.type === 'transfer' && t.to_account_id === account.id) n += BigInt(t.amount);
  }
  return safeBalance(n);
}
function safeBalance(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER))
    throw new Error('Balance exceeds safe range');
  return Number(value);
}

/** Derive the complete ledger before applying any display filters or pagination. */
export function transactionBalanceHistory(
  accounts: readonly (Pick<Account, 'id' | 'opening_balance'> & { flexible_cash?: boolean })[],
  transactions: readonly Transaction[],
  asOf = '9999-12-31',
): TransactionWithBalances[] {
  const flexible = new Set(accounts.filter((a) => a.flexible_cash).map((a) => a.id));
  const balances = new Map(
    accounts.map((account) => [account.id, BigInt(account.opening_balance)]),
  );
  // Cache parsed timestamps once; IDs provide a portable tie-break for identical timestamps.
  const ordered = transactions
    .map((transaction) => ({ transaction, created: Date.parse(transaction.created_at) }))
    .sort(
      (a, b) =>
        a.transaction.date.localeCompare(b.transaction.date) ||
        a.created - b.created ||
        a.transaction.id.localeCompare(b.transaction.id),
    );
  return ordered.map(({ transaction: t }) => {
    if (t.date > asOf)
      return {
        ...t,
        balance_before: null,
        balance_after: null,
        to_balance_before: null,
        to_balance_after: null,
      };
    const before = balances.get(t.account_id);
    if (before === undefined) throw new Error('Transaction account is missing');
    const delta = BigInt(t.amount),
      after = before + (isIncoming(t.type) ? delta : -delta);
    balances.set(t.account_id, after);
    let toBefore: bigint | null = null,
      toAfter: bigint | null = null;
    if (t.type === 'transfer') {
      if (!t.to_account_id || t.to_account_id === t.account_id)
        throw new Error('Transfer needs a different destination account');
      const destination = balances.get(t.to_account_id);
      if (destination === undefined) throw new Error('Destination account is missing');
      toBefore = destination;
      toAfter = toBefore + delta;
      balances.set(t.to_account_id, toAfter);
    }
    return {
      ...t,
      balance_before: flexible.has(t.account_id) ? null : safeBalance(before),
      balance_after: flexible.has(t.account_id) ? null : safeBalance(after),
      to_balance_before:
        toBefore === null || flexible.has(t.to_account_id!) ? null : safeBalance(toBefore),
      to_balance_after:
        toAfter === null || flexible.has(t.to_account_id!) ? null : safeBalance(toAfter),
    };
  });
}
export function isIncoming(type: Transaction['type']) {
  return (
    type === 'refund' ||
    type === 'income' ||
    type === 'emi_collection' ||
    type === 'emi_proceeds' ||
    type === 'loan_borrowed' ||
    type === 'loan_repayment_in'
  );
}
export const transactionLabels: Record<Transaction['type'], string> = {
  income: 'Income',
  expense: 'Expense',
  transfer: 'Transfer',
  refund: 'Card refund',
  loan_lent: 'Money lent',
  loan_borrowed: 'Money borrowed',
  loan_repayment_in: 'Repayment received',
  loan_repayment_out: 'Repayment sent',
  emi_collection: 'EMI collected',
  emi_return: 'Advance returned',
  cash_loss: 'Lost cash',
  emi_payment: 'Paid for someone else',
  emi_proceeds: 'Loan proceeds',
  emi_forwarded: 'Forwarded loan',
};
export function personalLoanTotals(
  transactions: readonly Transaction[],
  asOf = '9999-12-31',
  privateLoans: readonly PrivateLoanRecord[] = [],
  links: Dataset['plan_links'] = [],
) {
  let lent = 0n,
    borrowed = 0n;
  const linked = new Set(links.filter((l) => l.plan_id).map((l) => l.id));
  for (const link of links) {
    if (!link.plan_id && link.status === 'accepted' && link.date <= asOf)
      borrowed += BigInt(link.amount - link.cash_received);
  }
  for (const t of transactions) {
    if (t.date > asOf || (t.personal_loan_id && linked.has(t.personal_loan_id))) continue;
    if (t.type === 'loan_lent') lent += BigInt(t.amount);
    if (t.type === 'loan_repayment_in') lent -= BigInt(t.amount);
    if (t.type === 'loan_borrowed') borrowed += BigInt(t.amount);
    if (t.type === 'loan_repayment_out') borrowed -= BigInt(t.amount);
  }
  for (const loan of privateLoans) {
    if (loan.funding !== 'opening' || loan.status !== 'accepted' || loan.date > asOf) continue;
    if (loan.direction === 'lend') lent += BigInt(loan.amount);
    else borrowed += BigInt(loan.amount);
  }
  return { lent: safeBalance(lent), borrowed: safeBalance(borrowed) };
}
function roundDiv(n: bigint, d: bigint): bigint {
  return (n + d / 2n) / d;
}
export function monthlyInterest(principal: number, rateBps: number): number {
  return Number(roundDiv(BigInt(principal) * BigInt(rateBps), 120000n));
}
export function calculateEmi(principal: number, rateBps: number, months: number): number {
  if (!Number.isInteger(months) || months < 1 || months > 600) throw new Error('Invalid tenure');
  if (!rateBps) return Number((BigInt(principal) + BigInt(months) - 1n) / BigInt(months));
  const r = BigInt(rateBps),
    d = 120000n,
    p = (d + r) ** BigInt(months),
    q = d ** BigInt(months);
  return Number((BigInt(principal) * r * p + d * (p - q) - 1n) / (d * (p - q)));
}
/** Match the stated fixed EMI to the closest nominal rate in whole basis points.
 * This assumes equal monthly instalments on the original financed principal. */
export function estimateLoanRate(principal: number, months: number, emi: number): number | null {
  if (principal <= 0 || emi <= 0 || !Number.isInteger(months) || months < 1 || months > 600)
    return null;
  const payment = (bps: number) => calculateEmi(principal, bps, months);
  if (emi < payment(0) || emi > payment(10000)) return null;
  let low = 0,
    high = 10000;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (payment(mid) < emi) low = mid + 1;
    else high = mid;
  }
  return low > 0 && emi - payment(low - 1) <= payment(low) - emi ? low - 1 : low;
}

export function loanTrackingStart(loan: Pick<Account, 'balance_date' | 'start_date'>) {
  return loan.balance_date ?? loan.start_date!;
}

export function openingPrincipal(loan: Pick<Account, 'principal' | 'opening_paid'>) {
  return loan.principal! - loan.opening_paid;
}
export function addMonths(date: string, months: number): string {
  const d = new Date(`${date}T00:00:00Z`),
    day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}
export type ScheduleRow = {
  date: string;
  amount: number;
  principal: number;
  interest: number;
  balance: number;
  actual: boolean;
  kind: 'emi' | 'prepayment';
};
// Anchor every date to the original day, including after short months.
export function nextLoanDue(
  start: string,
  firstDue: string | null,
  payments: Pick<Payment, 'date' | 'kind' | 'amount'>[],
  emi: number | null,
) {
  const anchor = firstDue ?? start;
  let offset = firstDue ? 0 : 1;
  let partial = 0;
  const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
  for (const payment of payments) {
    // Keep the lender's day of month after a late payment. An early
    // prepayment never consumes an EMI, and split payments count together.
    const elapsed = monthIndex(payment.date) - monthIndex(anchor);
    if (elapsed > offset) offset = elapsed;
    if (payment.kind === 'emi') {
      partial += payment.amount;
      if (emi === null || partial >= emi) {
        offset++;
        partial = 0;
      }
    }
    if (addMonths(anchor, offset) < payment.date) offset++;
  }
  return { anchor, offset, partial, date: addMonths(anchor, offset) };
}
export function amortization(
  principal: number,
  rateBps: number | null,
  months: number | null,
  emi: number | null,
  start: string,
  payments: Pick<Payment, 'date' | 'principal' | 'interest' | 'amount' | 'kind'>[] = [],
  firstDue: string | null = null,
): ScheduleRow[] {
  if (months !== null && (!Number.isInteger(months) || months < 1 || months > 600))
    throw new Error('Invalid loan tenure');
  let balance = principal;
  const rows: ScheduleRow[] = [];
  for (const p of [...payments].sort((a, b) => a.date.localeCompare(b.date))) {
    if (p.principal > balance) throw new Error('Payment exceeds outstanding principal');
    balance -= p.principal;
    rows.push({ ...p, balance, actual: true });
  }
  if (rateBps === null || emi === null || !balance) return rows;
  if (emi <= monthlyInterest(balance, rateBps)) throw new Error('EMI must exceed monthly interest');
  const { anchor, offset } = nextLoanDue(start, firstDue, rows, emi);
  for (let n = 0; balance > 0 && n < 1200; n++) {
    const interest = monthlyInterest(balance, rateBps),
      amount = Math.min(emi, balance + interest),
      paid = amount - interest;
    balance -= paid;
    rows.push({
      date: addMonths(anchor, offset + n),
      amount,
      principal: paid,
      interest,
      balance,
      actual: false,
      kind: 'emi',
    });
  }
  if (balance) throw new Error('This EMI cannot repay the loan within 100 years');
  return rows;
}
export function investmentSummary(entries: Pick<Entry, 'kind' | 'amount'>[], current: number) {
  const invested = entries.reduce((n, e) => n + (e.kind === 'buy' ? e.amount : -e.amount), 0);
  const profit = current - invested;
  return { invested, current, profit, return_pct: invested > 0 ? (profit / invested) * 100 : null };
}
export type CashFlow = { date: string; amount: number };
/** Annual XIRR. Money stays integer; only the dimensionless numerical solver uses floats.
 * Returns null for no sign change/no bracket. Multiple IRRs can exist for nonconventional flows.
 */
export function xirr(flows: CashFlow[]): number | null {
  if (flows.length < 2 || !flows.some((f) => f.amount > 0) || !flows.some((f) => f.amount < 0))
    return null;
  const sorted = [...flows].sort((a, b) => a.date.localeCompare(b.date));
  const t0 = Date.parse(sorted[0].date),
    times = sorted.map((f) => (Date.parse(f.date) - t0) / 86400000 / 365);
  if (times.at(-1) === 0) return null;
  const scale = Math.max(...sorted.map((f) => Math.abs(f.amount)));
  const values = sorted.map((f) => f.amount / scale);
  const fn = (r: number) => values.reduce((sum, v, i) => sum + v / Math.pow(1 + r, times[i]), 0);
  let r = 0.1;
  for (let n = 0; n < 80; n++) {
    const f = fn(r),
      derivative = values.reduce(
        (sum, v, i) => sum - (times[i] * v) / Math.pow(1 + r, times[i] + 1),
        0,
      );
    if (Math.abs(f) < 1e-10) return r;
    const next = r - f / derivative;
    if (
      !Number.isFinite(next) ||
      next <= -0.999999 ||
      next > 1e8 ||
      !Number.isFinite(derivative) ||
      Math.abs(derivative) < 1e-14
    )
      break;
    r = next;
  }
  const probes = [
    -0.999999, -0.99, -0.9, -0.5, 0, 0.1, 0.5, 1, 2, 5, 10, 100, 1000, 10000, 1e6, 1e8,
  ];
  for (let i = 1; i < probes.length; i++) {
    let lo = probes[i - 1],
      hi = probes[i],
      flo = fn(lo),
      fhi = fn(hi);
    if (!Number.isFinite(flo) || !Number.isFinite(fhi) || flo * fhi > 0) continue;
    for (let n = 0; n < 250; n++) {
      const mid = (lo + hi) / 2,
        f = fn(mid);
      if (Math.abs(f) < 1e-10 || hi - lo < 1e-10) return mid;
      if (f * flo <= 0) {
        hi = mid;
        fhi = f;
      } else {
        lo = mid;
        flo = f;
      }
    }
    return (lo + hi) / 2;
  }
  return null;
}
export function budgetProgress(spent: number, budget: number) {
  return {
    spent,
    budget,
    remaining: budget - spent,
    percent: budget > 0 ? (spent / budget) * 100 : 0,
    over: spent > budget,
  };
}
export function goalProgress(target: number, saved: number, targetDate: string, today: string) {
  const remaining = Math.max(0, target - saved);
  const months = Math.max(
    1,
    Math.ceil((Date.parse(targetDate) - Date.parse(today)) / 86400000 / 30.4375),
  );
  return {
    saved,
    remaining,
    percent: target > 0 ? Math.min(100, Math.max(0, (saved / target) * 100)) : 0,
    monthly_required: Math.ceil(remaining / months),
    overdue: targetDate < today && remaining > 0,
  };
}
export function localDate(date = new Date(), timeZone?: string): string {
  if (timeZone) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const value = (type: string) => parts.find((part) => part.type === type)!.value;
    return `${value('year')}-${value('month')}-${value('day')}`;
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function escapeCsv(v: string | number): string {
  let s = String(v);
  // Prevent formula execution when opened in spreadsheet software.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
}
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (!quoted && cell.length) {
        throw new Error('Invalid CSV quote');
      } else quoted = !quoted;
    } else if (c === ',' && !quoted) {
      row.push(cell);
      cell = '';
    } else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (quoted) throw new Error('Unclosed CSV quote');
  row.push(cell);
  if (row.some(Boolean)) rows.push(row);
  return rows;
}
