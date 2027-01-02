import { expect, test, type Locator, type Page } from '@playwright/test';
import { newWorkspace } from './auth';

const selected = (page: Page) => page.getByRole('button', { name: /^Selected month/ });
const calendar = (page: Page) => page.getByRole('dialog', { name: 'Choose month' });

async function pick(page: Page, name: string) {
  await selected(page).click();
  await calendar(page).getByLabel('Calendar year').fill(name.slice(-4));
  await calendar(page).getByRole('button', { name, exact: true }).click();
}

test('only complete months reach the API and the selection follows Overview, Budgets and Reports', async ({
  page,
}) => {
  await newWorkspace(page, 'Monthly totals');
  const headers = { 'X-Finance-Client': 'web' };
  const account = await page.request.post('/api/v1/accounts', {
    headers,
    data: { name: 'Bank', type: 'bank' },
  });
  const payment = await page.request.post('/api/v1/transactions', {
    headers,
    data: {
      type: 'income',
      category_id: 'cat_salary',
      account_id: (await account.json()).id,
      date: '2023-12-15',
      amount: 80000,
    },
  });
  expect(payment.ok()).toBe(true);
  const requests: URLSearchParams[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/\/(overview|reports)$/.test(url.pathname)) requests.push(url.searchParams);
  });
  await page.setViewportSize({ width: 1920, height: 960 });
  await page.goto('/');
  const trigger = selected(page);
  await expect(trigger).toBeVisible();
  const initial = await trigger.innerText();
  await trigger.press('Enter');
  const panel = calendar(page);
  await expect(panel.getByRole('button', { pressed: true })).toBeFocused();
  await page.screenshot({ path: '.local/qa/month-desktop.png' });
  const before = requests.length;
  const year = panel.getByLabel('Calendar year');
  const initialYear = await year.inputValue();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(panel.getByRole('button', { name: 'May ' + initialYear })).toBeFocused();
  await page.keyboard.press('End');
  await expect(panel.getByRole('button', { name: 'December ' + initialYear })).toBeFocused();
  await expect(trigger).toHaveText(initial);
  for (const draft of ['', '202', '1899']) {
    await year.fill(draft);
    await expect(year).toHaveAttribute('aria-invalid', 'true');
    await expect(panel.getByRole('button', { name: 'Jan', exact: true })).toBeDisabled();
  }
  expect(requests).toHaveLength(before);
  await year.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveText(initial);
  await pick(page, 'December 2023');
  await expect(trigger).toHaveText('December 2023');
  const income = page.locator('.stat-card').filter({ hasText: 'Money in' });
  await expect(income).toContainText('₹800.00');
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(trigger).toHaveText('January 2024');
  await expect(income).toContainText('₹0.00');
  await page.getByRole('link', { name: 'Budgets', exact: true }).click();
  await expect(trigger).toHaveText('January 2024');
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(trigger).toHaveText('December 2023');
  await page.getByRole('link', { name: 'Reports', exact: true }).click();
  await expect(trigger).toHaveText('December 2023');
  await expect(page.getByText('2023-12', { exact: true })).toBeVisible();
  const reportIncome = page.locator('.metric').filter({ hasText: 'Total income' });
  await expect(reportIncome).toContainText('₹800.00');
  expect(requests.some((params) => params.has('year'))).toBe(false);
  await page.getByRole('button', { name: 'Yearly' }).click();
  const reportYear = page.getByLabel('Report year');
  await expect(trigger).toBeHidden();
  await expect(reportYear).toHaveValue('2023');
  const chart = page.getByRole('img', { name: /Monthly income and expenses/ });
  await expect(chart).toHaveAccessibleName('Monthly income and expenses for 2023');
  await expect(reportIncome).toContainText('₹800.00');
  await reportYear.fill('202');
  await reportYear.press('Tab');
  await expect(reportYear).toHaveValue('2023');
  await reportYear.fill('2024');
  await expect(chart).toHaveAccessibleName('Monthly income and expenses for 2024');
  await expect(reportIncome).toContainText('₹0.00');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toBe('folio-2024.csv');
  await page.getByRole('button', { name: 'Monthly' }).click();
  await expect(trigger).toHaveText('December 2023');
  await expect(reportIncome).toContainText('₹800.00');
  await trigger.click();
  await panel.getByRole('button', { name: 'This month' }).click();
  await expect(trigger).toHaveText(initial);
  for (const params of requests) {
    if (params.has('month')) expect(params.get('month')).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/);
    if (params.has('year')) expect(params.get('year')).toMatch(/^\d{4}$/);
  }
});

