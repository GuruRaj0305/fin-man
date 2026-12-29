import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import { ArrowRight, ChevronDown, ChevronRight, LayoutList, Pencil } from 'lucide-react';
import { addMonths, decimalMoney, formatMoney, toMinor } from '@folio/shared';
import { useCurrency } from '../currency';
import { displayDate, today } from '../lib';
import { AmountPad, ChoiceIcon, parseAmount, DateShortcuts, EntryProgress } from './QuickControls';
import { AmountField, Dialog, Field } from './ui';
import './EntryFlow.css';

export const mobileEntry = () => matchMedia('(max-width: 760px)').matches;
const Flow = createContext<{ active: string; next: () => void } | null>(null);
export const useFlow = () => useContext(Flow);
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

// Keep the actual form mounted. Its controls are the source of truth for both
// the review and FormData, including fields revealed by earlier choices.
function readStep(stage: HTMLElement, currency: string) {
  const lines: string[] = [];
  if (stage.dataset.summary) return [stage.dataset.summary];
  for (const field of stage.querySelectorAll<Control>('input,select,textarea')) {
    if (field.disabled || field.type === 'hidden') continue;
    if (field instanceof HTMLInputElement && ['checkbox', 'radio'].includes(field.type)) {
      if (field.checked) lines.push(field.labels?.[0]?.textContent?.trim() ?? field.value);
      continue;
    }
    const label = field.getAttribute('aria-label');
    const value =
      field instanceof HTMLSelectElement
        ? field.selectedOptions[0]?.textContent
        : field.value.trim();
    if (!value) continue;
    const money = field.closest('.amount-input') ? parseAmount(value, -Infinity) : undefined;
    const formatted =
      field.type === 'month'
        ? new Date(value + '-01T00:00:00').toLocaleDateString('en-IN', {
            month: 'long',
            year: 'numeric',
          })
        : field.type === 'date'
          ? displayDate(value)
          : money !== undefined
            ? formatMoney(money, currency)
            : value;
    lines.push(label && label !== stage.dataset.label ? label + ' · ' + formatted : formatted);
  }
  return lines;
}

function Review({
  root,
  steps,
  edit,
}: {
  root: RefObject<HTMLDivElement>;
  steps: string[];
  edit: (id: string) => void;
}) {
  const currency = useCurrency();
  const [rows, setRows] = useState<{ id: string; label: string; lines: string[] }[]>([]);
  useLayoutEffect(() => {
    const stages = Array.from(root.current!.querySelectorAll<HTMLElement>('[data-stage]'));
    setRows(
      steps.flatMap((id) => {
        const fields = stages.filter((s) => s.dataset.stage === id);
        const label = fields.find((s) => s.dataset.label)?.dataset.label;
        return label ? [{ id, label, lines: fields.flatMap((s) => readStep(s, currency)) }] : [];
      }),
    );
  }, [root, steps, currency]);
  return (
    <section className="entry-review" aria-label="Review">
      {rows.map(({ id, label, lines }) => (
        <button
          type="button"
          key={id}
          onClick={() => edit(id)}
          aria-label={'Edit ' + label}
          aria-describedby={'review-' + id}
          className={['amount', 'balance', 'credit'].includes(id) ? 'review-amount' : undefined}
        >
          <span id={'review-' + id}>
            <small>{label}</small>
            {lines.length ? (
              lines.map((line, i) => <strong key={i}>{line}</strong>)
            ) : (
              <strong>Not set</strong>
            )}
          </span>
          <Pencil size={16} aria-hidden="true" />
        </button>
      ))}
    </section>
  );
}

