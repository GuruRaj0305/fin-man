import { expect, it } from 'vitest';
import { cardSummary } from './credit-cards';

const account = {
  id: 'cc',
  opening_balance: -10000,
  card: {
    credit_limit: 30000,
    opening_date: '2024-01-10',
    statement_day: 31,
    due_day: 10,
    last_four: '',
  },
};
const purchase = (date: string, amount: number) => ({
  date,
  amount,
  type: 'expense' as const,
  account_id: 'cc',
  to_account_id: null,
});
const payment = (date: string, amount: number) => ({
  date,
  amount,
  type: 'transfer' as const,
  account_id: 'bank',
  to_account_id: 'cc',
});

it('clamps month ends and separates unbilled, due, and overdue debt across cycles', () => {
  const entries = [
    purchase('2024-01-31', 20000),
    purchase('2024-02-01', 8000),
    payment('2024-02-10', 5000),
    payment('2024-03-03', 26000),
  ];
  const at = (date: string) => cardSummary(account, entries, date);
  expect(at('2024-01-09')).toMatchObject({ outstanding: 0, statements: [] });
  expect(at('2024-01-30')).toMatchObject({
    outstanding: 10000,
    unbilled: 10000,
    billed: 0,
    nextClose: '2024-01-31',
  });
  expect(at('2024-02-10')).toMatchObject({
    overdue: 0,
    billed: 25000,
    due: '2024-02-10',
    unbilled: 8000,
    nextClose: '2024-02-29',
    available: 0,
    overLimit: 3000,
  });
  expect(at('2024-02-11').overdue).toBe(25000);
  expect(at('2024-02-29')).toMatchObject({
    overdue: 25000,
    billed: 33000,
    unbilled: 0,
    nextClose: '2024-03-31',
    due: '2024-03-10',
  });
  expect(at('2024-03-03')).toMatchObject({
    overdue: 0,
    billed: 7000,
    available: 23000,
    statements: [
      { date: '2024-02-29', amount: 33000, remaining: 7000 },
      { date: '2024-01-31', amount: 30000, remaining: 0 },
    ],
  });
  expect(at('2024-03-11').overdue).toBe(7000);
  expect(at('2025-12-31')).toMatchObject({
    overdue: 7000,
    due: '2026-01-10',
    nextClose: '2026-01-31',
  });
  expect(at('2025-12-31').statements).toHaveLength(12);
});
it('handles advance payments, refunds, and due days later in the same month', () => {
  const a = { ...account, card: { ...account.card, statement_day: 15, due_day: 31 } };
  const entries = [
    payment('2024-01-14', 11000),
    purchase('2024-01-16', 9000),
    { ...purchase('2024-02-16', 3000), type: 'refund' as const },
  ];
  expect(cardSummary(a, entries, '2024-01-15')).toMatchObject({
    credit: 1000,
    available: 30000,
    outstanding: 0,
    billed: 0,
  });
  expect(cardSummary(a, entries, '2024-01-16')).toMatchObject({ unbilled: 8000, billed: 0 });
  expect(cardSummary(a, entries, '2024-02-16')).toMatchObject({
    billed: 5000,
    due: '2024-02-29',
    overdue: 0,
  });
  expect(cardSummary(a, entries, '2024-03-01').overdue).toBe(5000);
});

it('keeps an amount due on a closing day separate from the next bill', () => {
  const a = { ...account, card: { ...account.card, due_day: 31 } };
  const entries = [purchase('2024-02-01', 5000)];
  const summary = cardSummary(a, entries, '2024-02-29');
  expect(summary.statements[0].from).toBe('2024-02-01');
  expect(summary.statements[1].from).toBe('2024-01-10');
  expect(summary.upcoming).toEqual([
    { date: '2024-02-29', amount: 10000 },
    { date: '2024-03-31', amount: 5000 },
  ]);
  expect(cardSummary(a, entries, '2024-03-01')).toMatchObject({
    billed: 15000,
    overdue: 10000,
    upcoming: [{ date: '2024-03-31', amount: 5000 }],
  });
});
