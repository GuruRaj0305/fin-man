import { z } from 'zod';

export const MAX_MONEY = 1_000_000_000_000;
export const currencies = [
  'INR',
  'USD',
  'EUR',
  'GBP',
  'AED',
  'AUD',
  'CAD',
  'CHF',
  'CNY',
  'SGD',
  'NZD',
  'SAR',
] as const;
export const currencySchema = z.enum(currencies);
export const currencyInput = z.object({ currency: currencySchema }).strict();
export const minor = z.number().int().safe().min(0).max(MAX_MONEY);
export const positiveMinor = minor.min(1);
export const signedMinor = z.number().int().safe().min(-MAX_MONEY).max(MAX_MONEY);
export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === v;
  }, 'Use a valid YYYY-MM-DD date');
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const EXPENSE_DATE_ERROR = 'Expense date must be today or earlier. Use the date you paid.';
const text = z.string().trim().min(1).max(120);
const timestamp = z.string().datetime();
const base = { id: idSchema, created_at: timestamp };
const privateLoanTerms = z.object({
  direction: z.enum(['lend', 'borrow']),
  counterparty_name: text,
  counterparty_kind: z.enum(['person', 'business']).default('person'),
  contact: z.string().trim().max(254).default(''),
  amount: positiveMinor,
  funding: z.enum(['payment', 'opening']),
  account_id: idSchema.nullable().default(null),
  date: dateSchema,
  due_date: dateSchema.nullable().default(null),
  note: z.string().trim().max(1000).default(''),
});
export const privateLoanInput = privateLoanTerms
  .extend({ id: z.string().uuid() })
  .strict()
  .superRefine((v, ctx) => {
    if ((v.funding === 'payment') !== !!v.account_id)
      ctx.addIssue({
        code: 'custom',
        path: ['account_id'],
        message: 'Select an account for a payment; an opening balance must not move cash',
      });
    if (v.due_date && v.due_date < v.date)
      ctx.addIssue({
        code: 'custom',
        path: ['due_date'],
        message: 'Due date must be on or after the payment or opening date',
      });
  });
export const privateLoanSchema = privateLoanTerms
  .extend({
    ...base,
    id: z.string().uuid(),
    currency: currencySchema,
    status: z.enum(['accepted', 'reversed']),
  })
  .strict();
export const privateRepaymentSchema = z
  .object({
    ...base,
    id: z.string().uuid(),
    loan_id: z.string().uuid(),
    amount: positiveMinor,
    account_id: idSchema,
    date: dateSchema,
    note: z.string().trim().max(1000).default(''),
    reversed: z.boolean(),
  })
  .strict();
