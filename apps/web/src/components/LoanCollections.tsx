import { EntryDialog, EntryDate, Step, MoneyStep, Optional, PickStep } from './EntryFlow';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, HandCoins, Users } from 'lucide-react';
import { loanTrackingStart, type Connection, type PersonalLoan } from '@folio/shared';
import { useWorkspace } from '../App';
import { api, displayDate, today, useSave, type LoanView } from '../lib';
import { AccountPicker } from './AccountPicker';
import { PersonalRepaymentDialog } from './PersonalLoanForms';
import { DeleteButton, Field, Money, amount, str } from './ui';

type Props = { detail: LoanView; onClose: () => void };

function CollectionDialog({ detail, returning, onClose }: Props & { returning: boolean }) {
  const { data } = useWorkspace();
  const save = useSave();
  const { loan, coverage, collections } = detail;
  const accounts = data.accounts.filter(
    (a) => !a.archived && !a.card && a.type !== 'loan' && a.currency === loan.currency,
  );
  const [account, setAccount] = useState(
    accounts.find((a) => a.id === collections[0]?.account_id)?.id ?? accounts[0]?.id ?? '',
  );
  const [suggestion, setSuggestion] = useState({
    value: returning ? coverage!.in_hand : coverage!.covered || coverage!.to_collect,
    revision: 0,
  });
  function suggest(value: number) {
    setSuggestion((s) => ({ value, revision: s.revision + 1 }));
  }
  const earliest = loan.sent_date ?? loanTrackingStart(loan);
  return (
    <EntryDialog
      steps={['amount', accounts.length !== 1 && 'account']}
      title={(returning ? 'Return to ' : 'Collect from ') + loan.on_behalf_of}
      onClose={onClose}
      submit={returning ? 'Record return' : 'Record collection'}
      submitDisabled={!accounts.some((a) => a.id === account)}
      onSubmit={(f) =>
        save.mutateAsync({
          path: '/loans/' + loan.id + '/collections',
          body: {
            amount: amount(f),
            kind: returning ? 'returned' : 'received',
            account_id: account,
            date: str(f, 'date'),
            note: str(f, 'note'),
          },
        })
      }
    >
      <MoneyStep
        key={suggestion.revision}
        value={suggestion.value || undefined}
        suggestions={[suggestion.value, coverage!.to_collect, 5000, 10000, 20000, 50000]}
      />
      <Step id="amount" auto>
        {!returning && coverage!.covered > 0 && coverage!.to_collect > coverage!.covered && (
          <div className="collection-suggestions">
            <button
              type="button"
              className="btn secondary"
              onClick={() => suggest(coverage!.covered)}
            >
              Shortfall <Money value={coverage!.covered} />
            </button>
            <button
              type="button"
              className="btn secondary"
              onClick={() => suggest(coverage!.to_collect)}
            >
              With next EMI <Money value={coverage!.to_collect} />
            </button>
          </div>
        )}
      </Step>
      <AccountPicker
        label={returning ? 'Returned from' : 'Received into'}
        accounts={accounts}
        value={account}
        onChange={setAccount}
        error={!accounts.length ? 'Add an account to record this payment.' : undefined}
      />
      <Step id="review">
        <EntryDate
          label={returning ? 'Return date' : 'Collection date'}
          min={earliest}
          max={today()}
        />
        <Optional>
          <Field label="Note (optional)">
            <textarea name="note" maxLength={500} rows={2} />
          </Field>
        </Optional>
        <p className="hint">
          Record only money already {returning ? 'returned' : 'received'}. This updates your
          account. Record the lender payment separately when you make it.
        </p>
      </Step>
    </EntryDialog>
  );
}

