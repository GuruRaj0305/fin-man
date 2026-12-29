import { expect, it } from 'vitest';
import { CASH_SHORTCUT, datasetSchema, transactionSchema } from '@folio/shared';
import { parsePayment, readStatement, statementPayments } from '../../apps/web/src/smart/parse';
import {
  emptyMemory,
  learn,
  suggestPayments,
  reviewDrafts,
} from '../../apps/web/src/smart/suggest';

const today = '2026-01-01';
const message = (text: string) => parsePayment(text, today, 'INR');
const csv = (text: string) => statementPayments(readStatement(text), 'INR');
const created_at = '2025-01-01T00:00:00Z';
const data = () =>
  datasetSchema.parse({
    accounts: [
      { name: 'Slice', id: 'slice', type: 'bank', created_at },
      { name: 'HDFC', id: 'hdfc', type: 'savings', created_at },
      {
        name: 'Visa',
        id: 'visa',
        type: 'credit_card',
        created_at,
        card: {
          opening_date: '2025-01-01',
          statement_day: 2,
          due_day: 20,
          credit_limit: 1000000,
          last_four: '1234',
        },
      },
    ],
    categories: [
      { name: 'Food', id: 'cat_food', type: 'expense', created_at },
      { name: 'Shopping', id: 'cat_shopping', type: 'expense', created_at },
    ],
    transactions: [],
    loan_payments: [],
    holdings: [],
    investment_entries: [],
    valuations: [],
    goals: [],
    contributions: [],
    budgets: [],
  });

it('parses Indian money, completed bank alerts and short sentences without counting references or balances', () => {
  expect(
    message(
      'A/c XX5555 credited with Rs. 1,23,455.60 on 25 Dec 2025. UTR 987654321012 Avl bal ₹4,51,100',
    ),
  ).toMatchObject({ amount: 12345560, direction: 'in', date: '2025-12-25', warning: undefined });
  expect(message('Yesterday spent 120 on petrol using cash')).toMatchObject({
    date: '2025-12-31',
    direction: 'out',
    amount: 12000,
  });
  expect(message('INR 35 debited plus fee INR 3.25').warning).toMatch(/Multiple/);
  expect(message('Paid ₹500 on 31/02/2025').date).toBe('');
  const [draft] = suggestPayments(
    [
      message(
        'Debited ₹300 from A/c XX5487 on 23-12-25 to Swiggy. Ref 123456789012. Avl bal ₹8000',
      ),
    ],
    'text',
    data(),
    [],
    emptyMemory(),
  );
  expect(draft).toMatchObject({
    note: 'Swiggy',
    amount: 30000,
    category: 'cat_food',
    mask: '5487',
    account: '',
  });
});
it.each([
  'OTP 123456 for ₹300',
  'PIN reset code 1234',
  'Pending ₹100',
  'Transaction failed ₹120',
  '₹120 will be debited',
  'Ref 123456789012. Avl Bal ₹20,000',
  'Paid $120',
  'Paid INR 1.004',
  'Paid ₹1,50',
  'Paid ₹0',
])('rejects unsafe or invalid input %s', (text) => {
  expect(() => message(text)).toThrow();
});
it('reads preambles, quoted merchant names, signed values and separate debit and credit columns', () => {
  const rows = csv(
    'Statement\nTransaction Date,Particulars,Amount\n31/12/25,"Lunch, cafe",-250.30\n2025-12-20,Salary,42000',
  );
  expect(rows).toMatchObject([
    { description: 'Lunch, cafe', amount: 25030, direction: 'out', date: '2025-12-31' },
    { direction: 'in', amount: 4200000 },
  ]);
  expect(csv('Date,Withdrawal Amt.,Deposit Amt.\n23/12/25,0.00,"2,000.00"')[0]).toMatchObject({
    amount: 200000,
    direction: 'in',
  });
  expect(csv('Date,Type,Amount\n23/12/25,Dr,30')[0].direction).toBe('out');
  expect(csv('Date,Amount\n23/12/25,40')[0].direction).toBe('');
  expect(() => csv('Date,Debit,Credit\n01/01/25,10,\n02/01/25,10,30')).toThrow(/Row 3/);
  expect(() => csv('Date,Amount,Currency\n01/01/25,10,USD')).toThrow(/INR/);
  expect(() => csv('Date,Amount\n' + '01/01/25,12\n'.repeat(501))).toThrow(/500/);
});
it('recognizes both sides of transfers, card repayments, refunds and flexible cash without batch approving them', () => {
  const db = data();
  const drafts = suggestPayments(
    [
      'Transfer ₹300 from Slice to HDFC',
      'Paid ₹700 for Visa credit card bill from Slice',
      'Refund ₹500 to credit card XX1234 from Swiggy',
      'ATM withdrawal ₹200 from HDFC',
    ].map(message),
    'text',
    db,
    [],
    emptyMemory(),
  );
  expect(drafts).toMatchObject([
    { kind: 'transfer', account: 'slice', destination: 'hdfc' },
    { kind: 'transfer', account: 'slice', destination: 'visa' },
    { kind: 'refund', account: 'visa', category: 'cat_food' },
    { kind: 'transfer', account: 'hdfc', destination: CASH_SHORTCUT },
  ]);
  const incoming = suggestPayments(
    [message('Received ₹300 from Slice')],
    'statement',
    db,
    [],
    emptyMemory(),
    'hdfc',
  )[0];
  const reviews = reviewDrafts([...drafts, incoming], db, today);
  expect(reviews.every((r) => !r.ready)).toBe(true);
  expect(reviews.filter((r) => r.duplicate)).toHaveLength(2);
});
it('learns corrections for future captures and flags recurring and already-recorded items', () => {
  const db = data();
  const memory = emptyMemory();
  const payment = message('Paid ₹100 to Swiggy from A/c XX8123');
  const [draft] = suggestPayments([payment], 'text', db, [], memory);
  learn(memory, { ...draft, category: 'cat_shopping', account: 'slice' });
  db.transactions = ['2025-12-01', today].map((date, i) =>
    transactionSchema.parse({
      id: 'manual_' + i,
      created_at,
      date,
      note: 'Swiggy',
      amount: 10000,
      account_id: 'slice',
      category_id: 'cat_food',
      type: 'expense',
    }),
  );
  const [learned] = suggestPayments([payment], 'text', db, [], memory);
  expect(learned).toMatchObject({ category: 'cat_shopping', account: 'slice', recurring: true });
  expect(reviewDrafts([learned], db, today)[0]).toMatchObject({
    ready: false,
    duplicate: 'Already recorded? Swiggy',
  });
  expect(suggestPayments([payment], 'text', db, [], emptyMemory())[0].account).toBe('');
});

