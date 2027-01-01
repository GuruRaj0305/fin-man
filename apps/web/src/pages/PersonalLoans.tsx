import { useState } from 'react';
import { Link, NavLink, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, Search } from 'lucide-react';
import type { Connection, PersonalLoan, PersonalRepayment } from '@folio/shared';
import { useWorkspace } from '../App';
import { api, displayDate } from '../lib';
import {
  AddButton,
  Empty,
  ErrorState,
  Loading,
  Money,
  PageHeading,
  SectionTitle,
} from '../components/ui';
import {
  ConfirmPersonalPayment,
  PersonalCorrectionDialog,
  PersonalLoanDialog,
  PersonalRepaymentDialog,
  SocialAction,
} from '../components/PersonalLoanForms';

const stateLabel = (loan: PersonalLoan) =>
  loan.status === 'accepted'
    ? loan.outstanding === 0
      ? 'Settled'
      : loan.overdue
        ? 'Overdue'
        : 'Active'
    : loan.status === 'pending'
      ? 'Awaiting approval'
      : loan.status === 'reversed'
        ? 'Corrected'
        : loan.status === 'rejected'
          ? 'Declined'
          : 'Cancelled';
export function LoanNavigation() {
  return (
    <nav className="loan-navigation" aria-label="Loan navigation">
      <NavLink to="/loans">Bank & lender loans</NavLink>
      <NavLink to="/personal-loans">People & businesses</NavLink>
      <NavLink to="/connections">Connections</NavLink>
    </nav>
  );
}
export function PersonalLoans() {
  const { user, current } = useWorkspace(),
    [params, setParams] = useSearchParams(),
    [add, setAdd] = useState(!!params.get('connection') || params.has('new')),
    [filter, setFilter] = useState('all'),
    [search, setSearch] = useState('');
  const loans = useQuery({
      queryKey: ['personal-loans', user.id],
      queryFn: ({ signal }) =>
        api<{ data: PersonalLoan[] }>('/personal-loans', 'GET', undefined, signal),
    }),
    connections = useQuery({
      queryKey: ['connections', user.id],
      queryFn: ({ signal }) =>
        api<{ data: Connection[] }>('/connections', 'GET', undefined, signal),
    });
  const accepted = connections.data?.data.filter((c) => c.status === 'accepted') ?? [],
    rows = loans.data?.data ?? [],
    needsResponse = (l: PersonalLoan) =>
      (l.status === 'pending' && l.creator_id !== user.id) ||
      l.repayments.some((p) => p.status === 'pending' && p.proposer_id !== user.id) ||
      l.reversals.some((p) => p.status === 'pending' && p.requester_id !== user.id);
  const plans = current.loans.filter((l) => l.coverage && !l.agreement);
  const visiblePlans = plans.filter(
    (l) =>
      (l.loan.on_behalf_of + ' ' + l.loan.name)
        .toLowerCase()
        .includes(search.trim().toLowerCase()) &&
      [
        'all',
        'lent',
        'private',
        l.outstanding || l.coverage!.balance ? 'active' : 'settled',
      ].includes(filter),
  );
  const visible = rows.filter(
    (l) =>
      (filter === 'all' ||
        (filter === 'lent' && l.lender.id === user.id) ||
        (filter === 'borrowed' && l.borrower.id === user.id) ||
        (filter === 'requests' && needsResponse(l)) ||
        (filter === 'shared' && l.tracking === 'shared') ||
        (filter === 'private' && l.tracking === 'private') ||
        (filter === 'active' && l.status === 'accepted' && l.outstanding > 0) ||
        (filter === 'settled' && l.status === 'accepted' && l.outstanding === 0) ||
        (filter === 'overdue' && l.overdue)) &&
      `${l.lender.name} ${l.borrower.name} ${l.lender.mobile ?? ''} ${l.borrower.mobile ?? ''} ${l.contact ?? ''} ${l.note}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <PageHeading
        eyebrow="PEOPLE & BUSINESSES"
        title="Lent & borrowed"
        description="Track money with anyone. Share a record with a connection, or keep it private."
        action={<AddButton onClick={() => setAdd(true)}>Add loan</AddButton>}
      />
      <LoanNavigation />
      <div className="metric-grid three">
        <div className="panel metric">
          <small>Owed to you</small>
          <strong>
            <Money
              value={
                loans.data
                  ? rows
                      .filter((l) => l.lender.id === user.id)
                      .reduce((n, l) => n + l.outstanding, 0) +
                    plans.reduce((n, l) => n + Math.max(0, l.coverage!.balance), 0)
                  : null
              }
            />
          </strong>
          <span className="muted small">Includes private balances and agreed repayments</span>
        </div>
        <div className="panel metric">
          <small>You owe</small>
          <strong>
            <Money
              value={
                loans.data
                  ? rows
                      .filter((l) => l.borrower.id === user.id)
                      .reduce((n, l) => n + l.outstanding, 0)
                  : null
              }
            />
          </strong>
        </div>
        <div className="panel metric">
          <small>Needs your response</small>
          <strong>{loans.data ? rows.filter(needsResponse).length : '—'}</strong>
        </div>
      </div>
      <section className="panel social-panel">
        <div className="filter-toolbar">
          <label className="search-input">
            <Search size={17} />
            <input
              aria-label="Search personal loans"
              placeholder="Person, business or note"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Show loans</span>
            <select
              aria-label="Show loans"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">All loans</option>
              <option value="lent">Money lent</option>
              <option value="borrowed">Money borrowed</option>
              <option value="requests">Needs your response</option>
              <option value="shared">Shared with connections</option>
              <option value="private">Private records</option>
              <option value="active">Active loans</option>
              <option value="settled">Settled loans</option>
              <option value="overdue">Overdue loans</option>
            </select>
          </label>
        </div>
        {loans.isPending ? (
          <Loading />
        ) : loans.isError ? (
          <ErrorState error={loans.error} retry={() => void loans.refetch()} />
        ) : visible.length || visiblePlans.length ? (
          <div className="personal-loan-grid">
            {visiblePlans.map(({ loan, coverage }) => (
              <Link className="personal-loan-card" to={'/loans/' + loan.id} key={loan.id}>
                <div className="personal-loan-card-head">
                  <span className="tag">Private EMI plan</span>
                </div>
                <h2>{loan.on_behalf_of}</h2>
                <span className="user-mobile">{loan.name}</span>
                <small>{coverage!.balance < 0 ? 'Advance credit' : 'Owed to you now'}</small>
                <strong className="personal-loan-amount">
                  <Money value={Math.abs(coverage!.balance)} currency={loan.currency} />
                </strong>
                <p>
                  Net collected <Money value={coverage!.received} currency={loan.currency} />
                </p>
                <span className="text-link">
                  View lender plan <ArrowUpRight size={15} />
                </span>
              </Link>
            ))}
            {visible.map((l) => {
              const lent = l.lender.id === user.id,
                friend = lent ? l.borrower : l.lender;
              return (
                <Link
                  className="personal-loan-card"
                  key={`${l.tracking}-${l.id}`}
                  to={`/personal-loans/${l.tracking === 'private' ? 'private/' : ''}${l.id}`}
                >
                  <div className="personal-loan-card-head">
                    <span className={`badge ${l.overdue ? 'expense' : ''}`}>{stateLabel(l)}</span>
                    <span className="tag">
                      {l.tracking === 'private' ? 'Private record' : 'Shared with connection'}
                    </span>
                    {needsResponse(l) && <span className="tag">Your response needed</span>}
                  </div>
                  <h2>{friend.name}</h2>
                  <span className="user-mobile">
                    {l.tracking === 'private'
                      ? l.contact ||
                        (l.counterparty_kind === 'business'
                          ? 'Business or lender'
                          : 'Private person record')
                      : friend.mobile}
                  </span>
                  <small>
                    {l.status === 'pending' ? 'Requested amount' : lent ? 'Owed to you' : 'You owe'}
                  </small>
                  <strong className="personal-loan-amount">
                    <Money
                      value={l.status === 'pending' ? l.amount : l.outstanding}
                      currency={l.currency}
                    />
                  </strong>
                  <p>
                    {l.installment
                      ? 'EMI agreement'
                      : l.funding === 'opening'
                        ? 'Opening balance'
                        : lent
                          ? 'You lent'
                          : 'You borrowed'}{' '}
                    <Money value={l.amount} currency={l.currency} /> · {displayDate(l.date)}
                  </p>
                  {l.due_date && (
                    <p className={l.overdue ? 'negative' : 'muted'}>
                      Due {displayDate(l.due_date)}
                    </p>
                  )}
                  <span className="text-link">
                    View loan <ArrowUpRight size={15} />
                  </span>
                </Link>
              );
            })}
          </div>
        ) : (
          <Empty
            title={search || filter !== 'all' ? 'No matching loans' : 'Keep every loan in view'}
          >
            Add a private record for any person or business, even if they don’t use Folio. Choose a
            shared record when you want an accepted connection to confirm payments. For interest and
            EMI schedules, use Bank & lender loans.
          </Empty>
        )}
      </section>
      {add &&
        (connections.isPending ? (
          <Loading />
        ) : connections.isError ? (
          <div className="info-card">
            <p>Shared connections could not be loaded. You can still keep a private record.</p>
            <button className="text-link" onClick={() => void connections.refetch()}>
              Retry connections
            </button>
            <PersonalLoanDialog
              connections={[]}
              initialTracking="private"
              onClose={() => {
                setAdd(false);
                setParams({}, { replace: true });
              }}
            />
          </div>
        ) : (
          <PersonalLoanDialog
            connections={accepted}
            initialConnection={params.get('connection') ?? undefined}
            initialTracking={params.get('new') === 'private' ? 'private' : undefined}
            onClose={() => {
              setAdd(false);
              setParams({}, { replace: true });
            }}
          />
        ))}
    </>
  );
}
export function PersonalLoanDetail() {
  const { id = '', mode } = useParams(),
    { user, data } = useWorkspace(),
    [confirm, setConfirm] = useState<PersonalRepayment | true | null>(null),
    [pay, setPay] = useState(false),
    [correction, setCorrection] = useState<{ repaymentId: string | null } | null>(null);
  const query = useQuery({
    queryKey: ['personal-loan', user.id, mode ?? 'shared', id],
    queryFn: ({ signal }) =>
      api<PersonalLoan>(
        `${mode === 'private' ? '/private-loans' : '/personal-loans'}/${encodeURIComponent(id)}`,
        'GET',
        undefined,
        signal,
      ),
    retry: false,
  });
  if (query.isPending) return <Loading />;
  if (query.isError)
    return (
      <>
        <Link className="back-link" to="/personal-loans">
          <ArrowLeft size={15} />
          All loans with people & businesses
        </Link>
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      </>
    );
  const l = query.data,
    privateRecord = l.tracking === 'private',
    lent = l.lender.id === user.id,
    friend = lent ? l.borrower : l.lender,
    path = `${privateRecord ? '/private-loans' : '/personal-loans'}/${l.id}`,
    pending =
      l.repayments.some((p) => p.status === 'pending') ||
      l.reversals.some((r) => r.status === 'pending'),
    latest = l.repayments
      .filter((p) => p.status === 'accepted' && !p.reversed)
      .sort(
        (a, b) =>
          (b.responded_at ?? '').localeCompare(a.responded_at ?? '') || b.id.localeCompare(a.id),
      )[0];
  return (
    <>
      <Link className="back-link" to="/personal-loans">
        <ArrowLeft size={15} />
        All loans with people & businesses
      </Link>
      <PageHeading
        eyebrow={lent ? 'MONEY LENT' : 'MONEY BORROWED'}
        title={`${lent ? 'Lent to' : 'Borrowed from'} ${friend.name}`}
        description={
          privateRecord
            ? l.contact || 'Private record · Only visible in your workspace'
            : (friend.mobile ?? undefined)
        }
        action={<span className={`badge ${l.overdue ? 'expense' : ''}`}>{stateLabel(l)}</span>}
      />
      <div className="metric-grid three">
        <div className="panel metric">
          <small>
            {l.installment
              ? 'Agreed total'
              : l.funding === 'opening'
                ? 'Opening balance'
                : 'Original amount'}
          </small>
          <strong>
            <Money value={l.amount} currency={l.currency} />
          </strong>
        </div>
        <div className="panel metric">
          <small>{privateRecord ? 'Recorded repayments' : 'Confirmed repayments'}</small>
          <strong>
            <Money value={l.repaid} currency={l.currency} />
          </strong>
        </div>
        <div className="panel metric">
          <small>
            {l.status === 'pending'
              ? 'Awaiting agreement'
              : l.installment
                ? 'Remaining agreement'
                : 'Outstanding principal'}
          </small>
          <strong>
            {l.status === 'pending' ? '—' : <Money value={l.outstanding} currency={l.currency} />}
          </strong>
        </div>
      </div>
      <section className="panel social-panel">
        <SectionTitle
          title={
            l.installment
              ? 'EMI agreement'
              : privateRecord
                ? 'Private loan record'
                : 'Loan agreement'
          }
          description={
            privateRecord
              ? 'Only you manage this record. No approval or Folio account is required for the other party.'
              : 'Both people confirm payments; account details stay private.'
          }
        />
        <dl className="personal-loan-meta">
          <div>
            <dt>{l.funding === 'opening' ? 'Opening date' : 'Payment date'}</dt>
            <dd>{displayDate(l.date)}</dd>
          </div>
          <div>
            <dt>Due date</dt>
            <dd>{l.due_date ? displayDate(l.due_date) : 'No due date'}</dd>
          </div>
          <div>
            <dt>Your account</dt>
            <dd>
              {data.accounts.find((a) => a.id === l.own_account_id)?.name ??
                (l.funding === 'opening'
                  ? l.installment?.plan_id
                    ? 'See lender plan'
                    : 'No cash movement (opening balance)'
                  : l.status === 'pending'
                    ? 'Choose when accepting'
                    : 'Not recorded')}
            </dd>
          </div>
          <div>
            <dt>Interest & fees</dt>
            <dd>
              {l.installment
                ? 'Included in the agreed total'
                : privateRecord
                  ? 'Record separately; principal tracked here'
                  : 'Interest-free'}
            </dd>
          </div>
        </dl>
        {l.installment && (
          <p>
            {lent
              ? 'You remain responsible for paying the lender. '
              : 'Your friend pays the lender. Confirm repayments here. '}
            {l.installment.disbursed > 0 && (
              <>
                Amount disbursed <Money value={l.installment.disbursed} />.{' '}
              </>
            )}
            {l.installment.plan_id && (
              <Link className="text-link" to={'/loans/' + l.installment.plan_id}>
                View lender plan
              </Link>
            )}
          </p>
        )}
        {l.note && <p className="shared-note">{l.note}</p>}
        {l.status === 'pending' && (
          <>
            <p className="hint">
              Awaiting {l.creator_id === user.id ? `${friend.name}’s` : 'your'} approval.{' '}
              {l.installment
                ? 'The agreement starts when you both accept the total.'
                : 'Balances stay unchanged until both people agree that the payment happened.'}
            </p>
            <div className="social-actions">
              {l.creator_id !== user.id ? (
                <>
                  <button
                    className="btn primary"
                    disabled={!navigator.onLine}
                    onClick={() => setConfirm(true)}
                  >
                    Accept loan
                  </button>
                  <SocialAction
                    path={`${path}/reject`}
                    danger
                    confirmation="Decline this loan request? Neither person’s account balance will change."
                  >
                    Reject loan
                  </SocialAction>
                </>
              ) : (
                <SocialAction
                  path={`${path}/cancel`}
                  confirmation="Cancel this pending loan request? Neither person’s account balance will change."
                >
                  Cancel loan request
                </SocialAction>
              )}
            </div>
          </>
        )}
        {l.status === 'accepted' && (
          <div className="social-actions">
            {l.outstanding > 0 && (
              <button
                className="btn primary"
                disabled={pending || !navigator.onLine}
                onClick={() => setPay(true)}
              >
                Record repayment
              </button>
            )}
            <button
              className="text-btn danger"
              disabled={pending || !navigator.onLine}
              onClick={() => setCorrection({ repaymentId: latest?.id ?? null })}
            >
              {latest
                ? 'Correct latest repayment'
                : l.funding === 'opening'
                  ? 'Correct opening balance'
                  : 'Correct loan payment'}
            </button>
            {pending && (
              <p className="hint">
                Resolve the pending repayment or correction before adding another.
              </p>
            )}
          </div>
        )}
        {l.status === 'accepted' && l.outstanding === 0 && (
          <p className="hint">
            Fully repaid.{' '}
            {privateRecord
              ? 'This loan remains in your private history.'
              : 'This loan remains in both people’s history.'}
          </p>
        )}
        {['rejected', 'cancelled'].includes(l.status) && (
          <p className="hint">This request did not change either person’s balance.</p>
        )}
        {l.status === 'reversed' && (
          <p className="hint">
            {privateRecord
              ? 'You corrected this loan record. Original entries and the correction remain in your history.'
              : 'Both participants approved undoing this loan. Its entries and correction remain in the history.'}
          </p>
        )}
      </section>
      <section className="panel social-panel">
        <SectionTitle
          title="Repayment history"
          description={
            privateRecord
              ? 'Recorded repayments update your selected account immediately.'
              : 'Each repayment needs the other person’s confirmation. Only confirmed payments affect balances.'
          }
        />
        {!l.repayments.length ? (
          <p className="muted">No repayments recorded yet.</p>
        ) : (
          l.repayments.map((p) => (
            <article className="personal-event" key={p.id}>
              <div className="personal-event-head">
                <strong>
                  <Money value={p.amount} currency={l.currency} />
                </strong>
                <span className="badge">
                  {p.reversed
                    ? 'Corrected'
                    : p.status === 'accepted'
                      ? privateRecord
                        ? 'Recorded'
                        : 'Confirmed'
                      : p.status === 'pending'
                        ? 'Awaiting confirmation'
                        : p.status === 'rejected'
                          ? 'Declined'
                          : 'Cancelled'}
                </span>
              </div>
              <p>
                {displayDate(p.date)} · Recorded by{' '}
                {p.proposer_id === user.id ? 'you' : friend.name}
              </p>
              {p.note && <p className="shared-note">{p.note}</p>}
              {p.own_account_id && (
                <small className="muted">
                  Your account:{' '}
                  {data.accounts.find((a) => a.id === p.own_account_id)?.name ??
                    'Unavailable account'}
                </small>
              )}
              {p.status === 'pending' && (
                <div className="social-actions">
                  {p.proposer_id !== user.id ? (
                    <>
                      <button
                        className="btn primary"
                        disabled={!navigator.onLine}
                        onClick={() => setConfirm(p)}
                      >
                        Confirm repayment
                      </button>
                      <SocialAction
                        path={`${path}/repayments/${p.id}/reject`}
                        danger
                        confirmation="Decline this repayment? Balances and outstanding principal will stay unchanged."
                      >
                        Reject repayment
                      </SocialAction>
                    </>
                  ) : (
                    <SocialAction
                      path={`${path}/repayments/${p.id}/cancel`}
                      confirmation="Cancel this pending repayment request? Balances will stay unchanged."
                    >
                      Cancel repayment
                    </SocialAction>
                  )}
                </div>
              )}
            </article>
          ))
        )}
      </section>
      {!!l.reversals.length && (
        <section className="panel social-panel">
          <SectionTitle
            title="Corrections"
            description={
              privateRecord
                ? 'Corrections preserve original entries and apply immediately to your records.'
                : 'Corrections preserve the original entries and need both people’s approval.'
            }
          />
          {l.reversals.map((r) => (
            <article className="personal-event" key={r.id}>
              <div className="personal-event-head">
                <strong>{r.repayment_id ? 'Undo repayment' : 'Undo original loan'}</strong>
                <span className="badge">
                  {r.status === 'accepted'
                    ? privateRecord
                      ? 'Applied'
                      : 'Approved'
                    : r.status === 'pending'
                      ? 'Awaiting approval'
                      : r.status === 'rejected'
                        ? 'Declined'
                        : 'Cancelled'}
                </span>
              </div>
              <p className="shared-note">{r.reason}</p>
              <small className="muted">
                {privateRecord ? 'Recorded' : 'Requested'} by{' '}
                {r.requester_id === user.id ? 'you' : friend.name} · {displayDate(r.created_at)}
              </small>
              {r.status === 'pending' && (
                <div className="social-actions">
                  {r.requester_id !== user.id ? (
                    <>
                      <SocialAction
                        path={`${path}/corrections/${r.id}/accept`}
                        danger
                        confirmation="Approve this correction? It will reverse the selected payment in both people’s original accounts, using the original payment date. No money is transferred."
                      >
                        Approve correction
                      </SocialAction>
                      <SocialAction
                        path={`${path}/corrections/${r.id}/reject`}
                        confirmation="Decline this correction and keep the confirmed payment unchanged?"
                      >
                        Reject correction
                      </SocialAction>
                    </>
                  ) : (
                    <SocialAction
                      path={`${path}/corrections/${r.id}/cancel`}
                      confirmation="Cancel this correction request and keep the confirmed payment unchanged?"
                    >
                      Cancel correction
                    </SocialAction>
                  )}
                </div>
              )}
            </article>
          ))}
        </section>
      )}
      <p className="hint">
        Principal payments change cash and money owed. Opening balances change money owed without
        moving cash. Principal stays separate from income and expenses. Folio records payments; it
        does not send money.
      </p>
      {confirm && (
        <ConfirmPersonalPayment
          loan={l}
          payment={confirm === true ? undefined : confirm}
          onClose={() => setConfirm(null)}
        />
      )}
      {pay && <PersonalRepaymentDialog loan={l} onClose={() => setPay(false)} />}
      {correction && (
        <PersonalCorrectionDialog
          loan={l}
          repaymentId={correction.repaymentId}
          onClose={() => setCorrection(null)}
        />
      )}
    </>
  );
}
