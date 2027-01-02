import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { workspaceCards, isIncoming, transactionLabels } from '@folio/shared';
import {
  ArrowUpRight,
  ArrowDownLeft,
  ArrowRight,
  Wallet,
  TrendingUp,
  Landmark,
  CreditCard,
  HandCoins,
  CircleMinus,
  CirclePlus,
  ChevronDown,
  type LucideIcon,
  Sprout,
  ChevronRight,
} from 'lucide-react';
import { useWorkspace } from '../App';
import { MonthPicker } from '../components/MonthPicker';
import { DashboardEntry, Guide } from '../onboarding/Guide';
import { Tour } from '../onboarding/Tour';
import { hasPersonalLoan, type Entry } from '../onboarding/checklist';
import { PhoneOverview } from '../smart/Companion';
import { native } from '../smart/companion';
import { displayDate, displayMonth, percent, today } from '../lib';
import { PageHeading, Money, Empty, Progress, SectionTitle } from '../components/ui';
import { CashFlowChart, ExpenseChart, WealthChart, InvestmentChart } from '../components/charts';
export function Dashboard() {
  const { view, data, month } = useWorkspace();
  const [entry, setEntry] = useState<Entry>();
  const [params, setParams] = useSearchParams();
  const isCurrent = month === today().slice(0, 7);
  const { breakdown } = view;
  const hasWealth =
    breakdown.assets > 0 ||
    breakdown.debt > 0 ||
    data.accounts.some((a) => !a.flexible_cash) ||
    hasPersonalLoan(data) ||
    data.investment_entries.length > 0 ||
    data.valuations.length > 0;
  const hasFlow = view.history.some((h) => h.income || h.expense);
  // An opening balance belongs in the total immediately. A trend needs a prior month.
  const wealthHistory = view.history.slice(0, -1).some((h) => h.net_worth !== 0);
  const investmentHistory = view.history.some((h) => h.value || h.invested);
  const hasLoans = data.accounts.some((a) => a.type === 'loan');
  const hasInvestment = data.holdings.length > 0;
  function start(action: Entry, label: string) {
    return (
      <button className="start-entry" disabled={!navigator.onLine} onClick={() => setEntry(action)}>
        {label}
        <ArrowRight size={16} />
      </button>
    );
  }
  const cards = workspaceCards(data, view.as_of);
  const overdue = cards.reduce((sum, c) => sum + c.summary.overdue, 0);
  const upcoming = cards.flatMap((c) => c.summary.upcoming);
  const nextDue = upcoming.map((item) => item.date).sort()[0];
  const monthName = displayMonth(month);
  return (
    <>
      <PageHeading
        eyebrow="YOUR FINANCIAL PICTURE"
        title="A little clarity. A lot of possibility."
        description="Everything you’re building, all in one place."
        action={
          <div className="heading-actions">
            <MonthPicker />
          </div>
        }
      />
      <Guide open={setEntry} />
      {native && <PhoneOverview />}
      <div className="overview-grid">
        {hasWealth ? (
          <section className="net-worth-card">
            <div className="net-worth-top">
              <span>
                <Wallet size={17} />
                TOTAL NET WORTH
              </span>
              <span className="pill light">{view.currency}</span>
            </div>
            <div className="net-worth-number">
              <Money value={view.net_worth} />
            </div>
            <div className="worth-formula">
              <div>
                Total assets
                <strong>
                  <Money value={breakdown.assets} />
                </strong>
              </div>
              <span aria-label="minus">−</span>
              <div>
                Total debt
                <strong>
                  <Money value={breakdown.debt} />
                </strong>
              </div>
            </div>
            <div className="net-worth-bottom">
              <span>
                <span className="tiny-dot" />
                As of {displayDate(view.as_of)}
              </span>
              <Link to="/accounts">
                View accounts
                <ArrowUpRight size={16} />
              </Link>
            </div>
            <div className="hero-rings" aria-hidden="true" />
          </section>
        ) : (
          <section className="worth-start">
            <Wallet size={26} />
            <h2>Your net worth</h2>
            <p>
              {data.accounts.length
                ? 'Flexible cash has no running balance. Add a tracked account to see your net worth.'
                : 'Add a starting balance to see what you own and what you owe.'}
            </p>
            {start(
              'account',
              data.accounts.length ? 'Add a tracked account' : 'Add your first account',
            )}
          </section>
        )}
        <div className="summary-grid">
          <div className="stat-card">
            <div className="stat-label">
              Money in
              <span className="stat-icon income">
                <ArrowDownLeft size={16} />
              </span>
            </div>
            {isCurrent && !data.transactions.some((t) => t.type === 'income') ? (
              start('income', 'Record income')
            ) : (
              <strong>
                <Money value={view.income} />
              </strong>
            )}
            <small>Income · {monthName}</small>
          </div>
          <div className="stat-card">
            <div className="stat-label">
              Money out
              <span className="stat-icon expense">
                <ArrowUpRight size={16} />
              </span>
            </div>
            {isCurrent &&
            !data.transactions.some((t) => t.type === 'expense' || t.type === 'refund') ? (
              start('expense', 'Record an expense')
            ) : (
              <strong>
                <Money value={view.expense} />
              </strong>
            )}
            <small>Expenses · {monthName}</small>
          </div>
          {view.income > 0 ? (
            <div className="stat-card">
              <div className="stat-label">
                Savings rate
                <span className="stat-icon">
                  <Sprout size={16} />
                </span>
              </div>
              <strong>{percent(view.savings_rate)}</strong>
              <small>Of this month’s income</small>
            </div>
          ) : (
            <div className="stat-card">
              <div className="stat-label">
                Loans
                <span className="stat-icon">
                  <Landmark size={16} />
                </span>
              </div>
              {hasLoans || breakdown.total_loans ? (
                <>
                  <strong>
                    <Money value={breakdown.total_loans} />
                  </strong>
                  <small>Outstanding · {monthName}</small>
                </>
              ) : (
                <>
                  {start('loan', 'Add a loan or EMI')}
                  <small>Track balances and repayments</small>
                </>
              )}
            </div>
          )}
          <div className="stat-card">
            <div className="stat-label">
              Investment returns
              <span className="stat-icon">
                <TrendingUp size={16} />
              </span>
            </div>
            {!hasInvestment ? (
              <>
                {start('investment', 'Add an investment')}
                <small>Follow your holdings over time</small>
              </>
            ) : !investmentHistory ? (
              <Link to="/investments" className="start-entry">
                Add a purchase or valuation <ArrowRight size={16} />
              </Link>
            ) : (
              <>
                <strong className={view.investment_profit < 0 ? 'negative' : 'positive'}>
                  <Money value={view.investment_profit} />
                </strong>
                <small>
                  <span className={view.investment_profit < 0 ? 'negative' : 'positive'}>
                    {percent(view.investment_return)}
                  </span>{' '}
                  · overall return
                </small>
              </>
            )}
          </div>
        </div>
      </div>
      {hasWealth && (
        <section className="worth-breakdown panel" aria-label="Net worth breakdown">
          <div className="worth-column">
            <h2>
              <CirclePlus size={18} />
              What I own
              <strong>
                <Money value={breakdown.assets} />
              </strong>
            </h2>
            <details>
              <summary>
                <Wallet size={16} />
                My money
                <strong>
                  <Money value={breakdown.money} />
                </strong>
                <ChevronDown size={15} />
              </summary>
              <BalanceRow to="/accounts" label="Bank accounts" value={breakdown.bank} />
              <BalanceRow to="/accounts" label="Savings" value={breakdown.savings} />
              <BalanceRow
                to="/accounts"
                label={data.accounts.some((a) => a.flexible_cash) ? 'Tracked cash' : 'Cash'}
                value={breakdown.cash}
              />
            </details>
            <BalanceRow
              icon={TrendingUp}
              to="/investments"
              label="Investments"
              value={view.investment_value}
            />
            {breakdown.investment_cash > 0 && (
              <BalanceRow
                icon={Landmark}
                to="/accounts"
                label="Investment account cash"
                value={breakdown.investment_cash}
              />
            )}
            <BalanceRow
              icon={HandCoins}
              to="/personal-loans"
              label="Owed to me"
              value={view.personal_lent}
            />
            {view.lender_receivable > 0 && (
              <BalanceRow
                icon={HandCoins}
                to="/loans"
                label="Loans taken for others"
                value={view.lender_receivable}
              />
            )}
            {breakdown.card_credit > 0 && (
              <BalanceRow
                icon={CreditCard}
                to="/cards"
                label="Card credit balances"
                value={breakdown.card_credit}
              />
            )}
          </div>
          <div className="worth-column">
            <h2>
              <CircleMinus size={18} />
              What I owe
              <strong>
                <Money value={breakdown.debt} />
              </strong>
            </h2>
            <details>
              <summary>
                <Landmark size={16} />
                Total loans
                <strong>
                  <Money value={breakdown.total_loans} />
                </strong>
                <ChevronDown size={15} />
              </summary>
              <BalanceRow to="/loans" label="Bank & lender loans" value={view.loan_outstanding} />
              <BalanceRow
                to="/personal-loans"
                label="Personal borrowing"
                value={view.personal_borrowed}
              />
            </details>
            <BalanceRow
              icon={CreditCard}
              to="/cards"
              label="Credit card debt"
              value={view.card_outstanding}
            />
            {view.lender_advance_credit > 0 && (
              <BalanceRow
                to="/loans"
                label="Extra EMI advances"
                value={view.lender_advance_credit}
              />
            )}
            {(overdue > 0 || nextDue) && (
              <div className="worth-dates">
                {overdue > 0 && (
                  <span className="negative">
                    <Money value={overdue} /> overdue
                  </span>
                )}
                {nextDue && (
                  <span>
                    <Money
                      value={upcoming.reduce(
                        (sum, item) => (item.date === nextDue ? sum + item.amount : sum),
                        0,
                      )}
                    />{' '}
                    due {displayDate(nextDue)}
                  </span>
                )}
              </div>
            )}
            <BalanceRow
              icon={CircleMinus}
              to="/accounts"
              label="Negative account balances"
              value={breakdown.negative_accounts}
            />
          </div>
        </section>
      )}
      {hasFlow && (
        <div className="dashboard-charts">
          <section className="panel">
            <SectionTitle
              title="The ebb & flow"
              description="Income and expenses over the last 12 months"
              action={
                <span className="chart-key">
                  <i />
                  Income
                  <i />
                  Expenses
                </span>
              }
            />
            <CashFlowChart data={view.history} />
          </section>
          <section className="panel">
            <SectionTitle title="Where it all goes" description={`Your spending in ${monthName}`} />
            {view.categories.some((c) => c.type === 'expense' && c.total !== 0) ? (
              <ExpenseChart data={view.categories.filter((c) => c.type === 'expense')} />
            ) : (
              <Empty
                title="No spending this month"
                action={isCurrent && start('expense', 'Record an expense')}
              >
                Expenses will appear here by category.
              </Empty>
            )}
          </section>
        </div>
      )}
      {(data.transactions.length > 0 || view.goals.length > 0) && (
        <div className="dashboard-lower">
          <section className="panel">
            <SectionTitle
              title="The latest little things"
              description="Your recent activity this month"
              action={
                <Link className="text-link" to="/transactions">
                  View all
                  <ArrowRight size={15} />
                </Link>
              }
            />
            {view.recent.length ? (
              <div className="activity-list">
                {view.recent.map((t) => (
                  <div className="activity-row" key={t.id}>
                    <span className={`activity-icon ${t.type}`}>
                      {isIncoming(t.type) ? (
                        <ArrowDownLeft size={18} />
                      ) : t.type === 'transfer' ? (
                        <ArrowRight size={18} />
                      ) : (
                        <ArrowUpRight size={18} />
                      )}
                    </span>
                    <div className="activity-description">
                      <strong>
                        {t.note ||
                          data.categories.find((c) => c.id === t.category_id)?.name ||
                          transactionLabels[t.type]}
                      </strong>
                      <small>
                        {data.accounts.find((a) => a.id === t.account_id)?.name} <span>·</span>{' '}
                        {displayDate(t.date)}
                      </small>
                    </div>
                    <div className="activity-amount">
                      <strong className={isIncoming(t.type) ? 'positive' : ''}>
                        {isIncoming(t.type)
                          ? '+'
                          : t.type === 'expense' ||
                              t.type === 'cash_loss' ||
                              t.personal_loan_id ||
                              t.for_loan_id
                            ? '−'
                            : ''}
                        <Money value={t.amount} />
                      </strong>
                      <small>
                        {t.type === 'refund'
                          ? 'Card refund'
                          : data.accounts.find((a) => a.id === t.to_account_id)?.card
                            ? 'Card payment'
                            : (data.categories.find((c) => c.id === t.category_id)?.name ??
                              (t.type === 'cash_loss' || t.personal_loan_id || t.for_loan_id
                                ? transactionLabels[t.type]
                                : 'Between accounts'))}
                      </small>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <Empty
                title="No activity this month"
                action={isCurrent && start('transaction', 'Record a transaction')}
              >
                {isCurrent
                  ? 'See your latest transactions here as you record them.'
                  : 'Choose another month to see its transactions.'}
              </Empty>
            )}
          </section>
          <section className="panel goals-panel">
            <SectionTitle
              title="Little by little"
              description="The things you’re saving for"
              action={
                <Link to="/goals" className="icon-btn" aria-label="View savings goals">
                  <ChevronRight size={20} />
                </Link>
              }
            />
            {view.goals.length ? (
              view.goals.slice(0, 3).map((g) => (
                <div className="mini-goal" key={g.id}>
                  <div>
                    <span className="goal-icon">
                      <Sprout size={19} />
                    </span>
                    <strong>{g.name}</strong>
                    <small>{Math.round(g.percent)}%</small>
                  </div>
                  <Progress value={g.percent} label={g.name} />
                  <p>
                    <Money value={g.saved} />
                    <span>
                      of <Money value={g.target_amount} />
                    </span>
                  </p>
                </div>
              ))
            ) : (
              <Empty title="Start a savings goal" action={start('goal', 'Create a goal')}>
                Set a target and watch your savings grow.
              </Empty>
            )}
            {!!view.goals.length && (
              <Link className="goal-link" to="/goals">
                Small steps make big things possible.
                <ArrowUpRight size={16} />
              </Link>
            )}
          </section>
        </div>
      )}
      {(wealthHistory || investmentHistory) && (
        <div className={wealthHistory && investmentHistory ? 'two-col' : undefined}>
          {wealthHistory && (
            <section className="panel">
              <SectionTitle title="The bigger picture" description="Your net worth over time" />
              <WealthChart data={view.history} />
            </section>
          )}
          {investmentHistory && (
            <section className="panel">
              <SectionTitle
                title="Room to grow"
                description="Investment value and net contributions"
              />
              <InvestmentChart
                data={view.history.map((h) => ({
                  date: h.month,
                  value: h.value,
                  invested: h.invested,
                }))}
              />
            </section>
          )}
        </div>
      )}
      {investmentHistory && <p className="data-note">Valuations are manual snapshots.</p>}
      {entry && <DashboardEntry entry={entry} close={() => setEntry(undefined)} />}
      {params.get('tour') === '1' && (
        <Tour
          onClose={() => {
            const next = new URLSearchParams(params);
            next.delete('tour');
            setParams(next, { replace: true });
          }}
        />
      )}
    </>
  );
}

function BalanceRow({
  label,
  value,
  to,
  icon: Icon,
}: {
  label: string;
  value: number;
  to: string;
  icon?: LucideIcon;
}) {
  return (
    <Link to={to}>
      {Icon && <Icon size={16} />}
      {label}
      <strong>
        <Money value={value} />
      </strong>
      <ChevronRight size={15} />
    </Link>
  );
}
