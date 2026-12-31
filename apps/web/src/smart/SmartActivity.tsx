import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Check,
  ChevronRight,
  Copy,
  HelpCircle,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { CASH_SHORTCUT, type Dataset } from '@folio/shared';
import { useWorkspace } from '../App';
import { displayDate, today } from '../lib';
import { Dialog, Money } from '../components/ui';
import { Capture, SmartActions } from './Capture';
import { ScreenshotReader } from './reader';
import { useInbox } from './inbox';
import { CompanionPanel } from './Companion';
import { ReviewPayment } from './PaymentReview';
import { accountLabel, emptyMemory, kinds, reviewDrafts, type Draft } from './suggest';
import './smart.css';

type Review = ReturnType<typeof reviewDrafts>[number];
function accountName(data: Dataset, id: string) {
  if (id === CASH_SHORTCUT) return 'New cash wallet';
  const account = data.accounts.find((a) => a.id === id);
  return account ? accountLabel(account) : 'Choose account';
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

export function SmartActivity() {
  const { data } = useWorkspace();
  const [reader] = useState(() => new ScreenshotReader());
  useEffect(() => () => reader.close(), [reader]);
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
          reader={reader}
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
