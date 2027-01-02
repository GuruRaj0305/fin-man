import { z } from 'zod';
import {
  CASH_SHORTCUT,
  currencySchema,
  dateSchema,
  idSchema,
  minor,
  paymentReferenceSchema,
  positiveMinor,
} from './schemas';

const id = idSchema.or(z.literal(''));
const account = id.or(z.literal(CASH_SHORTCUT));
const mask = z.string().regex(/^(?:\d{2,4})?$/);
const uuid = z.string().uuid();

// Only the fields needed to offer an optional rule on Android. The native
// queue also has a description, retry metadata and device-only fields.
export const activityAlert = z
  .object({
    source: z.string().max(255),
    app: z.string().max(255),
    merchant: z.string().max(120),
    direction: z.enum(['in', 'out']),
    amount: positiveMinor,
    mask,
    eligible: z.boolean(),
    needsReview: z.boolean().optional(),
  })
  .strict();

// Incomplete choices are allowed until approval, which uses the ledger's
// stricter validation. Raw messages, OCR text and files have no fields here.
export const activityDraft = z
  .object({
    id: uuid,
    source: z.enum(['text', 'screenshot', 'statement', 'notification']),
    kind: z.enum(['expense', 'income', 'transfer', 'refund', 'emi', 'collection', 'buy']),
    date: dateSchema.or(z.literal('')),
    amount: positiveMinor,
    amounts: z.array(positiveMinor).max(2000).optional(),
    note: z.string().max(500),
    reference: paymentReferenceSchema.optional(),
    account,
    category: id,
    destination: account,
    related: id,
    merchant: z.string().max(80),
    mask,
    warning: z.string().max(500),
    recurring: z.boolean(),
    checkKind: z.boolean().optional(),
    interest: minor.optional(),
    units: z.string().max(30).optional(),
    notification: activityAlert.optional(),
  })
  .strict();
export type ActivityDraft = z.infer<typeof activityDraft>;

export const activityMemory = z
  .object({
    merchants: z.record(
      z
        .string()
        .max(90)
        .regex(/^(expense|income|refund)\/.+$/),
      z.object({ category: idSchema }).strict(),
    ),
    accounts: z.record(z.string().regex(/^\d{4}$/), idSchema),
  })
  .strict();
export type ActivityMemory = z.infer<typeof activityMemory>;
export const emptyMemory = (): ActivityMemory => ({ merchants: {}, accounts: {} });
export type ActivityInbox = {
  revision: number;
  drafts: ActivityDraft[];
  memory: ActivityMemory;
};

export const inboxRevision = z.number().int().safe().nonnegative();
const drafts = z
  .array(activityDraft)
  .max(1000)
  .refine((rows) => new Set(rows.map((d) => d.id)).size === rows.length, 'Duplicate draft ID');
const inboxChange = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), drafts }).strict(),
  z.object({ action: z.literal('edit'), draft: activityDraft }).strict(),
  z.object({ action: z.literal('remove'), ids: z.array(uuid).min(1).max(1000) }).strict(),
  z.object({ action: z.literal('migrate'), drafts, memory: activityMemory }).strict(),
]);
export type InboxChange = z.infer<typeof inboxChange>;
export const inboxInput = z
  .object({
    userId: z.number().int().positive(),
    currency: currencySchema,
    revision: inboxRevision,
    change: inboxChange,
  })
  .strict();

export function learn(memory: ActivityMemory, d: ActivityDraft) {
  if (
    d.mask.length === 4 &&
    d.account &&
    d.account !== CASH_SHORTCUT &&
    d.kind !== 'transfer' &&
    d.kind !== 'buy'
  )
    memory.accounts[d.mask] = d.account;
  if (d.merchant && ['expense', 'income', 'refund'].includes(d.kind) && d.category) {
    memory.merchants[d.kind + '/' + d.merchant] = { category: d.category };
  }
}
