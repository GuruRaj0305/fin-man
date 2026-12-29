import { EntryDialog, EntryDate, Step, MoneyStep, PickStep } from './EntryFlow';
import { useState } from 'react';
import { EXPENSE_DATE_ERROR, loanTrackingStart, monthlyInterest, toMinor } from '@folio/shared';
import { useWorkspace } from '../App';
import { today, useSave, type LoanView } from '../lib';
import { AccountPicker } from './AccountPicker';
import { Money, amount, str } from './ui';

function readMoney(input: string) {
  try {
    return toMinor(input);
  } catch {
    return null;
  }
}
function interestPortion(split: string, amount: number, value: number, outstanding: number) {
  if (split === 'remaining') return amount - (outstanding - value);
  if (split === 'principal') return amount - value;
  if (split === 'interest') return value;
  return 0;
}

export function LoanPaymentDialog({ detail, onClose }: { detail: LoanView; onClose: () => void }) {
  const { data } = useWorkspace(),
    save = useSave();
  const { loan, outstanding } = detail;
  const accounts = data.accounts.filter(
    (a) => !a.archived && a.type !== 'loan' && !a.card && a.currency === loan.currency,
  );
  const earliest = detail.payments.at(-1)?.date ?? loanTrackingStart(loan);
  const automatic = loan.rate_bps === null ? null : monthlyInterest(outstanding, loan.rate_bps);
  const initial =
    detail.coverage?.next_amount ??
    (loan.emi === null
      ? undefined
      : automatic === null
        ? loan.emi
        : Math.min(loan.emi, outstanding + automatic));
  const [account, setAccount] = useState(''),
    [date, setDate] = useState(today());
  const [kind, setKind] = useState('emi');
  const [split, setSplit] = useState(automatic === null ? 'remaining' : 'auto');
  const [paid, setPaid] = useState<number | null>(initial ?? null);
  const [portion, setPortion] = useState<number | null>(null);
  const manual = kind === 'emi' && split !== 'auto';
  const needsAmount = manual && split !== 'zero';
  const interest =
    kind === 'prepayment'
      ? 0
      : !manual
        ? automatic
        : paid === null || (needsAmount && portion === null)
          ? null
          : interestPortion(split, paid, portion ?? 0, outstanding);
  const principal = interest === null || paid === null ? null : paid - interest;
  const invalid =
    principal !== null &&
    (principal < 0 || principal > outstanding || interest! < 0 || (!manual && principal === 0));
  return (
    <EntryDialog
      steps={[
        'amount',
        accounts.length !== 1 && 'account',
        kind === 'emi' && 'split',
        needsAmount && 'portion',
      ]}
      title={'Record payment · ' + loan.name}
      onClose={onClose}
      submit="Record payment"
      submitDisabled={
        invalid ||
        !date ||
        date < earliest ||
        date > today() ||
        !accounts.some((a) => a.id === account)
      }
      onSubmit={async (f) => {
        const total = amount(f);
        await save.mutateAsync({
          path: '/loans/' + loan.id + '/payments',
          body: {
            date,
            amount: total,
            kind,
            account_id: str(f, 'account_id'),
            ...(manual
              ? {
                  interest: interestPortion(
                    split,
                    total,
                    needsAmount ? amount(f, 'portion') : 0,
                    outstanding,
                  ),
                }
              : {}),
          },
        });
      }}
    >
      <Step id="amount" auto>
        <div className="credit-row loan-payment-balance">
          Outstanding principal{' '}
          <strong>
            <Money value={outstanding} />
          </strong>
        </div>
      </Step>
      <PickStep
        id="amount"
        segmented
        label="Payment type"
        name="kind"
        value={kind}
        onValue={setKind}
        options={[
          { value: 'emi', label: 'EMI · full or partial' },
          { value: 'prepayment', label: 'Prepayment · principal only' },
        ]}
      />
      <MoneyStep
        value={initial}
        onValue={(v) => setPaid(readMoney(v))}
        recent={detail.payments.map((p) => p.amount)}
        suggestions={[initial ?? 0, outstanding, 50000, 100000, 200000, 500000]}
      />
      {kind === 'emi' && (
        <>
          <PickStep
            id="split"
            label="Payment split"
            value={split}
            onValue={(v) => {
              if (v !== split) {
                setSplit(v);
                setPortion(null);
              }
            }}
            options={[
              ...(automatic !== null
                ? [
                    {
                      value: 'auto',
                      label: loan.rate_estimated
                        ? 'Use estimated rate'
                        : 'Calculate from annual rate',
                    },
                  ]
                : []),
              { value: 'remaining', label: 'I know the balance after payment' },
              { value: 'principal', label: 'I know the principal paid' },
              { value: 'interest', label: 'I know the interest paid' },
              { value: 'zero', label: 'Entire amount goes to principal' },
            ]}
          />
          {needsAmount && (
            <MoneyStep
              id="portion"
              key={split}
              label={
                split === 'remaining'
                  ? 'Principal remaining after payment'
                  : split === 'principal'
                    ? 'Principal paid'
                    : 'Interest paid'
              }
              name="portion"
              min="0"
              onValue={(v) => setPortion(readMoney(v))}
            />
          )}
        </>
      )}
      <Step id="review">
        {invalid ? (
          <p role="alert" className="form-error">
            Check the split. Interest cannot exceed the payment, and principal cannot exceed the
            outstanding balance.
          </p>
        ) : (
          principal !== null && (
            <div className="loan-opening">
              <div className="credit-row">
                <span>Principal paid</span>
                <strong>
                  <Money value={principal} />
                </strong>
              </div>
              <div className="credit-row">
                <span>Interest</span>
                <strong>
                  <Money value={interest} />
                </strong>
              </div>
              <div className="credit-row">
                <span>Remaining principal</span>
                <strong>
                  <Money value={outstanding - principal} />
                </strong>
              </div>
            </div>
          )
        )}
      </Step>
      <AccountPicker
        label="Paid from"
        accounts={accounts}
        value={account}
        onChange={setAccount}
        error={!accounts.length ? 'Add an active account in the loan currency first.' : undefined}
      />
      <Step id="review">
        <EntryDate
          label="Payment date"
          min={earliest}
          max={today()}
          value={date}
          onValue={setDate}
          error={
            date > today()
              ? EXPENSE_DATE_ERROR
              : date && date < earliest
                ? 'Choose a date on or after ' + earliest
                : undefined
          }
        />
        {kind === 'emi' && split === 'auto' && (
          <p className="hint">
            Each automatic EMI includes one month of interest. For a payment made in parts, use the
            actual split shown by your lender.
          </p>
        )}
        <p className="hint">
          {loan.on_behalf_of
            ? 'This updates the lender balance and the amount you covered for ' +
              loan.on_behalf_of +
              '. Collections are recorded separately.'
            : 'The full payment is recorded as one expense.'}{' '}
          Only the principal reduces your debt. Enter payments in date order.
        </p>
      </Step>
    </EntryDialog>
  );
}