test('a failed or superseded month keeps the last dashboard usable and offers a local retry', async ({
  page,
}) => {
  await newWorkspace(page, 'Month recovery');
  await page.goto('/');
  await pick(page, 'January 2024');
  const trigger = selected(page);
  await expect(trigger).toHaveText('January 2024');
  const next = page.getByRole('button', { name: 'Next month' });
  const failingUrl = '**/overview?month=2024-02*';
  await page.route(failingUrl, (route) =>
    route.fulfill({ status: 503, json: { error: { message: 'Temporary error' } } }),
  );
  await next.click();
  await expect(page.getByRole('alert')).toContainText(
    'Couldn’t load February 2024. Still showing January 2024.',
  );
  await expect(page.getByText('Income · January 2024')).toBeVisible();
  await expect(page.getByText('Something needs attention')).toHaveCount(0);
  await page.screenshot({ path: '.local/qa/month-retry.png' });
  await page.unroute(failingUrl);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(trigger).toHaveText('February 2024');
  await expect(page.getByRole('alert')).toHaveCount(0);

  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/overview?month=2024-03*', async (route) => {
    await blocked;
    await route.continue();
  });
  try {
    await next.click();
    await expect(page.getByText('Loading March 2024…')).toBeVisible();
    await expect(page.getByText('Income · February 2024')).toBeVisible();
    await next.click();
    await expect(trigger).toHaveText('April 2024');
  } finally {
    release();
  }
  await expect(page.getByText('Income · April 2024')).toBeVisible();
});

test('a failed refresh of this month leaves the historical month available', async ({ page }) => {
  await newWorkspace(page, 'Current month recovery');
  await page.clock.setFixedTime(new Date('2026-09-15T12:00:00Z'));
  await page.goto('/');
  await pick(page, 'March 2024');
  const trigger = selected(page);
  await expect(trigger).toHaveText('March 2024');
  // The current overview is still cached for other pages, but is now stale.
  await page.clock.setFixedTime(new Date('2026-09-15T12:01:00Z'));
  const failingUrl = '**/overview?month=2026-09*';
  await page.route(failingUrl, (route) => route.fulfill({ status: 503, body: '' }));
  await trigger.click();
  await calendar(page).getByRole('button', { name: 'This month' }).click();
  await expect(page.getByRole('alert')).toContainText('Still showing March 2024.');
  await expect(trigger).toHaveText('March 2024');
  await page.unroute(failingUrl);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(trigger).toHaveText('September 2026');
});

