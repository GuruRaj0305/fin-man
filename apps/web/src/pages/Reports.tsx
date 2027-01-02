import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import type { YearlyReport } from '@folio/shared';
import { useWorkspace } from '../App';
import { MonthPicker } from '../components/MonthPicker';
import { api, download, today, validYear } from '../lib';
import {
  PageHeading,
  Money,
  Loading,
  ErrorState,
  Empty,
  SectionTitle,
  Progress,
} from '../components/ui';
import { CashFlowChart, ExpenseChart } from '../components/charts';
export function Reports() {
  const { month, view, user } = useWorkspace(),
    [year, setYear] = useState<string | null>(null),
    [draftYear, setDraftYear] = useState<string | null>(null),
    [error, setError] = useState('');
  const annual = useQuery({
    queryKey: ['reports', user.id, year],
    queryFn: ({ signal }) => api<YearlyReport>(`/reports?year=${year}`, 'GET', undefined, signal),
    enabled: year !== null,
  });
  // The month picker already loaded the totals, categories and rolling history together.
  const report = year
    ? annual.data
    : {
        income: view.income,
        expense: view.expense,
        categories: view.categories.map((category) => ({ ...category, amount: category.total })),
        history: view.history,
      };
  // Match the pie chart when one category has more refunds than charges.
  const spending =
    report?.categories.reduce(
      (sum, c) => (c.type === 'expense' && c.amount > 0 ? sum + c.amount : sum),
      0,
    ) ?? 0;
  return (
    <>
      <PageHeading
        eyebrow="STEP BACK. SEE MORE."
        title="Your money tells a story."
        description="A little reflection goes a long way toward a more intentional tomorrow."
        action={
          <div className="heading-actions">
            {!year && <MonthPicker />}
            <button
              className="btn secondary"
              onClick={async () => {
                setError('');
                try {
                  const from = year ? `${year}-01-01` : `${month}-01`,
                    to = year ? `${year}-12-31` : view.as_of;
                  await download(
                    `/export/transactions.csv?from=${from}&to=${to < today() ? to : today()}`,
                    `folio-${year ?? month}.csv`,
                  );
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <Download size={16} />
              Export CSV
            </button>
          </div>
        }
      />
      <div className="report-controls">
        <div className="segmented">
          <button
            className={!year ? 'active' : ''}
            aria-pressed={!year}
            onClick={() => setYear(null)}
          >
            Monthly
          </button>
          <button
            className={year ? 'active' : ''}
            aria-pressed={!!year}
            onClick={() => setYear(year ?? month.slice(0, 4))}
          >
            Yearly
          </button>
        </div>
        {year && (
          <label className="year-picker">
            Year
            <input
              aria-label="Report year"
              type="number"
              min="1900"
              max="9999"
              value={draftYear ?? year}
              onChange={(e) => {
                const next = e.target.value;
                setDraftYear(next);
                if (validYear(next)) setYear(next);
              }}
              onBlur={() => setDraftYear(null)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
              }}
            />
          </label>
        )}
        <span className="muted small">
          Expenses include card purchases less refunds. Transfers and personal loan principal
          excluded.
        </span>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {year && annual.isError ? (
        <ErrorState error={annual.error} retry={() => void annual.refetch()} />
      ) : !report ? (
        annual.isPaused ? (
          <p role="status">Connect to load the report for {year}.</p>
        ) : (
          <Loading />
        )
      ) : (
        <>
          <div className="metric-grid three">
            <div className="panel metric">
              <small>Total income</small>
              <strong>
                <Money value={report.income} />
              </strong>
            </div>
            <div className="panel metric">
              <small>Total expenses</small>
              <strong>
                <Money value={report.expense} />
              </strong>
            </div>
            <div className="panel metric">
              <small>Net savings</small>
              <strong className={report.income >= report.expense ? 'positive' : 'negative'}>
                <Money value={report.income - report.expense} />
              </strong>
            </div>
          </div>
          <div className="two-col">
            <section className="panel">
              <SectionTitle
                title="The year in perspective"
                description={
                  year
                    ? `January to December ${year}`
                    : 'Twelve months ending in your selected month'
                }
              />
              <CashFlowChart data={report.history} year={year ?? undefined} />
            </section>
            <section className="panel">
              <SectionTitle title="Spending, a little closer" />
              <ExpenseChart
                data={report.categories
                  .filter((c) => c.type === 'expense')
                  .map((c) => ({ name: c.name, total: c.amount }))}
              />
            </section>
          </div>
          <section className="panel">
            <SectionTitle title="Category breakdown" description={year ?? month} />
            {report.categories.some((c) => c.amount) ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Category</th>
                      <th>Type</th>
                      <th>
                        {spending > report.expense
                          ? 'Share of positive amounts by type'
                          : 'Share of type total'}
                      </th>
                      <th className="align-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.categories
                      .filter((c) => c.amount !== 0)
                      .sort((a, b) => b.amount - a.amount)
                      .map((c) => (
                        <tr key={c.id}>
                          <td>
                            <strong>{c.name}</strong>
                          </td>
                          <td>
                            <span className={`badge ${c.type}`}>{c.type}</span>
                          </td>
                          <td>
                            {c.amount > 0 ? (
                              <Progress
                                value={
                                  (c.amount / (c.type === 'income' ? report.income : spending)) *
                                  100
                                }
                                label={`${c.name} share`}
                              />
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="align-right amount-cell">
                            <Money value={c.amount} />
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="A story yet to be written">
                Your summaries will appear as you add transactions.
              </Empty>
            )}
          </section>
        </>
      )}
    </>
  );
}
