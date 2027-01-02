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

it('learns a merchant category but matches the payment account independently on each receipt', () => {
  const db = data();
  const memory = emptyMemory();
  const scan = (source: string) =>
    suggestPayments([message('Paid ₹100 to Swiggy' + source)], 'screenshot', db, [], memory)[0];
  learn(memory, {
    ...scan('\nDebited from A/c XX8123'),
    account: 'slice',
    category: 'cat_shopping',
  });
  expect(memory.merchants['expense/swiggy']).toEqual({ category: 'cat_shopping' });
  expect(scan('\nDebited from A/c XX8123').account).toBe('slice');
  const card = scan('\nPaid using credit card XX1234');
  expect(card).toMatchObject({ account: 'visa', category: 'cat_shopping' });
  learn(memory, card);
  expect(scan('\nDebited from A/c XX8123').account).toBe('slice');
  expect(scan(' from HDFC').account).toBe('hdfc');
  expect(scan('\nDebited from XX9999').account).toBe('');
  expect(scan('')).toMatchObject({ account: '', category: 'cat_shopping' });
});

it('does not mistake a payee, UPI handle or card issuer for the payment account', () => {
  const db = data();
  const memory = emptyMemory();
  memory.accounts['8123'] = 'hdfc';
  const scan = (text: string) => suggestPayments([message(text)], 'screenshot', db, [], memory)[0];
  expect(scan('Paid ₹350 to Slice').account).toBe('');
  expect(scan('Paid ₹350 to Slice\nDebited from HDFC')).toMatchObject({
    account: 'hdfc',
    kind: 'expense',
  });
  expect(scan('Paid ₹350 to Cafe\ncafe@hdfc').account).toBe('');
  expect(scan('Paid ₹350 to Cafe\ncafe@hdfc\nDebited from Slice')).toMatchObject({
    account: 'slice',
    kind: 'expense',
  });
  expect(scan('Paid ₹350 to Cafe\nA/c XX1234\nDebited from\nHDFC')).toMatchObject({
    account: 'hdfc',
    mask: '',
  });
  expect(scan('Paid ₹350 to Cafe\nA/c XX1234\nDebited from\nHDFC\nXX8123')).toMatchObject({
    account: 'hdfc',
    mask: '8123',
  });
  expect(scan('Paid ₹350 to Cafe\nXX1234@hdfc').account).toBe('');
  expect(scan('Paid ₹350 to Cafe using HDFC credit card').account).toBe('');
  expect(scan('Paid ₹350 to Cafe using credit card XX8123').account).toBe('');
  db.accounts[2].name = 'HDFC Credit Card';
  expect(scan('Paid ₹350 to Cafe using HDFC credit card')).toMatchObject({
    account: 'visa',
    kind: 'expense',
  });
});

