import { it, expect } from 'vitest';
import { datasetSchema, interests, type Dataset } from '@folio/shared';
import { checklist, isEmptyWorkspace } from '../../apps/web/src/onboarding/checklist';

const empty = datasetSchema.parse({
  accounts: [],
  categories: [],
  transactions: [],
  loan_payments: [],
  investment_entries: [],
  valuations: [],
  contributions: [],
  goals: [],
  budgets: [],
  holdings: [],
  private_loans: [],
  plan_links: [],
});

it('builds the checklist from the chosen interests without requiring every feature', () => {
  expect(checklist(empty, []).map((step) => step.entry)).toEqual([
    undefined,
    'account',
    'transaction',
  ]);
  expect(checklist(empty, ['cards']).map((step) => step.entry)).toEqual([undefined, 'card']);
  expect(checklist(empty, ['planning', 'transactions']).map((step) => step.entry)).toEqual([
    undefined,
    'account',
    'transaction',
    'budget',
    'goal',
  ]);
  const everything = checklist(empty, [...interests]);
  expect(everything.filter((task) => task.done)).toHaveLength(1);
  expect(everything).toHaveLength(9);
});

it('recognizes real records, distinguishes credit cards from bank accounts and ignores unconfirmed loans', () => {
  const data = {
    ...empty,
    accounts: [{ type: 'credit_card', card: {} }],
    plan_links: [{ status: 'pending' }],
    transactions: [{ type: 'cash_loss' }],
  } as Dataset;
  const progress = (choices: (typeof interests)[number][]) =>
    checklist(data, choices).map((task) => task.done);
  expect(progress(['accounts', 'cards', 'personal', 'transactions'])).toEqual([
    true,
    false,
    true,
    false,
    false,
  ]);
  data.plan_links[0].status = 'accepted';
  data.transactions[0].type = 'expense';
  expect(progress(['personal', 'transactions'])).toEqual([true, true, true, true]);
});

it('keeps existing records out of first-run setup and ignores reversed loans for progress', () => {
  const data = datasetSchema.parse({
    ...empty,
    private_loans: [
      {
        id: '926c7eb4-a431-4f29-9d07-6bc2c737bfb0',
        created_at: '2026-12-01T00:00:00Z',
        date: '2026-12-01',
        direction: 'lend',
        funding: 'opening',
        counterparty_name: 'Friend',
        amount: 10000,
        currency: 'INR',
        status: 'reversed',
      },
    ],
  });
  expect(isEmptyWorkspace(empty)).toBe(true);
  expect(isEmptyWorkspace(data)).toBe(false);
  expect(checklist(data, ['personal'])[1].done).toBe(false);
  data.private_loans[0].status = 'accepted';
  expect(checklist(data, ['personal'])[1].done).toBe(true);
});
