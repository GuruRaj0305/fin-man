import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  ArrowLeftRight,
  Check,
  ChevronRight,
  CreditCard,
  HandCoins,
  Landmark,
  PiggyBank,
  ShieldCheck,
  Sprout,
  Target,
  Wallet,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';
import { interests, type Interest } from '@folio/shared';
import { useWorkspace } from '../App';
import { AccountMenu } from '../components/AccountMenu';
import { Brand, SmartSiteNotice } from '../components/Brand';
import { AccountDialog, type StarterAccount } from '../components/forms';
import { useOnboarding } from './preferences';
import './onboarding.css';

const choices: Record<Interest, [LucideIcon, string, string]> = {
  transactions: [ArrowLeftRight, 'Daily income and expenses', 'Track what comes in and goes out.'],
  accounts: [WalletCards, 'Bank accounts and cash', 'See your balances in one place.'],
  cards: [CreditCard, 'Credit cards', 'Follow your spending and due dates.'],
  loans: [Landmark, 'Loans and EMIs', 'Keep track of repayments.'],
  personal: [HandCoins, 'Money lent and borrowed', 'Remember who owes what.'],
  investments: [Sprout, 'Investments', 'Follow your holdings and returns.'],
  planning: [
    Target,
    'Savings goals and budgets',
    'Set spending limits and save for the things you want.',
  ],
};
const accounts: Record<StarterAccount, [LucideIcon, string, string]> = {
  bank: [Landmark, 'Bank account', 'A current account for everyday payments.'],
  savings: [PiggyBank, 'Savings account', 'Track savings or link a balance to a goal.'],
  cash: [Wallet, 'Cash wallet', 'Log cash with or without a running balance.'],
  credit_card: [CreditCard, 'Credit card', 'Set a credit limit and billing dates.'],
};

export function FirstSteps({ editing, onDefer }: { editing: boolean; onDefer: () => void }) {
  const { user, data } = useWorkspace();
  const preferences = user.onboarding;
  const [selected, setSelected] = useState<Interest[]>(preferences?.interests ?? []);
  const [accountStep, setAccountStep] = useState(!editing && preferences?.stage === 'account');
  const [starter, setStarter] = useState<StarterAccount>();
  const heading = useRef<HTMLHeadingElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const save = useOnboarding();
  const needsAccount = !data.accounts.some((a) => !a.archived && a.type !== 'loan');
  const canSave = navigator.onLine && !save.isPending;
  const canDefer = !editing && !save.isPending && (!navigator.onLine || save.isError);
  const order: StarterAccount[] = ['bank', 'savings', 'cash', 'credit_card'];
  const preferred = selected.includes('cards')
    ? 'credit_card'
    : selected.includes('planning')
      ? 'savings'
      : 'bank';
  order.unshift(...order.splice(order.indexOf(preferred), 1));

  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [accountStep]);

  function advance(skip: boolean) {
    const showAccounts = !skip && needsAccount && !editing;
    save.mutate(
      {
        interests: skip && !accountStep ? [] : selected,
        stage: showAccounts ? 'account' : 'guide',
      },
      {
        onSuccess: () => {
          if (showAccounts) setAccountStep(true);
          else navigate('/', { replace: true });
        },
      },
    );
  }
  return (
    <div className="first-steps workspace-setup">
      <header className="setup-header">
        <Brand />
        <div className="first-header-actions">
          {!editing && needsAccount && (
            <ol aria-label="Workspace setup">
              <li aria-current={!accountStep ? 'step' : undefined}>
                <span>{accountStep ? <Check size={15} /> : '1'}</span>Interests
              </li>
              <li aria-current={accountStep ? 'step' : undefined}>
                <span>2</span>Account
              </li>
            </ol>
          )}
          <AccountMenu user={user} />
        </div>
      </header>
      <main>
        <SmartSiteNotice />
        <div className="first-greeting" dir="auto">
          {editing ? (
            'Your getting started guide'
          ) : accountStep ? (
            'Your first account'
          ) : (
            <>
              Welcome, <bdi>{user.name}</bdi>
            </>
          )}
        </div>
        <h1 ref={heading} tabIndex={-1}>
          {accountStep ? 'Where do you keep your money?' : 'What would you like to manage?'}
        </h1>
        <p>
          {accountStep
            ? 'Start with one account. You can add more whenever you like.'
            : 'Choose as many as you like. We’ll tailor your checklist, and every feature will stay available.'}
        </p>
        {accountStep ? (
          <>
            <div className="first-choices account-choices">
              {order.map((type) => {
                const [Icon, label, description] = accounts[type];
                return (
                  <button
                    key={type}
                    type="button"
                    className="first-choice"
                    aria-label={label}
                    disabled={!canSave}
                    onClick={() => setStarter(type)}
                  >
                    <span className="first-icon">
                      <Icon size={23} />
                    </span>
                    <span>
                      <strong>{label}</strong>
                      <small>{description}</small>
                    </span>
                    <ChevronRight size={18} />
                  </button>
                );
              })}
            </div>
            <div className="first-privacy">
              <ShieldCheck size={17} />
              Enter details manually. No bank login needed.
            </div>
          </>
        ) : (
          <div className="first-choices" role="group" aria-label="Interests">
            {interests.map((id) => {
              const [Icon, label, description] = choices[id];
              const checked = selected.includes(id);
              return (
                <label key={id} className="first-choice">
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={label}
                    disabled={save.isPending}
                    onChange={() =>
                      setSelected(checked ? selected.filter((v) => v !== id) : [...selected, id])
                    }
                  />
                  <span className="first-icon">
                    <Icon size={22} />
                  </span>
                  <span>
                    <strong>{label}</strong>
                    <small>{description}</small>
                  </span>
                  <span className="first-check">
                    {checked && <Check size={15} strokeWidth={3} />}
                  </span>
                </label>
              );
            })}
          </div>
        )}
        {save.error && (
          <p className="form-error" role="alert">
            {save.error.message}
          </p>
        )}
        {canDefer && (
          <p className="first-defer">
            Setup will resume next time.{' '}
            <button className="text-btn" type="button" onClick={onDefer}>
              Continue without saving
            </button>
          </p>
        )}
        <div className="first-actions">
          {accountStep && (
            <button
              className="btn secondary"
              type="button"
              disabled={save.isPending}
              onClick={() => {
                save.reset();
                setAccountStep(false);
              }}
            >
              <ArrowLeft size={17} /> Back
            </button>
          )}
          <button
            type="button"
            className="text-btn"
            disabled={save.isPending || (!editing && !canSave)}
            onClick={() =>
              editing
                ? navigate(location.state?.from === 'overview' ? '/' : '/settings', {
                    replace: true,
                  })
                : advance(true)
            }
          >
            {editing ? 'Cancel' : 'Skip for now'}
          </button>
          {!accountStep && (
            <button
              type="button"
              className="btn primary"
              disabled={!canSave || (!editing && !selected.length)}
              onClick={() => advance(false)}
            >
              {save.isPending ? 'Saving…' : editing ? 'Save interests' : 'Continue'}{' '}
              <ArrowRight size={17} />
            </button>
          )}
        </div>
        {starter && <AccountDialog starter={starter} onClose={() => setStarter(undefined)} />}
      </main>
    </div>
  );
}
