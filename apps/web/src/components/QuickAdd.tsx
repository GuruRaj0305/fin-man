import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import {
  ArrowRight,
  Banknote,
  CircleMinus,
  BriefcaseBusiness,
  Bus,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  CreditCard,
  Delete,
  Film,
  GraduationCap,
  HeartPulse,
  House,
  Landmark,
  LayoutList,
  Lightbulb,
  Pencil,
  PiggyBank,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Tag,
  TrendingUp,
  Utensils,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import {
  CASH_SHORTCUT,
  decimalMoney,
  localDate,
  toMinor,
  transactionLabels,
  type Account,
  type Transaction,
} from '@folio/shared';
import { useCurrency, currencySymbol } from '../currency';
import { today } from '../lib';
import type { SearchableSelect } from './SearchableSelect';
import { Dialog, Money } from './ui';
import './QuickAdd.css';

type Choice = { value: string; label: string; accountType?: Account['type'] };
type Picker = ComponentProps<typeof SearchableSelect> & { options: Choice[] };
type Step = 'amount' | 'account' | 'detail' | 'review';

const icons: Record<string, LucideIcon> = {
  bank: Landmark,
  cash: Banknote,
  '@loss': CircleMinus,
  savings: PiggyBank,
  investment: TrendingUp,
  credit_card: CreditCard,
  cat_rent: House,
  cat_food: Utensils,
  cat_transport: Bus,
  cat_utilities: Lightbulb,
  cat_shopping: ShoppingBag,
  cat_health: HeartPulse,
  cat_education: GraduationCap,
  cat_entertainment: Film,
  cat_emi: Landmark,
  cat_salary: Wallet,
  cat_freelance: BriefcaseBusiness,
  cat_interest: CircleDollarSign,
};

function ChoiceIcon({ choice }: { choice?: Choice }) {
  const Icon = icons[choice?.accountType ?? choice?.value ?? ''] ?? Tag;
  return (
    <span className="quick-icon">
      <Icon size={18} aria-hidden="true" />
    </span>
  );
}

function parseAmount(text: string) {
  if (!/^\d{1,11}(\.\d{0,2})?$/.test(text)) return;
  try {
    const value = toMinor(text.replace(/\.$/, ''));
    if (value > 0) return value;
  } catch {
    // toMinor enforces the same money limit as the full form.
  }
}

function AmountPad({
  text,
  setText,
  recent,
  advance,
}: {
  text: string;
  setText: (value: string) => void;
  recent: number[];
  advance: (amount: number) => void;
}) {
  const symbol = currencySymbol(useCurrency());
  const value = parseAmount(text);
  const suggestions = [...new Set([...recent, 5000, 10000, 20000, 50000])].slice(0, 4);
  const invalid = !!text && !value && !/^0(\.0{0,2})?$/.test(text);
  function update(next: string) {
    setText(next.replace(/^\./, '0.').replace(/^0+(?=\d)/, ''));
  }
  return (
    <>
      <div className="amount-input">
        <span>{symbol}</span>
        <input
          aria-label="Amount"
          placeholder="0.00"
          inputMode="none"
          autoComplete="off"
          style={{ width: (text.length || 4) + 'ch' }}
          className={text.length > 10 ? 'long-amount' : undefined}
          value={text}
          aria-invalid={invalid}
          onChange={(e) => update(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (value) advance(value);
            }
          }}
        />
      </div>
      {invalid && (
        <p role="alert" className="form-error">
          Enter up to 10,000,000,000 with at most two decimal places.
        </p>
      )}
      <div className="quick-amounts" role="group" aria-label="Suggested amounts">
        {suggestions.map((amount) => (
          <button type="button" key={amount} onClick={() => advance(amount)}>
            {recent.includes(amount) && <Clock3 size={14} aria-hidden="true" />}
            {symbol}
            {decimalMoney(amount).replace(/\.00$/, '')}
          </button>
        ))}
      </div>
      <div className="quick-keypad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0'].map((digit) => (
          <button
            type="button"
            key={digit}
            disabled={
              digit === '.' ? text.includes('.') : /\.\d{2}$/.test(text) || /^\d{11}$/.test(text)
            }
            onClick={() => update(text + digit)}
          >
            {digit}
          </button>
        ))}
        <button type="button" aria-label="Backspace" onClick={() => update(text.slice(0, -1))}>
          <Delete size={23} />
        </button>
      </div>
      <button
        type="button"
        className="btn primary"
        disabled={!value}
        onClick={() => value && advance(value)}
      >
        Continue <ArrowRight size={18} />
      </button>
    </>
  );
}

