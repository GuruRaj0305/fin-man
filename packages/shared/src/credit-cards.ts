import type { Account, Dataset, Transaction } from './schemas';
import { addMonths } from './calculations';

export function cardPaymentSource(account: Pick<Account, 'type'>) {
  return ['bank', 'savings', 'cash'].includes(account.type);
}

export function netExpense(t: Pick<Transaction, 'type' | 'amount'>) {
  return t.type === 'expense' ? t.amount : t.type === 'refund' ? -t.amount : 0;
}

// Always anchor to the requested day so February never changes March's cycle.
function cycleDate(date: string, day: number, offset = 0) {
  const first = addMonths(date.slice(0, 7) + '-01', offset);
  const last = new Date(Date.parse(addMonths(first, 1)) - 86400000).getUTCDate();
  return first.slice(0, 8) + String(Math.min(day, last)).padStart(2, '0');
}

function usage(limit: number, used: number) {
  return {
    limit,
    used,
    available: Math.max(0, limit - used),
    utilization: (used / limit) * 100,
    overLimit: Math.max(0, used - limit),
  };
}

type Posting = Pick<Transaction, 'account_id' | 'to_account_id' | 'type' | 'amount' | 'date'>;
export function cardSummary(
  account: Pick<Account, 'id' | 'card' | 'opening_balance'>,
  transactions: readonly Posting[],
  asOf: string,
) {
  const card = account.card;
  if (!card) throw new Error('Missing credit card details');
  const { statement_day: closeDay, due_day: dueDay, opening_date: opening } = card;
  const close = cycleDate(asOf, closeDay, cycleDate(asOf, closeDay) > asOf ? -1 : 0);
  const nextClose = cycleDate(close, closeDay, 1);
  function dueDate(closed: string) {
    const due = cycleDate(closed, dueDay);
    return due > closed ? due : cycleDate(closed, dueDay, 1);
  }

  // Payments and merchant credits settle the oldest purchases first. The
  // unpaid part of any past statement is all charges through its close less
  // ALL credits to date. A carried balance must never be added a second time.
  const charges: { date: string; amount: number }[] = [];
  const credits: { date: string; amount: number }[] = [];
  if (opening <= asOf && account.opening_balance)
    charges.push({ date: opening, amount: -account.opening_balance });
  for (const t of transactions) {
    if (t.date > asOf) continue;
    if (t.account_id === account.id && t.type === 'expense') charges.push(t);
    if (t.to_account_id === account.id || (t.account_id === account.id && t.type === 'refund'))
      credits.push(t);
  }
  const total = (rows: typeof charges, date: string) =>
    rows.reduce((sum, row) => (row.date <= date ? sum + row.amount : sum), 0);
  const paid = total(credits, asOf);
  const balance = total(charges, asOf) - paid;
  const outstanding = Math.max(0, balance);
  const statements = [];
  for (let i = 0; i < 12; i++) {
    const date = cycleDate(close, closeDay, -i);
    if (date < opening) break;
    const purchases = total(charges, date);
    const previous = cycleDate(date, closeDay, -1);
    const firstDay = new Date(Date.parse(previous) + 86400000).toISOString().slice(0, 10);
    statements.push({
      date,
      from: firstDay < opening ? opening : firstDay,
      due: dueDate(date),
      amount: Math.max(0, purchases - total(credits, date)),
      remaining: Math.max(0, purchases - paid),
    });
  }
  const billed = statements[0]?.remaining ?? 0;
  const overdue = statements.find((s) => s.due < asOf)?.remaining ?? 0;
  // Month-end clamping can place the previous due date on the new close.
  // Display both obligations without rolling today's amount into next month.
  const upcoming = [];
  let accounted = overdue;
  for (const bill of [...statements].reverse()) {
    if (bill.due >= asOf && bill.remaining > accounted) {
      upcoming.push({ date: bill.due, amount: bill.remaining - accounted });
      accounted = bill.remaining;
    }
  }
  return {
    outstanding,
    credit: Math.max(0, -balance),
    ...usage(card.credit_limit, outstanding),
    billed,
    unbilled: outstanding - billed,
    overdue,
    due: statements[0]?.due ?? null,
    upcoming,
    nextClose,
    statements,
  };
}

type CardData = Pick<Dataset, 'accounts' | 'transactions' | 'card_limits'>;
export function cardPortfolio(data: CardData, asOf: string) {
  const cards = data.accounts.filter((a) => a.card);
  const activity = new Map(cards.map((a) => [a.id, [] as Transaction[]]));
  for (const t of data.transactions) {
    activity.get(t.to_account_id ?? t.account_id)?.push(t);
  }
  const groups = new Map(
    data.card_limits.map((limit) => [limit.id, { limit, members: [] as Account[], used: 0 }]),
  );
  const entries = cards.map((account) => {
    const summary = cardSummary(account, activity.get(account.id)!, asOf);
    const group = account.card?.limit_id ? groups.get(account.card.limit_id) : undefined;
    if (group) {
      group.members.push(account);
      // A positive credit stays on its own card. It cannot pay another card's bill.
      group.used += summary.outstanding;
    }
    return { account, summary, group };
  });
  const shared = [...groups.values()].map(({ limit, members, used }) => ({
    ...limit,
    members,
    active: members.some((a) => !a.archived),
    ...usage(limit.credit_limit, used),
  }));
  const lines = [
    ...shared.filter((group) => group.active),
    ...entries.filter((e) => !e.group && !e.account.archived).map((e) => e.summary),
  ];
  return {
    shared,
    totalLimit: lines.reduce((sum, line) => sum + line.limit, 0),
    totalAvailable: lines.reduce((sum, line) => sum + line.available, 0),
    cards: entries.map(({ account, summary, group }) => ({
      account,
      sharedLimit: group?.limit,
      summary: group ? { ...summary, ...usage(group.limit.credit_limit, group.used) } : summary,
    })),
  };
}
export function workspaceCards(data: CardData, asOf: string) {
  return cardPortfolio(data, asOf).cards;
}
