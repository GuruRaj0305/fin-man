import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, CreditCard, CalendarDays, Archive } from 'lucide-react';
import { workspaceCards, cardSummary, cardPaymentSource, type Account } from '@folio/shared';
import { TransactionList } from './Transactions';
import { useWorkspace } from '../App';
import { displayDate, percent, today, useSave } from '../lib';
import { AccountDialog, TransactionDialog } from '../components/forms';
import { AccountPicker } from '../components/AccountPicker';
import {
  AddButton,
  AmountField,
  Dialog,
  Empty,
  Field,
  Money,
  PageHeading,
  Progress,
  SectionTitle,
  amount,
  str,
} from '../components/ui';

type Summary = ReturnType<typeof cardSummary>;

function CardBalance({ account, summary }: { account: Account; summary: Summary }) {
  const terms = account.card!;
  return (
    <div className="credit-balance">
      <div className="credit-row">
        <CreditCard size={24} aria-hidden="true" />
        {terms.last_four && <span className="credit-digits">•••• {terms.last_four}</span>}
        {account.archived && <span className="pill light">Archived</span>}
      </div>
      <div>
        <small>{summary.credit ? 'Credit balance' : 'Outstanding'}</small>
        <strong>
          <Money value={summary.credit || summary.outstanding} />
        </strong>
      </div>
      <div>
        <div className="credit-row">
          <span>{percent(summary.utilization)} used</span>
          <span>
            Limit <Money value={terms.credit_limit} />
          </span>
        </div>
        <Progress
          value={summary.utilization}
          label={account.name + ' utilization'}
          over={!!summary.overLimit}
        />
        <div className="credit-row">
          <span>{summary.overLimit ? 'Over limit' : 'Available credit'}</span>
          <b>
            <Money value={summary.overLimit || summary.available} />
          </b>
        </div>
      </div>
    </div>
  );
}

function Bill({ summary }: { summary: Summary }) {
  return (
    <>
      <div className="credit-row">
        <span>Statement remaining</span>
        <strong>
          <Money value={summary.billed} />
        </strong>
      </div>
      {summary.overdue > 0 && (
        <div className="credit-row negative">
          <span>Overdue balance</span>
          <b>
            <Money value={summary.overdue} />
          </b>
        </div>
      )}
      {summary.upcoming.map((item) => (
        <div className="credit-row" key={item.date}>
          <span>{item.date === today() ? 'Due today' : 'Due ' + displayDate(item.date)}</span>
          <b>
            <Money value={item.amount} />
          </b>
        </div>
      ))}
      <div className="credit-row">
        <span>Unbilled</span>
        <strong>
          <Money value={summary.unbilled} />
        </strong>
      </div>
      <div className="credit-row muted">
        <span>Next statement</span>
        <span>{displayDate(summary.nextClose)}</span>
      </div>
    </>
  );
}

export function CreditCards() {
  const { data } = useWorkspace();
  const [adding, setAdding] = useState(false);
  const [archived, setArchived] = useState(false);
  const asOf = today();
  const cards = workspaceCards(data, asOf).sort(
    (a, b) =>
      Number(a.account.archived) - Number(b.account.archived) ||
      b.summary.overdue - a.summary.overdue ||
      Number(!!b.summary.billed) - Number(!!a.summary.billed) ||
      (a.summary.upcoming[0]?.date ?? a.summary.nextClose).localeCompare(
        b.summary.upcoming[0]?.date ?? b.summary.nextClose,
      ),
  );
  const visible = cards.filter(({ account }) => archived || !account.archived);
  return (
    <>
      <PageHeading
        eyebrow="CARDS & STATEMENTS"
        title="Credit cards"
        description="Track purchases, statement balances and payment dates."
        action={<AddButton onClick={() => setAdding(true)}>Add credit card</AddButton>}
      />
      {cards.length > 0 && (
        <div className="metric-grid three credit-totals">
          {(
            [
              ['Total outstanding', 'outstanding'],
              ['Unpaid statements', 'billed'],
              ['Overdue', 'overdue'],
            ] as const
          ).map(([label, key]) => (
            <div className="panel metric" key={key}>
              <small>{label}</small>
              <strong>
                <Money value={cards.reduce((sum, c) => sum + c.summary[key], 0)} />
              </strong>
            </div>
          ))}
        </div>
      )}
      {cards.some((c) => c.account.archived) && (
        <label className="archive-toggle">
          <input
            type="checkbox"
            role="switch"
            className="archive-toggle-input"
            checked={archived}
            onChange={(e) => setArchived(e.target.checked)}
          />
          <Archive size={16} />
          Show archived cards
          <span className="archive-toggle-track" aria-hidden="true" />
        </label>
      )}
      {visible.length ? (
        <div className="card-grid credit-list">
          {visible.map(({ account, summary }) => (
            <section className="panel" key={account.id}>
              <Link to={'/cards/' + account.id} className="card-title">
                <h2>{account.name}</h2>
                <ArrowUpRight size={18} />
              </Link>
              <CardBalance account={account} summary={summary} />
              <Bill summary={summary} />
              <Link className="btn secondary" to={'/cards/' + account.id}>
                View card & activity
              </Link>
            </section>
          ))}
        </div>
      ) : (
        <section className="panel">
          <Empty title={cards.length ? 'All cards are archived' : 'Add your first credit card'}>
            {cards.length
              ? 'Turn on Show archived cards to see their history.'
              : 'Use a nickname, credit limit and billing dates. You only need the last four digits if you want to distinguish similar cards.'}
          </Empty>
        </section>
      )}
      <div className="info-card">
        <CalendarDays size={20} />
        <p>
          Statements are estimates based on posted dates. Compare them with your issuer’s bill.
          Record any interest or fees as expenses. Folio tracks payments you’ve made and does not
          send money.
        </p>
      </div>
      {adding && <AccountDialog card onClose={() => setAdding(false)} />}
    </>
  );
}

