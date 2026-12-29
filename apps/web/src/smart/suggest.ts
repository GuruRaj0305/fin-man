import {
  CASH_SHORTCUT,
  cardPaymentSource,
  dateSchema,
  movementKeys,
  paymentReferenceSchema,
  type Account,
  type Dataset,
  type Transaction,
} from '@folio/shared';
import { accountEnding, type Payment, type Source } from './parse';
import type { Alert } from './companion';

type LoanCandidate = {
  loan: Account;
  outstanding: number;
  next_due: string | null;
  coverage: { next_amount: number | null } | null;
};

export const kinds = {
  expense: 'Expense',
  income: 'Income',
  transfer: 'Transfer',
  refund: 'Card refund',
  emi: 'EMI payment',
  collection: 'Loan collection',
  buy: 'Investment purchase',
};
export type Kind = keyof typeof kinds;
export type Draft = {
  notification?: Alert;
  reference?: string;
  amounts?: number[];
  checkKind?: boolean;
  id: string;
  source: Source;
  date: string;
  amount: number;
  note: string;
  kind: Kind;
  account: string;
  category: string;
  destination: string;
  related: string;
  merchant: string;
  mask: string;
  warning: string;
  recurring: boolean;
  interest?: number;
  units?: string;
};
export type Memory = {
  merchants: Record<string, { category: string; account: string }>;
  accounts: Record<string, string>;
};
export const emptyMemory = (): Memory => ({ merchants: {}, accounts: {} });
const hints: [RegExp, string][] = [
  [/\b(salary|payroll)\b/, 'cat_salary'],
  [/\b(interest)\b/, 'cat_interest'],
  [/\b(freelance)\b/, 'cat_freelance'],
  [
    /\b(swiggy|zomato|zepto|blinkit|grocery|groceries|food|lunch|dinner|breakfast|restaurant|cafe|coffee|tea|pizza|bigbasket)\b/,
    'cat_food',
  ],
  [/\b(uber|ola|rapido|petrol|diesel|fuel|taxi|metro|transport|bus|irctc)\b/, 'cat_transport'],
  [/\b(rent|rental)\b/, 'cat_rent'],
  [/\b(amazon|flipkart|myntra|shopping)\b/, 'cat_shopping'],
  [/\b(netflix|spotify|hotstar|cinema|movies?|entertainment)\b/, 'cat_entertainment'],
  [
    /\b(internet|water bill|electricity|airtel|jio|recharge|broadband|utilities)\b/,
    'cat_utilities',
  ],
  [/\b(pharmacy|doctor|hospital|medicine|health)\b/, 'cat_health'],
  [/\b(tuition|school|education|college)\b/, 'cat_education'],
];
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
function mentions(text: string, name?: string | null) {
  return !!name && !!norm(name) && (' ' + norm(text) + ' ').includes(' ' + norm(name) + ' ');
}
function only<T>(items: T[]) {
  return items.length === 1 ? items[0] : undefined;
}
function shortNote(text: string) {
  return text
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(
      /\b(?:upi\s*)?(?:transaction|txn|bank|ref(?:erence)?|utr|rrn|order)\s*(?:ref(?:erence)?|id|no|number)?[\s.:#-]+(?=[\w-]*\d)[\w-]{6,}\b/gi,
      ' ',
    )
    .replace(
      /\b(?:transaction details|payment details|pay again|split (?:bill|expense)|share (?:receipt|screenshot)|view details|powered by|payment completed|report (?:issue|a problem)|banking|status|transaction id|google pay|phonepe|paytm)\b/gi,
      ' ',
    )
    .replace(
      /\b(?:ref(?:erence)?|utr|rrn|txn|transaction)(?:\s*(?:id|no))?\.?\s*[:#-]?\s*[a-z0-9-]{5,}/gi,
      ' ',
    )
    .replace(/\S+@\S+/g, ' ')
    .replace(/(?:\d[ -]?){6,}/g, ' ')
    .replace(/\b(?:a\/c|account|card)\s*(?:ending(?: in)?)?\s*[x*]*\d{4}\b/gi, ' ')
    .replace(/\b(?:on|dated)\s+\d+[-/ .]\w+[-/ .]\d+\b/gi, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?/gi, ' ')
    .replace(/(?:₹|[$€£]|\b(?:inr|rs\.?|usd|eur|gbp))\s*[\d.,]+/gi, ' ')
    .replace(/\b\d{1,5}(?:,\d+)*(?:\.\d+)?\b/g, ' ')
    .replace(
      /\b(?:upi|pos|neft|imps|dr|cr|today|yesterday|via|debit(?:ed)?|credit(?:ed)?|paid|payment|successful|success|received|spent|sent|purchased|using|towards|to|from|at|for|on|by)\b/gi,
      ' ',
    )
    .replace(/[|/:*.,-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48)
    .trim();
}
export function savedEnding(a: Account) {
  return a.card?.last_four || a.account_last_four || '';
}
export function accountLabel(a: Account) {
  const last = savedEnding(a);
  return last ? a.name + ' · ••' + last : a.name;
}
function byEnding(accounts: Account[], digits: string, memory: Memory) {
  if (!digits) return;
  const candidates = accounts.filter((a) => a.type !== 'cash' && savedEnding(a).endsWith(digits));
  // Partial endings are suggestions only. Never learn or infer a two-digit rule.
  if (candidates.length || digits.length !== 4) return only(candidates);
  return only(
    accounts.filter(
      (a) =>
        a.type !== 'cash' &&
        !savedEnding(a) &&
        (a.id === memory.accounts[digits] || a.name.endsWith(digits)),
    ),
  );
}
function findAccount(accounts: Account[], value: string, memory: Memory) {
  if (!value) return;
  const direct = only(accounts.filter((a) => a.id === value || norm(a.name) === norm(value)));
  return (
    direct ?? byEnding(accounts, accountEnding(value) || value.match(/\d{4}$/)?.[0] || '', memory)
  );
}
export function activeAccounts(data: Dataset) {
  return data.accounts.filter(
    (a) => !a.archived && a.type !== 'loan' && a.currency === data.currency,
  );
}
function historyKey(text: string) {
  return norm(shortNote(text)).slice(0, 80);
}
export function suggestPayments(
  payments: Payment[],
  source: Source,
  data: Dataset,
  loans: LoanCandidate[],
  memory: Memory,
  selected = '',
): Draft[] {
  const accounts = activeAccounts(data);
  const history = new Map<string, { last: Transaction; months: Set<string> }>();
  for (const t of data.transactions) {
    if (!t.note || !t.category_id) continue;
    const key = t.type + '/' + historyKey(t.note);
    const entry = history.get(key) ?? { last: t, months: new Set<string>() };
    if (t.created_at > entry.last.created_at) entry.last = t;
    entry.months.add(t.date.slice(0, 7));
    history.set(key, entry);
  }
  return payments.map((p) => {
    const raw = p.description;
    const text = norm(raw);
    // Statement narration often includes a counterparty's account number.
    const mask =
      p.mask ||
      accountEnding(p.account || (source === 'statement' ? '' : raw)) ||
      p.account?.match(/\d{4}$/)?.[0] ||
      '';
    const cash = accounts.filter((a) => a.type === 'cash');
    const wallet = only(cash)?.id ?? (!cash.length ? CASH_SHORTCUT : '');
    const atm = /\batm\b/.test(text) && p.direction !== 'in';
    const cashPayment =
      !atm && /\b(?:in cash|using cash|paid cash|cash payment|by cash|cash$)\b/.test(text);
    const named = accounts
      .filter((a) => mentions(raw, a.name))
      .sort((a, b) => text.indexOf(norm(a.name)) - text.indexOf(norm(b.name)));
    const cardPayment =
      /\b(?:card (?:bill|payment|repayment)|cc payment|cc bill|credit card dues|payment received thank you)\b/.test(
        text,
      );
    const known =
      accounts.find((a) => a.id === selected) ?? findAccount(accounts, p.account ?? '', memory);
    const masked = byEnding(accounts, mask, memory);
    const transfer =
      atm ||
      cardPayment ||
      !!p.destination ||
      p.type === 'transfer' ||
      /\b(?:self transfer|own account|transferred|transfer from|transfer to)\b/.test(text) ||
      (named.length === 2 && /\b(?:transfer|from|to)\b/.test(text)) ||
      (!!(known ?? masked) &&
        named.some((a) => a.id !== (known ?? masked)?.id) &&
        /\b(?:transfer|imps|neft)\b/.test(text));
    const bank = accounts.filter((a) => !a.card && a.type !== 'cash');
    const inferred = known ?? masked ?? (mask ? undefined : transfer ? named[0] : only(named));
    const incoming = p.direction === 'in';
    let kind: Kind = transfer
      ? 'transfer'
      : p.type === 'refund' || (incoming && !!inferred?.card)
        ? 'refund'
        : incoming
          ? 'income'
          : 'expense';
    const note = p.party || shortNote(raw.replace(/\bXX\d{2,4}\b/gi, ' '));
    const merchant = historyKey(note);
    const key = kind + '/' + merchant;
    const prior = merchant ? history.get(key) : undefined;
    const rule = merchant ? memory.merchants[key] : undefined;
    const last = prior?.last;
    const remembered = accounts.find((a) => a.id === (rule?.account ?? last?.account_id));
    const defaultAccount =
      mask || p.account
        ? undefined
        : (remembered ?? only(accounts.filter((a) => !a.card || kind === 'expense')));
    let account = cashPayment && !known ? wallet : ((inferred ?? defaultAccount)?.id ?? '');
    let destination = '',
      related = '';
    if (transfer) {
      const other = findAccount(accounts, p.destination ?? '', memory);
      if (atm) {
        account = (inferred ?? only(bank))?.id ?? '';
        destination = wallet;
      } else if (cardPayment) {
        const card =
          accounts.find((a) => a.card && a.id === inferred?.id) ??
          named.find((a) => a.card) ??
          only(accounts.filter((a) => a.card));
        destination = other?.id ?? card?.id ?? '';
        account =
          (!inferred?.card ? inferred?.id : undefined) ??
          named.find((a) => !a.card)?.id ??
          only(bank)?.id ??
          '';
      } else {
        destination = other?.id ?? named.find((a) => a.id !== account)?.id ?? '';
        if (incoming && (known || masked) && !other)
          [account, destination] = [destination, account];
      }
    } else {
      const open = loans.filter((l) => !l.loan.archived);
      const friends = open.filter((l) => l.loan.on_behalf_of && mentions(raw, l.loan.on_behalf_of));
      const due = open.filter(
        (l) =>
          l.outstanding &&
          (l.coverage?.next_amount === p.amount || l.loan.emi === p.amount) &&
          l.next_due &&
          p.date &&
          Math.abs(Date.parse(l.next_due) - Date.parse(p.date)) <= 7 * 86400000,
      );
      const lender = open.filter(
        (l) => l.outstanding && (mentions(raw, l.loan.name) || mentions(raw, l.loan.lender)),
      );
      const emi = /\b(?:emi|loan repayment|loan payment|instalment|installment)\b/.test(text);
      const holdings = data.holdings.filter((h) => mentions(raw, h.name));
      if (incoming && (friends.length || /\b(?:loan|emi)\b/.test(text))) {
        kind = 'collection';
        related = only(friends)?.loan.id ?? '';
      } else if (
        !incoming &&
        (/\b(?:sip|mutual fund|investment purchase)\b/.test(text) || holdings.length)
      ) {
        kind = 'buy';
        related = only(holdings)?.id ?? only(data.holdings)?.id ?? '';
      } else if (!incoming && (emi || (due.length && (!last || lender.length)))) {
        kind = 'emi';
        related =
          (only(lender) ?? only(due) ?? only(open.filter((l) => !!l.outstanding)))?.loan.id ?? '';
      }
    }
    const cats = data.categories.filter(
      (c) => !c.archived && c.type === (kind === 'refund' ? 'expense' : kind),
    );
    const specified = only(
      cats.filter((c) => p.category && (c.id === p.category || norm(c.name) === norm(p.category))),
    );
    const mapped = rule?.category ?? last?.category_id ?? hints.find(([re]) => re.test(text))?.[1];
    const category =
      specified?.id ??
      cats.find((c) => c.id === mapped)?.id ??
      only(cats.filter((c) => mentions(raw, c.name)))?.id ??
      '';
    const warning =
      (mask && mask.length < 4
        ? 'Only the last ' + mask.length + ' digits are visible. Confirm the payment account.'
        : '') ||
      p.warning ||
      (source === 'screenshot'
        ? 'Check the amount and date read from the image.'
        : !p.direction && !transfer
          ? 'Check whether this was money in or out.'
          : p.account && !known
            ? 'Check the statement account.'
            : mask && !masked && !known
              ? 'Link the account ending in ' + mask + '.'
              : p.category && !specified
                ? 'Check the statement category.'
                : ['transfer', 'refund', 'emi', 'collection', 'buy'].includes(kind)
                  ? 'Confirm the match before recording.'
                  : !inferred && !cashPayment && !remembered && account
                    ? 'Confirm the suggested account.'
                    : '');
    return {
      id: crypto.randomUUID(),
      reference: p.reference,
      amounts: p.amounts,
      checkKind: !p.direction && (kind === 'expense' || kind === 'income'),
      source,
      kind,
      date: p.date,
      amount: p.amount,
      account,
      category,
      destination,
      related,
      note,
      merchant,
      mask,
      warning,
      recurring: (prior?.months.size ?? 0) >= 2 && last?.amount === p.amount,
    };
  });
}

export function learn(memory: Memory, d: Draft) {
  if (
    d.mask.length === 4 &&
    d.account &&
    d.account !== CASH_SHORTCUT &&
    d.kind !== 'transfer' &&
    d.kind !== 'buy'
  )
    memory.accounts[d.mask] = d.account;
  if (d.merchant && ['expense', 'income', 'refund'].includes(d.kind) && d.category) {
    memory.merchants[d.kind + '/' + d.merchant] = { category: d.category, account: d.account };
  }
}

export function problem(d: Draft, data: Dataset, today: string) {
  if (d.reference && !paymentReferenceSchema.safeParse(d.reference).success)
    return 'Check the transaction ID';
  if (d.amount <= 0 || !Number.isSafeInteger(d.amount)) return 'Enter a positive amount';
  if (!dateSchema.safeParse(d.date).success || d.date > today)
    return 'Choose a valid date up to today';
  if (d.kind === 'buy')
    return data.holdings.some((h) => h.id === d.related) ? '' : 'Choose a holding';
  const accounts = activeAccounts(data);
  const account = accounts.find((a) => a.id === d.account);
  if (
    !account &&
    !(
      d.account === CASH_SHORTCUT &&
      !accounts.some((a) => a.type === 'cash') &&
      ['income', 'expense', 'transfer'].includes(d.kind)
    )
  )
    return 'Choose an active account';
  if (account?.card && !['expense', 'refund'].includes(d.kind)) return 'Choose a non-card account';
  if (account?.card && account.card.opening_date > d.date) return 'Check the card opening date';
  if (d.kind === 'refund' && !account?.card) return 'Choose a credit card';
  if (d.kind === 'emi' || d.kind === 'collection') {
    const loan = data.accounts.find((a) => a.id === d.related && a.type === 'loan' && !a.archived);
    if (!loan || (d.kind === 'collection' && !loan.on_behalf_of)) return 'Choose a loan';
    if (d.kind === 'collection' && data.plan_links.some((l) => l.plan_id === d.related))
      return 'Use the shared loan to confirm this collection';
    if (d.kind === 'emi' && loan.rate_bps === null && d.interest === undefined)
      return 'Enter interest, including zero if applicable';
    if (d.kind === 'emi' && d.interest !== undefined && (d.interest < 0 || d.interest > d.amount))
      return 'Check the interest portion';
    return '';
  }
  if (d.kind === 'transfer') {
    const to = accounts.find((a) => a.id === d.destination);
    if (d.destination === d.account) return 'Choose two different accounts';
    if (!to && !(d.destination === CASH_SHORTCUT && !accounts.some((a) => a.type === 'cash')))
      return 'Choose a destination';
    if (to?.card && (to.card.opening_date > d.date || (account && !cardPaymentSource(account))))
      return 'Check the card and payment source';
    return '';
  }
  return data.categories.some(
    (c) =>
      !c.archived && c.id === d.category && c.type === (d.kind === 'income' ? 'income' : 'expense'),
  )
    ? ''
    : 'Choose a category';
}

export function asTransaction(d: Draft) {
  return {
    type:
      d.kind === 'collection'
        ? ('income' as const)
        : d.kind === 'emi' || d.kind === 'buy'
          ? ('expense' as const)
          : d.kind,
    date: d.date,
    amount: d.amount,
    account_id: d.account,
    to_account_id: d.kind === 'transfer' ? d.destination : null,
    category_id: d.kind === 'transfer' ? null : d.category,
    note: d.note,
  };
}

function draftKeys(d: Draft) {
  if (d.kind === 'buy') return ['buy/' + d.related + '/' + d.date + '/' + d.amount];
  return movementKeys(asTransaction(d));
}
// Index saved and pending movements once so editing a note or amount never
// rescans the ledger or validates the entire inbox on every keystroke.
export function createReviewer(drafts: Draft[], data: Dataset, today: string) {
  const references = new Set<string>();
  for (const rows of [data.transactions, data.loan_collections, data.investment_entries])
    for (const row of rows) if (row.payment_reference) references.add(row.payment_reference);
  const existing = new Map<string, string>();
  for (const t of data.transactions)
    for (const k of movementKeys(t)) existing.set(k, t.note || 'Recorded payment');
  for (const e of data.investment_entries)
    if (e.kind === 'buy')
      existing.set('buy/' + e.holding_id + '/' + e.date + '/' + e.amount, 'Recorded investment');
  const pending = new Map<string, string | null>();
  for (const d of drafts) {
    const keys = draftKeys(d);
    if (d.reference) keys.push('reference/' + d.reference);
    for (const k of keys) pending.set(k, pending.has(k) ? null : d.id);
  }
  return (d: Draft) => {
    const keys = draftKeys(d);
    const saved = keys.map((k) => existing.get(k)).find(Boolean);
    const referenceKey = 'reference/' + d.reference;
    const recorded = !!d.reference && references.has(d.reference);
    const sameReference =
      !saved && !!d.reference && pending.has(referenceKey) && pending.get(referenceKey) !== d.id;
    const duplicate = recorded
      ? 'Transaction ID already recorded'
      : sameReference
        ? 'Same transaction ID in this inbox'
        : saved
          ? 'Already recorded? ' + saved
          : keys.some((k) => pending.has(k) && pending.get(k) !== d.id)
            ? 'Similar payment in this inbox'
            : '';
    const issue = problem(d, data, today);
    return {
      draft: d,
      duplicate,
      recorded,
      sameReference,
      issue,
      ready:
        !duplicate &&
        !issue &&
        !d.warning &&
        !d.checkKind &&
        !d.amounts?.length &&
        ['expense', 'income'].includes(d.kind),
    };
  };
}
export function reviewDrafts(drafts: Draft[], data: Dataset, today: string) {
  return drafts.length ? drafts.map(createReviewer(drafts, data, today)) : [];
}
