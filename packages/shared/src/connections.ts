import { z } from 'zod';
import { dateSchema, idSchema, positiveMinor, emailSchema } from './schemas';

export const personSearch = z.object({ email: emailSchema }).strict();
export const PERSON_SEARCH_EMAIL_ERROR =
  'Enter a complete email address, such as friend@example.com.';
export const connectionInput = z.object({ user_id: z.number().int().positive().safe() }).strict();
export const personalLoanInput = z
  .object({
    id: z.string().uuid(),
    connection_id: idSchema,
    direction: z.enum(['lend', 'borrow']),
    amount: positiveMinor,
    account_id: idSchema,
    date: dateSchema,
    due_date: dateSchema.nullable().default(null),
    note: z.string().trim().max(1000).default(''),
  })
  .strict()
  .refine((v) => !v.due_date || v.due_date >= v.date, {
    message: 'Due date must be on or after the payment date',
    path: ['due_date'],
  });
export const loanAcceptInput = z.object({ account_id: idSchema }).strict();
export const personalRepaymentInput = z
  .object({
    id: z.string().uuid(),
    amount: positiveMinor,
    account_id: idSchema,
    date: dateSchema,
    note: z.string().trim().max(1000).default(''),
  })
  .strict();
export const reversalInput = z
  .object({
    id: z.string().uuid(),
    repayment_id: idSchema.nullable(),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();
export type Person = { id: number; name: string; email: string };
export type ConnectionStatus =
  | 'pending'
  | 'accepted'
  | 'rejected'
  | 'cancelled'
  | 'removed'
  | 'blocked';
export type Connection = {
  id: string;
  requester_id: number;
  recipient_id: number;
  status: ConnectionStatus;
  can_request: boolean;
  person: Person;
  created_at: string;
  updated_at: string;
};
export type RequestStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled';
export type PersonalRepayment = {
  id: string;
  proposer_id: number;
  amount: number;
  date: string;
  note: string;
  status: RequestStatus;
  reversed: boolean;
  own_account_id: string | null;
  created_at: string;
  responded_at: string | null;
};
export type PersonalReversal = {
  id: string;
  requester_id: number;
  repayment_id: string | null;
  reason: string;
  status: RequestStatus;
  created_at: string;
  responded_at: string | null;
};
export type PersonalLoan = {
  tracking: 'shared' | 'private';
  funding?: 'payment' | 'opening';
  installment?: { plan_id: string | null; disbursed: number };
  counterparty_kind?: 'person' | 'business';
  contact?: string;
  id: string;
  connection_id: string | null;
  creator_id: number;
  lender: { id: number | null; name: string; email: string | null };
  borrower: { id: number | null; name: string; email: string | null };
  amount: number;
  currency: string;
  date: string;
  due_date: string | null;
  note: string;
  status: RequestStatus | 'reversed';
  outstanding: number;
  repaid: number;
  overdue: boolean;
  own_account_id: string | null;
  created_at: string;
  responded_at: string | null;
  repayments: PersonalRepayment[];
  reversals: PersonalReversal[];
};
