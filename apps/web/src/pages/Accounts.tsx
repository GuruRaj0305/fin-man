import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  WalletCards,
  CreditCard,
  Landmark,
  Banknote,
  ArrowUpRight,
  Plus,
  Pencil,
  ArrowLeft,
  CalendarDays,
  Archive,
  ArchiveRestore,
  Eye,
} from 'lucide-react';
import { accountBalance, loanTrackingStart, type Account } from '@folio/shared';
import { LoanNavigation } from './PersonalLoans';
import { useWorkspace } from '../App';
import { useSave, displayDate, today, percent, type LoanView } from '../lib';
import { CashSummary, RecordLoss } from '../components/CashWallet';
import { AccountDialog, archiveAccount } from '../components/forms';
import { LoanCollections, CollectionStatus } from '../components/LoanCollections';
import { LoanPaymentDialog } from '../components/LoanPaymentDialog';
import {
  PageHeading,
  AddButton,
  Money,
  Empty,
  DeleteButton,
  Progress,
  SectionTitle,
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
                  {a.archived
                    ? 'Archived'
                    : a.flexible_cash
                      ? 'Flexible cash'
                      : a.type === 'bank'
                        ? 'Current account'
                        : a.type}
                </span>
              </div>
              <h2>
                <Link className="account-name-link" to={`/accounts/${a.id}`}>
                  {a.name}
                </Link>
                {a.account_last_four && (
                  <span className="muted small"> · ••{a.account_last_four}</span>
                )}
              </h2>
              {a.flexible_cash ? (
                <CashSummary wallet={a} />
              ) : (
                <>
                  <div className="account-balance">
                    <Money value={accountBalance(a, recorded)} currency={a.currency} />
                  </div>
                  <p className="muted small">
                    Opening balance <Money value={a.opening_balance} currency={a.currency} />
                  </p>
                  {a.type === 'cash' && <RecordLoss wallet={a} />}
                </>
              )}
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
          Choose Cash in Quick Add to log spending without maintaining a balance. You can switch a
          cash wallet between flexible and balance tracking by editing it. Transfers stay separate
          from income and spending.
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
function rateLabel(loan: Account) {
  return loan.rate_bps === null
    ? 'Rate unknown'
    : (loan.rate_estimated ? 'Est. ' : '') + Number((loan.rate_bps / 100).toFixed(2)) + '% p.a.';
}

function lenderGroups(loans: LoanView[]) {
  const groups = new Map<string, { name: string; plans: LoanView[]; currency: string }>();
  for (const plan of loans) {
    const name = (plan.loan.lender || plan.loan.name).trim().replace(/\s+/g, ' ');
    const key = plan.loan.currency + '-' + name.toLowerCase();
    const group = groups.get(key) ?? { name, plans: [], currency: plan.loan.currency };
    group.plans.push(plan);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function Loans() {
  const { current: view } = useWorkspace(),
    [params, setParams] = useSearchParams(),
    [add, setAdd] = useState<true | { lender: string; name: string } | null>(null),
    creating = params.get('new') === '1';
  return (
    <>
      <PageHeading
        eyebrow="ONE PAYMENT AT A TIME"
        title="Bank & lender loans"
        description="Track each withdrawal or purchase as its own EMI plan. For a loan in your name that someone else repays, choose that option when adding the loan."
        action={<AddButton onClick={() => setAdd(true)}>Add loan</AddButton>}
      />
      <LoanNavigation />
      {view.loans.length ? (
        lenderGroups(view.loans).map(({ name, plans, currency }) => {
          const active = plans.filter(
            (p) => p.outstanding > 0 && loanTrackingStart(p.loan) <= view.as_of,
          );
          const known = active.filter((p) => p.loan.emi !== null);
          const missing = active.length - known.length;
          return (
            <section
              className="panel lender-group"
              key={currency + name}
              aria-label={name + ' loans'}
            >
              <div className="lender-heading">
                <div className="lender-title">
                  <span className="large-icon">
                    <Landmark size={22} />
                  </span>
                  <div>
                    <h2>{name}</h2>
                    <small>
                      {active.length} active · {plans.length}{' '}
                      {plans.length === 1 ? 'plan' : 'plans'}
                    </small>
                  </div>
                </div>
                <div>
                  <small>Outstanding principal</small>
                  <strong>
                    <Money
                      value={active.reduce((s, p) => s + p.outstanding, 0)}
                      currency={currency}
                    />
                  </strong>
                </div>
                <div>
                  <small>{missing ? 'Known monthly EMIs' : 'Monthly EMIs'}</small>
                  <strong>
                    <Money
                      value={
                        missing && !known.length ? null : known.reduce((s, p) => s + p.loan.emi!, 0)
                      }
                      currency={currency}
                    />
                  </strong>
                  {missing > 0 && <small>{missing} unspecified</small>}
                </div>
                <button
                  className="btn secondary"
                  disabled={!navigator.onLine}
                  onClick={() => {
                    let n = plans.length + 1;
                    const prefix = name.slice(0, 100) + ' · Plan ';
                    while (plans.some((p) => p.loan.name === prefix + n)) n++;
                    setAdd({ lender: name, name: prefix + n });
                  }}
                >
                  <Plus size={16} />
                  Add EMI plan
                </button>
              </div>
              <div className="lender-plans">
                {plans.map((l) => (
                  <Link
                    key={l.loan.id}
                    to={'/loans/' + l.loan.id}
                    className="lender-plan"
                    aria-label={l.loan.name}
                  >
                    <div>
                      <h3>{l.loan.name}</h3>
                      {l.coverage && (
                        <small>
                          For {l.loan.on_behalf_of} · <CollectionStatus detail={l} compact />
                        </small>
                      )}
                      <small>
                        {rateLabel(l.loan)} · {displayDate(l.loan.start_date!)}
                      </small>
                    </div>
                    <div>
                      <small>Monthly EMI</small>
                      <strong>
                        {l.loan.emi === null ? (
                          'Not set'
                        ) : (
                          <Money value={l.loan.emi} currency={currency} />
                        )}
                      </strong>
                    </div>
                    <div>
                      <small>
                        {!l.outstanding
                          ? 'Status'
                          : l.loan.first_due_date
                            ? 'Next EMI'
                            : 'Estimated next EMI'}
                      </small>
                      <strong>
                        {!l.outstanding
                          ? 'Paid off'
                          : l.next_due
                            ? displayDate(l.next_due)
                            : 'Not set'}
                      </strong>
                    </div>
                    <div>
                      <div className="credit-row">
                        <strong>
                          <Money value={l.outstanding} currency={currency} />
                        </strong>
                        <small>{percent(l.progress)} repaid</small>
                      </div>
                      <Progress value={l.progress} label={l.loan.name + ' repaid'} />
                      <small>
                        {loanTrackingStart(l.loan) > view.as_of
                          ? 'Upcoming · excluded from totals'
                          : l.remaining_months === null
                            ? 'Outstanding principal'
                            : l.remaining_months + ' payments left'}
                      </small>
                    </div>
                    <ArrowUpRight size={17} />
                  </Link>
                ))}
              </div>
            </section>
          );
        })
      ) : (
        <section className="panel">
          <Empty
            title="A clear path forward"
            action={<AddButton onClick={() => setAdd(true)}>Add your first loan</AddButton>}
          >
            Start with the amount borrowed. You can add your rate and EMI later.
          </Empty>
        </section>
      )}
      <div className="info-card">
        <Landmark size={22} />
        <p>
          Enter each plan once. If you already track the debt in{' '}
          <Link className="text-link" to="/personal-loans">
            People & businesses
          </Link>
          , adding it here will count it twice.
        </p>
      </div>
      {(add || creating) && (
        <AccountDialog
          loan
          plan={add && add !== true ? add : undefined}
          onClose={() => {
            setAdd(null);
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
    [pay, setPay] = useState(false),
    [edit, setEdit] = useState(false),
    [limit, setLimit] = useState(24);
  const l = view.loans.find((l) => l.loan.id === id);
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
        description={`${l.loan.lender || 'Lender loan'} · Started ${displayDate(l.loan.start_date!)}`}
        action={
          <div className="heading-actions">
            <button className="btn secondary" onClick={() => setEdit(true)}>
              Edit loan
            </button>
            {l.outstanding > 0 && loanTrackingStart(l.loan) <= today() && (
              <AddButton onClick={() => setPay(true)}>
                {l.coverage ? 'Record lender payment' : 'Record payment'}
              </AddButton>
            )}
          </div>
        }
      />
      {l.coverage && <LoanCollections detail={l} />}
      <div className="metric-grid loan-metrics">
        <div className="panel metric">
          <small>Outstanding principal</small>
          <strong>
            <Money value={l.outstanding} currency={l.loan.currency} />
          </strong>
        </div>
        <div className="panel metric">
          <small>{l.loan.balance_date ? 'Interest since tracking' : 'Interest paid'}</small>
          <strong>
            <Money value={l.interest_paid} currency={l.loan.currency} />
          </strong>
        </div>
        <div className="panel metric">
          <small>Monthly EMI</small>
          <strong>
            <Money value={l.loan.emi} currency={l.loan.currency} />
          </strong>
          {l.remaining_months !== null && <small>{l.remaining_months} payments left</small>}
        </div>
        <div className="panel metric">
          <small>{l.loan.first_due_date ? 'Next EMI' : 'Estimated next EMI'}</small>
          <strong>
            {!l.outstanding ? 'Paid off' : l.next_due ? displayDate(l.next_due) : '—'}
          </strong>
          <small>{rateLabel(l.loan)}</small>
        </div>
      </div>
      <section className="panel loan-breakdown">
        <SectionTitle
          title="Principal breakdown"
          action={<span className="badge income">{percent(l.progress)} repaid</span>}
        />
        <Progress value={l.progress} label="Principal repaid" />
        <dl>
          <div>
            <dt>Amount received</dt>
            <dd>
              <Money value={l.loan.principal! - l.loan.financed_fee} />
            </dd>
          </div>
          <div>
            <dt>Financed fee</dt>
            <dd>
              <Money value={l.loan.financed_fee} />
            </dd>
          </div>
          <div>
            <dt>Financed principal</dt>
            <dd>
              <Money value={l.loan.principal!} />
            </dd>
          </div>
          <div>
            <dt>Principal paid</dt>
            <dd>
              <Money value={l.loan.principal! - l.outstanding} />
            </dd>
          </div>
        </dl>
        {l.loan.balance_date && (
          <p className="hint">
            Includes <Money value={l.loan.opening_paid} /> paid before tracking began on{' '}
            {displayDate(l.loan.balance_date)}. Earlier payments have no linked expenses.
          </p>
        )}
      </section>
      <section className="panel">
        <SectionTitle
          title="Payment history"
          description="Prepayments reduce principal directly. Remove newer payments first to correct an earlier payment."
        />
        {payments.length ? (
          <div className="table-scroll loan-table loan-history">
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
                      {p.allocation === 'manual' ? (
                        <small> · Manual split</small>
                      ) : l.loan.rate_estimated && p.kind === 'emi' ? (
                        <small> · Estimated</small>
                      ) : null}
                    </td>
                    <td data-label="Principal">
                      <Money value={p.principal} />
                    </td>
                    <td data-label="Interest">
                      <Money value={p.interest} />
                    </td>
                    <td data-label="Amount">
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
      {l.remaining_months !== null && l.schedule.length > 0 && (
        <section className="panel">
          <SectionTitle
            title="Amortization schedule"
            description="Monthly reducing-balance interest, rounded to the nearest paise. Forecast updates after each payment."
            action={<CalendarDays size={20} />}
          />
          <div className="table-scroll loan-table loan-schedule">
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
                    <td data-label="Payment">
                      <Money value={r.amount} currency={l.loan.currency} />
                    </td>
                    <td data-label="Principal">
                      <Money value={r.principal} currency={l.loan.currency} />
                    </td>
                    <td data-label="Interest">
                      <Money value={r.interest} currency={l.loan.currency} />
                    </td>
                    <td data-label="Balance">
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
      )}
      {!!l.outstanding && (
        <div className="info-card">
          <Landmark size={21} />
          <p>
            {l.remaining_months === null
              ? 'Add a rate and monthly EMI to see a forecast. You can still record actual payments using the amounts on your lender’s statement.'
              : 'Forecasts use monthly interest on the remaining balance. You can enter the actual payment split if your statement differs.'}
            {l.loan.rate_estimated && ' The rate is estimated from your original EMI and tenure.'}
          </p>
        </div>
      )}
      <DeleteButton
        path={`/accounts/${id}`}
        label="Delete this loan"
        disabledReason={
          l.agreement
            ? 'This plan has a shared agreement.'
            : l.collections.length
              ? 'Remove recorded collections first.'
              : undefined
        }
        onDone={() => {
          window.location.href = '/loans';
        }}
      />
      {edit && <AccountDialog existing={l.loan} loan onClose={() => setEdit(false)} />}
      {pay && <LoanPaymentDialog detail={l} onClose={() => setPay(false)} />}
    </>
  );
}
