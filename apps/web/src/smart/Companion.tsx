import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { accountBalance, activityAlert } from '@folio/shared';
import { Smartphone, ChevronRight, Download } from 'lucide-react';
import { useWorkspace } from '../App';
import { DeleteButton, Money } from '../components/ui';
import { displayDate, today } from '../lib';
import { bindPhone, native, send, usePhone } from './companion';
import { useInbox } from './inbox';
import { suggestPayments } from './suggest';

export function CompanionSync() {
  const { user, data, current } = useWorkspace();
  const id = JSON.stringify([user.id, user.created_at, data.currency]);
  const { add, inbox } = useInbox();
  const phone = usePhone();
  const client = useQueryClient();
  const lastImport = useRef<typeof phone>();
  const lastPosted = phone?.recent.at(-1);
  const [error, setError] = useState('');
  useEffect(() => bindPhone(data.currency === 'INR' ? id : ''), [id, data.currency]);
  useEffect(() => {
    if (!lastPosted) return;
    for (const name of ['snapshot', 'overview', 'transactions', 'account-details', 'reports'])
      void client.invalidateQueries({ queryKey: [name] });
  }, [client, lastPosted]);
  useEffect(() => {
    if (
      !phone ||
      phone.owner !== id ||
      !phone.pending.length ||
      !inbox ||
      lastImport.current === phone
    )
      return;
    lastImport.current = phone;
    const alerts = phone.pending;
    const suggestions = suggestPayments(
      alerts.map((p) => ({
        description: p.description,
        reference: p.reference,
        date: p.date,
        amount: p.amount,
        direction: p.direction,
        account: p.mask ? 'XX' + p.mask : undefined,
        warning: p.needsReview
          ? 'Automatic recording paused for this payment. Check the details.'
          : 'Check this payment from ' + p.app + '.',
      })),
      'notification',
      data,
      current.loans,
      inbox.memory,
    );
    const seen = new Set(inbox.drafts.map((d) => d.id));
    const posted = new Set(data.transactions.map((t) => t.id));
    const importAlerts = async () => {
      const fresh = suggestions
        .map((d, i) => ({
          ...d,
          id: alerts[i].id,
          notification: activityAlert.strip().parse(alerts[i]),
        }))
        .filter((d) => !seen.has(d.id) && !posted.has('smart_' + d.id));
      if (fresh.length) await add(fresh.reverse());
    };
    void importAlerts()
      .then(() => {
        setError('');
        send('ack', { owner: id, ids: alerts.map((p) => p.id) });
      })
      .catch(() =>
        setError(
          'Payment alerts are waiting on this phone. Check your connection and review pending payments, then reopen Folio.',
        ),
      );
  }, [phone, id, inbox, data, current.loans, add]);
  return error ? (
    <p className="form-error" role="alert">
      {error}
    </p>
  ) : null;
}

export function PhoneOverview() {
  const phone = usePhone();
  const { inbox } = useInbox();
  const { data } = useWorkspace();
  if (!phone) return null;
  const saved = new Set(phone.recent.map((id) => 'smart_' + id));
  const count = data.transactions.filter((t) => t.date === today() && saved.has(t.id)).length;
  const active = phone.enabled && phone.access;
  return (
    <Link className="phone-overview" to="/transactions">
      <Smartphone size={20} />
      <span>
        <strong>{active ? 'Payment alerts' : 'Set up payment alerts'}</strong>
        <small>
          {active
            ? count +
              ' recorded today · ' +
              (inbox?.drafts.length ?? 0) +
              ' to review' +
              (phone.scheduled ? ' · ' + phone.scheduled + ' waiting to sync' : '')
            : 'Choose which apps Folio can use'}
        </small>
      </span>
      <ChevronRight size={18} />
    </Link>
  );
}

