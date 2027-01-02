import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import { addMonths, monthSchema } from '@folio/shared';
import { useWorkspace } from '../App';
import { displayMonth, today, useOverview, validYear } from '../lib';
import './MonthPicker.css';

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function MonthPicker({
  request,
}: {
  request?: [string | null, (month: string | null) => void];
}) {
  const { month, setMonth, user } = useWorkspace();
  const localRequest = useState<string | null>(null);
  const [requested, setRequested] = request ?? localRequest;
  const trigger = useRef<HTMLButtonElement>(null);

  // Keep the workspace and its financial labels on the last successful month.
  // Switching the query key also cancels a superseded request.
  const next = useOverview(requested ?? month, user.id, requested !== null);
  const loading = requested !== null && next.isFetching;
  const cursor = loading ? requested : month;
  useEffect(() => {
    if (requested && next.isSuccess && next.fetchStatus === 'idle') {
      setMonth(requested);
      setRequested(null);
    }
  }, [requested, next.isSuccess, next.fetchStatus, setMonth, setRequested]);

  return (
    <div className="month-picker" data-tour="month">
      <MonthSwitch
        month={month}
        triggerRef={trigger}
        cursor={cursor}
        loading={loading}
        onChange={(value) => {
          if (value === requested && next.isError) void next.refetch();
          else setRequested(value === month ? null : value);
        }}
      />
      {requested && loading && (
        <div className="month-status" role="status">
          Loading {displayMonth(requested)}…
        </div>
      )}
      {requested && !loading && (next.isError || next.isPaused) && (
        <div className="month-status month-failure" role="alert">
          {next.isPaused ? 'Connect to load ' : 'Couldn’t load '}
          {displayMonth(requested)}. Still showing {displayMonth(month)}.
          <div>
            {next.isError && (
              <button type="button" className="text-btn" onClick={() => void next.refetch()}>
                Try again
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              aria-label="Dismiss month message"
              onClick={() => {
                setRequested(null);
                trigger.current?.focus();
              }}
            >
              <X size={17} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function MonthSwitch({
  month,
  onChange,
  cursor = month,
  loading = false,
  triggerRef,
  onExpand,
}: {
  month: string;
  onChange: (month: string) => void;
  cursor?: string;
  loading?: boolean;
  triggerRef?: RefObject<HTMLButtonElement>;
  onExpand?: (open: boolean) => void;
}) {
  const [year, setYear] = useState<string | null>(null);
  const open = year !== null;
  const inline = !!onExpand;
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const localTrigger = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? localTrigger;
  const panel = useRef<HTMLDivElement>(null);
  const current = today().slice(0, 7);

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setYear(null);
    }
    if (!inline) {
      document.addEventListener('pointerdown', closeOutside);
      document.addEventListener('focusin', closeOutside);
    }
    panel.current
      ?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      ?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: 'nearest' });
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, [open, inline]);

  function close() {
    setYear(null);
    onExpand?.(false);
    trigger.current?.focus({ preventScroll: true });
  }
  function choose(value: string) {
    if (!monthSchema.safeParse(value).success || !validYear(value.slice(0, 4))) return;
    if (open) close();
    onChange(value);
  }

  return (
    <div
      className="month-switch"
      role="group"
      aria-label="Month navigation"
      ref={root}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        type="button"
        aria-label="Previous month"
        disabled={cursor === '1900-01'}
        onClick={() => choose(addMonths(cursor + '-01', -1).slice(0, 7))}
      >
        <ChevronLeft size={19} />
      </button>
      <button
        type="button"
        ref={trigger}
        className="month-trigger"
        aria-label={'Selected month, ' + displayMonth(month)}
        aria-haspopup={inline ? undefined : 'dialog'}
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        onClick={() => {
          if (open) close();
          else {
            setYear(month.slice(0, 4));
            onExpand?.(true);
          }
        }}
      >
        {loading ? <Loader2 size={17} className="spin" /> : <CalendarDays size={17} />}
        {displayMonth(month)}
        <ChevronDown size={15} />
      </button>
      <button
        type="button"
        aria-label="Next month"
        disabled={cursor === '9999-12'}
        onClick={() => choose(addMonths(cursor + '-01', 1).slice(0, 7))}
      >
        <ChevronRight size={19} />
      </button>
      {open && (
        <div
          className="month-panel"
          ref={panel}
          id={id}
          role={inline ? 'group' : 'dialog'}
          aria-label="Choose month"
        >
          <div className="month-year">
            <button
              type="button"
              aria-label="Previous year"
              disabled={!validYear(year) || year === '1900'}
              onClick={() => setYear(String(Number(year) - 1))}
            >
              <ChevronLeft size={18} />
            </button>
            <input
              aria-label="Calendar year"
              inputMode="numeric"
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  panel.current
                    ?.querySelector<HTMLButtonElement>('.month-grid button:enabled')
                    ?.focus();
                }
              }}
              maxLength={4}
              value={year}
              onFocus={(event) => event.target.select()}
              onChange={(event) => setYear(event.target.value.replace(/\D/g, ''))}
              aria-invalid={!validYear(year)}
              aria-describedby={!validYear(year) ? id + '-hint' : undefined}
            />
            <button
              type="button"
              aria-label="Next year"
              disabled={!validYear(year) || year === '9999'}
              onClick={() => setYear(String(Number(year) + 1))}
            >
              <ChevronRight size={18} />
            </button>
          </div>
          {!validYear(year) && (
            <div className="month-year-hint" id={id + '-hint'} role="status">
              Enter a year from 1900 to 9999.
            </div>
          )}
          <div className="month-grid">
            {months.map((label, index) => {
              const value = year + '-' + String(index + 1).padStart(2, '0');
              return (
                <button
                  key={label}
                  type="button"
                  disabled={!validYear(year)}
                  aria-label={validYear(year) ? displayMonth(value) : label}
                  aria-pressed={value === month}
                  aria-current={value === current ? 'date' : undefined}
                  onKeyDown={(event) => {
                    const destinations: Record<string, number> = {
                      ArrowLeft: index - 1,
                      ArrowRight: index + 1,
                      ArrowUp: index - 3,
                      ArrowDown: index + 3,
                      Home: 0,
                      End: months.length - 1,
                    };
                    const target = destinations[event.key];
                    if (target === undefined) return;
                    event.preventDefault();
                    const buttons = event.currentTarget.parentElement?.children;
                    if (buttons?.[target] instanceof HTMLButtonElement) buttons[target].focus();
                  }}
                  onClick={() => choose(value)}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <button type="button" className="month-today" onClick={() => choose(current)}>
            This month
          </button>
        </div>
      )}
    </div>
  );
}
