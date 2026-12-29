import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Check,
  ChevronRight,
  Copy,
  HelpCircle,
  Pencil,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { CASH_SHORTCUT, decimalMoney, monthlyInterest, toMinor, type Dataset } from '@folio/shared';
import { useWorkspace } from '../App';
import { displayDate, today } from '../lib';
import { useCurrency, currencySymbol } from '../currency';
import { Dialog, Field, Money } from '../components/ui';
import { Capture, SmartActions } from './Capture';
import { useInbox } from './inbox';
import { CompanionPanel } from './Companion';
import { send, usePhone } from './companion';
import {
  activeAccounts,
  createReviewer,
  emptyMemory,
  kinds,
  problem,
  reviewDrafts,
  type Draft,
  type Kind,
} from './suggest';
import './smart.css';

type Review = ReturnType<typeof reviewDrafts>[number];
const sourceLabels = {
  text: 'Message or text',
  screenshot: 'Screenshot',
  statement: 'Statement',
  notification: 'Payment alert',
};
function accountName(data: Dataset, id: string) {
  return id === CASH_SHORTCUT
    ? 'New cash wallet'
    : (data.accounts.find((a) => a.id === id)?.name ?? 'Choose account');
}
function describe(data: Dataset, d: Draft) {
  const a = accountName(data, d.account);
  if (d.kind === 'transfer') return a + ' → ' + accountName(data, d.destination);
  if (d.kind === 'buy')
    return data.holdings.find((h) => h.id === d.related)?.name ?? 'Choose holding';
  if (d.kind === 'emi' || d.kind === 'collection')
    return a + ' · ' + (data.accounts.find((l) => l.id === d.related)?.name ?? 'Choose loan');
  const cat = data.categories.find((c) => c.id === d.category);
  return a + ' · ' + (cat?.name ?? 'Choose category');
}
function Summary({ row }: { row: Review }) {
  const { data } = useWorkspace();
  const d = row.draft;
  const Icon = row.duplicate ? Copy : row.ready ? Check : HelpCircle;
  return (
    <>
      <span
        className={'smart-icon ' + (row.duplicate ? 'duplicate' : row.ready ? 'ready' : 'review')}
      >
        <Icon size={17} />
      </span>
      <span className="smart-info">
        <strong>{d.note || kinds[d.kind]}</strong>
        <span>{describe(data, d)}</span>
        <small>
          {d.date ? displayDate(d.date) : 'Check date'} · {kinds[d.kind]}
          {d.recurring ? ' · Recurring' : ''}
        </small>
        {!row.ready && (
          <small className="smart-reason">{row.duplicate || row.issue || d.warning}</small>
        )}
      </span>
      <strong className="smart-total">
        <Money value={d.amount} />
      </strong>
    </>
  );
}

function readAmount(value: string) {
  try {
    return toMinor(value);
  } catch {
    return -1;
  }
}

