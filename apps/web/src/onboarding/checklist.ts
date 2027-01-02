import type { Dataset, Interest } from '@folio/shared';

export type Entry =
  | 'account'
  | 'transaction'
  | 'income'
  | 'expense'
  | 'card'
  | 'loan'
  | 'investment'
  | 'goal'
  | 'budget';

type Task = {
  label: string;
  done: boolean;
  to: string;
  entry?: Entry;
  action: string;
  hint: string;
};

export function isEmptyWorkspace(data: Dataset) {
  return !(
    data.accounts.length ||
    data.transactions.length ||
    data.holdings.length ||
    data.goals.length ||
    data.budgets.length ||
    data.private_loans.length ||
    data.plan_links.length
  );
}

export function hasPersonalLoan(data: Dataset) {
  return (
    data.private_loans.some((loan) => loan.status === 'accepted') ||
    data.plan_links.some((link) => link.status === 'accepted') ||
    data.transactions.some((t) => t.personal_loan_id && t.loan_mode !== 'private')
  );
}

// Use all saved records, independently of the reporting month or device.
export function checklist(data: Dataset, selected: Interest[]): Task[] {
  const wants = (interest: Interest) => selected.includes(interest);
  const daily = !selected.length || wants('transactions');
  const tasks: Task[] = [
    { label: 'Create your profile', done: true, to: '/profile', action: 'View profile', hint: '' },
  ];
  if (daily || wants('accounts'))
    tasks.push({
      label: 'Add your first account',
      action: 'Add account',
      entry: 'account',
      to: '/accounts',
      hint: 'Start with your bank balance, savings or cash wallet.',
      done: data.accounts.some((a) =>
        wants('accounts') ? ['bank', 'cash', 'savings'].includes(a.type) : a.type !== 'loan',
      ),
    });
  if (wants('cards'))
    tasks.push({
      label: 'Add your first credit card',
      action: 'Add credit card',
      entry: 'card',
      to: '/cards',
      hint: 'Enter your limit and billing dates to keep upcoming payments in view.',
      done: data.accounts.some((a) => !!a.card),
    });
  if (daily)
    tasks.push({
      label: 'Record your first transaction',
      action: 'Add transaction',
      entry: 'transaction',
      to: '/transactions',
      hint: 'Record a recent purchase or income. Your monthly totals will update right away.',
      done: data.transactions.some((t) =>
        ['income', 'expense', 'transfer', 'refund'].includes(t.type),
      ),
    });
  if (wants('loans'))
    tasks.push({
      label: 'Add a loan or EMI',
      action: 'Add loan',
      entry: 'loan',
      to: '/loans',
      hint: 'Add the amount you owe and any repayment details you know.',
      done: data.accounts.some((a) => a.type === 'loan'),
    });
  if (wants('personal'))
    tasks.push({
      label: 'Record money lent or borrowed',
      action: 'Record a loan',
      to: '/personal-loans?new=1',
      hint: 'Keep a private record or confirm a loan with a connection.',
      done: hasPersonalLoan(data),
    });
  if (wants('investments'))
    tasks.push({
      label: 'Add your first investment',
      action: 'Add investment',
      entry: 'investment',
      to: '/investments',
      hint: 'Name a holding, then add a purchase or valuation to track its performance.',
      done: data.holdings.length > 0,
    });
  if (wants('planning'))
    tasks.push(
      {
        label: 'Create a monthly budget',
        action: 'Add budget',
        entry: 'budget',
        to: '/budgets',
        hint: 'Choose one category and set a monthly spending limit.',
        done: data.budgets.length > 0,
      },
      {
        label: 'Set your first savings goal',
        action: 'Add goal',
        entry: 'goal',
        to: '/goals',
        hint: 'Pick a target amount and a date to work towards.',
        done: data.goals.length > 0,
      },
    );
  return tasks;
}
