import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronRight, Pencil, Search } from 'lucide-react';
import {
  CASH_SHORTCUT,
  decimalMoney,
  monthlyInterest,
  paymentReferenceSchema,
  dateSchema,
  type Account,
} from '@folio/shared';
import { useWorkspace } from '../App';
import { displayDate, today } from '../lib';
import { Dialog, Field, Money } from '../components/ui';
import { AmountPad, ChoiceIcon, DateShortcuts, EntryProgress } from '../components/QuickControls';
import {
  accountLabel as paymentAccountLabel,
  savedEnding,
  activeAccounts,
  createReviewer,
  kinds,
  type Draft,
  type Kind,
} from './suggest';
import { send, usePhone } from './companion';

type Step =
  | 'amounts'
  | 'amount'
  | 'date'
  | 'kind'
  | 'account'
  | 'destination'
  | 'category'
  | 'related'
  | 'interest'
  | 'units'
  | 'note'
  | 'reference'
  | 'review'
  | 'edit';
type Choice = { value: string; label: string; accountType?: Account['type'] };
function Options({
  items,
  value,
  select,
  grid,
  empty,
}: {
  items: Choice[];
  value: string;
  select: (id: string) => void;
  grid: boolean;
  empty: string;
}) {
  const [search, setSearch] = useState('');
  const filtered = items.filter((o) => o.label.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <>
      {items.length > 8 && (
        <div className="quick-search">
          <label>
            <Search size={17} />
            <input
              type="search"
              aria-label="Search choices"
              placeholder="Search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && filtered.length === 1) {
                  e.preventDefault();
                  select(filtered[0].value);
                }
              }}
            />
          </label>
        </div>
      )}
      <section className={grid ? 'quick-categories' : 'quick-accounts'}>
        {filtered.map((o) => (
          <button
            type="button"
            aria-pressed={value === o.value}
            key={o.value}
            onClick={() => select(o.value)}
          >
            <ChoiceIcon choice={o} />
            <span>{o.label}</span>
            {value === o.value ? <Check size={16} /> : !grid && <ChevronRight size={16} />}
          </button>
        ))}
      </section>
      {!filtered.length && (
        <p role="status" className="quick-empty">
          {search ? 'No matches' : empty}
        </p>
      )}
    </>
  );
}
function Keypad({
  initial,
  label,
  advance,
}: {
  initial?: number;
  label: string;
  advance: (n: number) => void;
}) {
  const [text, setText] = useState(initial === undefined ? '' : decimalMoney(initial));
  return (
    <AmountPad
      label={label}
      text={text}
      setText={setText}
      advance={advance}
      recent={[]}
      prefilled={initial !== undefined}
      min={label === 'Amount' ? 1 : 0}
      suggestions={label === 'Amount' ? [] : [0]}
    />
  );
}

