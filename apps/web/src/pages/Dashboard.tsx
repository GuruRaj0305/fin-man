import { Link } from 'react-router-dom';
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
import { useWorkspace, MonthPicker } from '../App';
import { PhoneOverview } from '../smart/Companion';
import { native } from '../smart/companion';
import { displayDate, percent } from '../lib';
import { PageHeading, Money, Empty, Progress, SectionTitle } from '../components/ui';
import { CashFlowChart, ExpenseChart, WealthChart, InvestmentChart } from '../components/charts';
export function Dashboard() {
  const { view, data, month } = useWorkspace();
  const { breakdown } = view;
  const cards = workspaceCards(data, view.as_of);
  const overdue = cards.reduce((sum, c) => sum + c.summary.overdue, 0);
  const upcoming = cards.flatMap((c) => c.summary.upcoming);
  const nextDue = upcoming.map((item) => item.date).sort()[0];
  const monthName = new Date(`${month}-01T12:00:00`).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });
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
      {native && <PhoneOverview />}
      <div className="overview-grid">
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
        <div className="summary-grid">
          <div className="stat-card">
            <div className="stat-label">
              Money in
              <span className="stat-icon income">
                <ArrowDownLeft size={16} />
              </span>
            </div>
            <strong>
              <Money value={view.income} />
            </strong>
            <small>Income · {monthName}</small>
          </div>
          <div className="stat-card">
            <div className="stat-label">
              Money out
              <span className="stat-icon expense">
                <ArrowUpRight size={16} />
              </span>
            </div>
            <strong>
              <Money value={view.expense} />
            </strong>
            <small>Expenses · {monthName}</small>
          </div>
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
          <div className="stat-card">
            <div className="stat-label">
              Investment returns
              <span className="stat-icon">
                <TrendingUp size={16} />
              </span>
            </div>
            <strong className={view.investment_profit < 0 ? 'negative' : 'positive'}>
              <Money value={view.investment_profit} />
            </strong>
            <small>
              <span className={view.investment_profit < 0 ? 'negative' : 'positive'}>
                {percent(view.investment_return)}
              </span>{' '}
              · overall return
            </small>
          </div>
        </div>
      </div>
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
            <BalanceRow to="/loans" label="Extra EMI advances" value={view.lender_advance_credit} />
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
          <ExpenseChart data={view.categories.filter((c) => c.type === 'expense')} />
        </section>
      </div>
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
            <Empty title="Your story starts here">
              Add your first transaction to see it take shape.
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
            <Empty title="Something to look forward to">
              Give your savings a purpose with a goal.
            </Empty>
          )}
          <Link className="goal-link" to="/goals">
            Small steps make big things possible.
            <ArrowUpRight size={16} />
          </Link>
        </section>
      </div>
      <div className="two-col">
        <section className="panel">
          <SectionTitle title="The bigger picture" description="Your net worth over time" />
          <WealthChart data={view.history} />
        </section>
        <section className="panel">
          <SectionTitle title="Room to grow" description="Investment value and net contributions" />
          <InvestmentChart
            data={view.history.map((h) => ({
              date: h.month,
              value: h.value,
              invested: h.invested,
            }))}
          />
        </section>
      </div>
      <p className="data-note">Valuations are manual snapshots.</p>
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
