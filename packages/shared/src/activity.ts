import { isIncoming } from './calculations';
import type { Transaction } from './schemas';

// Either side of a transfer can also arrive as a separate statement row.
// Matching a movement is a warning, never proof that two payments are identical.
export function movementKeys(
  row: Pick<Transaction, 'date' | 'amount' | 'type' | 'account_id' | 'to_account_id'>,
) {
  const prefix = row.date + '/' + row.amount + '/';
  const keys = [prefix + (isIncoming(row.type) ? 'in/' : 'out/') + row.account_id];
  if (row.to_account_id) keys.push(prefix + 'in/' + row.to_account_id);
  return keys;
}