test('an offline month request can be dismissed or resumed after reconnecting', async ({
  page,
  context,
}) => {
  await newWorkspace(page, 'Offline months');
  await page.goto('/');
  const trigger = selected(page);
  const initial = await trigger.innerText();
  await context.setOffline(true);
  await pick(page, 'March 2024');
  await expect(page.getByRole('alert')).toContainText('Connect to load March 2024');
  await expect(trigger).toHaveText(initial);
  await page.getByRole('button', { name: 'Dismiss month message' }).click();
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await pick(page, 'May 2024');
  await expect(page.getByRole('alert')).toContainText('Connect to load May 2024');
  await context.setOffline(false);
  await expect(trigger).toHaveText('May 2024');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('small-screen month picker supports year changes, dismissal and date boundaries', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await newWorkspace(page, 'Mobile calendar');
  await page.goto('/');
  const trigger = selected(page);
  const panel = calendar(page);
  await trigger.click();
  await expect(panel).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: '.local/qa/month-mobile.png' });
  const year = panel.getByLabel('Calendar year');
  const initial = Number(await year.inputValue());
  await panel.getByRole('button', { name: 'Previous year' }).click();
  await expect(year).toHaveValue(String(initial - 1));
  await panel.getByRole('button', { name: 'Next year' }).click();
  await expect(year).toHaveValue(String(initial));
  await page.getByRole('heading', { level: 1 }).click();
  await expect(panel).toBeHidden();
  await pick(page, 'January 1900');
  await expect(trigger).toHaveText('January 1900');
  await expect(page.getByRole('button', { name: 'Previous month' })).toBeDisabled();
  await pick(page, 'December 9999');
  await expect(trigger).toHaveText('December 9999');
  await expect(page.getByRole('button', { name: 'Next month' })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

// Exercise real keystrokes, including the incomplete values between digits.
async function typeValue(field: Locator, value: string) {
  await field.press('ControlOrMeta+a');
  await field.pressSequentially(value);
}

test('budget month stays local until save, with spending, validation and duplicate checks', async ({
  page,
}) => {
  await newWorkspace(page, 'Budget planning');
  const headers = { 'X-Finance-Client': 'web' };
  const account = await page.request.post('/api/v1/accounts', {
    headers,
    data: { name: 'Bank', type: 'bank' },
  });
  const expense = await page.request.post('/api/v1/transactions', {
    headers,
    data: {
      type: 'expense',
      account_id: (await account.json()).id,
      category_id: 'cat_food',
      date: '2024-01-05',
      amount: 75000,
    },
  });
  expect(expense.ok(), await expense.text()).toBe(true);
  const writes: string[] = [];
  const budgets = async () => (await (await page.request.get('/api/v1/snapshot')).json()).budgets;
  page.on('request', (request) => {
    if (request.method() !== 'GET' && request.url().includes('/api/v1/budgets')) {
      writes.push(request.method());
    }
  });
  await page.goto('/budgets');
  const initial = await selected(page).innerText();
  const add = page.getByRole('button', { name: 'Add budget', exact: true });
  await add.click();
  const dialog = page.getByRole('dialog');
  const trigger = dialog.getByRole('button', { name: /^Selected month/ });
  const limit = dialog.getByLabel('Monthly limit');
  const submit = dialog.getByRole('button', { name: 'Add budget' });
  await expect(trigger).toHaveText(initial);
  await expect(submit).toBeDisabled();
  await typeValue(limit, '2000');
  await trigger.click();
  const year = dialog.getByLabel('Calendar year');
  await typeValue(year, '202');
  await year.press('Enter');
  await expect(year).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByRole('button', { name: 'Jan', exact: true })).toBeDisabled();
  await expect(submit).toBeDisabled();
  await year.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveText(initial);
  await expect(limit).toHaveValue('2000');
  await dialog.getByRole('button', { name: 'Next month' }).click();
  await expect(trigger).not.toHaveText(initial);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(selected(page)).toHaveText(initial);
  await add.click();
  const category = dialog.getByLabel('Expense category');
  await category.selectOption({ label: 'Food' });
  await trigger.click();
  await typeValue(year, '2024');
  await page.screenshot({ path: '.local/qa/budget-calendar.png', animations: 'disabled' });
  await dialog.getByRole('button', { name: 'January 2024' }).click();
  const status = dialog.getByRole('status');
  await expect(status).toContainText('₹750.00');
  await typeValue(limit, '0');
  await expect(limit).toHaveAccessibleDescription('Enter a limit greater than zero.');
  await expect(submit).toBeDisabled();
  await typeValue(limit, '200.555');
  await expect(limit).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByRole('alert')).toContainText('at most two decimal places');
  await expect(submit).toBeDisabled();
  await dialog.getByRole('button', { name: '₹500', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(status).toContainText('Over limit by₹250.00');
  await dialog.getByRole('button', { name: '₹2,000' }).click();
  await expect(limit).toHaveValue('2000');
  await expect(status).toContainText('Left to spend₹1,250.00');
  await page.screenshot({ path: '.local/qa/budget-dialog.png', animations: 'disabled' });
  await typeValue(limit, '2,000.50');
  expect(writes).toHaveLength(0);
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(selected(page)).toHaveText('January 2024');
  await expect(page.locator('.budget-card')).toContainText('₹2,000.50');
  expect(await budgets()).toMatchObject([
    { category_id: 'cat_food', month: '2024-01', amount: 200050 },
  ]);
  await add.click();
  await expect(category).not.toHaveValue('cat_food');
  await category.selectOption({ label: 'Food' });
  await typeValue(limit, '1500');
  await expect(submit).toBeDisabled();
  await expect(dialog.getByRole('alert')).toContainText(
    'Food already has a ₹2,000.50 budget for January 2024',
  );
  await dialog.getByRole('button', { name: 'Adjust existing budget' }).click();
  await expect(limit).toHaveValue('2000.50');
  await typeValue(limit, '2500');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.budget-card')).toContainText('₹2,500.00');
  expect(writes).toEqual(['POST', 'PUT']);
  expect(await budgets()).toMatchObject([
    { category_id: 'cat_food', month: '2024-01', amount: 250000 },
  ]);
});

test('a small screen keeps the budget draft when switching to the full form and saving before the preview loads', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await newWorkspace(page, 'Small budget');
  await page.goto('/budgets');
  await page.getByRole('button', { name: 'Add budget', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click();
  await click('Food');
  await click('₹500');
  await dialog.getByRole('button', { name: /^Selected month/ }).click();
  await typeValue(dialog.getByLabel('Calendar year'), '2022');
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/overview?month=2022-12*', async (route) => {
    await ready;
    await route.continue();
  });
  try {
    await click('December 2022');
    await click('Full form');
    await expect(dialog.getByLabel('Expense category')).toHaveValue('cat_food');
    await expect(dialog.getByLabel('Monthly limit')).toHaveValue('500');
    await expect(dialog.getByRole('status')).toHaveText('Loading spending…');
    await expect(dialog.getByRole('button', { name: /^Selected month/ })).toHaveText(
      'December 2022',
    );
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.screenshot({ path: '.local/qa/budget-mobile-dark.png', animations: 'disabled' });
    const saved = page.waitForResponse(
      (res) => res.request().method() === 'POST' && res.url().endsWith('/budgets'),
    );
    await click('Add budget');
    expect((await saved).ok()).toBe(true);
  } finally {
    release();
  }
  await expect(dialog).toBeHidden();
  await expect(selected(page)).toHaveText('December 2022');
  await expect(page.locator('.budget-card')).toContainText('₹500.00');
  await page.getByRole('button', { name: 'Adjust', exact: true }).click();
  await expect(dialog.getByLabel('Monthly limit')).toHaveValue('500');
  await page.screenshot({ path: '.local/qa/budget-edit-mobile-dark.png', animations: 'disabled' });
});
