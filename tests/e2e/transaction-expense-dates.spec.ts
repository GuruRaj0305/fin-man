import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { EXPENSE_DATE_ERROR, type Account, type AuthStatus } from '@folio/shared';

test.use({ timezoneId: 'Asia/Kolkata' });

test('expense dates use the local day, block future spending, and let users correct legacy dates', async ({
  page,
}) => {
  const post = async <T>(path: string, data: unknown): Promise<T> => {
    const response = await page.request.post(`/api/v1${path}`, {
      headers: {
        'X-Finance-Client': 'web',
        'X-Finance-Timezone': 'Asia/Kolkata',
        // Isolate this fixture from other tests' registration rate limits.
        'CF-Connecting-IP': '192.0.2.140',
      },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const status: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json();
  await post(status.needs_setup ? '/auth/setup' : '/auth/register', {
    name: 'Expense Dates',
    email: `expense-dates-${Date.now()}@example.test`,
    password: 'local expense date test password',
  });
  const bank = await post<Account>('/accounts', {
    name: 'Date check bank',
    type: 'bank',
    opening_balance: 100000,
  });
  await page.goto('/transactions');
  const dates = await page.evaluate(() => {
    const format = (date: Date) =>
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const current = new Date(),
      next = new Date(current),
      previous = new Date(current);
    next.setDate(next.getDate() + 1);
    previous.setDate(previous.getDate() - 1);
    return { today: format(current), tomorrow: format(next), yesterday: format(previous) };
  });
  await page.getByRole('button', { name: 'Add transaction', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const date = dialog.getByLabel('Date', { exact: true });
  const submit = dialog.getByRole('button', { name: 'Add transaction', exact: true });
  await expect(date).toHaveAttribute('max', dates.today);
  await dialog.getByLabel('Amount', { exact: true }).fill('25');
  await dialog.getByLabel('Note', { exact: true }).fill('Date checked expense');
  await date.fill(dates.tomorrow);
  await expect(date.locator('..').getByRole('alert')).toHaveText(EXPENSE_DATE_ERROR);
  await expect(submit).toBeDisabled();
  await expect(date).toHaveAttribute('aria-invalid', 'true');
  await mkdir('.local/qa', { recursive: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await dialog.screenshot({
      path: `.local/qa/future-expense-date-${width}.png`,
      animations: 'disabled',
    });
  }
  await dialog.getByRole('button', { name: 'income', exact: true }).click();
  await expect(submit).toBeEnabled();
  await dialog.getByRole('button', { name: 'expense', exact: true }).click();
  await expect(submit).toBeDisabled();
  await date.fill('');
  await expect(submit).toBeDisabled();
  await date.fill(dates.yesterday);
  await expect(submit).toBeEnabled();
  await date.fill(dates.today);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  const saved = page.waitForRequest(
    (request) => request.url().endsWith('/api/v1/transactions') && request.method() === 'POST',
  );
  await submit.click();
  expect((await saved).headers()['x-finance-timezone']).toBe(
    await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
  );
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Date checked expense' })).toBeVisible();
  const rejected = await page.request.post('/api/v1/transactions', {
    headers: { 'X-Finance-Client': 'web', 'X-Finance-Timezone': 'Asia/Kolkata' },
    data: {
      date: dates.tomorrow,
      type: 'expense',
      amount: 1000,
      account_id: bank.id,
      category_id: 'cat_food',
    },
  });
  expect(rejected.status()).toBe(400);
  // Savings targets remain future-facing; this rule applies to recorded expenses.
  await post('/goals', { name: 'Future goal', target_amount: 10000, target_date: dates.tomorrow });

  await page.route('**/api/v1/transactions?*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const future = {
      ...body.data[0],
      id: 'legacy_future',
      date: dates.tomorrow,
      note: 'Legacy future expense',
      balance_before: null,
      balance_after: null,
      to_balance_before: null,
      to_balance_after: null,
    };
    await route.fulfill({
      response,
      json: { ...body, data: [future, ...body.data], total: body.total + 1 },
    });
  });
  await page.reload();
  const row = page.getByRole('row').filter({ hasText: 'Legacy future expense' });
  await expect(row).toContainText('Future date · excluded');
  await expect(row.getByRole('cell').nth(5)).toContainText('—');
  await expect(row.getByRole('cell').nth(6)).toContainText('—');
  await row
    .getByRole('button', { name: 'View details for Legacy future expense', exact: true })
    .click();
  await expect(dialog.getByRole('status')).toContainText(
    'excluded from current balances and reports',
  );
  await dialog.getByRole('button', { name: 'Edit transaction', exact: true }).click();
  await expect(date).toHaveValue(dates.tomorrow);
  await expect(dialog.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled();
  await date.fill(dates.today);
  await expect(dialog.getByRole('button', { name: 'Save changes', exact: true })).toBeEnabled();
  await expect(dialog.getByLabel('Note', { exact: true })).toHaveValue('Legacy future expense');
});