it('keeps a shared loan collection separate from the matching lender payment and requires mutual confirmation', () => {
  const db = data();
  const loan = {
    ...db.accounts[0],
    id: 'loan',
    name: 'Phone loan',
    type: 'loan' as const,
    emi: 45000,
    rate_bps: 0,
    on_behalf_of: 'Rahul',
  };
  db.accounts.push(loan);
  db.plan_links.push({
    id: 'shared',
    plan_id: loan.id,
    amount: 500000,
    date: '2025-01-01',
    status: 'accepted',
    cash_received: 0,
  });
  const drafts = suggestPayments(
    [message('Received ₹450 from Rahul'), message('Debited ₹450 via mandate')],
    'text',
    db,
    [{ loan, outstanding: 500000, next_due: '2026-01-03', coverage: { next_amount: 45000 } }],
    emptyMemory(),
    'slice',
  );
  expect(drafts).toMatchObject([
    { kind: 'collection', related: loan.id },
    { kind: 'emi', related: loan.id },
  ]);
  const [incoming, outgoing] = reviewDrafts(drafts, db, today);
  expect(incoming.issue).toMatch(/shared loan/);
  expect(outgoing).toMatchObject({ issue: '', duplicate: '', ready: false });
});

it('extracts concise counterparties and separates receipt numbers from payment amounts', () => {
  const [receipt] = suggestPayments(
    [
      message(
        '75%\nPayment successful\nPaid to Green Corner\n350.00\n25 Dec 2025\nUPI transaction ID\n001234567891\nShare receipt\nPay again',
      ),
    ],
    'screenshot',
    data(),
    [],
    emptyMemory(),
  );
  expect(receipt).toMatchObject({
    amount: 35000,
    date: '2025-12-25',
    note: 'Green Corner',
    reference: '001234567891',
    kind: 'expense',
  });
  expect(message('Cashback ₹75\nPaid ₹350 to Food Corner\nAmount ₹350')).toMatchObject({
    amount: 35000,
    direction: 'out',
    party: 'Food Corner',
    warning: undefined,
  });
  expect(
    message('Paid ₹350\nCashback ₹75\nUPI Transaction ID: TXN-12345\nUTR: 000123456789'),
  ).toMatchObject({ amount: 35000, direction: 'out', reference: '000123456789' });
  expect(message('Paid ₹450 plus fee ₹5 to Food Corner')).toMatchObject({ amounts: [45000, 500] });
  expect(message('Paid ₹50 to Alice\nTransaction ID: t123456\nUTR: 012345678901').reference).toBe(
    '012345678901',
  );
  expect(message('Paid ₹50 to Alice\nRRN: 1234567\nRRN: 9876543').reference).toBeUndefined();
  expect(
    message('Paid ₹50 to alice@bank UPI ID 9812345678@upi Order ID 123456').reference,
  ).toBeUndefined();
  expect(message('Received ₹50 from Mina via UPI Ref no. 001abc456')).toMatchObject({
    reference: '001ABC456',
    party: 'Mina',
  });
  expect(csv('Date,Debit,UPI Ref No\n25/12/25,35,000123456789')[0].reference).toBe('000123456789');
});
it('matches references across changes of date, amount and account, including pending items', () => {
  const db = data();
  const drafts = suggestPayments(
    [
      'Paid ₹10 to Swiggy from Slice UTR 012345678901',
      'Yesterday paid ₹12 to Uber from HDFC Ref 012345678901',
    ].map(message),
    'text',
    db,
    [],
    emptyMemory(),
  );
  expect(reviewDrafts(drafts, db, today).every((r) => r.sameReference && !r.ready)).toBe(true);
  db.transactions = [
    transactionSchema.parse({
      id: 'manual1',
      date: '2025-01-01',
      type: 'expense',
      account_id: 'slice',
      amount: 4000,
      note: 'Cafe',
      category_id: 'cat_food',
      created_at,
      payment_reference: '012345678901',
    }),
  ];
  expect(reviewDrafts(drafts, db, today).every((r) => r.recorded && !r.ready)).toBe(true);
});