function SharePlan({ detail, onClose }: Props) {
  const { user } = useWorkspace();
  const save = useSave();
  const [id] = useState(() => crypto.randomUUID());
  const connections = useQuery({
    queryKey: ['connections', user.id],
    queryFn: ({ signal }) => api<{ data: Connection[] }>('/connections', 'GET', undefined, signal),
  });
  const accepted = connections.data?.data.filter((c) => c.status === 'accepted') ?? [];
  const forecast =
    detail.remaining_months || !detail.outstanding
      ? detail.schedule.reduce((n, p) => n + p.amount, 0)
      : undefined;
  return (
    <EntryDialog
      steps={['connection', 'amount']}
      title="Share an EMI agreement"
      submit="Send loan request"
      onClose={onClose}
      submitDisabled={!accepted.length}
      onSubmit={(f) =>
        save.mutateAsync({
          path: '/loans/' + detail.loan.id + '/share',
          body: {
            id,
            connection_id: str(f, 'connection_id'),
            amount: amount(f),
            note: str(f, 'note'),
          },
        })
      }
    >
      <Step id="connection" auto>
        {connections.isPending ? (
          <p>Loading connections…</p>
        ) : connections.isError ? (
          <p className="form-error" role="alert">
            {connections.error.message}
          </p>
        ) : !accepted.length ? (
          <p>
            Connect with your friend first.{' '}
            <Link className="text-link" onClick={onClose} to="/connections">
              Open Connections
            </Link>
          </p>
        ) : (
          <PickStep
            id="connection"
            label="Connection"
            name="connection_id"
            required
            initial=""
            options={[
              { value: '', label: 'Choose your friend', disabled: true },
              ...accepted.map((c) => ({
                value: c.id,
                label: c.person.name + ' · ' + c.person.mobile,
              })),
            ]}
          />
        )}
      </Step>
      <MoneyStep label="Agreed total including interest and fees" value={forecast} />
      <Step id="review">
        <p className="hint">
          {forecast ? 'The suggested total uses recorded payments and your forecast. ' : ''}Confirm
          the full amount with your friend. This total stays fixed even if the lender changes your
          EMI.
        </p>
        <Field label="Shared note">
          <textarea
            name="note"
            maxLength={1000}
            rows={2}
            placeholder="e.g. Monthly amount and due date"
          />
        </Field>
        <p className="hint">
          Your friend sees the agreed total, amount disbursed, date and shared note. Your lender and
          accounts stay private. Both of you will confirm collections.
        </p>
      </Step>
    </EntryDialog>
  );
}

function collectionTerms({ agreement, coverage, outstanding }: LoanView) {
  const remaining = agreement?.status === 'accepted' ? agreement.amount - coverage!.received : null;
  const target = coverage!.to_collect;
  const amountDue =
    remaining === null ? target : outstanding ? Math.min(target, remaining) : remaining;
  return { remaining, amountDue };
}

// Show the same collection target in the lender list and on the plan itself.
export function CollectionStatus({
  detail,
  compact = false,
}: {
  detail: LoanView;
  compact?: boolean;
}) {
  const { coverage: c, agreement, outstanding, next_due } = detail;
  if (!c) return null;
  if (agreement?.status === 'pending') return <>Awaiting approval</>;
  const { remaining, amountDue } = collectionTerms(detail);
  if (!outstanding) {
    if (amountDue > 0)
      return (
        <>
          Still to collect · <Money value={amountDue} />
        </>
      );
    if (!agreement && c.in_hand)
      return (
        <>
          Extra collected · <Money value={c.in_hand} />
        </>
      );
    return <>{compact ? 'Settled' : 'Settled with the lender and your friend'}</>;
  }
  if (c.next_amount && !c.to_collect) return <>Next EMI covered</>;
  if (remaining === 0) return <>Agreed total collected</>;
  if (amountDue > 0)
    return (
      <>
        Collect <Money value={amountDue} />
        {!compact && c.next_amount !== null && next_due ? ' by ' + displayDate(next_due) : ''}
      </>
    );
  if (c.in_hand)
    return (
      <>
        Held for payments · <Money value={c.in_hand} />
      </>
    );
  return <>No payment to recover right now</>;
}

