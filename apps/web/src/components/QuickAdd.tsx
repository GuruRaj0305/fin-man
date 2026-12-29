import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Banknote,
  ChevronDown,
  ChevronRight,
  LayoutList,
  Pencil,
  Plus,
  Wallet,
} from 'lucide-react';
import { CASH_SHORTCUT, decimalMoney, transactionLabels, type Transaction } from '@folio/shared';
import {
  AmountPad,
  ChoiceIcon,
  Choices,
  DateShortcuts,
  EntryProgress,
  parseAmount,
  type Picker,
} from './QuickControls';
import { Dialog, Money } from './ui';
type Step = 'amount' | 'account' | 'detail' | 'review';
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
      <EntryProgress label="Quick add" steps={steps} index={index} />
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
        <DateShortcuts date={date} setDate={setDate}>
          {dateField}
        </DateShortcuts>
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