const sources = {
  text: 'Message',
  screenshot: 'Screenshot',
  statement: 'Statement',
  notification: 'Payment alert',
};
export function ReviewPayment({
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
  const [draft, setDraft] = useState(initial);
  const [manual, go] = useState<Step>();
  const [route, setRoute] = useState<Step[]>([]);
  const [distinct, setDistinct] = useState(false);
  const [automatic, setAutomatic] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [field, setField] = useState('');
  const phone = usePhone();
  const { kind, account, related, reference } = draft;
  const investment = kind === 'buy',
    normal = kind === 'expense' || kind === 'income' || kind === 'refund';
  const choices = activeAccounts(data);
  const offerCash =
    !choices.some((a) => a.type === 'cash') && ['income', 'expense', 'transfer'].includes(kind);
  const sourcesList = choices.filter(
    (a) => kind === 'expense' || (kind === 'refund' ? !!a.card : !a.card),
  );
  const accounts: Choice[] = sourcesList.map((a) => ({
    label: paymentAccountLabel(a),
    value: a.id,
    accountType: a.type,
  }));
  // Bring possible matches to the top. Leave every eligible choice available for correction.
  const matches = draft.mask ? sourcesList.filter((a) => savedEnding(a).endsWith(draft.mask)) : [];
  const matchingIds = new Set(matches.map((a) => a.id));
  accounts.sort((a, b) => Number(matchingIds.has(b.value)) - Number(matchingIds.has(a.value)));
  const destinations: Choice[] = choices
    .filter((a) => a.id !== account)
    .map((a) => ({ label: paymentAccountLabel(a), value: a.id, accountType: a.type }));
  if (offerCash) {
    const wallet = {
      value: CASH_SHORTCUT,
      label: 'New cash wallet',
      accountType: 'cash' as const,
    };
    accounts.push(wallet);
    if (account !== CASH_SHORTCUT) destinations.push(wallet);
  }
  const categories = data.categories
    .filter((c) => !c.archived && c.type === (kind === 'income' ? 'income' : 'expense'))
    .map((c) => ({ value: c.id, label: c.name }));
  const loans = current.loans.filter(
    (l) => !l.loan.archived && (kind === 'emi' || l.loan.on_behalf_of),
  );
  const targets = investment
    ? data.holdings.map((h) => ({ label: h.name, value: h.id }))
    : loans.map(({ loan: l }) => ({
        label: l.name + (l.on_behalf_of ? ' · ' + l.on_behalf_of : ''),
        value: l.id,
        accountType: l.type,
      }));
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
    (invalidSplit ? 'Check the interest portion against the outstanding balance.' : '');
  const name = (list: Choice[], value: string) => list.find((a) => a.value === value)?.label;
  const cash = account === CASH_SHORTCUT || draft.destination === CASH_SHORTCUT;
  const accountLabel = name(accounts, account);
  const categoryLabel = name(categories, draft.category);
  const targetLabel = name(targets, related);
  const destinationLabel = name(destinations, draft.destination);
  const questions: Partial<Record<Step, string>> = {
    amounts: 'Which amount was paid?',
    amount: 'Payment amount',
    kind: 'What kind of payment is this?',
    date: 'When was this payment?',
    account:
      kind === 'transfer'
        ? 'Which account sent it?'
        : kind === 'refund'
          ? 'Which card was refunded?'
          : kind === 'collection' || kind === 'income'
            ? 'Which account received it?'
            : 'Which account did you pay from?',
    category: 'Choose a category',
    destination: 'Which account received it?',
    related: investment ? 'Choose a holding' : 'Which loan is this for?',
    interest: 'How much was interest?',
    units: 'Units purchased',
    reference: 'Transaction ID',
    note: 'Note',
    edit: 'Edit details',
  };
  let needed: Step = 'review';
  // Older saved screenshot drafts can still contain a single amount choice.
  const chooseAmount = (draft.amounts?.length ?? 0) > 1;
  if (chooseAmount) needed = 'amounts';
  else if (draft.checkKind) needed = 'kind';
  else if (!dateSchema.safeParse(draft.date).success || draft.date > today()) needed = 'date';
  else if (!investment && !accountLabel) needed = 'account';
  else if (normal && !categoryLabel) needed = 'category';
  else if (kind === 'transfer' && !destinationLabel) needed = 'destination';
  else if (!normal && kind !== 'transfer' && !targetLabel) needed = 'related';
  else if (kind === 'emi' && interest === undefined) needed = 'interest';
  // Do not make people classify a payment already on the ledger.
  const step = manual ?? (review.recorded ? 'review' : needed);
  const done = step === 'review';
  const alert = draft.notification;
  const canLearn =
    alert?.eligible &&
    alert.mask.length === 4 &&
    !choices.some((a) => a.id !== account && savedEnding(a) === alert.mask) &&
    !alert.needsReview &&
    phone?.access &&
    phone.enabled &&
    !issue &&
    !review.duplicate &&
    alert.amount === draft.amount &&
    kind === (alert.direction === 'in' ? 'income' : 'expense') &&
    choices.some(
      (a) =>
        a.id === account &&
        ['bank', 'savings'].includes(a.type) &&
        (!savedEnding(a) || savedEnding(a) === alert.mask),
    );
  const labels: Partial<Record<Step, [string, string]>> = {
    amount: ['Amount', decimalMoney(draft.amount)],
    kind: ['Record as', kinds[kind]],
    date: ['Date', draft.date ? displayDate(draft.date) : 'Choose date'],
  };
  if (!investment)
    labels.account = [
      kind === 'transfer' ? 'From account' : 'Account',
      accountLabel || 'Choose account',
    ];
  if (kind === 'transfer')
    labels.destination = ['To account', destinationLabel || 'Choose destination'];
  if (normal) labels.category = ['Category', categoryLabel || 'Choose category'];
  if (!normal && kind !== 'transfer')
    labels.related = [investment ? 'Holding' : 'Loan', targetLabel || 'Choose'];
  if (kind === 'emi')
    labels.interest = [
      'Interest paid',
      interest === undefined ? 'Enter interest' : decimalMoney(interest),
    ];
  if (investment) labels.units = ['Units', draft.units || 'Optional'];
  if (!investment && kind !== 'emi') labels.note = ['Note', draft.note || 'Add a note'];
  labels.reference = ['Transaction ID', reference || 'Add ID'];
  function open(next: Step) {
    setField(
      next === 'reference'
        ? (reference ?? '')
        : next === 'note'
          ? draft.note
          : next === 'units'
            ? (draft.units ?? '')
            : next === 'date'
              ? draft.date
              : '',
    );
    setError('');
    go(next);
  }
  function visit(next: Step) {
    setRoute((prev) => [...prev, step]);
    open(next);
  }
  function back() {
    setRoute(route.slice(0, -1));
    open(route.at(-1) ?? 'edit');
  }
  function change(patch: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...patch }));
    setAutomatic(false);
    setDistinct(false);
    setError('');
    setRoute(
      route.includes('edit')
        ? []
        : (step === 'reference' || step === 'amount') && route.at(-1) === 'review'
          ? route.slice(0, -1)
          : [...route, step],
    );
    go(undefined);
  }
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dialog = root.current?.closest('dialog');
    if (dialog) {
      dialog.scrollTop = 0;
      dialog.querySelector('.dialog-body')?.scrollTo(0, 0);
      dialog.querySelector('h2')?.focus({ preventScroll: true });
    }
  }, [step]);
  const input = ['note', 'reference', 'units', 'date'].includes(step);
  const editingDate = step === 'date' ? field || (!manual ? draft.date : '') : '';
  function advance() {
    if (step === 'reference') {
      const clean = field.trim();
      const parsed = paymentReferenceSchema.safeParse(clean);
      if (clean && !parsed.success)
        return setError(
          'Use 6–64 letters, digits, hyphens or underscores, including at least one digit.',
        );
      change({ reference: parsed.data });
    } else if (step === 'note') change({ note: field.trim() });
    else if (step === 'units') {
      if (field && !/^\d+(\.\d{1,8})?$/.test(field))
        return setError('Enter units with up to eight decimal places.');
      change({ units: field });
    } else if (step === 'date') {
      if (!dateSchema.safeParse(editingDate).success || editingDate > today())
        return setError('Choose a valid date up to today.');
      change({ date: editingDate });
    }
  }
  const accountTitle = investment
    ? targetLabel
    : kind === 'transfer'
      ? [accountLabel, destinationLabel].filter(Boolean).join(' → ')
      : [accountLabel, normal ? categoryLabel : targetLabel].filter(Boolean).join(' · ');
  const remaining =
    Number(chooseAmount) +
    Number(!!draft.checkKind) +
    Number(!investment && !accountLabel) +
    Number(normal && !categoryLabel) +
    Number(!normal && kind !== 'transfer' && !targetLabel) +
    Number(kind === 'transfer' && !destinationLabel) +
    Number(kind === 'emi' && interest === undefined) +
    Number(needed === 'date');
  const progress = route.filter(
    (s) => !['edit', 'review', 'reference', 'note', 'units'].includes(s),
  ).length;
  const pages = Array.from({ length: progress + Math.max(remaining, done ? 0 : 1) + 1 }, (_, i) =>
    String(i),
  );
  const list =
    step === 'account'
      ? accounts
      : step === 'category'
        ? categories
        : step === 'related'
          ? targets
          : step === 'destination'
            ? destinations
            : Object.entries(kinds).map(([value, label]) => ({ value, label }));
  const summary = (
    <div className="smart-preview">
      <span>
        {kinds[kind]} · {draft.date ? displayDate(draft.date) : 'Check date'}
      </span>
      <button type="button" className="smart-edit-amount" onClick={() => visit('amount')}>
        <span className="sr-only">Edit amount </span>
        <strong>
          <Money value={draft.amount} />
        </strong>
        <Pencil size={16} aria-hidden="true" />
      </button>
      {draft.note && !investment && kind !== 'emi' && <b>{draft.note}</b>}
      {!!accountTitle && <span>{accountTitle}</span>}
      <button type="button" className="smart-edit-details" onClick={() => visit('edit')}>
        Edit details
      </button>
    </div>
  );
  return (
    <Dialog
      className="smart-dialog quick-add payment-flow"
      title="Review payment"
      onClose={onClose}
      onBack={route.length ? back : undefined}
      headerAction={
        step !== 'edit' &&
        !done && (
          <button type="button" className="quick-full" onClick={() => visit('edit')}>
            Edit details
          </button>
        )
      }
      submit={done ? 'Approve payment' : input ? 'Continue' : null}
      showCancel={false}
      submitDisabled={
        saving ||
        (done &&
          (!!issue ||
            review.recorded ||
            (!!review.duplicate && !review.sameReference && !distinct)))
      }
      onAdvance={done ? undefined : advance}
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
      <div ref={root}>
        {step !== 'edit' && pages.length > 1 && (
          <EntryProgress label="Payment progress" steps={pages} index={progress} />
        )}
        <div className="smart-label">
          {sources[draft.source]}
          {draft.recurring ? ' · Recurring' : ''}
          {draft.mask ? ' · Ending in ' + draft.mask : ''}
        </div>
        {done && summary}
        {!done && !['amounts', 'amount', 'edit', 'interest'].includes(step) && (
          <div className="payment-context">
            <strong>
              <Money value={draft.amount} />
            </strong>
            <span>{draft.note || kinds[kind]}</span>
          </div>
        )}
        {!done && <h3 className="payment-question">{questions[step]}</h3>}
        {step === 'account' && draft.mask && (
          <p className="hint">
            {matches.length > 1
              ? 'Several accounts or cards end in ' + draft.mask + '. Choose the one you used.'
              : !matches.length
                ? 'No saved ending matched. Add the last four digits in Accounts or Credit cards for future matches.'
                : 'Check the ending before continuing.'}
          </p>
        )}
        {step === 'amounts' && (
          <>
            <section className="quick-accounts">
              {initial.amounts?.map((amount) => (
                <button
                  key={amount}
                  type="button"
                  onClick={() => change({ amount, amounts: undefined, warning: '' })}
                >
                  <Money value={amount} />
                  <ChevronRight size={17} />
                </button>
              ))}
            </section>
            <button className="text-btn smart-keep" type="button" onClick={() => visit('amount')}>
              Enter another amount
            </button>
          </>
        )}
        {step === 'edit' && (
          <div className="payment-fields">
            {(Object.keys(labels) as Step[]).map((k) => (
              <button key={k} type="button" onClick={() => visit(k)}>
                <span>{labels[k]![0]}</span>
                <strong>{labels[k]![1]}</strong>
                <Pencil size={15} />
              </button>
            ))}
          </div>
        )}
        {(step === 'amount' || step === 'interest') && (
          <>
            {step === 'interest' && loan && (
              <p className="hint">
                Outstanding <Money value={loan.outstanding} /> · Use zero for an interest-free
                payment.
              </p>
            )}
            <Keypad
              key={step}
              label={step === 'amount' ? 'Amount' : 'Interest paid'}
              initial={step === 'amount' ? draft.amount : interest}
              advance={(n) =>
                change(
                  step === 'amount'
                    ? { amount: n, amounts: undefined, warning: '' }
                    : { interest: n },
                )
              }
            />
          </>
        )}
        {['category', 'account', 'related', 'destination', 'kind'].includes(step) && (
          <>
            <Options
              key={step}
              items={list}
              grid={step === 'category' || step === 'kind'}
              value={
                step === 'kind'
                  ? kind
                  : step === 'category'
                    ? draft.category
                    : step === 'destination'
                      ? draft.destination
                      : step === 'account'
                        ? account
                        : related
              }
              empty="No eligible choices yet."
              select={(id) => {
                if (step === 'kind')
                  change(
                    id === kind
                      ? { checkKind: false }
                      : {
                          kind: id as Kind,
                          checkKind: false,
                          interest: undefined,
                          category: '',
                          destination: '',
                          related: '',
                          units: undefined,
                        },
                  );
                else if (step === 'account') change({ account: id });
                else if (step === 'destination') change({ destination: id });
                else if (step === 'category') change({ category: id });
                else change({ related: id, interest: undefined });
              }}
            />
            {(!list.length || (step === 'account' && !sourcesList.length)) && (
              <Link
                className="text-link"
                onClick={onClose}
                to={
                  step === 'category'
                    ? '/settings'
                    : step === 'related'
                      ? investment
                        ? '/investments'
                        : '/loans'
                      : '/accounts?new=1'
                }
              >
                Add{' '}
                {step === 'category'
                  ? 'a category'
                  : step === 'related'
                    ? investment
                      ? 'a holding'
                      : 'a loan'
                    : 'an account'}
              </Link>
            )}
          </>
        )}
        {step === 'date' && (
          <DateShortcuts date={editingDate} setDate={(date) => change({ date })}>
            <Field label="Date">
              <input
                type="date"
                max={today()}
                value={editingDate}
                onChange={(e) => setField(e.target.value)}
              />
            </Field>
          </DateShortcuts>
        )}
        {input && step !== 'date' && (
          <Field label={labels[step]![0]}>
            <input
              value={field}
              onChange={(e) => {
                setField(e.target.value);
                setError('');
              }}
              maxLength={step === 'reference' ? 64 : step === 'units' ? 30 : 500}
              autoComplete="off"
              inputMode={step === 'units' ? 'decimal' : 'text'}
            />
          </Field>
        )}
        {step === 'reference' && (
          <p className="hint">
            Use the bank reference, UTR or payment transaction ID. Leave blank if unavailable.
          </p>
        )}
        {done && (
          <>
            <button className="payment-reference" type="button" onClick={() => visit('reference')}>
              <span>Transaction ID</span>
              <strong>{reference || 'Add ID'}</strong>
              <Pencil size={15} />
            </button>
            {draft.warning && <p className="hint">{draft.warning}</p>}
            {kind === 'collection' &&
              loan &&
              (loan.agreement ? (
                <Link to={'/loans/' + related} onClick={onClose} className="text-link">
                  Open shared loan
                </Link>
              ) : (
                <p className="hint">
                  Records money received from {loan.loan.on_behalf_of}. The lender payment stays
                  separate.
                </p>
              ))}
            {kind === 'emi' && loan && interest !== undefined && !invalidSplit && (
              <p className="hint">
                Outstanding <Money value={loan.outstanding} /> · Principal{' '}
                <Money value={draft.amount - interest} /> · Interest <Money value={interest} />
              </p>
            )}
            {investment && (
              <p className="hint">
                {draft.units && draft.units + ' units · '}Updates the holding only. No bank
                withdrawal is recorded.
              </p>
            )}
            {cash && !investment && (
              <p className="hint">
                Approval creates a flexible cash wallet without a running balance.
              </p>
            )}
            {canLearn && alert && (
              <label className="loan-check phone-consent">
                <input
                  type="checkbox"
                  checked={automatic}
                  onChange={(e) => setAutomatic(e.target.checked)}
                />
                <span>
                  Automatically record future {kind === 'expense' ? 'payments to' : 'payments from'}{' '}
                  <strong>{alert.merchant}</strong> up to <Money value={draft.amount} /> for this
                  category and account. Only {alert.app} alerts ending in {alert.mask} qualify.
                </span>
              </label>
            )}
            {review.duplicate && (
              <div className="smart-warning">
                <strong>{review.duplicate}</strong>
                {review.recorded ? (
                  <p>Check the saved payment or correct the ID above.</p>
                ) : review.sameReference ? (
                  <p>Approve only one copy. The other will stay flagged.</p>
                ) : (
                  <label>
                    <input
                      type="checkbox"
                      checked={distinct}
                      onChange={(e) => setDistinct(e.target.checked)}
                    />
                    This is a separate payment
                  </label>
                )}
              </div>
            )}
            {issue && !review.recorded && (
              <p className="form-error" role="alert">
                {issue}
              </p>
            )}
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {!input && step !== 'edit' && (
          <button
            type="button"
            className="text-btn smart-keep"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              try {
                await keep({
                  ...draft,
                  warning: draft.warning || 'Review your changes before approval.',
                });
                onClose();
              } catch (e) {
                setError((e as Error).message);
                setSaving(false);
              }
            }}
          >
            Keep for later
          </button>
        )}
      </div>
    </Dialog>
  );
}