export function EntryDialog({
  steps: plan,
  confirm,
  children,
  ...dialog
}: ComponentProps<typeof Dialog> & {
  confirm?: string;
  steps: (string | false | undefined | null)[] | false;
}) {
  const [guided, setGuided] = useState(() => !!plan && mobileEntry());
  const steps = useMemo(() => (plan ? plan.filter((id): id is string => !!id) : []), [plan]);
  // Keeping the position also advances past an account picker that disappears
  // after a refresh finds exactly one eligible account.
  const [position, setPosition] = useState(0);
  const signature = steps.join('/');
  const [editPath, setEditPath] = useState('');
  const editing = editPath === signature;
  const [advancing, setAdvancing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const path = [...steps, 'review'];
  const index = Math.min(position, steps.length);
  const active = path[index];
  const review = active === 'review';
  const destination = editing ? steps.length : index + 1;
  function move(index: number, edit = false) {
    setEditPath(edit ? signature : '');
    setPosition(index);
  }
  function next() {
    setAdvancing(true);
  }
  // Resolve the next step after React has applied the user's choice. It may
  // add or remove steps (e.g. flexible cash skips the opening balance).
  useLayoutEffect(() => {
    if (!advancing) return;
    setAdvancing(false);
    const controls = root.current!.querySelectorAll<Control>('input,textarea,select');
    for (const field of controls) {
      if (field.closest('[hidden]') || !field.willValidate) continue;
      if (field.required && field.value && !field.value.trim()) {
        field.setCustomValidity('Enter a value.');
        field.addEventListener('input', () => field.setCustomValidity(''), { once: true });
      }
      if (!field.reportValidity()) return;
    }
    setEditPath('');
    setPosition(destination);
  }, [advancing, destination]);
  useLayoutEffect(() => {
    if (!guided) return;
    // A review edit can expose a new required field without changing the step
    // count, e.g. switching between principal and interest payment splits.
    if (review) {
      const stages = root.current!.querySelectorAll<HTMLElement>('[data-stage]');
      const missing = Array.from(stages).find(
        (stage) =>
          stage.dataset.stage &&
          steps.includes(stage.dataset.stage) &&
          (stage.dataset.incomplete || stage.querySelector(':invalid')),
      );
      if (missing?.dataset.stage) {
        setPosition(steps.indexOf(missing.dataset.stage));
        setEditPath(signature);
      }
    }
  }, [guided, review, steps, signature]);
  useLayoutEffect(() => {
    if (!guided) return;
    const dialog = root.current?.closest('dialog');
    if (dialog) {
      dialog.scrollTop = 0;
      dialog.querySelector('h2')?.focus({ preventScroll: true });
    }
  }, [active, guided]);
  const action = guided ? (
    <button type="button" className="quick-full" onClick={() => setGuided(false)}>
      <LayoutList size={16} /> Full form
    </button>
  ) : undefined;
  return (
    <Dialog
      {...dialog}
      className={guided ? 'quick-add entry-flow' : dialog.className}
      headerAction={action}
      showCancel={!guided}
      onBack={guided && index > 0 ? () => move(index - 1) : undefined}
      submit={guided ? (review ? (confirm ?? dialog.submit) : null) : dialog.submit}
      onAdvance={guided && !review ? next : undefined}
    >
      <Flow.Provider value={guided ? { active, next } : null}>
        {guided && steps.length > 0 && (
          <EntryProgress label="Entry progress" steps={path} index={index} />
        )}
        {guided && review && steps.length > 0 && (
          <Review root={root} steps={steps} edit={(id) => move(steps.indexOf(id), true)} />
        )}
        <div ref={root} className="entry-fields">
          {children}
        </div>
      </Flow.Provider>
    </Dialog>
  );
}

export function Step({
  id,
  label,
  summary,
  incomplete,
  children,
  auto = false,
}: {
  id: string;
  label?: string;
  summary?: string;
  incomplete?: boolean;
  children: ReactNode;
  auto?: boolean;
}) {
  const flow = useFlow();
  return (
    <div
      className="entry-step"
      data-stage={id}
      data-label={label}
      data-summary={summary}
      data-incomplete={incomplete || undefined}
      hidden={!!flow && flow.active !== id}
    >
      {children}
      {flow && flow.active === id && !auto && id !== 'review' && (
        <button type="submit" className="btn primary">
          Continue <ArrowRight size={18} />
        </button>
      )}
    </div>
  );
}

export function Optional({
  children,
  label = 'Add a note',
}: {
  children: ReactNode;
  label?: string;
}) {
  const flow = useFlow();
  return (
    <details open={!flow || undefined} className="entry-optional">
      <summary hidden={!flow}>
        {label} <ChevronDown size={16} />
      </summary>
      {children}
    </details>
  );
}

export function MoneyStep({
  id = 'amount',
  label = 'Amount',
  name = 'amount',
  value,
  min = '0.01',
  onValue,
  recent = [],
  suggestions,
  readOnly,
}: {
  id?: string;
  label?: string;
  name?: string;
  value?: number;
  min?: string;
  onValue?: (text: string) => void;
  recent?: number[];
  suggestions?: number[];
  readOnly?: boolean;
}) {
  const flow = useFlow();
  const currency = useCurrency();
  const [text, setText] = useState(() =>
    value === undefined ? '' : decimalMoney(value).replace(/\.00$/, ''),
  );
  const clean = text.replace(/\.$/, '');
  function change(next: string) {
    setText(next);
    onValue?.(next);
  }
  const parsed = parseAmount(clean, -Infinity);
  if (!flow)
    return (
      <AmountField
        label={label}
        name={name}
        min={min}
        readOnly={readOnly}
        value={parsed}
        onChange={(e) => onValue?.(e.target.value)}
      />
    );

  return (
    <Step
      id={id}
      label={label}
      auto
      incomplete={parsed === undefined || parsed < toMinor(min)}
      summary={parsed !== undefined ? formatMoney(parsed, currency) : undefined}
    >
      <input type="hidden" name={name} value={clean} />
      {flow.active === id && (
        <>
          <h3 className="entry-question">{label}</h3>
          <AmountPad
            label={label}
            min={toMinor(min)}
            text={text}
            setText={change}
            prefilled={!!text}
            recent={recent}
            suggestions={suggestions}
            advance={(v) => {
              change(decimalMoney(v).replace(/\.00$/, ''));
              flow.next();
            }}
          />
        </>
      )}
    </Step>
  );
}

export function PickStep({
  id,
  label,
  name,
  options,
  value,
  initial,
  onValue,
  required = false,
  hint,
  error,
  grid = false,
  segmented = false,
}: {
  id: string;
  label: string;
  name?: string;
  options: { value: string; label: string; disabled?: boolean }[];
  value?: string;
  initial?: string;
  onValue?: (value: string) => void;
  required?: boolean;
  hint?: string;
  error?: string;
  grid?: boolean;
  segmented?: boolean;
}) {
  const flow = useFlow();
  const [choice, setChoice] = useState(initial ?? options[0]?.value ?? '');
  const selected = value ?? choice;
  function choose(v: string) {
    setChoice(v);
    onValue?.(v);
  }
  if (!flow)
    return (
      <Field label={label} hint={hint} error={error}>
        <select
          name={name}
          value={selected}
          required={required}
          onChange={(e) => choose(e.target.value)}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
    );
  if (segmented)
    return (
      <Step id={id} summary={options.find((o) => o.value === selected)?.label} auto>
        <input name={name} type="hidden" value={selected} />
        <div className="segmented transaction-types" role="group" aria-label={label}>
          {options.map((o) => (
            <button
              type="button"
              key={o.value}
              aria-pressed={selected === o.value}
              className={selected === o.value ? 'active' : ''}
              onClick={() => choose(o.value)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </Step>
    );
  return (
    <Step
      id={id}
      label={label}
      incomplete={
        (required && !selected) || !options.some((o) => o.value === selected && !o.disabled)
      }
      summary={options.find((o) => o.value === selected)?.label}
      auto
    >
      <input type="hidden" name={name} value={selected} />
      {flow.active === id && (
        <>
          <h3 className="entry-question">{label}</h3>
          <section className={grid ? 'quick-categories' : 'quick-accounts'}>
            {options
              .filter((o) => !o.disabled && (!required || o.value))
              .map((o) => (
                <button
                  type="button"
                  key={o.value}
                  onClick={() => {
                    choose(o.value);
                    flow.next();
                  }}
                >
                  <ChoiceIcon choice={o} />
                  <span>{o.label}</span>
                  {!grid && <ChevronRight size={17} aria-hidden="true" />}
                </button>
              ))}
          </section>
          {hint && <p className="hint">{hint}</p>}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </Step>
  );
}

export function TimelineStep({ month, date }: { month?: string; date?: string }) {
  const flow = useFlow();
  const [value, setValue] = useState(month ?? date ?? '');
  const label = month ? 'Month' : 'Target date';
  const choices = month ? [0, 1, 2] : [3, 6, 12];
  return (
    <Step id="timeline" label={label}>
      {flow && (
        <div className="quick-dates">
          {choices.map((n) => {
            const v = addMonths(month ? month + '-01' : today(), n);
            const next = month ? v.slice(0, 7) : v;
            return (
              <button
                type="button"
                key={n}
                aria-pressed={value === next}
                onClick={() => {
                  setValue(next);
                  flow.next();
                }}
              >
                {month
                  ? new Date(v + 'T00:00:00').toLocaleDateString('en-IN', {
                      month: 'short',
                      year: 'numeric',
                    })
                  : n === 12
                    ? '1 year'
                    : n + ' months'}
              </button>
            );
          })}
        </div>
      )}
      <Field label={label}>
        <input
          type={month ? 'month' : 'date'}
          name={month ? 'month' : 'target_date'}
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </Field>
    </Step>
  );
}

export function EntryDate({
  label = 'Date',
  initial,
  value,
  onValue,
  min,
  max,
  error,
}: {
  label?: string;
  initial?: string;
  value?: string;
  onValue?: (date: string) => void;
  min?: string;
  max?: string;
  error?: string;
}) {
  const flow = useFlow();
  const [local, setLocal] = useState(initial ?? today());
  const date = value ?? local;
  function change(date: string) {
    setLocal(date);
    onValue?.(date);
  }
  const field = (
    <Field label={label} error={error}>
      <input
        type="date"
        name="date"
        required
        min={min}
        max={max}
        value={date}
        onChange={(e) => change(e.target.value)}
      />
    </Field>
  );
  return flow ? (
    <DateShortcuts date={date} setDate={change} min={min}>
      {field}
    </DateShortcuts>
  ) : (
    field
  );
}