export function CardActivity({ account }: { account: Account }) {
  const { data, user } = useWorkspace();
  const [action, setAction] = useState<'payment' | 'expense' | 'refund' | null>(null);
  const [expanded, setExpanded] = useState(false);
  const summary = cardSummary(account, data.transactions, today());
  const close = () => setAction(null);
  return (
    <>
      <div className="two-col credit-detail">
        <CardBalance account={account} summary={summary} />
        <section className="panel">
          <SectionTitle
            title="Current bill"
            description={'Tracking since ' + displayDate(account.card!.opening_date)}
          />
          <Bill summary={summary} />
          {!account.archived && (
            <div className="credit-actions">
              <button
                className="btn primary"
                disabled={!navigator.onLine}
                onClick={() => setAction('payment')}
              >
                Record payment
              </button>
              <button
                className="btn secondary"
                disabled={!navigator.onLine}
                onClick={() => setAction('expense')}
              >
                Add purchase
              </button>
              <button
                className="text-btn"
                disabled={!navigator.onLine}
                onClick={() => setAction('refund')}
              >
                Record refund
              </button>
            </div>
          )}
        </section>
      </div>
      <section className="panel">
        <SectionTitle
          title="Statement history"
          description="Up to 12 recent estimates. Each balance includes unpaid earlier bills. Check dates and totals against your issuer’s statement."
        />
        {summary.statements.length ? (
          <>
            <ul className="credit-statements">
              {summary.statements.slice(0, expanded ? 12 : 3).map((s) => (
                <li key={s.date}>
                  <div>
                    <strong>{displayDate(s.date)}</strong>
                    <small>Due {displayDate(s.due)}</small>
                  </div>
                  <div>
                    <strong>
                      <Money value={s.amount} />
                    </strong>
                    <small>Statement balance</small>
                  </div>
                  <div>
                    <strong>
                      <Money value={s.remaining} />
                    </strong>
                    <small>
                      {!s.amount ? (
                        'No balance'
                      ) : !s.remaining ? (
                        'Settled'
                      ) : s.due < today() ? (
                        <span className="negative">Overdue</span>
                      ) : s.remaining < s.amount ? (
                        'Left to pay'
                      ) : (
                        'Unpaid'
                      )}
                    </small>
                  </div>
                </li>
              ))}
            </ul>
            {summary.statements.length > 3 && (
              <button
                className="text-btn"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded
                  ? 'Show fewer statements'
                  : 'Show all ' + summary.statements.length + ' statements'}
              </button>
            )}
          </>
        ) : (
          <p className="muted">Your first statement closes on {displayDate(summary.nextClose)}.</p>
        )}
        <p className="hint">
          Payments and refunds reduce the oldest charges first. Negative balances in transaction
          history show debt. Positive balances show credit.
        </p>
      </section>
      <TransactionList key={account.id} accountId={account.id} statements={summary.statements} />
      {action === 'payment' && <CardPayment account={account} summary={summary} onClose={close} />}
      {(action === 'expense' || action === 'refund') && (
        <TransactionDialog
          data={data}
          userId={user.id}
          defaultAccountId={account.id}
          defaultType={action}
          onClose={close}
        />
      )}
    </>
  );
}

function CardPayment({
  account,
  summary,
  onClose,
}: {
  account: Account;
  summary: Summary;
  onClose: () => void;
}) {
  const { data } = useWorkspace(),
    save = useSave();
  const [source, setSource] = useState('');
  const accounts = data.accounts.filter(
    (a) => !a.archived && a.currency === account.currency && cardPaymentSource(a),
  );
  return (
    <Dialog
      title={'Payment to ' + account.name}
      submit="Record payment"
      onClose={onClose}
      submitDisabled={!accounts.some((a) => a.id === source)}
      onSubmit={async (f) => {
        await save.mutateAsync({
          path: '/transactions',
          body: {
            type: 'transfer',
            account_id: source,
            to_account_id: account.id,
            amount: amount(f),
            date: str(f, 'date'),
            note: 'Card payment · ' + account.name,
          },
        });
      }}
    >
      <p className="hint">
        Record a payment you already made. This transfer reduces your cash balance without counting
        another expense. Any excess stays as credit on the card.
      </p>
      <AccountPicker
        label="Paid from"
        accounts={accounts}
        value={source}
        onChange={setSource}
        error={
          accounts.length
            ? undefined
            : 'Add an active bank, savings or cash account to record a payment.'
        }
      />
      <div className="form-grid">
        <AmountField value={summary.billed || summary.outstanding || undefined} />
        <Field label="Payment date">
          <input
            type="date"
            required
            name="date"
            min={account.card!.opening_date}
            max={today()}
            defaultValue={today()}
          />
        </Field>
      </div>
      <p className="hint">
        Statement remaining <Money value={summary.billed} /> · Total outstanding{' '}
        <Money value={summary.outstanding} />
      </p>
    </Dialog>
  );
}
