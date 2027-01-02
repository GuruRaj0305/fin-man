import { useId, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import {
  addMonths,
  budgetProgress,
  decimalMoney,
  formatMoney,
  monthSchema,
  toMinor,
  type Budget,
  type Dataset,
} from '@folio/shared';
import { useWorkspace } from '../App';
import { currencySymbol, useCurrency } from '../currency';
import { displayMonth, useOverview, useSave } from '../lib';
import { EntryDialog, MoneyStep, PickStep, Step, useFlow } from './EntryFlow';
import { MonthSwitch } from './MonthPicker';
import { ChoiceIcon } from './QuickControls';
import { Money, Progress } from './ui';
import './BudgetDialog.css';

const suggestions = [50000, 100000, 200000, 500000];
const amountText = (minor: number) => decimalMoney(minor).replace(/\.00$/, '');

function readLimit(text: string) {
  const trimmed = text.trim();
  if (!trimmed) return { error: 'Enter a monthly limit.' };
  // Accept pasted amounts with Indian or international thousands separators.
  const grouped = /^(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d*)?$/.test(trimmed);
  const value = grouped ? trimmed.replaceAll(',', '') : trimmed;
  try {
    const amount = toMinor(value.replace(/^\.(?=\d)/, '0.').replace(/^(\d+)\.$/, '$1'));
    return amount > 0 ? { amount } : { error: 'Enter a limit greater than zero.' };
  } catch (error) {
    return { error: (error as Error).message + '.' };
  }
}

function BudgetLimit({
  text,
  onChange,
  recent,
  amount,
  error,
  expanded,
}: {
  text: string;
  onChange: (value: string) => void;
  recent: number[];
  amount?: number;
  error?: string;
  expanded: boolean;
}) {
  const currency = useCurrency();
  const id = useId();
  const [touched, setTouched] = useState(false);
  const flow = useFlow();
  if (flow)
    return (
      <MoneyStep
        label="Monthly limit"
        suggestions={suggestions}
        recent={recent}
        onValue={onChange}
      />
    );
  if (expanded) return null;

  const invalid = !!error && (touched || !!text);
  const choices = [...new Set([...recent, ...suggestions])].slice(0, 4);
  return (
    <div className="field budget-limit">
      <label htmlFor={id}>Monthly limit</label>
      <div className="amount-input">
        <span>{currencySymbol(currency)}</span>
        <input
          id={id}
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          maxLength={24}
          value={text}
          aria-required="true"
          aria-invalid={invalid}
          aria-describedby={invalid ? id + '-error' : undefined}
          onChange={(e) => {
            setTouched(true);
            onChange(e.target.value);
          }}
        />
      </div>
      <div className="budget-suggestions" role="group" aria-label="Suggested limits">
        {choices.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={value === amount}
            onClick={() => onChange(amountText(value))}
          >
            {formatMoney(value, currency).replace(/\.00$/, '')}
          </button>
        ))}
      </div>
      {invalid && (
        <p id={id + '-error'} className="form-error" role="alert">
          <AlertCircle size={16} /> {error}
        </p>
      )}
    </div>
  );
}

