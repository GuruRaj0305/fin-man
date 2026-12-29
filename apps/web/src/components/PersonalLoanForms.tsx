import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  dateSchema,
  type Connection,
  type PersonalLoan,
  type PersonalRepayment,
} from '@folio/shared';
import { useWorkspace } from '../App';
import { today, useSave, displayDate } from '../lib';
import { Dialog, Field, AmountField, Money, amount, str } from './ui';
import { AccountPicker } from './AccountPicker';

export function SocialAction({
  path,
  children,
  danger = false,
  confirmation,
  appearance = 'secondary',
  onDone,
}: {
  path: string;
  children: string;
  danger?: boolean;
  confirmation?: string;
  appearance?: 'primary' | 'secondary' | 'text';
  onDone?: () => void;
}) {
  const save = useSave(),
    [open, setOpen] = useState(false);
  return (
    <>
      <button
        className={
          appearance === 'text'
            ? `text-btn ${danger ? 'danger' : ''}`
            : `btn ${danger ? 'danger' : appearance}`
        }
        disabled={save.isPending || !navigator.onLine}
        onClick={async () => {
          if (confirmation) return setOpen(true);
          try {
            await save.mutateAsync({ path });
            onDone?.();
          } catch {
            // The mutation error is displayed below.
          }
        }}
      >
        {children}
      </button>
      {!confirmation && save.error && (
        <p className="form-error" role="alert">
          {save.error.message}
        </p>
      )}
      {open && (
        <Dialog
          title={`${children}?`}
          submit={children}
          submitVariant={danger ? 'danger' : 'primary'}
          onClose={() => setOpen(false)}
          onSubmit={async () => {
            await save.mutateAsync({ path });
            onDone?.();
          }}
        >
          <p>{confirmation}</p>
        </Dialog>
      )}
    </>
  );
}
function useOwnAccount(currency: string, defaultId?: string | null) {
  const { data } = useWorkspace(),
    accounts = data.accounts.filter(
      (a) => !a.archived && ['bank', 'savings', 'cash'].includes(a.type) && a.currency === currency,
    ),
    [id, setId] = useState(() =>
      accounts.some((a) => a.id === defaultId) ? defaultId! : (accounts[0]?.id ?? ''),
    );
  return { accounts, id, setId, valid: accounts.some((a) => a.id === id) };
}
function OwnAccount({
  choice,
  label,
}: {
  choice: ReturnType<typeof useOwnAccount>;
  label: string;
}) {
  return (
    <AccountPicker
      accounts={choice.accounts}
      label={label}
      value={choice.id}
      onChange={choice.setId}
      error={
        !choice.accounts.length
          ? 'Add an active bank, savings or cash account first.'
          : choice.id && !choice.valid
            ? 'This account is unavailable. Choose another active account.'
            : undefined
      }
    />
  );
}

