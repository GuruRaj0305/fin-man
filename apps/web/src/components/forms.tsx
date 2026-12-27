import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  calculateEmi,
  cardPaymentSource,
  normalizeTags,
  EXPENSE_DATE_ERROR,
  dateSchema,
  toMinor,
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
import { TagInput } from './TagInput';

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
  card = false,
}: {
  onClose: () => void;
  existing?: Account;
  loan?: boolean;
  card?: boolean;
}) {
  const { data } = useWorkspace();
  const [limitId, setLimitId] = useState(existing?.card?.limit_id ?? '');
  const shared = data.card_limits.find((l) => l.id === limitId);
  const save = useSave(),
    navigate = useNavigate(),
    currency = useCurrency(),
    [type, setType] = useState(existing?.type ?? (loan ? 'loan' : card ? 'credit_card' : 'bank'));
  return (
    <Dialog
      title={
        type === 'credit_card'
          ? existing
            ? 'Edit credit card'
            : 'Add credit card'
          : existing
            ? 'Edit account'
            : loan
              ? 'A new loan'
              : 'A new account'
      }
      onClose={onClose}
      onSubmit={async (f) => {
        const principal = type === 'loan' ? amount(f, 'principal') : null,
          rate = type === 'loan' ? toMinor(str(f, 'rate')) : null,
          tenure = type === 'loan' ? Number(str(f, 'tenure')) : null;
        const input = {
          name: str(f, 'name'),
          type,
          currency,
          opening_balance:
            type === 'loan'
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
          principal,
          rate_bps: rate,
          tenure_months: tenure,
          emi:
            type === 'loan'
              ? str(f, 'emi')
                ? amount(f, 'emi')
                : calculateEmi(principal!, rate!, tenure!)
              : null,
          start_date: type === 'loan' ? str(f, 'start_date') : null,
          lender: type === 'loan' ? str(f, 'lender') : null,
        };
        const saved = (await save.mutateAsync({
          path: existing ? `/accounts/${existing.id}` : '/accounts',
          method: existing ? 'PUT' : 'POST',
          body: input,
        })) as Account;
        if (!existing && !card && saved.card) navigate('/cards/' + saved.id);
      }}
    >
      <Field label={type === 'credit_card' ? 'Card nickname' : 'Account name'}>
        <input
          autoFocus
          name="name"
          required
          maxLength={120}
          defaultValue={existing?.name}
          placeholder={
            type === 'credit_card'
              ? 'e.g. Everyday Visa'
              : loan
                ? 'e.g. Car loan'
                : 'e.g. Everyday account'
          }
        />
      </Field>
      {!card && !existing?.card && (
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
      ) : type !== 'loan' ? (
        <AmountField
          label="Opening balance"
          name="opening_balance"
          value={existing?.opening_balance ?? 0}
          min="-10000000000"
        />
      ) : (
        <>
          <div className="form-grid">
            <AmountField
              label="Principal"
              name="principal"
              value={existing?.principal ?? undefined}
            />
            <Field label="Annual interest rate (%)">
              <input
                type="number"
                name="rate"
                min="0"
                max="100"
                step="0.01"
                required
                defaultValue={
                  existing?.rate_bps !== null && existing?.rate_bps !== undefined
                    ? existing.rate_bps / 100
                    : 8.5
                }
              />
            </Field>
            <Field label="Tenure (months)">
              <input
                name="tenure"
                type="number"
                min="1"
                max="600"
                required
                defaultValue={existing?.tenure_months ?? 60}
              />
            </Field>
            <AmountField
              label="EMI (optional)"
              name="emi"
              required={false}
              value={existing?.emi ?? undefined}
            />
            <Field label="Start date">
              <input
                type="date"
                name="start_date"
                required
                defaultValue={existing?.start_date ?? today()}
              />
            </Field>
            <Field label="Lender">
              <input
                name="lender"
                maxLength={120}
                defaultValue={existing?.lender ?? ''}
                placeholder="Bank or lender"
              />
            </Field>
          </div>
          <p className="hint">
            Leave EMI blank to calculate it from your loan terms. Payments split into principal and
            interest automatically.
          </p>
        </>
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
}: {
  data: Dataset;
  userId: number;
  onClose: () => void;
  existing?: Transaction;
  defaultAccountId?: string;
  defaultType?: 'expense' | 'refund';
}) {
  const save = useSave(),
    qc = useQueryClient(),
    [type, setType] = useState<Transaction['type']>(existing?.type ?? defaultType),
    [refreshing, setRefreshing] = useState(false),
    [refreshError, setRefreshError] = useState('');
  const active = data.accounts.filter((a) => !a.archived && a.type !== 'loan'),
    categoryType = type === 'refund' ? 'expense' : type,
    accounts = active.filter((a) => type === 'expense' || (type === 'refund' ? !!a.card : !a.card)),
    categories = data.categories.filter((c) => !c.archived && c.type === categoryType);
  const [accountId, setAccountId] = useState(
      existing?.account_id ?? defaultAccountId ?? accounts[0]?.id ?? '',
    ),
    [toAccountId, setToAccountId] = useState(existing?.to_account_id ?? ''),
    [categoryId, setCategoryId] = useState(existing?.category_id ?? categories[0]?.id ?? ''),
    [amountValid, setAmountValid] = useState(!!existing),
    [date, setDate] = useState(existing?.date ?? today());
  const source = accounts.find((a) => a.id === accountId);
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
    label: a.card
      ? a.name + ' · Card' + (a.card.last_four ? ' ••' + a.card.last_four : '')
      : a.name,
  });
  const complete =
    amountValid &&
    dateSchema.safeParse(date).success &&
    !dateError &&
    accounts.some((a) => a.id === accountId) &&
    (type === 'transfer'
      ? toAccountId !== accountId && destinations.some((a) => a.id === toAccountId)
      : categories.some((c) => c.id === categoryId));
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
      submit={existing ? 'Save changes' : 'Add transaction'}
      showCancel={false}
      submitDisabled={!complete}
      onSubmit={async (f) => {
        await save.mutateAsync({
          path: existing ? `/transactions/${existing.id}` : '/transactions',
          method: existing ? 'PUT' : 'POST',
          body: {
            type,
            amount: amount(f),
            date: str(f, 'date'),
            account_id: str(f, 'account_id'),
            to_account_id: type === 'transfer' ? str(f, 'to_account_id') : null,
            category_id: type === 'transfer' ? null : str(f, 'category_id'),
            note: str(f, 'note'),
            tags: normalizeTags(str(f, 'tags').split(',')),
          },
        });
      }}
    >
      <div className="segmented transaction-types">
        {(['expense', 'income', 'transfer', 'refund'] as const)
          .filter((t) => t !== 'refund' || type === 'refund' || active.some((a) => a.card))
          .map((t) => (
            <button
              key={t}
              type="button"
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
      <AmountField
        value={existing?.amount}
        onChange={(event) => setAmountValid(event.currentTarget.validity.valid)}
      />
      <div className="form-grid">
        <SearchableSelect
          label="Account"
          name="account_id"
          addLabel="Create account"
          onAdd={createAccount}
          refreshLabel="Refresh accounts"
          onRefresh={() => void refreshChoices()}
          refreshing={refreshing}
          options={accounts.map(option)}
          value={accountId}
          onChange={setAccountId}
          error={!accounts.length ? 'Add an account first to record a transaction.' : undefined}
        />
        {type === 'transfer' ? (
          <SearchableSelect
            label="To account"
            name="to_account_id"
            addLabel="Create destination account"
            onAdd={createAccount}
            refreshLabel="Refresh destination accounts"
            onRefresh={() => void refreshChoices()}
            refreshing={refreshing}
            options={destinations.map(option)}
            value={toAccountId}
            onChange={setToAccountId}
          />
        ) : (
          <SearchableSelect
            key={type}
            label="Category"
            name="category_id"
            addLabel="Create category"
            onAdd={() =>
              window.open(`/settings?new-category=${categoryType}`, '_blank', 'noopener,noreferrer')
            }
            refreshLabel="Refresh categories"
            onRefresh={() => void refreshChoices()}
            refreshing={refreshing}
            options={categories.map((c) => ({ value: c.id, label: c.name }))}
            value={categoryId}
            onChange={setCategoryId}
          />
        )}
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
        <TagInput userId={userId} initialTags={existing?.tags} />
      </div>
      <Field label="Note">
        <textarea
          name="note"
          rows={3}
          maxLength={1000}
          defaultValue={existing?.note}
          placeholder="What was it for? Add any transaction details."
        />
      </Field>
      {refreshError && (
        <p className="form-error" role="alert">
          {refreshError}
        </p>
      )}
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
