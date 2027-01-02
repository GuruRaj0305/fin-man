import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  localDate,
  type Dataset,
  type Account,
  type Payment,
  type LoanCollection,
  type Entry,
  type Valuation,
  type Holding,
  type ScheduleRow,
  type Goal,
  type Budget,
  type Category,
  type Transaction,
} from '@folio/shared';

const base = import.meta.env.VITE_API_BASE ?? '/api/v1';
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
if (!base.startsWith('/') || base.startsWith('//'))
  throw new Error('VITE_API_BASE must be a same-origin path');
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  if (method !== 'GET' && !navigator.onLine)
    throw new Error('You are offline. Connect to save changes.');
  const response = await fetch(`${base}${path}`, {
    method,
    signal,
    credentials: 'same-origin',
    headers: {
      'X-Finance-Timezone': timeZone,
      ...(method === 'GET'
        ? {}
        : { 'Content-Type': 'application/json', 'X-Finance-Client': 'web' }),
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    if (response.status === 401 && !path.startsWith('/auth/'))
      window.dispatchEvent(new Event('session-expired'));
    throw new ApiError(result?.error?.message ?? 'Could not complete the request', response.status);
  }
  return response.json();
}
export const today = () => localDate();
export function useSnapshot(userId: number) {
  return useQuery({ queryKey: ['snapshot', userId], queryFn: () => api<Dataset>('/snapshot') });
}
export function useSave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      method = 'POST',
      body,
    }: {
      path: string;
      method?: string;
      body?: unknown;
    }) => api(path, method, body),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['snapshot'] });
      await qc.invalidateQueries({ queryKey: ['account-details'] });
      await qc.invalidateQueries({ queryKey: ['overview'] });
      await qc.invalidateQueries({ queryKey: ['transactions'] });
      await qc.invalidateQueries({ queryKey: ['tags'] });
      await qc.invalidateQueries({ queryKey: ['reports'] });
      await qc.invalidateQueries({ queryKey: ['connections'] });
      await qc.invalidateQueries({ queryKey: ['person-search'] });
      await qc.invalidateQueries({ queryKey: ['personal-loans'] });
      await qc.invalidateQueries({ queryKey: ['personal-loan'] });
      await qc.invalidateQueries({ queryKey: ['social-activity'] });
    },
  });
}
export type LoanView = {
  loan: Account;
  payments: Payment[];
  collections: LoanCollection[];
  agreement: Dataset['plan_links'][number] | null;
  coverage: {
    received: number;
    paid: number;
    balance: number;
    covered: number;
    in_hand: number;
    next_amount: number | null;
    to_collect: number;
  } | null;
  schedule: ScheduleRow[];
  outstanding: number;
  interest_paid: number;
  remaining_months: number | null;
  next_due: string | null;
  progress: number;
};
export type HoldingView = {
  holding: Holding;
  entries: Entry[];
  valuations: Valuation[];
  invested: number;
  current: number;
  profit: number;
  return_pct: number | null;
  xirr: number | null;
  valued: boolean;
  last_updated: string | null;
  stale: boolean;
};
export type Overview = {
  month: string;
  as_of: string;
  currency: string;
  net_worth: number;
  breakdown: {
    cash: number;
    bank: number;
    savings: number;
    investment_cash: number;
    card_credit: number;
    negative_accounts: number;
    money: number;
    total_loans: number;
    assets: number;
    debt: number;
  };
  income: number;
  expense: number;
  savings_rate: number;
  loan_outstanding: number;
  card_outstanding: number;
  personal_lent: number;
  personal_borrowed: number;
  lender_receivable: number;
  lender_advance_credit: number;
  investment_profit: number;
  investment_return: number | null;
  total_invested: number;
  investment_value: number;
  accounts: (Account & { balance: number | null })[];
  loans: LoanView[];
  holdings: HoldingView[];
  categories: (Category & { total: number })[];
  history: {
    month: string;
    income: number;
    expense: number;
    net_worth: number;
    invested: number;
    value: number;
  }[];
  goals: (Goal & {
    saved: number;
    remaining: number;
    percent: number;
    monthly_required: number;
    overdue: boolean;
  })[];
  budgets: (Budget & { spent: number; remaining: number; percent: number; over: boolean })[];
  recent: Transaction[];
};
export function useOverview(month: string, userId: number, enabled = true) {
  const date = today();
  return useQuery({
    queryKey: ['overview', userId, month, date],
    queryFn: ({ signal }) =>
      api<Overview>(`/overview?month=${month}&today=${date}`, 'GET', undefined, signal),
    enabled,
  });
}
export function displayMonth(month: string) {
  return new Date(`${month}-01T12:00:00`).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });
}
export function validYear(year: string) {
  return /^\d{4}$/.test(year) && Number(year) >= 1900;
}
export async function download(path: string, filename: string) {
  const response = await fetch(`${base}${path}`, {
    credentials: 'same-origin',
    headers: { 'X-Finance-Timezone': timeZone },
  });
  if (!response.ok) throw new Error('Export failed. Please sign in and try again.');
  const url = URL.createObjectURL(await response.blob()),
    a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export function displayDate(value: string) {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${value.slice(0, 10)}T12:00:00`));
}
export const percent = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)}%`);