function BudgetMonth({
  initial,
  month,
  onChange,
  expanded,
  onExpand,
}: {
  initial: string;
  month: string;
  onChange: (value: string) => void;
  expanded: boolean;
  onExpand: (open: boolean) => void;
}) {
  const flow = useFlow();
  return (
    <Step id="timeline" label="Month" summary={displayMonth(month)} auto={expanded}>
      <div className="field budget-month">
        <span>Month</span>
        <MonthSwitch month={month} onChange={onChange} onExpand={onExpand} />
        {flow && !expanded && (
          <div className="quick-dates">
            {[0, 1, 2].map((offset) => {
              const next = addMonths(initial + '-01', offset).slice(0, 7);
              if (!monthSchema.safeParse(next).success) return null;
              return (
                <button
                  type="button"
                  key={next}
                  aria-pressed={next === month}
                  onClick={() => {
                    onChange(next);
                    flow.next();
                  }}
                >
                  {new Date(next + '-01T12:00:00').toLocaleDateString('en-IN', {
                    month: 'short',
                    year: 'numeric',
                  })}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Step>
  );
}

function BudgetPreview({ spent, amount }: { spent: number; amount?: number }) {
  const progress = amount ? budgetProgress(spent, amount) : undefined;
  return (
    <div className="budget-preview" role="status">
      <div>
        <span>Already spent</span>
        <strong>
          <Money value={spent} />
        </strong>
      </div>
      <div>
        <span>{progress?.over ? 'Over limit by' : 'Left to spend'}</span>
        <strong className={progress?.over ? 'negative' : 'positive'}>
          <Money value={progress ? Math.abs(progress.remaining) : null} />
        </strong>
      </div>
      <Progress value={progress?.percent ?? 0} over={progress?.over} label="Limit used" />
    </div>
  );
}

type Props = {
  data: Dataset;
  month: string;
  existing?: Budget;
  onSaved?: (month: string) => void;
  onClose: () => void;
};

export function BudgetDialog(props: Props) {
  const [editing, setEditing] = useState(props.existing);
  return (
    <BudgetForm key={editing?.id ?? 'new'} {...props} existing={editing} onAdjust={setEditing} />
  );
}

function BudgetForm({
  data,
  month: initial,
  existing,
  onClose,
  onSaved,
  onAdjust,
}: Props & { onAdjust: (budget: Budget) => void }) {
  const save = useSave();
  const { user } = useWorkspace();
  const categories = data.categories.filter(
    (c) => c.type === 'expense' && (!c.archived || c.id === existing?.category_id),
  );
  const [category, setCategory] = useState(() => {
    const planned = new Set(
      data.budgets.filter((b) => b.month === initial).map((b) => b.category_id),
    );
    return (
      existing?.category_id ??
      categories.find((c) => !planned.has(c.id))?.id ??
      categories[0]?.id ??
      ''
    );
  });
  const [month, selectMonth] = useState(existing?.month ?? initial);
  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState(existing ? amountText(existing.amount) : '');
  const { amount, error } = readLimit(text);
  const selected = categories.find((c) => c.id === category);
  const budgets = data.budgets.filter((b) => b.category_id === category && b.id !== existing?.id);
  const duplicate = budgets.find((b) => b.month === month);
  const overview = useOverview(month, user.id);
  const spent = overview.data?.categories.find((c) => c.id === category)?.total;

  return (
    <EntryDialog
      className="budget-dialog"
      submit={existing ? 'Save changes' : 'Add budget'}
      submitDisabled={!selected || !amount || !!duplicate || expanded}
      steps={!existing && ['category', 'amount', 'timeline']}
      title={existing ? 'Adjust budget' : 'Add budget'}
      onClose={onClose}
      onSubmit={async () => {
        await save.mutateAsync({
          path: existing ? `/budgets/${existing.id}` : '/budgets',
          method: existing ? 'PUT' : 'POST',
          body: { category_id: category, month, amount },
        });
        if (month !== initial) onSaved?.(month);
      }}
    >
      <div className="budget-category">
        <PickStep
          id="category"
          name="category_id"
          label="Expense category"
          grid
          required
          value={category}
          options={categories.map((c) => ({ value: c.id, label: c.name }))}
          onValue={setCategory}
          error={!selected ? 'Choose an expense category or add one in Settings.' : undefined}
        />
        {selected && <ChoiceIcon choice={{ value: category, label: selected.name }} />}
      </div>
      <BudgetMonth
        initial={initial}
        month={month}
        onChange={selectMonth}
        expanded={expanded}
        onExpand={setExpanded}
      />
      <BudgetLimit
        text={text}
        onChange={setText}
        amount={amount}
        error={error}
        expanded={expanded}
        recent={budgets
          .filter((b) => b.month < month)
          .sort((a, b) => b.month.localeCompare(a.month))
          .map((b) => b.amount)}
      />
      <Step id="review">
        {!expanded &&
          selected &&
          (duplicate ? (
            <div className="budget-duplicate" role="alert">
              <AlertCircle size={18} />
              <div>
                {selected.name} already has a <Money value={duplicate.amount} /> budget for{' '}
                {displayMonth(month)}.
                {existing ? (
                  ' Choose another category or month.'
                ) : (
                  <button type="button" className="text-btn" onClick={() => onAdjust(duplicate)}>
                    Adjust existing budget
                  </button>
                )}
              </div>
            </div>
          ) : spent !== undefined ? (
            <BudgetPreview spent={spent} amount={amount} />
          ) : (
            <p className="hint" role="status">
              {overview.isFetching ? 'Loading spending…' : 'Spending is unavailable right now.'}
            </p>
          ))}
      </Step>
    </EntryDialog>
  );
}
