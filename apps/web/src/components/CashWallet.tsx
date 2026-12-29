import { EntryDialog, EntryDate, Step, MoneyStep, Optional } from './EntryFlow';
import { useState } from 'react';
import { ArrowUpRight, ArrowDownLeft, CircleMinus } from 'lucide-react';
import type { Account, AccountDetail, Transaction } from '@folio/shared';
import { TransactionDialog } from './forms';
import { today, useSave } from '../lib';
import { useWorkspace } from '../App';
import { Field, Money, amount, str } from './ui';

export function CashLossDialog({
  wallet,
  existing,
  onClose,
}: {
  wallet: Account;
  existing?: Transaction;
  onClose: () => void;
}) {
  const save = useSave();
  const { data } = useWorkspace();
  return (
    <EntryDialog
      steps={!existing && ['amount']}
      title={existing ? 'Edit lost cash' : 'Record lost cash'}
      onClose={onClose}
      submit={existing ? 'Save changes' : 'Record loss'}
      submitDisabled={wallet.archived}
      onSubmit={(f) =>
        save.mutateAsync({
          path: '/cash-losses' + (existing ? '/' + existing.id : ''),
          method: existing ? 'PUT' : 'POST',
          body: {
            account_id: wallet.id,
            date: str(f, 'date'),
            amount: amount(f),
            note: str(f, 'note'),
          },
        })
      }
    >
      <Step id="review">
        <p className="hint">
          {wallet.name} ·{' '}
          {wallet.flexible_cash
            ? 'Your wallet has no running balance.'
            : 'This reduces your wallet balance.'}{' '}
          Losses stay separate from spending and budgets.
        </p>
      </Step>
      <MoneyStep
        value={existing?.amount}
        recent={data.cash_losses
          .filter((t) => t.account_id === wallet.id)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map((t) => t.amount)}
      />
      <Step id="review">
        <EntryDate max={today()} initial={existing?.date} />
        <Optional>
          <Field label="Note (optional)">
            <textarea rows={2} maxLength={1000} name="note" defaultValue={existing?.note} />
          </Field>
        </Optional>
        {wallet.archived && <p className="hint">Restore this wallet to edit the entry.</p>}
      </Step>
    </EntryDialog>
  );
}

export function RecordLoss({ wallet }: { wallet: Account }) {
  const [open, setOpen] = useState(false);
  if (wallet.archived) return null;
  return (
    <>
      <button
        type="button"
        className="text-btn cash-loss-button"
        disabled={!navigator.onLine}
        onClick={() => setOpen(true)}
      >
        <CircleMinus size={16} />
        Record lost cash
      </button>
      {open && <CashLossDialog wallet={wallet} onClose={() => setOpen(false)} />}
    </>
  );
}

export function CashSummary({
  wallet,
  stats,
}: {
  wallet: Account;
  stats?: AccountDetail['stats'];
}) {
  const { data, user } = useWorkspace();
  const [entry, setEntry] = useState<'expense' | 'income' | null>(null);
  const cutoff = today(),
    month = cutoff.slice(0, 7);
  let spent = 0,
    lost = 0,
    received = 0;
  for (const t of data.transactions) {
    if (t.account_id !== wallet.id || t.date > cutoff || !t.date.startsWith(month)) continue;
    if (t.type === 'expense') spent += t.amount;
    if (t.type === 'cash_loss') lost += t.amount;
    if (t.type === 'income') received += t.amount;
  }
  return (
    <div className="cash-summary">
      <small>This month</small>
      <div className="cash-figures">
        {(
          [
            ['Spent', spent],
            ['Income', received],
            ['Lost', lost],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>
              <Money value={value} currency={wallet.currency} />
            </strong>
          </div>
        ))}
      </div>
      {stats ? (
        <>
          {!wallet.archived && (
            <div className="cash-entry-actions">
              <button
                type="button"
                className="btn primary"
                disabled={!navigator.onLine}
                onClick={() => setEntry('expense')}
              >
                <ArrowUpRight size={17} />
                Spent cash
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={!navigator.onLine}
                onClick={() => setEntry('income')}
              >
                <ArrowDownLeft size={17} />
                Cash income
              </button>
              <RecordLoss wallet={wallet} />
            </div>
          )}
          <details className="cash-history-totals">
            <summary>All-time totals</summary>
            <dl>
              {Object.entries({
                Spent: stats.expense,
                Income: stats.income,
                Lost: stats.cash_lost ?? 0,
                'Transfers in': stats.transfer_in,
                'Transfers out': stats.transfer_out,
                'Loan payments received': stats.loan_in,
                'Loan payments sent': stats.loan_out,
              }).map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    <Money value={value} currency={wallet.currency} />
                  </dd>
                </div>
              ))}
            </dl>
            <p className="hint">
              This wallet stays out of net worth. Use Transfer for withdrawals and deposits so they
              update your bank without changing spending or income.
            </p>
          </details>
          {entry && (
            <TransactionDialog
              data={data}
              userId={user.id}
              defaultType={entry}
              defaultAccountId={wallet.id}
              guided
              onClose={() => setEntry(null)}
            />
          )}
        </>
      ) : (
        <RecordLoss wallet={wallet} />
      )}
    </div>
  );
}
