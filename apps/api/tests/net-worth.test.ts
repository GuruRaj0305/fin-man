import { expect, it } from 'vitest';
import { datasetSchema } from '@folio/shared';
import { overview } from '../src/data';

it('reconciles assets and debt for the selected month, including separate credits and shortfalls', () => {
  const date = '2026-01-01';
  const created_at = date + 'T00:00:00Z';
  const card = { statement_day: 5, due_day: 25, credit_limit: 500000, opening_date: date };
  const base = { created_at, name: 'Account' };
  const data = datasetSchema.parse({
    accounts: [
      { ...base, id: 'cash', type: 'cash', opening_balance: 2000 },
      { ...base, id: 'bank', type: 'bank', opening_balance: 10000 },
      { ...base, id: 'negative', type: 'bank', opening_balance: -3000 },
      { ...base, id: 'saved', type: 'savings', opening_balance: 4000, archived: true },
      { ...base, id: 'invest', type: 'investment', opening_balance: 500 },
      { ...base, id: 'bill', type: 'credit_card', opening_balance: -4000, card },
      { ...base, id: 'credit', type: 'credit_card', card },
      {
        ...base,
        id: 'future',
        type: 'bank',
        opening_balance: 20000,
        created_at: '2026-02-10T00:00:00Z',
      },
      { ...base, id: 'foreign', type: 'cash', currency: 'USD', opening_balance: 30000 },
      {
        ...base,
        id: 'loan',
        type: 'loan',
        principal: 8000,
        emi: 800,
        rate_bps: 0,
        tenure_months: 10,
        start_date: date,
      },
    ],
    transactions: [
      {
        created_at,
        date,
        id: 'refund',
        type: 'refund',
        note: '',
        amount: 600,
        account_id: 'credit',
        category_id: 'food',
      },
    ],
    categories: [{ ...base, id: 'food', name: 'Food', type: 'expense' }],
    private_loans: ['lend', 'borrow'].map((direction, i) => ({
      id: crypto.randomUUID(),
      created_at,
      date,
      direction,
      counterparty_name: 'Person',
      amount: i ? 700 : 1200,
      funding: 'opening',
      currency: 'INR',
      status: 'accepted',
    })),
    holdings: [{ ...base, id: 'fund', asset_type: 'mutual_fund' }],
    valuations: [{ id: 'value', holding_id: 'fund', date, created_at, value: 1000 }],
    loan_payments: [],
    investment_entries: [],
    goals: [],
    contributions: [],
    budgets: [],
  });
  const result = overview(data, '2026-01', '2026-02-28');
  expect(result.breakdown).toEqual({
    cash: 2000,
    bank: 10000,
    savings: 4000,
    money: 16000,
    investment_cash: 500,
    card_credit: 600,
    negative_accounts: 3000,
    total_loans: 8700,
    assets: 19300,
    debt: 15700,
  });
  expect(result.net_worth).toBe(3600);
  expect(result.history.at(-1)?.net_worth).toBe(result.net_worth);
  expect(overview(data, '2026-02', '2026-02-28').breakdown.assets).toBe(39300);
});
