import { useState, type ComponentProps, type ReactNode } from 'react';
import {
  ArrowRight,
  Banknote,
  UserRound,
  Users,
  ArrowUpRight,
  ArrowDownLeft,
  Percent,
  Calculator,
  HandCoins,
  CircleMinus,
  BriefcaseBusiness,
  Bus,
  CalendarDays,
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
  Lightbulb,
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
import { decimalMoney, localDate, toMinor, type Account } from '@folio/shared';
import { useCurrency, currencySymbol } from '../currency';
import { today } from '../lib';
import type { SearchableSelect } from './SearchableSelect';
import './QuickAdd.css';

type Choice = { value: string; label: string; accountType?: Account['type'] };
export type Picker = ComponentProps<typeof SearchableSelect> & { options: Choice[] };

const icons: Record<string, LucideIcon> = {
  me: UserRound,
  other: Users,
  lend: ArrowUpRight,
  borrow: ArrowDownLeft,
  payment: HandCoins,
  opening: Wallet,
  interest: Percent,
  principal: Banknote,
  auto: Calculator,
  remaining: Wallet,
  zero: Landmark,
  buy: TrendingUp,
  sell: HandCoins,
  bank: Landmark,
  loan: Landmark,
  stock: TrendingUp,
  mutual_fund: TrendingUp,
  fd: Landmark,
  gold: CircleDollarSign,
  crypto: CircleDollarSign,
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

export function ChoiceIcon({ choice }: { choice?: Choice }) {
  const Icon = icons[choice?.accountType ?? choice?.value ?? ''] ?? Tag;
  return (
    <span className="quick-icon">
      <Icon size={18} aria-hidden="true" />
    </span>
  );
}

export function parseAmount(text: string, min = 1) {
  if (!/^-?\d{1,11}(\.\d{0,2})?$/.test(text)) return;
  try {
    const value = toMinor(text.replace(/\.$/, ''));
    if (value >= min) return value;
  } catch {
    // toMinor enforces the same money limit as the full form.
  }
}

export function AmountPad({
  text,
  setText,
  recent,
  advance,
  label = 'Amount',
  min = 1,
  suggestions: defaults = [5000, 10000, 20000, 50000],
  prefilled = false,
}: {
  label?: string;
  min?: number;
  suggestions?: number[];
  prefilled?: boolean;
  text: string;
  setText: (value: string) => void;
  recent: number[];
  advance: (amount: number) => void;
}) {
  const symbol = currencySymbol(useCurrency());
  const [replace, setReplace] = useState(prefilled);
  const value = parseAmount(text, min);
  const suggestions = [...new Set([...recent, ...defaults])].filter((n) => n >= min).slice(0, 4);
  const invalid = !!text && text !== '-' && value === undefined && !/^0(\.0{0,2})?$/.test(text);
  const prefix = replace ? '' : text;
  function update(next: string) {
    setReplace(false);
    setText(next.replace(/^(-?)\./, '$10.').replace(/^(-?)0+(?=\d)/, '$1'));
  }
  return (
    <>
      <div className="amount-input keypad-display">
        <span>{symbol}</span>
        <input
          aria-label={label}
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
              if (value !== undefined) advance(value);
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
      {min < 0 && (
        <button
          type="button"
          className="quick-source"
          onClick={() => update(text.startsWith('-') ? text.slice(1) : '-' + text)}
        >
          Change sign (±)
        </button>
      )}
      <div className="quick-keypad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0'].map((digit) => (
          <button
            type="button"
            key={digit}
            disabled={
              digit === '.'
                ? prefix.includes('.')
                : /\.\d{2}$/.test(prefix) || /^-?\d{11}$/.test(prefix)
            }
            onClick={() => update(prefix + digit)}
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
        disabled={value === undefined}
        onClick={() => value !== undefined && advance(value)}
      >
        Continue <ArrowRight size={18} />
      </button>
    </>
  );
}

export function Choices({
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

export function EntryProgress({
  label,
  steps,
  index,
}: {
  label: string;
  steps: string[];
  index: number;
}) {
  return (
    <div
      className="quick-progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={1}
      aria-valuemax={steps.length}
      aria-valuenow={index + 1}
    >
      {steps.map((item, i) => (
        <span key={item} className={i <= index ? 'done' : ''} />
      ))}
    </div>
  );
}
export function DateShortcuts({
  date,
  setDate,
  children,
  min,
}: {
  date: string;
  setDate: (value: string) => void;
  children: ReactNode;
  min?: string;
}) {
  const previous = new Date();
  previous.setDate(previous.getDate() - 1);
  const yesterday = localDate(previous);

  const [customDate, setCustomDate] = useState(
    (date !== today() && date !== yesterday) || (!!min && min > today()),
  );
  return (
    <>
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
          disabled={!!min && yesterday < min}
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
      <div className={customDate ? '' : 'quick-date-shortcut'}>{children}</div>
    </>
  );
}