export function CompanionPanel() {
  const phone = usePhone();
  const { data } = useWorkspace();
  if (!native)
    return import.meta.env.VITE_FOLIO_SMART_SITE === '1' ? (
      <a className="phone-overview" href="/folio-smart.apk" download>
        <Download size={18} />
        <span>
          <strong>Get Folio Smart for Android</strong>
          <small>Capture payment notifications · Android 9 or later</small>
        </span>
        <ChevronRight size={16} />
      </a>
    ) : null;
  if (data.currency !== 'INR')
    return <p className="hint">Payment alert recognition currently supports INR.</p>;
  if (!phone) return <p className="hint">Connecting to payment alerts…</p>;
  const active = phone.enabled && phone.access;
  const posted = new Map(data.transactions.map((t) => [t.id, t]));
  const recent = phone.recent
    .slice()
    .reverse()
    .flatMap((id) => posted.get('smart_' + id) ?? []);
  return (
    <>
      <details className="phone-settings">
        <summary>
          <Smartphone size={17} />
          {active ? 'Payment alerts · ' + phone.sources.join(', ') : 'Set up payment alerts'}
        </summary>
        <p role="status">
          {!phone.enabled
            ? 'Detection is off. Choose apps to start.'
            : !phone.access
              ? 'Waiting for notification access. Choose your apps again to open Android settings.'
              : phone.connected === false
                ? 'Waiting for Android to connect the notification listener.'
                : 'Listening for new payment alerts.'}
          {phone.lastDetected
            ? ' Last detected ' + new Date(phone.lastDetected).toLocaleString() + '.'
            : ''}
        </p>
        <p>
          Android notification access can expose all alerts. Folio reads payment details only from
          apps you choose. Extracted details sync to your workspace for review. Only approved
          payments and automatic rules update your balances. Never share a PIN or OTP.
        </p>
        <button type="button" className="btn primary" onClick={() => send('select')}>
          {active ? 'Change payment apps' : 'Choose trusted apps'}
        </button>
        {phone.enabled && (
          <button type="button" className="text-btn" onClick={() => send('disable')}>
            Pause capture
          </button>
        )}
        <p>
          Approve an eligible payment once to set an optional rule. Automatic entries use the same
          app, merchant, account ending, direction and amount limit. Others wait for review.
        </p>
        {phone.rules.map((r) => (
          <div key={r.key} className="phone-rule">
            <span>
              <strong>{r.merchant}</strong> · {r.app} · {r.mask}
              <small>
                {r.direction === 'out' ? 'Expense' : 'Income'} up to <Money value={r.limit} /> ·{' '}
                {data.accounts.find((a) => a.id === r.account)?.name} ·{' '}
                {data.categories.find((c) => c.id === r.category)?.name}
              </small>
            </span>
            <button
              type="button"
              className="text-btn danger"
              onClick={() => send('forget', { key: r.key })}
            >
              Remove rule
            </button>
          </div>
        ))}
      </details>
      {phone.full && (
        <p role="alert">The phone queue is full. Review existing payments before adding more.</p>
      )}
      {phone.scheduled > 0 && <p className="hint">{phone.scheduled} waiting to sync</p>}
      {Object.entries(phone.balances).map(([mask, b]) => {
        const t = posted.get('smart_' + b.id);
        const bank = data.accounts.find(
          (a) => a.id === t?.account_id && ['bank', 'savings'].includes(a.type),
        );
        if (
          !bank ||
          (bank.account_last_four && bank.account_last_four !== mask) ||
          b.date !== today() ||
          phone.scheduled ||
          accountBalance(bank, data.transactions) === b.amount
        )
          return null;
        return (
          <p key={mask} className="smart-warning">
            The last alert for {bank.name} showed <Money value={b.amount} /> available.{' '}
            <Link className="text-link" to={'/accounts/' + bank.id}>
              Check the balance
            </Link>
          </p>
        );
      })}
      {!!recent.length && (
        <details className="phone-settings">
          <summary>Automatically recorded · {recent.length} recent</summary>
          {recent.map((t) => (
            <div className="phone-rule" key={t.id}>
              <span>
                {t.note} · <Money value={t.amount} />
                <small>
                  {displayDate(t.date)} · {data.accounts.find((a) => a.id === t.account_id)?.name}
                </small>
              </span>
              <DeleteButton label="Undo" path={'/transactions/' + t.id} />
            </div>
          ))}
        </details>
      )}
    </>
  );
}