function Choices({
  field,
  recent,
  choose,
}: {
  field: Picker;
  recent: string[];
  choose: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const matches = field.options.filter((option) => option.label.toLowerCase().includes(term));
  const suggested = term
    ? []
    : matches
        .filter((option) => recent.includes(option.value))
        .sort((a, b) => recent.indexOf(a.value) - recent.indexOf(b.value));
  const remaining = matches.filter((option) => !suggested.includes(option));
  function list(options: Choice[], label: string) {
    if (!options.length) return null;
    return (
      <section aria-label={label}>
        {suggested.length > 0 && <h3>{label}</h3>}
        <div className={field.name === 'category_id' ? 'quick-categories' : 'quick-accounts'}>
          {options.map((option) => (
            <button key={option.value} type="button" onClick={() => choose(option.value)}>
              <ChoiceIcon choice={option} />
              <span>{option.label}</span>
              {field.name !== 'category_id' && <ChevronRight size={17} aria-hidden="true" />}
            </button>
          ))}
        </div>
      </section>
    );
  }
  return (
    <>
      <div className="quick-search">
        <label>
          <Search size={17} aria-hidden="true" />
          <input
            type="search"
            aria-label={'Search ' + field.label.toLowerCase()}
            placeholder="Search"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (matches.length === 1) choose(matches[0].value);
              }
            }}
          />
        </label>
        <button
          type="button"
          className="icon-btn"
          aria-label={field.refreshLabel}
          disabled={field.refreshing || !navigator.onLine}
          onClick={field.onRefresh}
        >
          <RefreshCw size={18} className={field.refreshing ? 'spin' : ''} />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={field.addLabel}
          disabled={!navigator.onLine}
          onClick={field.onAdd}
        >
          <Plus size={21} />
        </button>
      </div>
      {list(suggested, 'Recent')}
      {list(remaining, field.name === 'category_id' ? 'More categories' : 'More accounts')}
      {!matches.length && (
        <p className="quick-empty" role="status">
          {term
            ? 'No matches'
            : (field.error ??
              (field.name === 'category_id'
                ? 'Create a category to continue.'
                : 'Add another eligible account to transfer to.'))}
        </p>
      )}
    </>
  );
}