export function LoanCollections({ detail }: { detail: LoanView }) {
  const { data, user } = useWorkspace();
  const [action, setAction] = useState<'receive' | 'return' | 'share' | null>(null);
  const { loan, collections, coverage: c, agreement } = detail;
  const shared = useQuery({
    queryKey: ['personal-loan', user.id, 'shared', agreement?.id],
    queryFn: ({ signal }) =>
      api<PersonalLoan>('/personal-loans/' + agreement!.id, 'GET', undefined, signal),
    enabled: !!agreement,
  });
  if (!c) return null;
  const close = () => setAction(null);
  const waiting =
    shared.data?.repayments.some((p) => p.status === 'pending') ||
    shared.data?.reversals.some((r) => r.status === 'pending');
  const active = (loan.sent_date ?? loanTrackingStart(loan)) <= today() && !loan.archived;
  const { remaining, amountDue } = collectionTerms(detail);
  const difference = remaining !== null && !detail.outstanding ? c.paid - agreement!.amount : 0;
  return (
    <section className="panel collection-panel" aria-label="Collections">
      <div className="section-title">
        <div>
          <h2>
            <HandCoins size={18} /> For {loan.on_behalf_of}
          </h2>
          <p>
            {agreement
              ? agreement.status === 'pending'
                ? 'Awaiting approval'
                : 'Shared agreement'
              : 'Private record'}{' '}
            · You pay the lender
          </p>
        </div>
        {agreement && (
          <Link className="text-link" to={'/personal-loans/' + agreement.id}>
            View agreement <ArrowUpRight size={15} />
          </Link>
        )}
      </div>
      <div className="collection-totals">
        <div>
          <small>Net collected</small>
          <strong>
            <Money value={c.received} />
          </strong>
        </div>
        <div>
          <small>Paid to lender</small>
          <strong>
            <Money value={c.paid} />
          </strong>
        </div>
        <div>
          <small>{c.covered ? 'You covered' : 'Held for payments'}</small>
          <strong className={c.covered ? 'negative' : ''}>
            <Money value={c.covered || c.in_hand} />
          </strong>
        </div>
        <div>
          <small>
            {remaining !== null
              ? 'Agreement balance'
              : c.balance < 0
                ? 'Advance credit'
                : 'Owed to you now'}
          </small>
          <strong>
            <Money value={remaining ?? Math.abs(c.balance)} />
          </strong>
        </div>
      </div>
      <div className="collection-status">
        <strong>
          <CollectionStatus detail={detail} />
        </strong>
        {c.next_amount !== null && (
          <p>
            Next EMI <Money value={c.next_amount} />
            {c.covered > 0 ? (
              <>
                {' '}
                plus <Money value={c.covered} /> you covered
              </>
            ) : c.in_hand > 0 ? (
              <>
                {' '}
                · <Money value={c.in_hand} /> already held
              </>
            ) : null}
            .
          </p>
        )}
        {remaining !== null && (
          <p>
            Agreed total <Money value={agreement!.amount} /> ·{' '}
            {shared.data?.borrower.name ?? loan.on_behalf_of}
          </p>
        )}
        {difference !== 0 && (
          <p className="negative">
            The lender charged <Money value={Math.abs(difference)} />{' '}
            {difference > 0 ? 'more' : 'less'} than the agreement. The agreed total stays fixed.
          </p>
        )}
        {remaining !== null && !!detail.outstanding && remaining < c.to_collect && (
          <p className="negative">
            The agreed balance won’t cover the next payment. Review the difference with your friend.
          </p>
        )}
        {waiting && <p>Open the agreement to review the pending request.</p>}
        {shared.isError && <p role="alert">{shared.error.message}</p>}
      </div>
      <div className="social-actions">
        {active && !agreement && (
          <>
            {(!!detail.outstanding || !!c.covered) && (
              <button
                className="btn primary"
                disabled={!navigator.onLine}
                onClick={() => setAction('receive')}
              >
                Record collection
              </button>
            )}
            {c.in_hand > 0 && (
              <button
                className="btn secondary"
                disabled={!navigator.onLine}
                onClick={() => setAction('return')}
              >
                Return advance
              </button>
            )}
            {!collections.length && (
              <button
                className="btn secondary"
                disabled={!navigator.onLine}
                onClick={() => setAction('share')}
              >
                <Users size={16} />
                Share with a connection
              </button>
            )}
          </>
        )}
        {active &&
          agreement?.status === 'accepted' &&
          shared.data &&
          shared.data.outstanding > 0 && (
            <button
              className="btn primary"
              onClick={() => setAction('receive')}
              disabled={!navigator.onLine || waiting}
            >
              Request collection
            </button>
          )}
      </div>
      <details>
        <summary>How this balance works</summary>
        <p className="hint">
          {remaining !== null ? (
            <>
              Your agreement includes interest and fees. The amount counted in net worth is{' '}
              <Money value={c.balance} />. Until payoff, this excludes future interest and is
              limited to the agreed balance.
            </>
          ) : (
            'The amount owed includes the opening principal with financed fees, plus interest paid so far, less net collections. Future interest is excluded.'
          )}
        </p>
        <p className="hint">
          {loan.proceeds_account_id ? (
            <>
              <Money value={loan.principal! - loan.financed_fee} /> received into{' '}
              {data.accounts.find((a) => a.id === loan.proceeds_account_id)?.name} on{' '}
              {displayDate(loan.start_date!)} and sent from{' '}
              {data.accounts.find((a) => a.id === loan.sent_account_id)?.name} on{' '}
              {displayDate(loan.sent_date!)}.
            </>
          ) : (
            'No initial cash movement recorded for this loan.'
          )}
        </p>
      </details>
      {!!collections.length && (
        <details>
          <summary>Collection history ({collections.length})</summary>
          {collections.map((entry) => (
            <div className="collection-row" key={entry.id}>
              <div>
                {displayDate(entry.date)} ·{' '}
                {data.accounts.find((a) => a.id === entry.account_id)?.name}
                <small>{entry.note}</small>
              </div>
              <strong>
                {entry.kind === 'received' ? '+' : '−'}
                <Money value={entry.amount} />
              </strong>
              {!agreement && (
                <DeleteButton
                  path={'/loans/' + loan.id + '/collections/' + entry.id}
                  label="Delete collection"
                  iconOnly
                />
              )}
            </div>
          ))}
        </details>
      )}
      {action === 'share' && <SharePlan detail={detail} onClose={close} />}
      {action === 'receive' && agreement && shared.data && (
        <PersonalRepaymentDialog loan={shared.data} suggested={amountDue} onClose={close} />
      )}
      {!agreement && (action === 'receive' || action === 'return') && (
        <CollectionDialog detail={detail} returning={action === 'return'} onClose={close} />
      )}
    </section>
  );
}
