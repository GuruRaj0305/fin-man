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
    <Dialog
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
              : loan
                ? 'e.g. Car loan'
                : 'e.g. Everyday account'
          }
        />
      </Field>
      {!loan && !card && !existing?.card && (
        <Field label="Account type">
          <select
            name="type"
            value={type}
            onChange={(e) => setType(e.target.value as Account['type'])}
          >
            <option value="bank">Bank · current</option>
            <option value="savings">Savings</option>
            <option value="cash">Cash</option>
            <option value="investment">Investment cash</option>
            {!existing && !loan && <option value="credit_card">Credit card</option>}
            <option value="loan">Loan</option>
          </select>
        </Field>
      )}
      {type === 'cash' && (
        <fieldset className="cash-mode">
          <legend>Cash tracking</legend>
          <label>
            <input
              type="radio"
              name="cash_mode"
              value="flexible"
              checked={flexible}
              onChange={() => setFlexible(true)}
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
            />
            <span>
              Track balance
              <small>
                Use an opening amount and all wallet activity to calculate cash on hand.
              </small>
            </span>
          </label>
          {existing?.type === 'cash' && existing.flexible_cash !== flexible && (
            <p className="hint">
              Changing this setting recalculates net worth for the entire wallet history. Your
              transactions stay saved.
            </p>
          )}
        </fieldset>
      )}
      {type === 'credit_card' ? (
        <>
          <p className="hint">
            Use a nickname only. Never enter a full card number, security code or PIN.
          </p>
          {data.card_limits.length > 0 && (
            <Field
              label="Limit type"
              hint={
                shared
                  ? 'All cards in this group draw from the same limit. Manage the group on Credit cards.'
                  : 'Use a shared limit for cards that draw on the same credit line.'
              }
            >
              <select value={limitId} onChange={(e) => setLimitId(e.target.value)}>
                <option value="">Individual limit</option>
                {data.card_limits
                  .filter((l) => !existing?.archived || l.id === existing.card?.limit_id)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      Shared · {l.name}
                    </option>
                  ))}
              </select>
            </Field>
          )}
          <div className="form-grid">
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
            {shared ? (
              <div className="field">
                <span>Shared limit</span>
                <strong>
                  <Money value={shared.credit_limit} />
                </strong>
              </div>
            ) : (
              <AmountField
                label="Credit limit"
                name="credit_limit"
                value={existing?.card?.credit_limit}
              />
            )}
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
          </div>
          <p className="hint">
            Enter what you owed before the tracking date. To start with an existing bill, use its
            statement date and unpaid balance. Add only later activity.
          </p>
          <p className="hint">
            The statement includes the closing day. Payment falls on the next due day. Short months
            use their last day. Changing dates recalculates statement history.
          </p>
        </>
      ) : type === 'cash' && flexible ? null : type !== 'loan' ? (
        <AmountField
          label="Opening balance"
          name="opening_balance"
          value={existing?.opening_balance ?? 0}
          min="-10000000000"
        />
      ) : (
        <LoanFields existing={existing} lender={plan?.lender} data={data} />
      )}
    </Dialog>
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
  guided = false,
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
  const typePicker = (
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
    <Dialog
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
      <Field label="Asset type">
        <select name="asset_type" defaultValue={existing?.asset_type ?? 'mutual_fund'}>
          {['stock', 'mutual_fund', 'fd', 'gold', 'crypto', 'other'].map((t) => (
            <option key={t} value={t}>
              {t.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </Field>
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
    </Dialog>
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
  return (
    <Dialog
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
      <AmountField label="Target amount" value={existing?.target_amount} />
      <Field label="Target date">
        <input type="date" name="target_date" required defaultValue={existing?.target_date} />
      </Field>
      <Field label="How will you track it?">
        <select name="account_id" defaultValue={existing?.account_id ?? ''}>
          <option value="">Manual contributions</option>
          {data.accounts
            .filter((a) => a.type === 'savings' && a.currency === currency && !a.archived)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · account balance
              </option>
            ))}
        </select>
      </Field>
      <p className="hint">
        Linked goals follow the entire savings account balance. Manual goals track contributions
        separately and do not add to net worth.
      </p>
    </Dialog>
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
  return (
    <Dialog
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
      <Field label="Expense category">
        <select name="category_id" required defaultValue={existing?.category_id}>
          {data.categories
            .filter((c) => c.type === 'expense' && !c.archived)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
      </Field>
      <Field label="Month">
        <input name="month" type="month" required defaultValue={existing?.month ?? month} />
      </Field>
      <AmountField label="Monthly limit" value={existing?.amount} />
    </Dialog>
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
    <Dialog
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
      <Field label="Type">
        <select name="type" defaultValue={existing?.type ?? defaultType}>
          <option value="expense">Expense</option>
          <option value="income">Income</option>
        </select>
      </Field>
    </Dialog>
  );
}