export const privateCorrectionSchema = z
  .object({
    ...base,
    id: z.string().uuid(),
    loan_id: z.string().uuid(),
    repayment_id: z.string().uuid().nullable(),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();
export type PrivateLoanRecord = z.infer<typeof privateLoanSchema>;
export type PrivateRepaymentRecord = z.infer<typeof privateRepaymentSchema>;
export type PrivateCorrectionRecord = z.infer<typeof privateCorrectionSchema>;
const cardDay = z.number().int().min(1).max(31);
const limitTerms = z.object({ name: text, credit_limit: positiveMinor }).strict();
export const cardLimitInput = limitTerms.extend({
  card_ids: z
    .array(idSchema)
    .max(2000)
    .refine((ids) => new Set(ids).size === ids.length, 'Choose each card once'),
});
export const cardLimitSchema = limitTerms.extend(base);
export type CardLimit = z.infer<typeof cardLimitSchema>;
const lastFour = z.string().regex(/^(?:[0-9]{4})?$/);
export const cardTerms = z
  .object({
    credit_limit: positiveMinor,
    limit_id: idSchema.nullable().optional(),
    statement_day: cardDay,
    due_day: cardDay,
    opening_date: dateSchema,
    last_four: lastFour.default(''),
  })
  .strict();
export type CardTerms = z.infer<typeof cardTerms>;
export const accountInput = z
  .object({
    name: text,
    type: z.enum(['savings', 'bank', 'cash', 'loan', 'investment', 'credit_card']),
    card: cardTerms.optional(),
    account_last_four: lastFour.optional(),
    opening_balance: signedMinor.default(0),
    flexible_cash: z.boolean().default(false),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .default('INR'),
    archived: z.boolean().default(false),
    principal: minor.nullable().default(null),
    financed_fee: minor.default(0),
    opening_paid: minor.default(0),
    balance_date: dateSchema.nullable().default(null),
    first_due_date: dateSchema.nullable().default(null),
    rate_estimated: z.boolean().default(false),
    rate_bps: z.number().int().min(0).max(10000).nullable().default(null),
    tenure_months: z.number().int().min(1).max(600).nullable().default(null),
    emi: positiveMinor.nullable().default(null),
    start_date: dateSchema.nullable().default(null),
    lender: z.string().trim().max(120).nullable().default(null),
    on_behalf_of: text.nullable().default(null),
    proceeds_account_id: idSchema.nullable().default(null),
    sent_account_id: idSchema.nullable().default(null),
    sent_date: dateSchema.nullable().default(null),
  })
  .strict();
export const accountSchema = accountInput.extend(base);
export const categoryInput = z
  .object({ name: text, type: z.enum(['income', 'expense']), archived: z.boolean().default(false) })
  .strict();
export const categorySchema = categoryInput.extend(base);
// This shortcut is resolved to a real wallet on save. It is never a stored ID.
export const CASH_SHORTCUT = '@cash';
export const cashLossInput = z
  .object({
    account_id: idSchema,
    date: dateSchema,
    amount: positiveMinor,
    note: z.string().trim().max(1000).default(''),
  })
  .strict();
// Keep leading zeroes. Never accept arbitrary receipt text or account handles.
export const paymentReferenceSchema = z
  .string()
  .trim()
  .min(6)
  .max(64)
  .regex(/^(?=.*[0-9])[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*$/)
  .transform((s) => s.toUpperCase());
const referenceField = { payment_reference: paymentReferenceSchema.optional() };
export const transactionInput = z
  .object({
    date: dateSchema,
    type: z.enum(['income', 'expense', 'transfer', 'refund']),
    amount: positiveMinor,
    account_id: idSchema,
    to_account_id: idSchema.nullable().default(null),
    category_id: idSchema.nullable().default(null),
    note: z.string().trim().max(1000).default(''),
    tags: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  })
  .strict();
// Shared-loan postings are read-only projections, never accepted by transactionInput.
export const transactionTypes = [
  'income',
  'expense',
  'transfer',
  'refund',
  'loan_lent',
  'loan_borrowed',
  'loan_repayment_in',
  'loan_repayment_out',
  'emi_collection',
  'emi_return',
  'emi_payment',
  'emi_proceeds',
  'emi_forwarded',
  'cash_loss',
] as const;
export const transactionSchema = transactionInput
  .extend({
    ...base,
    ...referenceField,
    type: z.enum(transactionTypes),
    personal_loan_id: idSchema.optional(),
    for_loan_id: idSchema.optional(),
    loan_mode: z.enum(['shared', 'private']).optional(),
    note: z.string().trim().max(1200),
  })
  .superRefine((entry, context) => {
    if (!entry.personal_loan_id && entry.note.length > 1000)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['note'],
        message: 'Notes must be at most 1000 characters',
      });
  });
export const collectionInput = z
  .object({
    date: dateSchema,
    amount: positiveMinor,
    kind: z.enum(['received', 'returned']).default('received'),
    account_id: idSchema,
    note: z.string().trim().max(500).default(''),
  })
  .strict();
export const collectionSchema = collectionInput.extend({
  ...base,
  ...referenceField,
  loan_id: idSchema,
});
export const paymentInput = z
  .object({
    date: dateSchema,
    amount: positiveMinor,
    kind: z.enum(['emi', 'prepayment']),
    interest: minor.optional(),
    account_id: idSchema,
  })
  .strict();
export const paymentSchema = z
  .object({
    id: idSchema,
    loan_id: idSchema,
    transaction_id: idSchema,
    date: dateSchema,
    amount: positiveMinor,
    kind: z.enum(['emi', 'prepayment']),
    principal: minor,
    interest: minor,
    allocation: z.enum(['auto', 'manual']).default('auto'),
    created_at: timestamp,
  })
  .strict();
export const holdingInput = z
  .object({
    name: text,
    asset_type: z.enum(['stock', 'mutual_fund', 'fd', 'gold', 'crypto', 'other']),
    units: z
      .string()
      .regex(/^\d+(\.\d{1,8})?$/)
      .max(30)
      .nullable()
      .default(null),
  })
  .strict();
export const holdingSchema = holdingInput.extend(base);
export const entryInput = z
  .object({
    date: dateSchema,
    kind: z.enum(['buy', 'sell']),
    amount: positiveMinor,
    units: z
      .string()
      .regex(/^\d+(\.\d{1,8})?$/)
      .max(30)
      .nullable()
      .default(null),
  })
  .strict();
export const entrySchema = entryInput.extend({ ...base, ...referenceField, holding_id: idSchema });
export const valuationInput = z.object({ date: dateSchema, value: minor }).strict();
export const valuationSchema = valuationInput.extend({ ...base, holding_id: idSchema });
export const goalInput = z
  .object({
    name: text,
    target_amount: positiveMinor,
    target_date: dateSchema,
    account_id: idSchema.nullable().default(null),
  })
  .strict();
export const goalSchema = goalInput.extend(base);
export const contributionInput = z
  .object({
    date: dateSchema,
    amount: positiveMinor,
    note: z.string().trim().max(1000).default(''),
  })
  .strict();
export const contributionSchema = contributionInput.extend({ ...base, goal_id: idSchema });
export const budgetInput = z
  .object({ category_id: idSchema, month: monthSchema, amount: positiveMinor })
  .strict();
export const budgetSchema = budgetInput.extend(base);
// Store Indian mobile numbers in one canonical local format, including for search.
export const mobileSchema = z
  .string()
  .trim()
  .max(24)
  .transform((value) => value.replace(/[ -]/g, '').replace(/^(?:\+?91|0)(?=[6-9]\d{9}$)/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number.'));
const mobileInput = z.object({ mobile: mobileSchema }).strict();
const otpChannel = z.enum(['whatsapp', 'sms']);
export type OtpChannel = z.infer<typeof otpChannel>;
export const otpRequestInput = mobileInput.extend({ channel: otpChannel.optional() });
export const otpVerifyInput = mobileInput.extend({
  challenge_id: z.string().uuid(),
  code: z.string().regex(/^\d{6}$/),
});
export const registrationInput = mobileInput.extend({
  name: text,
  ticket: z.string().uuid(),
});
export const profileInput = registrationInput.pick({ name: true });
export const interests = [
  'transactions',
  'accounts',
  'cards',
  'loans',
  'personal',
  'investments',
  'planning',
] as const;
export type Interest = (typeof interests)[number];
export const onboardingInput = z
  .object({
    stage: z.enum(['interests', 'account', 'guide', 'dismissed']),
    interests: z
      .array(z.enum(interests))
      .max(interests.length)
      .refine((values) => new Set(values).size === values.length, 'Choose each interest once.'),
  })
  .strict();
export type Onboarding = z.infer<typeof onboardingInput>;
export type SessionSummary = {
  other_sessions: number;
  last_login_at: string | null;
};
export type OtpChallenge = {
  challenge_id: string;
  resend_after: number;
  expires_in: number;
  delivery: OtpChannel | 'console' | 'test';
};
export type OtpResult = { ok: true } | { ticket: string };
export type User = {
  id: number;
  name: string;
  mobile: string | null;
  role: 'admin' | 'user';
  created_at: string;
  last_login_at: string | null;
};
export type AuthStatus = {
  otp_channels?: OtpChannel[];
  needs_setup: boolean;
  authenticated: boolean;
  user: (User & { onboarding?: Onboarding }) | null;
};
export type UserMonitor = {
  data: (User & { active_sessions: number })[];
  total: number;
  page: number;
  limit: number;
  stats: { users: number; admins: number; signed_in_users: number };
};
export const listQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(1000).default(50),
});
export const transactionQuery = listQuery.extend({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  account_id: idSchema.optional(),
  category_id: idSchema.optional(),
  type: z.enum(transactionTypes).optional(),
  search: z.string().max(200).optional(),
});
export const tagSearchQuery = z
  .object({
    search: z
      .string()
      .trim()
      .max(40)
      .refine(
        (value) =>
          [...value].every((character) => {
            const code = character.charCodeAt(0);
            return code >= 32 && code !== 127;
          }),
        'Use printable characters',
      )
      .default(''),
    limit: z.coerce.number().int().min(1).max(20).default(8),
    exclude: z.array(z.string().trim().max(40)).max(12).default([]),
  })
  .strict();
export type TagSuggestion = { tag: string; similar: boolean };
export type TagSuggestions = { data: TagSuggestion[] };
export const datasetSchema = z
  .object({
    currency: currencySchema.default('INR'),
    card_limits: z.array(cardLimitSchema).max(2000).default([]),
    accounts: z.array(accountSchema).max(2000),
    categories: z.array(categorySchema).max(2000),
    transactions: z.array(transactionSchema).max(50000),
    loan_payments: z.array(paymentSchema).max(10000),
    cash_losses: z.array(cashLossInput.extend(base)).max(20000).default([]),
    loan_collections: z.array(collectionSchema).max(20000).default([]),
    // Read-only links. A private import never creates or edits a mutual agreement.
    plan_links: z
      .array(
        z
          .object({
            id: idSchema,
            plan_id: idSchema.nullable(),
            amount: positiveMinor,
            date: dateSchema,
            status: z.enum(['accepted', 'pending']),
            cash_received: minor,
          })
          .strict(),
      )
      .default([]),
    private_loans: z.array(privateLoanSchema).max(10000).default([]),
    private_repayments: z.array(privateRepaymentSchema).max(20000).default([]),
    private_corrections: z.array(privateCorrectionSchema).max(20000).default([]),
    holdings: z.array(holdingSchema).max(2000),
    investment_entries: z.array(entrySchema).max(10000),
    valuations: z.array(valuationSchema).max(20000),
    goals: z.array(goalSchema).max(2000),
    contributions: z.array(contributionSchema).max(10000),
    budgets: z.array(budgetSchema).max(10000),
  })
  .strict();
export const backupSchema = z
  .object({ version: z.literal(1), exported_at: timestamp, data: datasetSchema })
  .strict();
export const importSchema = z
  .object({
    mode: z.enum(['replace', 'merge']),
    confirmation: z.enum(['REPLACE', 'MERGE']),
    backup: backupSchema,
  })
  .strict()
  .refine((v) => v.confirmation === v.mode.toUpperCase(), 'Confirmation must match import mode');
export type Account = z.infer<typeof accountSchema> & { balance?: number | null };
export type Category = z.infer<typeof categorySchema>;
export type YearlyReport = {
  currency: string;
  income: number;
  expense: number;
  categories: (Category & { amount: number })[];
  history: { month: string; income: number; expense: number }[];
};
export type Transaction = z.infer<typeof transactionSchema>;
export type TransactionWithBalances = Transaction & {
  balance_before: number | null;
  balance_after: number | null;
  to_balance_before: number | null;
  to_balance_after: number | null;
};
export type Payment = z.infer<typeof paymentSchema>;
export type LoanCollection = z.infer<typeof collectionSchema>;
export type Holding = z.infer<typeof holdingSchema>;
export type Entry = z.infer<typeof entrySchema>;
export type Valuation = z.infer<typeof valuationSchema>;
export type Goal = z.infer<typeof goalSchema>;
export type AccountDetail = {
  account: Account & { balance: number | null };
  stats: {
    income: number;
    expense: number;
    transfer_in: number;
    transfer_out: number;
    loan_in: number;
    loan_out: number;
    cash_lost?: number;
    transaction_count: number;
  };
  goals: Goal[];
  delete_reason: string | null;
};
export type Contribution = z.infer<typeof contributionSchema>;
export type Budget = z.infer<typeof budgetSchema>;
export type Dataset = z.infer<typeof datasetSchema>;
export type Backup = z.infer<typeof backupSchema>;
export type Page<T> = { data: T[]; total: number; page: number; limit: number };
