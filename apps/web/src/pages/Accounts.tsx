import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  WalletCards,
  CreditCard,
  Landmark,
  Banknote,
  ArrowUpRight,
  Pencil,
  ArrowLeft,
  CalendarDays,
  Archive,
  ArchiveRestore,
  Eye,
} from 'lucide-react';
import { accountBalance, monthlyInterest, EXPENSE_DATE_ERROR, type Account } from '@folio/shared';
import { LoanNavigation } from './PersonalLoans';
import { useWorkspace } from '../App';
import { useSave, displayDate, today, percent } from '../lib';
import { AccountDialog, archiveAccount } from '../components/forms';
import { AccountPicker } from '../components/AccountPicker';
import {
  PageHeading,
  AddButton,
  Money,
  Empty,
  DeleteButton,
  Progress,
  SectionTitle,
  Dialog,
  Field,
  AmountField,
  amount,
  str,
} from '../components/ui';

export function Accounts() {
  const { data } = useWorkspace(),
    [searchParams, setSearchParams] = useSearchParams(),
    [edit, setEdit] = useState<Account | true | null>(null),
    [showArchived, setShowArchived] = useState(false),
    [error, setError] = useState(''),
    save = useSave();
  const accounts = data.accounts.filter(
      (a) => a.type !== 'loan' && !a.card && (showArchived || !a.archived),
    ),
    recorded = data.transactions.filter((t) => t.date <= today()),
    creating = searchParams.get('new') === '1';
  const deletionReasons = useMemo(() => {
    const reasons = new Map<string, string>();
    for (const transaction of data.transactions) {
      const reason = 'This account has transactions. Archive it instead of deleting it.';
      reasons.set(transaction.account_id, reason);
      if (transaction.to_account_id) reasons.set(transaction.to_account_id, reason);
    }
    for (const goal of data.goals)
      if (goal.account_id && !reasons.has(goal.account_id))
        reasons.set(
          goal.account_id,
          'This account is linked to a savings goal. Unlink the goal before deleting it.',
        );
    for (const payment of data.loan_payments)
      if (!reasons.has(payment.loan_id))
        reasons.set(payment.loan_id, 'This loan has recorded payments and cannot be deleted.');
    return reasons;
  }, [data.transactions, data.goals, data.loan_payments]);
  return (
    <>
      <PageHeading
        eyebrow="A PLACE FOR EVERYTHING"
        title="Your money, at a glance."
        description="From the everyday essentials to the rainy day fund."
        action={
          <div className="heading-actions">
            <Link className="btn secondary" to="/cards">
              <CreditCard size={16} />
              Credit cards
            </Link>
            <AddButton onClick={() => setEdit(true)}>Add account</AddButton>
          </div>
        }
      />
      <label className={`archive-toggle${showArchived ? ' is-active' : ''}`}>
        <input
          className="archive-toggle-input"
          type="checkbox"
          role="switch"
          checked={showArchived}
          onChange={(e) => setShowArchived(e.target.checked)}
        />
        <Archive size={16} aria-hidden="true" />
        <span>Show archived accounts</span>
        <span className="archive-toggle-track" aria-hidden="true" />
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {accounts.length ? (
        <div className="card-grid">
          {accounts.map((a) => (
            <section className={`panel account-card ${a.archived ? 'archived' : ''}`} key={a.id}>
              <div className="card-top">
                <span className="large-icon">
                  {a.type === 'cash' ? (
                    <Banknote size={23} />
                  ) : a.type === 'savings' ? (
                    <WalletCards size={23} />
                  ) : (
                    <Landmark size={23} />
                  )}
                </span>
                <span className="pill">
                  {a.archived ? 'Archived' : a.type === 'bank' ? 'Current account' : a.type}
                </span>
              </div>
              <h2>
                <Link className="account-name-link" to={`/accounts/${a.id}`}>
                  {a.name}
                </Link>
              </h2>
              <div className="account-balance">
                <Money value={accountBalance(a, recorded)} currency={a.currency} />
              </div>
              <p className="muted small">
                Opening balance <Money value={a.opening_balance} currency={a.currency} />
              </p>
              <div className="card-footer">
                <Link
                  className="icon-btn"
                  to={`/accounts/${a.id}`}
                  aria-label={`View ${a.name} details`}
                  title="View account details"
                >
                  <Eye size={15} aria-hidden="true" />
                </Link>
                <button
                  className="icon-btn"
                  aria-label={`Edit ${a.name}`}
                  title="Edit account"
                  disabled={!navigator.onLine}
                  onClick={() => setEdit(a)}
                >
                  <Pencil size={15} aria-hidden="true" />
                </button>
                <button
                  className="icon-btn"
                  aria-label={`${a.archived ? 'Restore' : 'Archive'} ${a.name}`}
                  title={a.archived ? 'Restore account' : 'Archive account'}
                  disabled={!navigator.onLine || save.isPending}
                  onClick={async () => {
                    try {
                      await archiveAccount(save, a);
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  {a.archived ? (
                    <ArchiveRestore size={15} aria-hidden="true" />
                  ) : (
                    <Archive size={15} aria-hidden="true" />
                  )}
                </button>
                <DeleteButton
                  path={`/accounts/${a.id}`}
                  label={`Delete ${a.name}`}
                  iconOnly
                  disabledReason={deletionReasons.get(a.id)}
                />
              </div>
            </section>
          ))}
        </div>
      ) : (
        <section className="panel">
          <Empty
            title="Your money needs a home"
            action={<AddButton onClick={() => setEdit(true)}>Add your first account</AddButton>}
          >
            Add your bank account, savings, or cash wallet to get started.
          </Empty>
        </section>
      )}
      <div className="info-card">
        <WalletCards size={22} />
        <p>
          Balances include your opening amount and all recorded transactions. Transfers move money
          between accounts without affecting income or expenses. Investment cash and manually
          tracked holdings are separate assets.
        </p>
      </div>
      {(edit || creating) && (
        <AccountDialog
          existing={edit && edit !== true ? edit : undefined}
          onClose={() => {
            setEdit(null);
            if (creating) {
              const next = new URLSearchParams(searchParams);
              next.delete('new');
              setSearchParams(next, { replace: true });
            }
          }}
        />
      )}
    </>
  );
}
export function Loans() {
  const { current: view } = useWorkspace(),
    [params, setParams] = useSearchParams(),
    [add, setAdd] = useState(false),
    creating = params.get('new') === '1';
  return (
    <>
      <PageHeading
        eyebrow="ONE PAYMENT AT A TIME"
        title="Bank & lender loans"
        description="Track loans from banks, credit unions, businesses or other lenders with interest and EMI schedules."
        action={<AddButton onClick={() => setAdd(true)}>Add loan</AddButton>}
      />
      <LoanNavigation />
      {view.loans.length ? (
        <div className="card-grid">
          {view.loans.map((l) => (
            <section className="panel loan-card" key={l.loan.id}>
              <div className="card-top">
                <span className="large-icon">
                  <Landmark size={23} />
                </span>
                <span className="pill">{l.outstanding ? 'In progress' : 'Paid off'}</span>
              </div>
              <Link to={`/loans/${l.loan.id}`} className="card-title">
                <h2>{l.loan.name}</h2>
                <ArrowUpRight size={18} />
              </Link>
              <p className="muted">
                {l.loan.lender || 'Lender loan'} · {percent(l.loan.rate_bps! / 100)} p.a.
              </p>
              <div className="account-balance">
                <Money value={l.outstanding} currency={l.loan.currency} />
              </div>
              <small className="muted">Outstanding principal</small>
              <div className="progress-label">
                <span>{percent(l.progress)} repaid</span>
                <span>{l.remaining_months} payments left</span>
              </div>
              <Progress value={l.progress} label={`${l.loan.name} repaid`} />
              <div className="loan-card-footer">
                <span>
                  Monthly EMI{' '}
                  <strong>
                    <Money value={l.loan.emi!} currency={l.loan.currency} />
                  </strong>
                </span>
                <Link to={`/loans/${l.loan.id}`} className="text-link">
                  View journey
                  <ArrowUpRight size={15} />
                </Link>
              </div>
            </section>
          ))}
        </div>
      ) : (
        <section className="panel">
          <Empty
            title="A clear path forward"
            action={<AddButton onClick={() => setAdd(true)}>Add your first loan</AddButton>}
          >
            Track a loan and we’ll help you see the journey to your last payment.
          </Empty>
        </section>
      )}
      <div className="info-card">
        <Landmark size={22} />
        <p>
          For money lent or borrowed without an EMI schedule, use{' '}
          <Link className="text-link" to="/personal-loans">
            People & businesses
          </Link>
          . Private records work even when the other party doesn’t use Folio. Record each debt in
          one place to avoid counting it twice.
        </p>
      </div>
      {(add || creating) && (
        <AccountDialog
          loan
          onClose={() => {
            setAdd(false);
            const next = new URLSearchParams(params);
            next.delete('new');
            setParams(next, { replace: true });
          }}
        />
      )}
    </>
  );
}
export function LoanDetail() {
  const { id } = useParams(),
    { data, current: view } = useWorkspace(),
    save = useSave(),
    [pay, setPay] = useState(false),
    [paymentDate, setPaymentDate] = useState(today()),
    [paymentAccount, setPaymentAccount] = useState(''),
    [edit, setEdit] = useState(false),
    [limit, setLimit] = useState(24);
  const l = view.loans.find((l) => l.loan.id === id),
    paymentAccounts = data.accounts.filter(
      (a) => !a.archived && a.type !== 'loan' && !a.card && a.currency === l?.loan.currency,
    );
  const payments = data.loan_payments
    .filter((p) => p.loan_id === id)
    .sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at));
  if (!l)
    return (
      <Empty title="Loan not found">
        <Link to="/loans">Back to loans</Link>
      </Empty>
    );
  return (
    <>
      <Link className="back-link" to="/loans">
        <ArrowLeft size={15} />
        All loans
      </Link>
      <PageHeading
        eyebrow="YOUR REPAYMENT JOURNEY"
        title={l.loan.name}
        description={`${l.loan.lender ?? 'Personal loan'} · Started ${displayDate(l.loan.start_date!)}`}
        action={
          <div className="heading-actions">
            <button className="btn secondary" onClick={() => setEdit(true)}>
              Edit loan
            </button>
            <AddButton
              onClick={() => {
                setPaymentDate(today());
                setPaymentAccount('');
                setPay(true);
              }}
            >
              Record payment
            </AddButton>
          </div>
        }
      />
      <div className="metric-grid">
        <div className="panel metric">
          <small>Outstanding principal</small>
          <strong>
            <Money value={l.outstanding} currency={l.loan.currency} />
          </strong>
        </div>
        <div className="panel metric">
          <small>Interest paid</small>
          <strong>
            <Money value={l.interest_paid} currency={l.loan.currency} />
          </strong>
        </div>
        <div className="panel metric">
          <small>Remaining payments</small>
          <strong>
            {l.remaining_months}
            <span> months</span>
          </strong>
        </div>
        <div className="panel metric">
          <small>Monthly EMI</small>
          <strong>
            <Money value={l.loan.emi!} currency={l.loan.currency} />
          </strong>
        </div>
      </div>
      <section className="panel">
        <SectionTitle
          title="Look how far you’ve come"
          action={<span className="badge income">{percent(l.progress)} repaid</span>}
        />
        <Progress value={l.progress} label="Principal repaid" />
        <div className="progress-label">
          <span>
            Original principal <Money value={l.loan.principal!} currency={l.loan.currency} />
          </span>
          <span>{percent(l.loan.rate_bps! / 100)} annual interest</span>
        </div>
      </section>
      <section className="panel">
        <SectionTitle
          title="Payment history"
          description="EMI payments split into principal and interest. Prepayments reduce principal directly."
        />
        {payments.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Type</th>
                  <th>Principal</th>
                  <th>Interest</th>
                  <th>Amount</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {[...payments].reverse().map((p) => (
                  <tr key={p.id}>
                    <td>
                      {displayDate(p.date)}
                      {p.date > today() && <span className="tag">Future date · excluded</span>}
                    </td>
                    <td>
                      <span className="badge">{p.kind}</span>
                    </td>
                    <td>
                      <Money value={p.principal} />
                    </td>
                    <td>
                      <Money value={p.interest} />
                    </td>
                    <td>
                      <Money value={p.amount} />
                    </td>
                    <td>
                      <DeleteButton path={`/loans/${id}/payments/${p.id}`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted padded">Your first payment is a step worth recording.</p>
        )}
      </section>
      <section className="panel">
        <SectionTitle
          title="Amortization schedule"
          description="Monthly reducing-balance interest, rounded to the nearest paise. Forecast updates after each payment."
          action={<CalendarDays size={20} />}
        />
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Payment</th>
                <th>Principal</th>
                <th>Interest</th>
                <th>Balance</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {l.schedule.slice(0, limit).map((r, i) => (
                <tr key={`${r.date}-${i}`}>
                  <td>{displayDate(r.date)}</td>
                  <td>
                    <Money value={r.amount} currency={l.loan.currency} />
                  </td>
                  <td>
                    <Money value={r.principal} currency={l.loan.currency} />
                  </td>
                  <td>
                    <Money value={r.interest} currency={l.loan.currency} />
                  </td>
                  <td>
                    <Money value={r.balance} currency={l.loan.currency} />
                  </td>
                  <td>
                    <span className={`badge ${r.actual ? 'income' : ''}`}>
                      {r.actual ? 'Recorded' : 'Forecast'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {l.schedule.length > limit && (
          <button className="btn secondary load-more" onClick={() => setLimit((n) => n + 24)}>
            Show more payments
          </button>
        )}
      </section>
      <div className="info-card">
        <Landmark size={21} />
        <p>
          The forecast uses your configured EMI and monthly interest. Each recorded EMI accrues one
          month of interest; a prepayment accrues no interest. Your lender’s daily interest, fees,
          and payment dates may differ.
        </p>
      </div>
      <DeleteButton
        path={`/accounts/${id}`}
        label="Delete this loan"
        onDone={() => {
          window.location.href = '/loans';
        }}
      />
      {edit && <AccountDialog existing={l.loan} loan onClose={() => setEdit(false)} />}
      {pay && (
        <Dialog
          title="One step closer"
          submit="Record payment"
          submitDisabled={
            !paymentDate ||
            paymentDate > today() ||
            !paymentAccounts.some((a) => a.id === paymentAccount)
          }
          onClose={() => setPay(false)}
          onSubmit={async (f) => {
            await save.mutateAsync({
              path: `/loans/${id}/payments`,
              body: {
                date: str(f, 'date'),
                amount: amount(f),
                kind: str(f, 'kind'),
                account_id: str(f, 'account_id'),
              },
            });
          }}
        >
          <Field label="Payment type">
            <select name="kind">
              <option value="emi">EMI · principal + interest</option>
              <option value="prepayment">Prepayment · principal only</option>
            </select>
          </Field>
          <AmountField
            value={Math.min(
              l.loan.emi!,
              l.outstanding + monthlyInterest(l.outstanding, l.loan.rate_bps!),
            )}
          />
          <AccountPicker
            label="Paid from"
            accounts={paymentAccounts}
            value={paymentAccount}
            onChange={setPaymentAccount}
            error={
              !paymentAccounts.length
                ? 'Add an active account in the loan currency first.'
                : paymentAccount && !paymentAccounts.some((a) => a.id === paymentAccount)
                  ? 'This account is unavailable. Choose another active account.'
                  : undefined
            }
          />
          <Field
            label="Payment date"
            error={paymentDate > today() ? EXPENSE_DATE_ERROR : undefined}
          >
            <input
              type="date"
              name="date"
              required
              max={today()}
              value={paymentDate}
              onChange={(event) => setPaymentDate(event.currentTarget.value)}
            />
          </Field>
          <p className="hint">
            Payments create an expense transaction. Enter them in date order. Remove newer payments
            first if you need to correct an older one.
          </p>
        </Dialog>
      )}
    </>
  );
}