export function PersonalLoanDialog({
  connections,
  initialConnection,
  initialTracking,
  onClose,
}: {
  connections: Connection[];
  initialConnection?: string;
  initialTracking?: 'shared' | 'private';
  onClose: () => void;
}) {
  const { data } = useWorkspace(),
    save = useSave(),
    [id] = useState(() => crypto.randomUUID()),
    [tracking, setTracking] = useState<'shared' | 'private'>(
      initialTracking ?? (initialConnection || connections.length ? 'shared' : 'private'),
    ),
    [direction, setDirection] = useState<'lend' | 'borrow'>('lend'),
    [funding, setFunding] = useState<'payment' | 'opening'>('payment'),
    [date, setDate] = useState(today()),
    [due, setDue] = useState(''),
    [person, setPerson] = useState(
      initialConnection ?? (connections.length === 1 ? connections[0].id : ''),
    ),
    [locked, setLocked] = useState(!!initialConnection || connections.length === 1);
  const account = useOwnAccount(data.currency);
  const privateRecord = tracking === 'private',
    opening = privateRecord && funding === 'opening',
    selected = connections.find((c) => c.id === person),
    dateError = date > today() ? 'Use today or an earlier date.' : undefined,
    dueError =
      due && due < date ? 'Due date must be on or after the payment or opening date.' : undefined;
  return (
    <Dialog
      title={privateRecord ? 'Record a private loan' : 'Request a personal loan'}
      submit={privateRecord ? 'Save loan' : 'Send loan request'}
      onClose={onClose}
      submitDisabled={
        (!opening && !account.valid) ||
        (!privateRecord && !selected) ||
        !dateSchema.safeParse(date).success ||
        !!dateError ||
        !!dueError ||
        (!!due && !dateSchema.safeParse(due).success)
      }
      onSubmit={(f) =>
        save.mutateAsync({
          path: privateRecord ? '/private-loans' : '/personal-loans',
          body: {
            id,
            direction,
            amount: amount(f),
            account_id: opening ? null : str(f, 'account_id'),
            date,
            due_date: due || null,
            note: str(f, 'note'),
            ...(privateRecord
              ? {
                  counterparty_name: str(f, 'counterparty_name'),
                  counterparty_kind: str(f, 'counterparty_kind'),
                  contact: str(f, 'contact'),
                  funding,
                }
              : { connection_id: person }),
          },
        })
      }
    >
      <div className="loan-tracking-options" role="group" aria-label="How to track this loan">
        <button type="button" aria-pressed={!privateRecord} onClick={() => setTracking('shared')}>
          <strong>With a connection</strong>
          <span>Both people confirm payments</span>
        </button>
        <button type="button" aria-pressed={privateRecord} onClick={() => setTracking('private')}>
          <strong>Private record</strong>
          <span>Manage it yourself, for anyone</span>
        </button>
      </div>
      <Field label="Loan direction">
        <select
          value={direction}
          onChange={(e) => setDirection(e.target.value as 'lend' | 'borrow')}
        >
          <option value="lend">I lent money</option>
          <option value="borrow">I borrowed money</option>
        </select>
      </Field>
      {privateRecord ? (
        <>
          <div className="form-grid loan-party-fields">
            <Field label="Person or business name">
              <input
                name="counterparty_name"
                required
                maxLength={120}
                placeholder="Who is this loan with?"
              />
            </Field>
            <Field label="Person or business">
              <select name="counterparty_kind">
                <option value="person">Person</option>
                <option value="business">Business or other lender</option>
              </select>
            </Field>
          </div>
          <Field
            label="Contact (optional)"
            hint="For your reference. No invitation or message is sent."
          >
            <input name="contact" maxLength={254} placeholder="Phone, email or another reference" />
          </Field>
          <Field label="How should this affect your account?">
            <select
              value={funding}
              onChange={(e) => setFunding(e.target.value as 'payment' | 'opening')}
            >
              <option value="payment">Record a payment — update my account</option>
              <option value="opening">Existing balance — no cash movement</option>
            </select>
          </Field>
          {opening && (
            <p className="hint loan-form-notice">
              Use this when the original payment is already reflected in your finances. Enter only
              the amount still owed on the opening date; add later repayments here.
            </p>
          )}
        </>
      ) : selected && locked ? (
        <div className="loan-selected-person">
          <div>
            <small>Selected connection</small>
            <strong>{selected.person.name}</strong>
            <span className="user-email">{selected.person.email}</span>
          </div>
          <button type="button" className="text-link" onClick={() => setLocked(false)}>
            Change person
          </button>
        </div>
      ) : (
        <Field
          label="Connected person"
          error={
            !connections.length
              ? 'An accepted connection is needed for a shared record. Choose Private record to manage a loan yourself.'
              : undefined
          }
        >
          <select
            value={person}
            required
            onChange={(e) => {
              setPerson(e.target.value);
            }}
          >
            <option value="">Choose a connection</option>
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.person.name} · {c.person.email}
              </option>
            ))}
          </select>
        </Field>
      )}
      {!privateRecord && !connections.length && (
        <Link className="text-link" to="/connections" onClick={onClose}>
          Manage connections
        </Link>
      )}
      <AmountField label={opening ? 'Outstanding at start' : 'Amount'} />
      {!opening && (
        <OwnAccount choice={account} label={direction === 'lend' ? 'Paid from' : 'Received into'} />
      )}

      <div className="form-grid">
        <Field label={opening ? 'Opening date' : 'Payment date'} error={dateError}>
          <input
            type="date"
            required
            max={today()}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <Field label="Due date (optional)" error={dueError || undefined}>
          <input type="date" min={date} value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
      </div>
      <Field label={privateRecord ? 'Private note' : 'Shared note'}>
        <textarea
          name="note"
          maxLength={1000}
          placeholder={
            privateRecord ? 'Details for your records' : 'What should the other person know?'
          }
        />
      </Field>
      <p className="hint">
        {privateRecord
          ? opening
            ? 'Only your record of money owed changes now. Future repayments update the account you select. This record stays private and requires no approval.'
            : 'Record money already paid. Your selected account and money owed update immediately. This record stays private and requires no approval.'
          : 'Record money already paid. Both balances update after the other person confirms and selects their own account. Their account details stay private.'}
      </p>
      <p className="hint">
        {privateRecord
          ? 'This record tracks principal. Record any interest or fees separately as income or expenses.'
          : 'Shared records are interest-free.'}{' '}
        For borrowing with interest and EMI schedules,{' '}
        <Link className="text-link" to="/loans?new=1" onClick={onClose}>
          use Bank & lender loans
        </Link>
        . Folio does not transfer money. A private record stays separate if the person joins Folio
        later; do not record the same payment twice.
      </p>
    </Dialog>
  );
}
export function ConfirmPersonalPayment({
  loan,
  payment,
  onClose,
}: {
  loan: PersonalLoan;
  payment?: PersonalRepayment;
  onClose: () => void;
}) {
  const { user } = useWorkspace(),
    save = useSave(),
    incoming = payment ? loan.lender.id === user.id : loan.borrower.id === user.id,
    account = useOwnAccount(loan.currency),
    date = payment?.date ?? loan.date;
  const [recordReceipt, setRecordReceipt] = useState(false);
  const plan = !payment && loan.installment;
  const opening = !!plan && !recordReceipt;
  return (
    <Dialog
      title={payment ? 'Confirm repayment' : 'Accept loan request'}
      submit={payment ? 'Confirm repayment' : 'Accept loan'}
      onClose={onClose}
      submitDisabled={(!opening && !account.valid) || date > today()}
      onSubmit={(f) =>
        save.mutateAsync({
          path: payment
            ? `/personal-loans/${loan.id}/repayments/${payment.id}/accept`
            : `/personal-loans/${loan.id}/accept`,
          body: opening ? {} : { account_id: str(f, 'account_id') },
        })
      }
    >
      {plan ? (
        <>
          <p>
            You agree to repay{' '}
            <strong>
              <Money value={loan.amount} />
            </strong>{' '}
            including interest and fees. Your friend handles lender payments.
          </p>
          {plan.disbursed > 0 && (
            <label className="loan-check">
              <input
                type="checkbox"
                checked={recordReceipt}
                onChange={(e) => setRecordReceipt(e.target.checked)}
              />
              Record <Money value={plan.disbursed} /> received on {displayDate(date)}
            </label>
          )}
          <p className="hint">
            Leave cash unchanged if you already recorded the money or received a purchase directly.
          </p>
        </>
      ) : (
        <p>
          {incoming ? 'Confirm you received' : 'Confirm you paid'}{' '}
          <strong>
            <Money value={payment?.amount ?? loan.amount} currency={loan.currency} />
          </strong>{' '}
          on {displayDate(date)}.
        </p>
      )}
      {!opening && <OwnAccount choice={account} label={incoming ? 'Received into' : 'Paid from'} />}
      {date > today() && (
        <p className="form-error" role="alert">
          This payment date is in the future in your time zone. Confirm it on or after that date.
        </p>
      )}
      {!plan && (
        <p className="hint">
          Your selected account and the other person’s selected account will update together. Your
          bank details and balance stay private. Confirm only if this payment has happened and has
          not already been recorded elsewhere.
        </p>
      )}
    </Dialog>
  );
}
export function PersonalRepaymentDialog({
  loan,
  suggested,
  onClose,
}: {
  loan: PersonalLoan;
  suggested?: number;
  onClose: () => void;
}) {
  const { user } = useWorkspace(),
    save = useSave(),
    [id] = useState(() => crypto.randomUUID()),
    [date, setDate] = useState(today()),
    [value, setValue] = useState(''),
    incoming = user.id === loan.lender.id,
    account = useOwnAccount(loan.currency, loan.own_account_id);
  const minDate = loan.repayments
      .filter((p) => p.status === 'accepted' && !p.reversed)
      .reduce((d, p) => (p.date > d ? p.date : d), loan.date),
    error =
      date > today()
        ? 'Use today or an earlier date.'
        : date < minDate
          ? 'Use the latest confirmed payment date or later.'
          : undefined;
  const tooMuch = Number(value) > loan.outstanding / 100;
  return (
    <Dialog
      title="Record a repayment"
      submit={loan.tracking === 'private' ? 'Save repayment' : 'Send repayment request'}
      onClose={onClose}
      submitDisabled={!account.valid || !dateSchema.safeParse(date).success || !!error || tooMuch}
      onSubmit={(f) =>
        save.mutateAsync({
          path: `${loan.tracking === 'private' ? '/private-loans' : '/personal-loans'}/${loan.id}/repayments`,
          body: {
            id,
            amount: amount(f),
            account_id: str(f, 'account_id'),
            date,
            note: str(f, 'note'),
          },
        })
      }
    >
      <p>
        Outstanding{' '}
        <strong>
          <Money value={loan.outstanding} currency={loan.currency} />
        </strong>
        . Partial repayments are welcome.
      </p>
      <AmountField value={suggested || undefined} onChange={(e) => setValue(e.target.value)} />
      {loan.tracking === 'private' && (
        <p className="hint">Enter only principal repaid. Record interest and fees separately.</p>
      )}
      {tooMuch && (
        <p className="form-error" role="alert">
          Repayment cannot exceed the outstanding amount.
        </p>
      )}
      <OwnAccount choice={account} label={incoming ? 'Received into' : 'Paid from'} />
      <Field label="Repayment date" error={error}>
        <input
          type="date"
          min={minDate}
          max={today()}
          value={date}
          required
          onChange={(e) => setDate(e.target.value)}
        />
      </Field>
      <Field label={loan.tracking === 'private' ? 'Private note' : 'Shared note'}>
        <textarea name="note" maxLength={1000} />
      </Field>
      <p className="hint">
        {loan.tracking === 'private'
          ? 'This repayment updates your selected account and outstanding principal immediately. No approval or notification is needed.'
          : 'The other person must confirm this payment and select their own account. Until then, balances and outstanding principal stay unchanged. Resolve this request before recording another repayment.'}
      </p>
    </Dialog>
  );
}
export function PersonalCorrectionDialog({
  loan,
  repaymentId,
  onClose,
}: {
  loan: PersonalLoan;
  repaymentId: string | null;
  onClose: () => void;
}) {
  const save = useSave(),
    [id] = useState(() => crypto.randomUUID());
  return (
    <Dialog
      title={loan.tracking === 'private' ? 'Correct this record' : 'Request a correction'}
      submit={loan.tracking === 'private' ? 'Apply correction' : 'Send correction request'}
      submitVariant="danger"
      onClose={onClose}
      onSubmit={(f) =>
        save.mutateAsync({
          path: `${loan.tracking === 'private' ? '/private-loans' : '/personal-loans'}/${loan.id}/corrections`,
          body: { id, repayment_id: repaymentId, reason: str(f, 'reason') },
        })
      }
    >
      <p>
        {loan.tracking === 'private'
          ? `Undo ${repaymentId ? 'the latest recorded repayment' : loan.funding === 'opening' ? 'the opening balance' : 'the original loan payment'} in your records immediately. Original entries remain visible alongside the correction.`
          : 'Request an undo of the latest confirmed payment in both people’s records. The other person must approve. Original entries remain visible alongside the correction.'}
      </p>
      <Field label="Reason for correction">
        <textarea name="reason" required minLength={1} maxLength={1000} />
      </Field>
      <p className="hint">
        Use this for a recording mistake. Cash entries reverse in their original accounts on the
        original payment date. An opening balance correction changes money owed without moving cash.
        This does not transfer money or forgive a real debt.
      </p>
    </Dialog>
  );
}
