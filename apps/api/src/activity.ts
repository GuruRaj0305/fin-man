import {
  CASH_SHORTCUT,
  idSchema,
  inboxRevision,
  movementKeys,
  paymentReferenceSchema,
  transactionInput,
  type Dataset,
  type Transaction,
} from '@folio/shared';
import { z } from 'zod';
import { activityLedger, assert } from './data';

const identity = z.object({
  userId: z.number().int(),
  currency: z.string().length(3),
  inboxRevision: inboxRevision.optional(),
});
const draft = z.object({
  id: z.string().uuid(),
  reference: paymentReferenceSchema.optional(),
  distinct: z.boolean().default(false),
});
const account = z.union([idSchema, z.literal(CASH_SHORTCUT)]);
const entry = transactionInput.extend({
  account_id: account,
  to_account_id: account.nullable().default(null),
});
export const approvalInput = identity
  .extend({
    items: z
      .array(
        draft
          .extend({
            transaction: entry,
            accountEnding: z
              .string()
              .regex(/^\d{4}$/)
              .optional(),
          })
          .strict(),
      )
      .min(1)
      .max(500),
  })
  .strict();

export function checkWorkspace(
  identity: { userId: number; currency: string },
  userId: number,
  data: Dataset,
) {
  assert(
    identity.userId === userId && identity.currency === data.currency,
    'Workspace or currency changed. Reload Folio before approving.',
  );
}

export function movementGuard(data: Dataset) {
  const keys = new Set(activityLedger(data).transactions.flatMap(movementKeys));
  return (row: Parameters<typeof movementKeys>[0], distinct: boolean) => {
    for (const key of movementKeys(row)) {
      assert(
        distinct || !keys.has(key),
        'Possible duplicate. Refresh Activity and review this payment individually.',
      );
      keys.add(key);
    }
  };
}

export function approvedDraftIds(data: Dataset) {
  const ids = new Set<string>();
  for (const rows of [data.transactions, data.loan_collections, data.investment_entries])
    for (const row of rows) if (row.id.startsWith('smart_')) ids.add(row.id);
  return ids;
}

// Reuse the ordinary loan/holding routes and their domain checks. A stable
// primary key makes a retry of the same draft safe, even from another tab.
export function capturedBody(input: unknown, userId: number, data: Dataset) {
  if (!input || typeof input !== 'object' || !('capture' in input)) return { body: input };
  const { capture, ...body } = input;
  const meta = identity.merge(draft).strict().parse(capture);
  checkWorkspace(meta, userId, data);
  const id = 'smart_' + meta.id;
  assert(!approvedDraftIds(data).has(id), 'This draft was already approved.');
  return {
    body,
    id,
    reference: meta.reference,
    distinct: meta.distinct,
    inboxRevision: meta.inboxRevision,
    draftId: meta.id,
  };
}

export function checkCapture(
  data: Dataset,
  capture: ReturnType<typeof capturedBody>,
  row: { date: string; amount: number; account_id: string },
  type: Transaction['type'],
) {
  if (!capture.id) return;
  assert(
    data.accounts.find((a) => a.id === row.account_id)?.currency === data.currency,
    'Choose an account in the workspace currency',
  );
  movementGuard(data)({ ...row, type, to_account_id: null }, !!capture.distinct);
}
