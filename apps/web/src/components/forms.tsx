import { SmartActions } from '../smart/Capture';
import {
  EntryDialog,
  MoneyStep,
  PickStep,
  Step,
  TimelineStep,
  useFlow,
  mobileEntry,
} from './EntryFlow';
import { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  cardPaymentSource,
  CASH_SHORTCUT,
  accountInput,
  normalizeTags,
  EXPENSE_DATE_ERROR,
  dateSchema,
  type Account,
  type Transaction,
  type Dataset,
  type Holding,
  type Goal,
  type Budget,
  type Category,
} from '@folio/shared';
import { api, useSave, today } from '../lib';
import { Dialog, Field, Money, AmountField, amount, str } from './ui';
import { useCurrency } from '../currency';
import { useWorkspace } from '../App';
import { SearchableSelect } from './SearchableSelect';
import { LoanFields, readLoanFields } from './LoanFields';
import { TagInput } from './TagInput';
import { QuickAdd } from './QuickAdd';

function cleanAccount(a: Account) {
  const { id, created_at, balance, ...input } = a;
  void id;
  void created_at;
  void balance;
  return input;
}
export function AccountDialog({
  onClose,
  existing,
  loan = false,
  plan,
  card = false,
}: {
  onClose: () => void;
  existing?: Account;
  loan?: boolean;
  plan?: { lender: string; name: string };
  card?: boolean;
}) {
  const { data } = useWorkspace();
  const [flexible, setFlexible] = useState(
    existing?.type === 'cash' ? existing.flexible_cash : true,
  );
  const [limitId, setLimitId] = useState(existing?.card?.limit_id ?? '');
  const shared = data.card_limits.find((l) => l.id === limitId);
  const save = useSave(),
    navigate = useNavigate(),
    destination = useRef<string>(),
    currency = useCurrency(),
    [type, setType] = useState(existing?.type ?? (loan ? 'loan' : card ? 'credit_card' : 'bank'));
  return (
    <EntryDialog
      confirm={
        type === 'credit_card'
          ? 'Add credit card'
          : type === 'loan'
            ? plan
              ? 'Add EMI plan'
              : 'Add loan'
            : 'Add account'
      }
      steps={
        !existing && [
          !loan && !card && 'type',
          type === 'loan' && 'borrower',
          'name',
          type === 'cash' && 'cash',
          ...(type === 'loan'
            ? ['amount', 'origin', 'terms']
            : type === 'credit_card'
              ? [!!data.card_limits.length && 'limit', !shared && 'credit', 'billing']
              : [!(type === 'cash' && flexible) && 'balance']),
        ]
      }
      title={
        type === 'credit_card'
          ? existing
            ? 'Edit credit card'
            : 'Add credit card'
          : type === 'loan'
            ? existing
              ? 'Edit loan'
              : plan
                ? 'Add EMI plan'
                : 'A new loan'
            : existing
              ? 'Edit account'
              : 'A new account'
      }
      onClose={() =>
        destination.current ? navigate(destination.current, { replace: true }) : onClose()
      }
      onSubmit={async (f) => {
        const input = {
          name: str(f, 'name'),
          type,
          currency,
          flexible_cash: type === 'cash' && flexible,
          account_last_four:
            type === 'bank' || type === 'savings' ? str(f, 'account_last_four') : undefined,
          opening_balance:
            type === 'cash' && flexible
              ? existing?.type === 'cash'
                ? existing.opening_balance
                : 0
              : type === 'loan'
                ? 0
                : type === 'credit_card'
                  ? -amount(f, 'opening_debt')
                  : amount(f, 'opening_balance'),
          card:
            type === 'credit_card'
              ? {
                  limit_id: shared?.id ?? null,
                  credit_limit: shared
                    ? (existing?.card?.credit_limit ?? shared.credit_limit)
                    : amount(f, 'credit_limit'),
                  statement_day: Number(str(f, 'statement_day')),
                  due_day: Number(str(f, 'due_day')),
                  opening_date: str(f, 'opening_date'),
                  last_four: str(f, 'last_four'),
                }
              : undefined,
          archived: existing?.archived ?? false,
          ...(type === 'loan' ? readLoanFields(f) : {}),
        };
        const saved = (await save.mutateAsync({
          path: existing ? `/accounts/${existing.id}` : '/accounts',
          method: existing ? 'PUT' : 'POST',
          body: input,
        })) as Account;
        if (!existing && !card && saved.card) destination.current = '/cards/' + saved.id;
        if (!existing && saved.on_behalf_of) destination.current = '/loans/' + saved.id;
      }}
    >
      <Step
        id="name"
        label={type === 'credit_card' ? 'Card nickname' : 'Account name'}
        auto={type === 'loan'}
      >
        <Field label={type === 'credit_card' ? 'Card nickname' : 'Account name'}>
          <input
            autoFocus
            name="name"
            required
            maxLength={120}
            defaultValue={existing?.name ?? plan?.name}
            placeholder={
              type === 'credit_card'
                ? 'e.g. Everyday Visa'
                : type === 'loan'
                  ? 'e.g. Car loan'
                  : 'e.g. Everyday account'
            }
          />
        </Field>
        {(type === 'bank' || type === 'savings') && (
          <Field
            label="Last four digits (optional)"
            hint="Helps Smart Add match payments. Enter only the last four digits of your account."
          >
            <input
              name="account_last_four"
              aria-label="Last four digits (optional)"
              inputMode="numeric"
              autoComplete="off"
              pattern="[0-9]{4}"
              maxLength={4}
              placeholder="e.g. 0123"
              defaultValue={existing?.account_last_four}
            />
          </Field>
        )}
      </Step>
      {!loan && !card && !existing?.card && (
        <PickStep
          id="type"
          label="Account type"
          name="type"
          value={type}
          onValue={(v) => setType(v as Account['type'])}
          options={[
            { value: 'bank', label: 'Bank · current' },
            { value: 'savings', label: 'Savings' },
            { value: 'cash', label: 'Cash' },
            { value: 'investment', label: 'Investment cash' },
            ...(!existing ? [{ value: 'credit_card', label: 'Credit card' }] : []),
            { value: 'loan', label: 'Loan' },
          ]}
        />
      )}
      {type === 'cash' && (
        <CashTracking flexible={flexible} setFlexible={setFlexible} existing={existing} />
      )}
      {type === 'credit_card' ? (
        <>
          <Step id="name" auto>
            <p className="hint">
              Use a nickname only. Never enter a full card number, security code or PIN.
            </p>
          </Step>
          {data.card_limits.length > 0 && (
            <PickStep
              id="limit"
              label="Limit type"
              value={limitId}
              onValue={setLimitId}
              hint={
                shared
                  ? 'All cards in this group draw from the same limit. Manage the group on Credit cards.'
                  : 'Use a shared limit for cards that draw on the same credit line.'
              }
              options={[
                { value: '', label: 'Individual limit' },
                ...data.card_limits
                  .filter((l) => !existing?.archived || l.id === existing.card?.limit_id)
                  .map((l) => ({ value: l.id, label: 'Shared · ' + l.name })),
              ]}
            />
          )}
          <div className="form-grid">
            <Step id="billing" auto>
              <Field label="Last four digits (optional)">
                <input
                  name="last_four"
                  inputMode="numeric"
                  maxLength={4}
                  pattern="[0-9]{4}"
                  autoComplete="off"
                  defaultValue={existing?.card?.last_four}
                />
              </Field>
            </Step>
            {shared ? (
              <Step id="billing" auto>
                <div className="field">
                  <span>Shared limit</span>
                  <strong>
                    <Money value={shared.credit_limit} />
                  </strong>
                </div>
              </Step>
            ) : (
              <MoneyStep
                id="credit"
                suggestions={[2500000, 5000000, 10000000, 20000000]}
                label="Credit limit"
                name="credit_limit"
                value={existing?.card?.credit_limit}
              />
            )}
            <Step id="billing" label="Billing cycle" auto>
              <Field label="Statement day">
                <input
                  type="number"
                  required
                  min="1"
                  max="31"
                  name="statement_day"
                  placeholder="1–31"
                  defaultValue={existing?.card?.statement_day}
                />
              </Field>
              <Field label="Payment due day">
                <input
                  type="number"
                  required
                  min="1"
                  max="31"
                  name="due_day"
                  placeholder="1–31"
                  defaultValue={existing?.card?.due_day}
                />
              </Field>
              <Field label="Track from">
                <input
                  type="date"
                  required
                  name="opening_date"
                  max={today()}
                  defaultValue={existing?.card?.opening_date ?? today()}
                />
              </Field>
              <AmountField
                label="Opening debt"
                name="opening_debt"
                min="0"
                value={existing?.card ? -existing.opening_balance : 0}
              />
            </Step>
          </div>
          <Step id="billing">
            <p className="hint">
              Enter what you owed before the tracking date. To start with an existing bill, use its
              statement date and unpaid balance. Add only later activity.
            </p>
            <p className="hint">
              The statement includes the closing day. Payment falls on the next due day. Short
              months use their last day. Changing dates recalculates statement history.
            </p>
          </Step>
        </>
      ) : type === 'cash' && flexible ? null : type !== 'loan' ? (
        <MoneyStep
          id="balance"
          suggestions={[0, 100000, 500000, 1000000]}
          label="Opening balance"
          name="opening_balance"
          value={existing?.opening_balance ?? 0}
          min="-10000000000"
        />
      ) : (
        <LoanFields existing={existing} lender={plan?.lender} data={data} />
      )}
    </EntryDialog>
  );
}
function CashTracking({
  flexible,
  setFlexible,
  existing,
}: {
  flexible: boolean;
  setFlexible: (v: boolean) => void;
  existing?: Account;
}) {
  const flow = useFlow();
  return (
    <Step id="cash" label="Cash tracking" auto summary={flexible ? 'Flexible' : 'Track balance'}>
      <fieldset className="cash-mode">
        <legend>Cash tracking</legend>
        <label>
          <input
            type="radio"
            name="cash_mode"
            value="flexible"
            checked={flexible}
            onChange={() => setFlexible(true)}
            onClick={() => flow?.next()}
          />
          <span>
            Flexible
            <small>
              Log purchases and lost cash whenever you want. No balance to maintain. Excluded from
              net worth.
            </small>
          </span>
        </label>
        <label>
          <input
            type="radio"
            name="cash_mode"
            value="tracked"
            checked={!flexible}
            onChange={() => setFlexible(false)}
            onClick={() => flow?.next()}
          />
          <span>
            Track balance
            <small>Use an opening amount and all wallet activity to calculate cash on hand.</small>
          </span>
        </label>
        {existing?.type === 'cash' && existing.flexible_cash !== flexible && (
          <p className="hint">
            Changing this setting recalculates net worth for the entire wallet history. Your
            transactions stay saved.
          </p>
        )}
      </fieldset>
    </Step>
  );
}
export async function archiveAccount(save: ReturnType<typeof useSave>, a: Account) {
  return save.mutateAsync({
    path: `/accounts/${a.id}`,
    method: 'PUT',
    body: { ...cleanAccount(a), archived: !a.archived },
  });
}
export function TransactionDialog({
  data,
  userId,
  onClose,
  existing,
  defaultAccountId,
  defaultType = 'expense',
  guided = !existing && mobileEntry(),
}: {
  data: Dataset;
  userId: number;
  onClose: () => void;
  existing?: Transaction;
  defaultAccountId?: string;
  defaultType?: 'expense' | 'income' | 'refund';
  guided?: boolean;
}) {
  const save = useSave(),
    qc = useQueryClient(),
    [type, setType] = useState<Transaction['type']>(existing?.type ?? defaultType),
    [refreshing, setRefreshing] = useState(false),
    [refreshError, setRefreshError] = useState('');
  const active = data.accounts.filter((a) => !a.archived && a.type !== 'loan');
  if (!active.some((a) => a.type === 'cash'))
    active.push({
      ...accountInput.parse({
        type: 'cash',
        name: 'Cash',
        currency: data.currency,
        flexible_cash: true,
      }),
      id: CASH_SHORTCUT,
      created_at: '',
    });
  const categoryType = type === 'refund' ? 'expense' : type,
    accounts = active.filter((a) => type === 'expense' || (type === 'refund' ? !!a.card : !a.card)),
    categories = data.categories.filter((c) => !c.archived && c.type === categoryType);
  const [accountId, setAccountId] = useState(
      existing?.account_id ?? defaultAccountId ?? accounts[0]?.id ?? '',
    ),
    [toAccountId, setToAccountId] = useState(existing?.to_account_id ?? ''),
    [categoryId, setCategoryId] = useState(existing?.category_id ?? categories[0]?.id ?? ''),
    [formDraft, setFormDraft] = useState<Partial<
      Pick<Transaction, 'amount' | 'tags' | 'note'>
    > | null>(guided ? null : (existing ?? {})),
    [amountValid, setAmountValid] = useState(!!existing),
    [date, setDate] = useState(existing?.date ?? today());
  const source = accounts.find((a) => a.id === accountId);
  const canLoseCash = !existing && source?.type === 'cash' && type === 'expense';
  const loss = canLoseCash && categoryId === '@loss';
  const destinations = active.filter((a) => !a.card || !source || cardPaymentSource(source));
  const card =
    type === 'transfer' ? destinations.find((a) => a.id === toAccountId)?.card : source?.card;
  const maxDate = type === 'expense' || type === 'refund' || card ? today() : undefined;
  const dateError =
    maxDate && date > maxDate
      ? type === 'expense'
        ? EXPENSE_DATE_ERROR
        : 'Card activity must be dated today or earlier.'
      : card && date < card.opening_date
        ? 'Choose a date on or after the card tracking date.'
        : undefined;
  const option = (a: Account) => ({
    value: a.id,
    accountType: a.type,
    label: a.card
      ? a.name + ' · Card' + (a.card.last_four ? ' ••' + a.card.last_four : '')
      : a.account_last_four
        ? a.name + ' · ••' + a.account_last_four
        : a.name,
  });
  const choicesValid =
    dateSchema.safeParse(date).success &&
    !dateError &&
    accounts.some((a) => a.id === accountId) &&
    (type === 'transfer'
      ? toAccountId !== accountId && destinations.some((a) => a.id === toAccountId)
      : loss || categories.some((c) => c.id === categoryId));
  const createAccount = () => {
    window.open('/accounts?new=1', '_blank', 'noopener,noreferrer');
  };
  async function refreshChoices() {
    setRefreshing(true);
    setRefreshError('');
    try {
      const latest = await api<Dataset>('/snapshot');
      qc.setQueryData(['snapshot', userId], latest);
    } catch (e) {
      setRefreshError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }
  const submit = (f: FormData) =>
    loss
      ? save.mutateAsync({
          path: '/cash-losses',
          body: { date, account_id: accountId, amount: amount(f), note: str(f, 'note') },
        })
      : save.mutateAsync({
          path: existing ? `/transactions/${existing.id}` : '/transactions',
          method: existing ? 'PUT' : 'POST',
          body: {
            type,
            amount: amount(f),
            date,
            account_id: accountId,
            to_account_id: type === 'transfer' ? toAccountId : null,
            category_id: type === 'transfer' ? null : categoryId,
            note: str(f, 'note'),
            tags: normalizeTags(str(f, 'tags').split(',')),
          },
        });
  const account = {
    label: 'Account',
    name: 'account_id',
    addLabel: 'Create account',
    onAdd: createAccount,
    refreshLabel: 'Refresh accounts',
    onRefresh: refreshChoices,
    refreshing,
    options: accounts.map(option),
    value: accountId,
    onChange: (id: string) => {
      setAccountId(id);
      if (categoryId === '@loss' && !accounts.some((a) => a.id === id && a.type === 'cash'))
        setCategoryId('');
    },
    error: !accounts.length ? 'Add an account first to record a transaction.' : undefined,
  };
  const detail =
    type === 'transfer'
      ? {
          ...account,
          label: 'To account',
          name: 'to_account_id',
          addLabel: 'Create destination account',
          refreshLabel: 'Refresh destination accounts',
          options: destinations.map(option),
          value: toAccountId,
          onChange: setToAccountId,
          error: undefined,
        }
      : {
          label: 'Category',
          name: 'category_id',
          addLabel: 'Create category',
          onAdd: () =>
            window.open(`/settings?new-category=${categoryType}`, '_blank', 'noopener,noreferrer'),
          refreshLabel: 'Refresh categories',
          onRefresh: refreshChoices,
          refreshing,
          options: [
            ...(canLoseCash ? [{ value: '@loss', label: 'Lost cash' }] : []),
            ...categories.map((c) => ({ value: c.id, label: c.name })),
          ],
          value: categoryId,
          onChange: setCategoryId,
        };
  const go = useNavigate();
  const typePicker = (
    <>
      {!existing && !defaultAccountId && (
        <SmartActions
          open={(capture) => {
            onClose();
            go('/transactions?capture=' + capture);
          }}
        />
      )}
      <div className="segmented transaction-types">
        {(['expense', 'income', 'transfer', 'refund'] as const)
          .filter((t) => t !== 'refund' || type === 'refund' || active.some((a) => a.card))
          .map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              className={type === t ? 'active' : ''}
              onClick={() => {
                if (t === type) return;
                setType(t);
                const previous = active.find((a) => a.id === accountId);
                if (t === 'refund' && !previous?.card)
                  setAccountId(active.find((a) => a.card)?.id ?? '');
                if (previous?.card && (t === 'income' || t === 'transfer')) {
                  setAccountId(active.find(cardPaymentSource)?.id ?? '');
                  if (t === 'transfer') setToAccountId(previous.id);
                }
                setCategoryId(
                  existing?.type === t
                    ? (existing.category_id ?? '')
                    : (data.categories.find(
                        (c) => !c.archived && c.type === (t === 'refund' ? 'expense' : t),
                      )?.id ?? ''),
                );
              }}
            >
              {t}
            </button>
          ))}
      </div>
    </>
  );
  const hint = (
    <>
      {loss ? (
        <p className="hint">Lost cash is recorded separately from spending and budgets.</p>
      ) : (
        (source?.flexible_cash ||
          (type === 'transfer' &&
            destinations.some((a) => a.id === toAccountId && a.flexible_cash))) && (
          <p className="hint">
            Flexible cash · No wallet balance to maintain.{' '}
            {type === 'transfer'
              ? 'Only tracked balances change.'
              : 'This entry counts in your reports.'}
          </p>
        )
      )}
      {type === 'refund' && (
        <p className="hint">
          A merchant refund credits the card and reduces spending in the selected expense category
          on the refund date.
        </p>
      )}
      {type === 'transfer' && card && (
        <p className="hint">
          This records a card payment. It reduces cash and card debt without adding an expense.
        </p>
      )}
    </>
  );
  const dateField = (
    <Field label="Date" error={dateError}>
      <input
        name="date"
        type="date"
        required
        min={card?.opening_date}
        max={maxDate}
        value={date}
        onChange={(event) => setDate(event.currentTarget.value)}
      />
    </Field>
  );
  const tags = !loss && <TagInput userId={userId} initialTags={formDraft?.tags} />;
  const note = (
    <Field label="Note">
      <textarea
        name="note"
        rows={3}
        maxLength={1000}
        defaultValue={formDraft?.note}
        placeholder="What was it for? Add any transaction details."
      />
    </Field>
  );
  const refreshMessage = refreshError && (
    <p className="form-error" role="alert">
      {refreshError}
    </p>
  );
  if (!formDraft) {
    return (
      <QuickAdd
        transactions={data.transactions}
        loss={loss}
        defaultAccountId={defaultAccountId}
        type={type}
        typePicker={typePicker}
        account={account}
        detail={detail}
        refreshMessage={refreshMessage}
        date={date}
        setDate={setDate}
        dateField={dateField}
        hint={hint}
        choicesValid={choicesValid}
        onClose={onClose}
        onSubmit={submit}
        onFullForm={(value, f) => {
          setAmountValid(!!value);
          setFormDraft({
            amount: value,
            note: str(f, 'note'),
            tags: normalizeTags(str(f, 'tags').split(',')),
          });
        }}
      >
        {note}
        {tags}
      </QuickAdd>
    );
  }
  return (
    <Dialog
      title={
        existing
          ? 'Edit transaction'
          : type === 'refund'
            ? 'Record card refund'
            : type === 'expense' && card
              ? 'Add card purchase'
              : 'A little entry, a clearer picture'
      }
      onClose={onClose}
      submit={loss ? 'Record loss' : existing ? 'Save changes' : 'Add transaction'}
      showCancel={false}
      submitDisabled={!choicesValid || !amountValid}
      onSubmit={submit}
    >
      {typePicker}
      {hint}
      <AmountField
        value={formDraft.amount}
        onChange={(event) => setAmountValid(event.currentTarget.validity.valid)}
      />
      <div className="form-grid">
        <SearchableSelect {...account} />
        <SearchableSelect key={type} {...detail} />
        {dateField}
        {tags}
      </div>
      {note}
      {refreshMessage}
    </Dialog>
  );
}
export function HoldingDialog({ existing, onClose }: { existing?: Holding; onClose: () => void }) {
  const save = useSave();
  return (
    <EntryDialog
      confirm="Add investment"
      steps={!existing && ['asset', 'name']}
      title={existing ? 'Edit holding' : 'Plant a new investment'}
      onClose={onClose}
      onSubmit={async (f) => {
        await save.mutateAsync({
          path: existing ? `/investments/${existing.id}` : '/investments',
          method: existing ? 'PUT' : 'POST',
          body: {
            name: str(f, 'name'),
            asset_type: str(f, 'asset_type'),
            units: str(f, 'units') || null,
          },
        });
      }}
    >
      <Step id="name" label="Holding name">
        <Field label="Holding name">
          <input
            autoFocus
            name="name"
            required
            maxLength={120}
            defaultValue={existing?.name}
            placeholder="e.g. Nifty 50 index fund"
          />
        </Field>
      </Step>
      <PickStep
        id="asset"
        label="Asset type"
        name="asset_type"
        initial={existing?.asset_type ?? 'mutual_fund'}
        options={['stock', 'mutual_fund', 'fd', 'gold', 'crypto', 'other'].map((value) => ({
          value,
          label: value.replaceAll('_', ' '),
        }))}
      />
      <Step id="review">
        <Field label="Units / quantity (optional)">
          <input
            name="units"
            inputMode="decimal"
            pattern="\d+(\.\d{1,8})?"
            defaultValue={existing?.units ?? ''}
          />
        </Field>
        <p className="hint">
          After adding a holding, record a buy entry and update its current value. Holdings are
          tracked separately from account cash.
        </p>
      </Step>
    </EntryDialog>
  );
}
export function GoalDialog({
  data,
  existing,
  onClose,
}: {
  data: Dataset;
  existing?: Goal;
  onClose: () => void;
}) {
  const save = useSave(),
    currency = useCurrency();
  const savings = data.accounts.filter(
    (a) => a.type === 'savings' && a.currency === currency && !a.archived,
  );
  return (
    <EntryDialog
      confirm="Add goal"
      steps={!existing && ['name', 'amount', 'timeline', !!savings.length && 'tracking']}
      title={existing ? 'Edit your goal' : 'Give your savings a purpose'}
      onClose={onClose}
      onSubmit={async (f) => {
        await save.mutateAsync({
          path: existing ? `/goals/${existing.id}` : '/goals',
          method: existing ? 'PUT' : 'POST',
          body: {
            name: str(f, 'name'),
            target_amount: amount(f),
            target_date: str(f, 'target_date'),
            account_id: str(f, 'account_id') || null,
          },
        });
      }}
    >
      <Step id="name" label="Goal name">
        <Field label="Goal name">
          <input
            autoFocus
            name="name"
            required
            maxLength={120}
            defaultValue={existing?.name}
            placeholder="e.g. The freedom fund"
          />
        </Field>
      </Step>
      <MoneyStep
        label="Target amount"
        value={existing?.target_amount}
        recent={data.goals.map((g) => g.target_amount)}
        suggestions={[1000000, 2500000, 5000000, 10000000]}
      />
      <TimelineStep date={existing?.target_date} />
      <PickStep
        id="tracking"
        label="How will you track it?"
        name="account_id"
        initial={existing?.account_id ?? ''}
        options={[
          { value: '', label: 'Manual contributions' },
          ...savings.map((a) => ({ value: a.id, label: a.name + ' · account balance' })),
        ]}
      />
      <Step id="review">
        <p className="hint">
          Linked goals follow the entire savings account balance. Manual goals track contributions
          separately and do not add to net worth.
        </p>
      </Step>
    </EntryDialog>
  );
}
export function BudgetDialog({
  data,
  month,
  existing,
  onClose,
}: {
  data: Dataset;
  month: string;
  existing?: Budget;
  onClose: () => void;
}) {
  const save = useSave();
  const categories = data.categories.filter((c) => c.type === 'expense' && !c.archived);
  const [category, setCategory] = useState(existing?.category_id ?? categories[0]?.id ?? '');
  return (
    <EntryDialog
      confirm="Add budget"
      steps={!existing && ['category', 'amount', 'timeline']}
      title={existing ? 'Adjust your budget' : 'Make room for what matters'}
      onClose={onClose}
      onSubmit={async (f) => {
        await save.mutateAsync({
          path: existing ? `/budgets/${existing.id}` : '/budgets',
          method: existing ? 'PUT' : 'POST',
          body: { category_id: str(f, 'category_id'), month: str(f, 'month'), amount: amount(f) },
        });
      }}
    >
      <PickStep
        id="category"
        name="category_id"
        label="Expense category"
        grid
        required
        initial={existing?.category_id}
        options={categories.map((c) => ({ value: c.id, label: c.name }))}
        onValue={setCategory}
        error={!categories.length ? 'Add an expense category first.' : undefined}
      />
      <TimelineStep month={existing?.month ?? month} />
      <MoneyStep
        label="Monthly limit"
        value={existing?.amount}
        suggestions={[50000, 100000, 200000, 500000]}
        recent={data.budgets
          .filter((b) => b.category_id === category)
          .sort((a, b) => b.month.localeCompare(a.month))
          .map((b) => b.amount)}
      />
    </EntryDialog>
  );
}
export function CategoryDialog({
  existing,
  defaultType = 'expense',
  onClose,
}: {
  existing?: Category;
  defaultType?: Category['type'];
  onClose: () => void;
}) {
  const save = useSave();
  return (
    <EntryDialog
      steps={!existing && []}
      confirm="Add category"
      title={existing ? 'Edit category' : 'Add a category'}
      onClose={onClose}
      onSubmit={async (f) => {
        await save.mutateAsync({
          path: existing ? `/categories/${existing.id}` : '/categories',
          method: existing ? 'PUT' : 'POST',
          body: {
            name: str(f, 'name'),
            type: str(f, 'type'),
            archived: existing?.archived ?? false,
          },
        });
      }}
    >
      <Field label="Name">
        <input name="name" required maxLength={120} autoFocus defaultValue={existing?.name} />
      </Field>
      <PickStep
        id="review"
        label="Type"
        name="type"
        segmented
        initial={existing?.type ?? defaultType}
        options={[
          { value: 'expense', label: 'Expense' },
          { value: 'income', label: 'Income' },
        ]}
      />
    </EntryDialog>
  );
}