it('ignores old merchant account choices and transaction history even with one saved account', () => {
  const db = data();
  db.transactions.push(
    transactionSchema.parse({
      id: 'previous',
      created_at,
      date: today,
      note: 'Swiggy',
      amount: 15000,
      account_id: 'slice',
      category_id: 'cat_shopping',
      type: 'expense',
    }),
  );
  const legacy = {
    merchants: { 'expense/swiggy': { account: 'visa', category: 'cat_food' } },
    accounts: {},
  };
  const payment = message('Paid ₹100 to Swiggy');
  for (const source of ['text', 'screenshot', 'notification', 'statement'] as const) {
    const [draft] = suggestPayments([payment], source, db, [], legacy);
    expect(draft).toMatchObject({ account: '', category: 'cat_food' });
    expect(reviewDrafts([draft], db, today)[0]).toMatchObject({
      ready: false,
      issue: 'Choose an active account',
    });
  }
  db.accounts = db.accounts.slice(0, 1);
  const [draft] = suggestPayments([payment], 'text', db, [], emptyMemory());
  expect(draft).toMatchObject({ account: '', category: 'cat_shopping' });
  expect(
    suggestPayments([message('Paid ₹100 to Cafe')], 'screenshot', db, [], emptyMemory())[0].account,
  ).toBe('');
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

it('keeps the paid value on masked receipts even when OCR drops both rupee symbols', () => {
  const db = data();
  db.accounts[0].account_last_four = '0067';
  for (const source of [
    '432101XXXXXXXX67',
    '432101 XXXXXXXX67',
    '432101 XX XX XX XX 67',
    '432101\nXXXXXX\n67',
    '432101••••••••67',
  ]) {
    const text = `Transaction Successful
08:09 pm on 25 Dec 2025
Paid to

Sample Cafe
75
BHARATPE
.9DUMMY 123456 @fakeupi
Banking Name
Not Received
Transfer Details
Message
Pay to BharatPe Merchant
PhonePe Transaction ID
T11223344556677889900
Debited from
${source}
75
UPI Ref No : 123456789012
Powered by`;
    for (const raw of [text, text.replaceAll('\n75', '\n₹75')]) {
      const payment = message(raw);
      expect(payment).toMatchObject({
        amount: 7500,
        party: 'Sample Cafe',
        amounts: undefined,
        mask: '67',
        reference: '123456789012',
        date: '2025-12-25',
      });
      const memory = emptyMemory();
      const [draft] = suggestPayments([payment], 'screenshot', db, [], memory);
      expect(draft).toMatchObject({
        account: 'slice',
        kind: 'expense',
        note: 'Sample Cafe',
        category: 'cat_food',
      });
      expect(reviewDrafts([draft], db, today)[0].ready).toBe(false);
      learn(memory, draft);
      expect(memory.accounts).toEqual({});
    }
  }
  expect(message('Paid to Sample Cafe 75 Debited from 432101 XXXXXXXX67 75')).toMatchObject({
    amount: 7500,
    amounts: undefined,
    mask: '67',
  });
  expect(message('Paid 1500 XX0067')).toMatchObject({ amount: 150000, mask: '0067' });
  expect(
    message(
      'Transaction Successful Paid to Cafe cafe@bank Debited from 432101 XXXXXXXX67 75 UPI Ref No 123456789012',
    ),
  ).toMatchObject({ amount: 7500, amounts: undefined, mask: '67' });
  expect(() => message('Debited from 432101 XX XX XX XX 67 UTR 111122223333')).toThrow(
    /No payment amount/,
  );
});

it('recovers a PhonePe total when OCR misreads the rupee sign and reorders the debit row', () => {
  const receipt = (total: string, debit: string) => `Transaction Successful
08:09 pm on 29 Dec 2025
Paid to
Sample Merchant
${total}
BHARATPE
.9DUMMY123456@fakeupi
Banking Name : Not Received
Transfer Details
PhonePe Transaction ID
T11223344556677889900
Debited from
${debit}
UPI Ref No : 123456789012`;
  const payment = message(receipt('X75', '75\n\n=) 432101XXXXXXXX67'));
  expect(payment).toMatchObject({
    amount: 7500,
    amounts: undefined,
    mask: '67',
    party: 'Sample Merchant',
    direction: 'out',
    date: '2025-12-29',
    reference: '123456789012',
  });
  expect(message(receipt('X75', '375\n@ 432101 XXXXXXXX6E7'))).toMatchObject({
    amount: 7500,
    amounts: undefined,
    mask: '',
  });
  expect(message(receipt('', '75\n\n=) 432101 XXXXXXXX6E7')).amount).toBe(7500);
  expect(message(receipt('', '@ 432101XXXXXXXX67\n1,250.50')).amount).toBe(125050);
  expect(message(receipt('X1234', '75\n@ 432101XXXXXXXX67')).amount).toBe(7500);
  expect(() => message(receipt('X1234', '123456789012\n@ 432101XXXXXXXX67'))).toThrow(
    /No payment amount/,
  );
  expect(() => message(receipt('', '432101 XXXXXXXX6E7'))).toThrow(/No payment amount/);
  expect(() => message('Debited from 432101 XXXXXXXX6E7 UPI Ref No 123456789012')).toThrow(
    /No payment amount/,
  );
});

it('compares the payee and debit totals without trimming genuine leading digits', () => {
  const receipt = (paid: string, debit: string) => `Transaction Successful
09:31 pm on 30 Dec 2025
Paid to
${paid}
BUSQR@fakeupi
Transfer Details
Message
Payment for 26I30q000111ABC
PhonePe Transaction ID
T11223344556677889900
Debited from
${debit}
UPI Ref No : 123456789012`;
  expect(message(receipt('₹3\nCity Bus', 'slice\nXXXX3456\n₹3'))).toMatchObject({
    amount: 300,
    amounts: undefined,
    party: 'City Bus',
    mask: '3456',
    date: '2025-12-30',
    reference: '123456789012',
  });
  expect(message(receipt('City Bus\n33', 'slice XXXX3456 33'))).toMatchObject({
    amount: 3300,
    amounts: undefined,
  });
  expect(message(receipt('City Bus\n33', 'slice\nXXXX3456\n3')).amounts).toEqual([3300, 300]);
  expect(message(receipt('City Bus\n3', '33\nbase XXXX3456')).amounts).toEqual([300, 3300]);
  expect(message(receipt('City Bus\n₹3', 'slice XXXX3456 ₹33')).amounts).toEqual([300, 3300]);
  expect(message(receipt('City Bus\n₹1,250.50', 'slice XXXX3456 ₹1250.50'))).toMatchObject({
    amount: 125050,
    amounts: undefined,
  });
});

it('uses saved bank and card endings without guessing on collisions or contradicting an explicit ending', () => {
  const db = data();
  db.accounts[0].account_last_four = '0067';
  db.accounts[1].account_last_four = '7167';
  const memory = emptyMemory();
  memory.accounts['0067'] = 'hdfc';
  const suggest = (s: string) => suggestPayments([message(s)], 'text', db, [], memory)[0];
  expect(suggest('Paid ₹75 to Cafe debited from Account ending in 0067').account).toBe('slice');
  expect(suggest('Paid ₹75 to Cafe debited from XXXX67').account).toBe('');
  expect(suggest('Paid ₹75 to Cafe from XX2345').account).toBe('');
  expect(suggest('Paid ₹1000 from card •••• 1234').account).toBe('visa');
  expect(suggest('Paid ₹75 to Cafe using 432101XXXXXX34').account).toBe('visa');
  db.accounts[1].account_last_four = '1234';
  expect(suggest('Paid ₹75 to Cafe from XX1234').account).toBe('');
  db.accounts[1].archived = true;
  expect(suggest('Paid ₹75 to Cafe from XX1234').account).toBe('visa');
  expect(suggest('Paid ₹75 to Cafe from XX67').account).toBe('slice');
  expect(suggest('Paid ₹75 to Cafe from XX67').warning).toContain('Only the last 2');
  expect(suggest('Paid ₹75 to Cafe from A/c XX0067. Ref 123456')).toMatchObject({
    account: 'slice',
    reference: '123456',
  });
});