function ReviewPayment({
  initial,
  pending,
  onClose,
  approve,
  keep,
}: {
  initial: Draft;
  pending: Draft[];
  onClose: () => void;
  approve: (d: Draft, distinct: boolean) => Promise<void>;
  keep: (d: Draft) => Promise<void>;
}) {
  const { data, current } = useWorkspace();
  const symbol = currencySymbol(useCurrency());
  const [draft, setDraft] = useState(initial);
  const [editing, setEditing] = useState(() => !!problem(initial, data, today()));
  const [distinct, setDistinct] = useState(false);
  const [automatic, setAutomatic] = useState(false);
  const phone = usePhone();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  function patch(change: Partial<Draft>) {
    setAutomatic(false);
    setEditing(true);
    setDraft((d) => ({ ...d, ...change }));
    setDistinct(false);
    setError('');
  }
  const { kind, account, related } = draft;
  const accounts = activeAccounts(data);
  const normal = kind === 'income' || kind === 'expense' || kind === 'refund';
  const investment = kind === 'buy';
  const cash =
    !accounts.some((a) => a.type === 'cash') && ['income', 'expense', 'transfer'].includes(kind);
  const loans = current.loans.filter(
    (l) => !l.loan.archived && (kind === 'emi' || l.loan.on_behalf_of),
  );
  const loan = loans.find((l) => l.loan.id === related);
  const interest =
    draft.interest ??
    (loan?.loan.rate_bps != null
      ? monthlyInterest(loan.outstanding, loan.loan.rate_bps)
      : undefined);
  const invalidSplit =
    kind === 'emi' &&
    loan &&
    interest !== undefined &&
    (interest < 0 || interest > draft.amount || draft.amount - interest > loan.outstanding);
  const evaluate = useMemo(() => createReviewer(pending, data, today()), [pending, data]);
  const review = evaluate(draft);
  const issue =
    review.issue ||
    (invalidSplit ? 'Check the amount and interest against the outstanding balance.' : '');
  const shared = kind === 'collection' && loan?.agreement;
  const alert = draft.notification;
  const canLearn =
    alert?.eligible &&
    !alert.needsReview &&
    phone?.access &&
    phone.enabled &&
    !issue &&
    !review.duplicate &&
    alert.amount === draft.amount &&
    draft.kind === (alert.direction === 'in' ? 'income' : 'expense') &&
    accounts.some((a) => a.id === account && ['bank', 'savings'].includes(a.type));
  return (
    <Dialog
      className="smart-dialog"
      title="Review payment"
      onClose={onClose}
      submit="Approve payment"
      showCancel={false}
      submitDisabled={!!issue || saving || (!!review.duplicate && !distinct)}
      onSubmit={async () => {
        await approve(draft, distinct);
        if (automatic && canLearn && alert) {
          const { source, app, direction, mask, merchant } = alert;
          send('learn', {
            rule: {
              source,
              app,
              direction,
              mask,
              merchant,
              limit: draft.amount,
              account,
              category: draft.category,
            },
          });
        }
      }}
    >
      <div className="smart-label">
        {sourceLabels[draft.source]}
        {draft.recurring ? ' · Recurring' : ''}
        {draft.mask ? ' · Ending in ' + draft.mask : ''}
      </div>
      {draft.warning && <p className="hint">{draft.warning}</p>}
      {!editing && !issue && (normal || kind === 'transfer') ? (
        <button className="smart-preview" type="button" onClick={() => setEditing(true)}>
          <span>
            {kinds[kind]} · {displayDate(draft.date)}
          </span>
          <strong>
            <Money value={draft.amount} />
          </strong>
          {draft.note && <b>{draft.note}</b>}
          <span>{describe(data, draft)}</span>
          <span>
            <Pencil size={15} /> Edit details
          </span>
        </button>
      ) : (
        <>
          <div className="form-grid">
            <Field label="Amount">
              <div className="amount-input">
                <span>{symbol}</span>
                <input
                  aria-label="Amount"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  required
                  min="0.01"
                  max="10000000000"
                  defaultValue={decimalMoney(initial.amount)}
                  onChange={(e) => patch({ amount: readAmount(e.target.value) })}
                />
              </div>
            </Field>
            <Field label="Date">
              <input
                type="date"
                required
                max={today()}
                value={draft.date}
                onChange={(e) => patch({ date: e.target.value })}
              />
            </Field>
          </div>
          <Field label="Record as">
            <select
              value={kind}
              onChange={(e) =>
                patch({
                  kind: e.target.value as Kind,
                  related: '',
                  category: '',
                  destination: '',
                  interest: undefined,
                  units: undefined,
                  warning: '',
                })
              }
            >
              {Object.entries(kinds).map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          {!investment && (
            <Field label={kind === 'transfer' ? 'From account' : 'Account'}>
              <select required value={account} onChange={(e) => patch({ account: e.target.value })}>
                <option value="">Choose account</option>
                {accounts
                  .filter((a) => kind === 'expense' || (kind === 'refund' ? !!a.card : !a.card))
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                {cash && <option value={CASH_SHORTCUT}>Cash · new flexible wallet</option>}
              </select>
            </Field>
          )}
          {!investment && !accounts.length && (
            <Link className="text-link" onClick={onClose} to="/accounts?new=1">
              Create an account
            </Link>
          )}
          {kind === 'transfer' && (
            <Field label="To account">
              <select
                required
                value={draft.destination}
                onChange={(e) => patch({ destination: e.target.value })}
              >
                <option value="">Choose destination</option>
                {accounts
                  .filter((a) => a.id !== account)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                {cash && account !== CASH_SHORTCUT && (
                  <option value={CASH_SHORTCUT}>Cash · new flexible wallet</option>
                )}
              </select>
            </Field>
          )}
          {normal && (
            <Field label="Category">
              <select
                required
                value={draft.category}
                onChange={(e) => patch({ category: e.target.value })}
              >
                <option value="">Choose category</option>
                {data.categories
                  .filter(
                    (c) => !c.archived && c.type === (kind === 'income' ? 'income' : 'expense'),
                  )
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </Field>
          )}
          {(kind === 'emi' || kind === 'collection') && (
            <>
              <Field label="Loan">
                <select
                  required
                  value={related}
                  onChange={(e) => patch({ related: e.target.value, interest: undefined })}
                >
                  <option value="">Choose loan</option>
                  {loans.map((l) => (
                    <option key={l.loan.id} value={l.loan.id}>
                      {l.loan.name}
                      {l.loan.on_behalf_of ? ' · ' + l.loan.on_behalf_of : ''}
                    </option>
                  ))}
                </select>
              </Field>
              {shared && (
                <Link to={'/loans/' + related} onClick={onClose} className="text-link">
                  Open shared loan
                </Link>
              )}
              {kind === 'collection' && loan && !shared && (
                <p className="hint">
                  Records money received from {loan.loan.on_behalf_of}. The lender payment stays
                  separate.
                </p>
              )}
              {kind === 'emi' && loan && (
                <div key={related}>
                  <Field
                    label="Interest paid"
                    hint={
                      loan.loan.rate_bps === null
                        ? 'Enter the interest from your statement. Use 0 for an interest-free payment.'
                        : 'Leave blank to use the loan rate. Enter the actual interest for a partial payment.'
                    }
                  >
                    <input
                      type="number"
                      min="0"
                      inputMode="decimal"
                      step="0.01"
                      required={loan.loan.rate_bps === null}
                      defaultValue={
                        draft.interest === undefined ? '' : decimalMoney(draft.interest)
                      }
                      placeholder={interest !== undefined ? decimalMoney(interest) : '0.00'}
                      onChange={(e) =>
                        patch({ interest: e.target.value ? readAmount(e.target.value) : undefined })
                      }
                    />
                  </Field>
                  <p className="hint">
                    Outstanding <Money value={loan.outstanding} />
                    {interest !== undefined && !invalidSplit && (
                      <>
                        {' '}
                        · Principal <Money value={draft.amount - interest} /> · Interest{' '}
                        <Money value={interest} />
                      </>
                    )}
                  </p>
                </div>
              )}
            </>
          )}
          {investment && (
            <>
              <Field label="Holding">
                <select
                  required
                  value={related}
                  onChange={(e) => patch({ related: e.target.value })}
                >
                  <option value="">Choose holding</option>
                  {data.holdings.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Units (optional)">
                <input
                  inputMode="decimal"
                  pattern="\d+(\.\d{1,8})?"
                  maxLength={30}
                  value={draft.units ?? ''}
                  onChange={(e) => patch({ units: e.target.value })}
                />
              </Field>
              <p className="hint">
                Updates the holding only. Investment purchases in Folio do not debit a bank account
                or count as spending.
              </p>
            </>
          )}
          {(normal || kind === 'transfer' || kind === 'collection') && (
            <Field label="Note">
              <input
                value={draft.note}
                maxLength={500}
                onChange={(e) => patch({ note: e.target.value })}
              />
            </Field>
          )}
        </>
      )}
      {(account === CASH_SHORTCUT || draft.destination === CASH_SHORTCUT) && !investment && (
        <p className="hint">Approval creates a flexible cash wallet without a running balance.</p>
      )}
      {canLearn && alert && (
        <label className="loan-check phone-consent">
          <input
            type="checkbox"
            checked={automatic}
            onChange={(e) => setAutomatic(e.target.checked)}
          />
          <span>
            Automatically record future {draft.kind === 'expense' ? 'payments to' : 'payments from'}{' '}
            <strong>{alert.merchant}</strong> up to <Money value={draft.amount} /> for this category
            and account. Only {alert.app} alerts ending in {alert.mask} qualify.
          </span>
        </label>
      )}
      {review.duplicate && (
        <div className="smart-warning">
          <strong>{review.duplicate}</strong>
          <label>
            <input
              type="checkbox"
              checked={distinct}
              onChange={(e) => setDistinct(e.target.checked)}
            />{' '}
            This is a separate payment
          </label>
        </div>
      )}
      {issue && (
        <p className="form-error" role="alert">
          {issue}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className="text-btn smart-keep"
        disabled={saving || !!issue}
        onClick={async () => {
          setSaving(true);
          try {
            await keep({ ...draft, warning: 'Review your changes before approval.' });
            onClose();
          } catch (e) {
            setError((e as Error).message);
            setSaving(false);
          }
        }}
      >
        Keep for later
      </button>
    </Dialog>
  );
}

export function SmartActivity() {
  const { data } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const mode = params.get('capture');
  const share = params.get('share') ?? undefined;
  const close = () => {
    const p = new URLSearchParams(params);
    p.delete('share');
    p.delete('capture');
    setParams(p, { replace: true });
  };
  const { inbox, failed, add, approve, remove, update } = useInbox();
  const [filter, setFilter] = useState<'all' | 'ready' | 'review' | 'duplicates'>('all');
  const [limit, setLimit] = useState(5);
  const [dialog, setDialog] = useState<
    'forget' | Draft | { action: 'approve' | 'clear'; rows: Review[] } | null
  >(null);
  const [notice, setNotice] = useState('');
  const [ignored, setIgnored] = useState<Draft>();
  const [error, setError] = useState('');
  const rows = useMemo(() => reviewDrafts(inbox?.drafts ?? [], data, today()), [inbox, data]);
  const ready = rows.filter((r) => r.ready);
  const duplicates = rows.filter((r) => r.duplicate);
  const uncertain = rows.filter((r) => !r.ready && !r.duplicate);
  const shown = { all: rows, ready, review: uncertain, duplicates }[filter];
  const visible = shown.length ? shown : rows;
  function noticeOf(message: string) {
    setNotice(message);
    setIgnored(undefined);
    setError('');
    setFilter('all');
    setLimit(5);
  }
  async function commit(items: Draft[], distinct = false, original?: Draft) {
    await approve(items, distinct, original);
    noticeOf(items.length === 1 ? 'Payment recorded.' : items.length + ' payments recorded.');
  }
  async function act(task: () => Promise<void>) {
    try {
      await task();
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }
  if (failed)
    return (
      <p className="form-error" role="alert">
        Smart Activity needs browser storage. Allow site data and refresh. Quick Add is still
        available.
      </p>
    );
  if (!inbox) return null;
  const pending = rows.length > 0;
  return (
    <section className="panel smart-panel" aria-label="Smart Activity">
      <div className="smart-head">
        <div className="smart-title">
          <span className="smart-icon">
            <Sparkles size={19} />
          </span>
          <div>
            <h2>Smart Activity</h2>
            <p>
              {pending
                ? rows.length + ' pending · Check before recording'
                : 'Turn a message, screenshot or bank CSV into entries.'}
            </p>
          </div>
        </div>
        <SmartActions open={(capture) => setParams({ capture })} />
        <button
          type="button"
          className="icon-btn smart-settings"
          aria-label="Smart Activity settings"
          onClick={() => setDialog('forget')}
        >
          <SlidersHorizontal size={18} />
        </button>
      </div>
      <CompanionPanel />
      {notice && (
        <div className="smart-notice" role="status">
          {notice}
          {ignored && (
            <button
              type="button"
              className="text-btn"
              onClick={() =>
                void act(async () => {
                  await add([ignored]);
                  noticeOf('Payment restored.');
                })
              }
            >
              Undo
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label="Dismiss message"
            onClick={() => {
              setNotice('');
              setIgnored(undefined);
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {pending && (
        <>
          <div className="smart-filter" role="group" aria-label="Filter suggestions">
            {(
              [
                ['all', 'All', rows.length],
                ['ready', 'Ready', ready.length],
                ['review', 'Review', uncertain.length],
                ['duplicates', 'Duplicates', duplicates.length],
              ] as const
            ).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                disabled={!count}
                aria-pressed={(shown.length ? filter : 'all') === value}
                onClick={() => {
                  setFilter(value);
                  setLimit(5);
                }}
              >
                {label} <b>{count}</b>
              </button>
            ))}
          </div>
          {visible.slice(0, limit).map((row) => (
            <div className="smart-item" key={row.draft.id}>
              <button className="smart-open" type="button" onClick={() => setDialog(row.draft)}>
                <Summary row={row} />
                <ChevronRight size={16} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={'Ignore ' + (row.draft.note || kinds[row.draft.kind])}
                onClick={() =>
                  void act(async () => {
                    await remove([row.draft.id]);
                    noticeOf('Payment ignored.');
                    setIgnored(row.draft);
                  })
                }
              >
                <X size={16} />
              </button>
            </div>
          ))}
          {visible.length > limit && (
            <button className="text-btn smart-keep" onClick={() => setLimit(limit + 10)}>
              Show more payments
            </button>
          )}
          <div className="smart-foot">
            <button className="text-btn" onClick={() => setDialog({ action: 'clear', rows })}>
              Clear pending
            </button>
            {ready.length > 0 && (
              <button
                className="btn primary"
                disabled={!navigator.onLine}
                onClick={() => setDialog({ action: 'approve', rows: ready.slice(0, 500) })}
              >
                Approve {Math.min(ready.length, 500)} ready
              </button>
            )}
          </div>
        </>
      )}
      {!dialog && (mode === 'text' || mode === 'statement' || share) && (
        <Capture
          statement={mode === 'statement'}
          share={share}
          memory={inbox.memory}
          onClose={close}
          add={async (drafts) => {
            await add(drafts);
            if (drafts.length === 1) setDialog(drafts[0]);
            noticeOf(
              drafts.length === 1
                ? 'Added to review.'
                : drafts.length + ' payments added to review.',
            );
          }}
        />
      )}
      {dialog && typeof dialog !== 'string' && 'id' in dialog && (
        <ReviewPayment
          initial={dialog}
          pending={inbox.drafts}
          onClose={() => setDialog(null)}
          approve={(d, distinct) => commit([d], distinct, dialog)}
          keep={(d) =>
            update((inbox) => {
              if (
                JSON.stringify(inbox.drafts.find((row) => row.id === d.id)) !==
                JSON.stringify(dialog)
              )
                throw new Error('This draft has changed. Reopen it to review the latest version.');
              inbox.drafts = inbox.drafts.map((row) => (row.id === d.id ? d : row));
            })
          }
        />
      )}
      {dialog &&
        typeof dialog !== 'string' &&
        'action' in dialog &&
        dialog.action === 'approve' && (
          <Dialog
            className="smart-dialog"
            title="Approve ready payments"
            submit="Confirm approval"
            submitDisabled={dialog.rows.some((item) => !ready.some((r) => r.draft === item.draft))}
            onClose={() => setDialog(null)}
            onSubmit={() => commit(dialog.rows.map((r) => r.draft))}
          >
            <p>
              These {dialog.rows.length} entries will update your balances. Other suggestions stay
              pending.
            </p>
            {dialog.rows.map((row) => (
              <div className="smart-item" key={row.draft.id}>
                <Summary row={row} />
              </div>
            ))}
          </Dialog>
        )}
      {dialog && typeof dialog !== 'string' && 'action' in dialog && dialog.action === 'clear' && (
        <Dialog
          title="Clear pending payments?"
          submit="Clear pending"
          submitVariant="danger"
          onClose={() => setDialog(null)}
          onSubmit={async () => {
            await remove(dialog.rows.map((r) => r.draft.id));
            noticeOf('Pending payments cleared.');
          }}
        >
          <p>
            Remove {dialog.rows.length} suggestions from this device. Saved transactions stay
            unchanged.
          </p>
        </Dialog>
      )}
      {dialog === 'forget' && (
        <Dialog
          title="Smart Activity settings"
          submit="Save preferences"
          onClose={() => setDialog(null)}
          onSubmit={(f) =>
            update((state) => {
              state.learning = f.has('learn');
              if (f.has('forget') || !state.learning) state.memory = emptyMemory();
            })
          }
        >
          <p>
            Pending payments and learned matches are private to this workspace and browser. Clearing
            site data removes them. Uploaded images and original messages are not stored.
          </p>
          <label className="loan-check">
            <input type="checkbox" name="learn" defaultChecked={inbox.learning} />
            Remember approved merchant categories and account endings
          </label>
          <label className="loan-check">
            <input type="checkbox" name="forget" />
            Forget learned matches
          </label>
          <p className="hint">
            Switching off learning also clears saved matches. Folio can still suggest categories
            from your transaction history.
          </p>
        </Dialog>
      )}
    </section>
  );
}