export function QuickAdd({
  transactions,
  defaultAccountId,
  loss,
  type,
  typePicker,
  account,
  detail,
  date,
  setDate,
  dateField,
  hint,
  children,
  choicesValid,
  refreshMessage,
  onFullForm,
  onClose,
  onSubmit,
}: {
  transactions: Transaction[];
  defaultAccountId?: string;
  loss: boolean;
  type: Transaction['type'];
  typePicker: ReactNode;
  account: Picker;
  detail: Picker;
  date: string;
  setDate: (date: string) => void;
  dateField: ReactNode;
  hint: ReactNode;
  children: ReactNode;
  choicesValid: boolean;
  refreshMessage: ReactNode;
  onFullForm: (amount: number | undefined, form: FormData) => void;
  onClose: () => void;
  onSubmit: (form: FormData) => Promise<unknown>;
}) {
  const [step, setStep] = useState<Step>('amount');
  const [editing, setEditing] = useState<Transaction['type']>();
  const [text, setText] = useState('');
  const [customDate, setCustomDate] = useState(false);
  const amountInput = useRef<HTMLInputElement>(null);
  const value = parseAmount(text);
  const transfer = type === 'transfer';
  const hasCashShortcut = account.options.some((o) => o.value === CASH_SHORTCUT);
  const defaultSource = account.options.find((o) => o.value === defaultAccountId);
  const skipAccount = !!defaultSource || account.options.length === (hasCashShortcut ? 2 : 1);
  const source = account.options.find((option) => option.value === account.value);
  const options = transfer
    ? detail.options.filter((option) => option.value !== account.value)
    : detail.options;
  const selected = options.find((option) => option.value === detail.value);
  const history = useMemo(() => {
    const recent = transactions
      .filter((t) => t.type === type)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return {
      amounts: [...new Set(recent.map((t) => t.amount))].slice(0, 4),
      accounts: [...new Set(recent.map((t) => t.account_id))].slice(0, 3),
      details: [...new Set(recent.map((t) => (transfer ? t.to_account_id : t.category_id)))]
        .filter((id): id is string => !!id)
        .slice(0, 4),
    };
  }, [transactions, type, transfer]);

  const titles = {
    amount: 'Quick add',
    account: transfer ? 'Transfer from' : type === 'refund' ? 'Choose card' : 'Choose account',
    detail: transfer ? 'Transfer to' : 'Choose category',
    review: 'Review transaction',
  };
  const steps: Step[] =
    skipAccount && step !== 'account'
      ? ['amount', 'detail', 'review']
      : ['amount', 'account', 'detail', 'review'];
  const index = steps.indexOf(step);
  const previous = new Date();
  previous.setDate(previous.getDate() - 1);
  const yesterday = localDate(previous);

  useLayoutEffect(() => {
    const dialog = amountInput.current?.closest('dialog');
    if (dialog) {
      dialog.scrollTop = 0;
      dialog.querySelector('h2')?.focus({ preventScroll: true });
    }
  }, [step]);

  function edit(target: Step) {
    setEditing(type);
    setStep(target);
  }
  function back() {
    setStep(editing ? 'review' : steps[index - 1]);
    setEditing(undefined);
  }
  function advance(amount: number) {
    setText(decimalMoney(amount).replace(/\.00$/, ''));
    if (editing === type && source && selected) {
      setStep('review');
    } else if (skipAccount) {
      account.onChange(defaultSource?.value ?? account.options[0].value);
      setStep('detail');
    } else setStep('account');
    setEditing(undefined);
  }
  function chooseAccount(id: string) {
    account.onChange(id);
    setStep(
      editing && selected && !loss && (!transfer || id === account.value) ? 'review' : 'detail',
    );
    setEditing(undefined);
  }

  return (
    <Dialog
      className="quick-add"
      title={titles[step]}
      onClose={onClose}
      onSubmit={onSubmit}
      onBack={step === 'amount' ? undefined : back}
      headerAction={
        step === 'amount' && (
          <button
            type="button"
            className="quick-full"
            onClick={() => onFullForm(value, new FormData(amountInput.current!.form!))}
          >
            <LayoutList size={16} /> Full form
          </button>
        )
      }
      showCancel={false}
      submit={step === 'review' ? (loss ? 'Record loss' : 'Add transaction') : null}
      submitDisabled={!choicesValid || !value}
    >
      <div
        className="quick-progress"
        role="progressbar"
        aria-label="Quick add"
        aria-valuemin={1}
        aria-valuemax={steps.length}
        aria-valuenow={index + 1}
      >
        {steps.map((item, i) => (
          <span key={item} className={i <= index ? 'done' : ''} />
        ))}
      </div>
      <input
        type="hidden"
        ref={amountInput}
        name="amount"
        value={value ? decimalMoney(value) : ''}
      />
      {step === 'amount' ? (
        <>
          {typePicker}
          <AmountPad text={text} setText={setText} recent={history.amounts} advance={advance} />
        </>
      ) : (
        <button
          type="button"
          className={'quick-summary ' + step}
          aria-label="Edit amount and type"
          aria-describedby="quick-type quick-value"
          onClick={() => {
            if (step === 'review') edit('amount');
            else setStep('amount');
          }}
        >
          <span id="quick-type">{loss ? 'Lost cash' : transactionLabels[type]}</span>
          <strong id="quick-value">
            <Money value={value ?? null} />
          </strong>
          <Pencil size={15} aria-hidden="true" />
        </button>
      )}
      {step === 'account' && (
        <>
          <Choices field={account} recent={history.accounts} choose={chooseAccount} />
          {hasCashShortcut && (
            <p className="hint quick-cash-hint">
              Choose Cash without setting an opening balance. Your wallet is created when you save.
            </p>
          )}
        </>
      )}
      {step === 'detail' && (
        <>
          <div className="quick-source-options">
            <button
              className="quick-source"
              type="button"
              aria-label={source ? 'Change account, ' + source.label : 'Choose account'}
              onClick={() => setStep('account')}
            >
              <Wallet size={16} /> {source?.label ?? 'Choose account'} <ChevronDown size={15} />
            </button>
            {skipAccount && hasCashShortcut && account.value !== CASH_SHORTCUT && (
              <button
                type="button"
                className="quick-source quick-cash"
                onClick={() => chooseAccount(CASH_SHORTCUT)}
              >
                <Banknote size={16} />
                Use cash
              </button>
            )}
          </div>
          <Choices
            field={{ ...detail, options }}
            recent={history.details}
            choose={(id) => {
              detail.onChange(id);
              setStep('review');
              setEditing(undefined);
            }}
          />
        </>
      )}
      {refreshMessage}
      {/* Keep the draft mounted across steps, including the tag autocomplete and multiline note. */}
      <div className="quick-review" hidden={step !== 'review'}>
        <button type="button" className="quick-row" onClick={() => edit('account')}>
          <ChoiceIcon choice={source} />
          <span>{transfer ? 'From' : 'Account'}</span>
          <strong>{source?.label ?? 'Choose account'}</strong>
          <ChevronRight size={17} />
        </button>
        <button type="button" className="quick-row" onClick={() => edit('detail')}>
          <ChoiceIcon choice={selected} />
          <span>{transfer ? 'To' : 'Category'}</span>
          <strong>
            {selected?.label ?? (transfer ? 'Choose destination' : 'Choose category')}
          </strong>
          <ChevronRight size={17} />
        </button>
        {hint}
        <div className="quick-dates">
          <button
            type="button"
            aria-pressed={!customDate && date === today()}
            onClick={() => {
              setDate(today());
              setCustomDate(false);
            }}
          >
            Today
          </button>
          <button
            type="button"
            aria-pressed={!customDate && date === yesterday}
            onClick={() => {
              setDate(yesterday);
              setCustomDate(false);
            }}
          >
            Yesterday
          </button>
          <button type="button" aria-pressed={customDate} onClick={() => setCustomDate(true)}>
            <CalendarDays size={16} /> Pick date
          </button>
        </div>
        <div className={customDate ? '' : 'quick-date-shortcut'}>{dateField}</div>
        <details>
          <summary>
            <Plus size={18} /> {loss ? 'Add a note' : 'Note and tags'} <ChevronDown size={17} />
          </summary>
          {children}
        </details>
      </div>
    </Dialog>
  );
}
