import { expect, test, type Page } from '@playwright/test';
import type { AuthStatus, Dataset } from '@folio/shared';

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  timezoneId: 'Asia/Kolkata',
});
async function workspace(page: Page, testClient: number) {
  const status: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json();
  const response = await page.request.post(
    '/api/v1/auth/' + (status.needs_setup ? 'setup' : 'register'),
    {
      headers: { 'X-Finance-Client': 'web', 'CF-Connecting-IP': '192.0.2.' + testClient },
      data: {
        name: 'Guided entry',
        email: 'entry-' + Date.now() + '@example.test',
        password: 'isolated entry test password',
      },
    },
  );
  expect(response.ok(), await response.text()).toBe(true);
  const snapshot = async (): Promise<Dataset> =>
    (await page.request.get('/api/v1/snapshot')).json();
  const dialog = page.getByRole('dialog');
  const start = async (path: string, name: string) => {
    await page.goto(path);
    await page.getByRole('button', { name, exact: true }).tap();
    await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
  };
  const tap = (name: string) => dialog.getByRole('button', { name, exact: true }).tap();
  const save = async (name = 'Save changes') => {
    await tap(name);
    await expect(dialog).toBeHidden();
  };
  return { start, dialog, tap, save, snapshot };
}

test('account setup skips a flexible balance, reopens dependent steps and preserves the draft', async ({
  page,
}) => {
  const { start, dialog, tap, save, snapshot } = await workspace(page, 225);
  await start('/accounts', 'Add account');
  await page.screenshot({ path: '.local/qa/entry-account.png' });
  await tap('Cash');
  await tap('Continue');
  await expect(dialog.getByLabel('Account name')).toBeVisible();
  await dialog.getByLabel('Account name').fill('Wallet');
  await tap('Continue');
  await dialog.getByRole('radio', { name: /Flexible/ }).tap();
  await expect(dialog.getByRole('region', { name: 'Review' })).toContainText('Wallet');
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '4');
  await tap('Edit Cash tracking');
  await dialog.getByRole('radio', { name: /Track balance/ }).tap();
  await tap('1');
  await tap('2');
  await tap('5');
  await tap('Continue');
  await expect(dialog.getByRole('region', { name: 'Review' })).toContainText('₹125.00');
  await tap('Edit Account name');
  await expect(dialog.getByLabel('Account name')).toHaveValue('Wallet');
  await tap('Full form');
  await expect(dialog.getByLabel('Account type')).toHaveValue('cash');
  await expect(dialog.getByLabel('Opening balance')).toHaveValue('125.00');
  await save('Save changes');
  expect((await snapshot()).accounts).toMatchObject([
    { name: 'Wallet', opening_balance: 12500, flexible_cash: false },
  ]);
  await start('/accounts', 'Add account');
  await tap('Bank · current');
  await dialog.getByLabel('Account name').fill('Everyday');
  await dialog.getByLabel('Last four digits (optional)', { exact: true }).fill('0102');
  await tap('Continue');
  await tap('7');
  await tap('Change sign (±)');
  await tap('Continue');
  await save('Add account');
  expect((await snapshot()).accounts.find((a) => a.name === 'Everyday')?.account_last_four).toBe(
    '0102',
  );
  expect((await snapshot()).accounts.find((a) => a.name === 'Everyday')?.opening_balance).toBe(
    -700,
  );
});

test('budget, goal, and contribution shortcuts preserve custom values and notes', async ({
  page,
}) => {
  const { start, dialog, tap, save, snapshot } = await workspace(page, 226);
  await start('/budgets', 'Add budget');
  await tap('Food');
  await tap('₹500');
  await dialog.getByLabel('Month', { exact: true }).fill('2027-07');
  await tap('Continue');
  await tap('Edit Monthly limit');
  await tap('₹1000');
  await expect(dialog.getByRole('region', { name: 'Review' })).toContainText('₹1,000.00');
  await save('Add budget');
  expect((await snapshot()).budgets).toMatchObject([
    { month: '2027-07', amount: 100000, category_id: 'cat_food' },
  ]);
  await start('/goals', 'Add goal');
  await dialog.getByLabel('Goal name').fill('Holiday');
  await tap('Continue');
  await page.screenshot({ path: '.local/qa/entry-goal.png' });
  await tap('₹10000');
  await tap('6 months');
  await tap('Back');
  await expect(dialog.getByLabel('Target date')).not.toHaveValue('');
  await tap('Continue');
  await page.screenshot({ path: '.local/qa/entry-review.png' });
  await save('Add goal');
  await page.getByRole('button', { name: 'Contribute', exact: true }).tap();
  await tap('₹500');
  await tap('Yesterday');
  await dialog.getByText('Add a note').tap();
  await dialog.getByLabel('Note', { exact: true }).fill('First step');
  await tap('Back');
  await tap('₹1000');
  await expect(dialog.getByLabel('Note', { exact: true })).toHaveValue('First step');
  await expect(dialog.getByRole('button', { name: 'Yesterday' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await save('Add contribution');
  expect((await snapshot()).contributions).toMatchObject([{ amount: 100000, note: 'First step' }]);
});

test('holding setup, buy and valuation work on a small phone', async ({ page }) => {
  const { start, dialog, tap, save, snapshot } = await workspace(page, 227);
  await page.setViewportSize({ width: 320, height: 568 });
  await start('/investments', 'Add investment');
  await tap('stock');
  await dialog.getByLabel('Holding name').fill('Test shares');
  await tap('Continue');
  await save('Add investment');
  await page.getByRole('link', { name: 'Test shares', exact: true }).tap();
  await page.getByRole('button', { name: 'Add entry', exact: true }).tap();
  await tap('Buy / top-up');
  await expect(dialog.getByRole('button', { name: 'Continue' })).toBeInViewport();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await tap('₹500');
  await dialog.getByLabel('Units (optional)').fill('2');
  await save('Add entry');
  await page.getByRole('button', { name: 'Update value' }).tap();
  await tap('6');
  await tap('0');
  await tap('0');
  await tap('Continue');
  await save('Save valuation');
  const data = await snapshot();
  expect(data.investment_entries).toMatchObject([{ kind: 'buy', amount: 50000, units: '2' }]);
  expect(data.valuations).toMatchObject([{ value: 60000 }]);
});

test('private balances skip funding accounts while new payments use the chosen account', async ({
  page,
}) => {
  const { dialog, tap, save, snapshot } = await workspace(page, 228);
  await page.goto('/personal-loans?new=private');
  await tap('I borrowed money');
  await dialog.getByLabel('Person or business name', { exact: true }).fill('Alex');
  await tap('Continue');
  await tap('Existing balance — no cash movement');
  await tap('₹500');
  await expect(dialog.getByRole('region', { name: 'Review' })).toContainText('Alex');
  await save('Save loan');
  const opening = await snapshot();
  expect(opening.transactions).toHaveLength(0);
  expect(opening.private_loans).toMatchObject([{ funding: 'opening', amount: 50000 }]);
  for (const name of ['Bank A', 'Bank B']) {
    const res = await page.request.post('/api/v1/accounts', {
      headers: { 'X-Finance-Client': 'web' },
      data: { type: 'bank', name, opening_balance: 100000 },
    });
    expect(res.ok()).toBe(true);
  }
  await page.goto('/personal-loans?new=private');
  await tap('I lent money');
  await dialog.getByLabel('Person or business name', { exact: true }).fill('Sam');
  await tap('Continue');
  await tap('Record a payment — update my account');
  await tap('₹500');
  await dialog.getByRole('searchbox').fill('bank b');
  await tap('Bank B');
  await expect(dialog.getByRole('region', { name: 'Review' })).toContainText('Bank B');
  await tap('Edit Paid from');
  await tap('Bank A');
  await save('Save loan');
  const saved = await snapshot();
  expect(saved.transactions).toMatchObject([
    { amount: 50000, account_id: saved.accounts.find((a) => a.name === 'Bank A')?.id },
  ]);
});

test('a short category form keeps its type shortcut and saves in one sheet', async ({ page }) => {
  const { dialog, tap, save, snapshot } = await workspace(page, 229);
  await page.goto('/settings?new-category=income');
  await expect(dialog.getByRole('button', { name: 'Income' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(dialog.getByRole('progressbar')).toHaveCount(0);
  await tap('Expense');
  await dialog.getByLabel('Name', { exact: true }).fill('Studio fees');
  await save('Add category');
  expect((await snapshot()).categories.find((c) => c.name === 'Studio fees')?.type).toBe('expense');
});

test('refreshing after creating the first eligible account keeps the payment draft', async ({
  page,
}) => {
  const { dialog, tap, save, snapshot } = await workspace(page, 230);
  await page.goto('/personal-loans?new=private');
  await tap('I lent money');
  await dialog.getByLabel('Person or business name', { exact: true }).fill('Jay');
  await tap('Continue');
  await tap('Record a payment — update my account');
  await tap('₹500');
  const opened = page.context().waitForEvent('page');
  await tap('Create account');
  const tab = await opened;
  const sheet = tab.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Bank · current' }).tap();
  await sheet.getByLabel('Account name').fill('New bank');
  await sheet.getByRole('button', { name: 'Continue' }).tap();
  await sheet.getByRole('button', { name: '₹1000', exact: true }).tap();
  await sheet.getByRole('button', { name: 'Add account', exact: true }).tap();
  await expect(sheet).toBeHidden();
  await tab.close();
  await tap('Refresh accounts');
  await expect(dialog.getByRole('region', { name: 'Review' })).toContainText('Jay');
  await expect(dialog.getByText('New bank', { exact: true })).toBeVisible();
  await save('Save loan');
  const data = await snapshot();
  expect(data.transactions).toMatchObject([{ amount: 50000, account_id: data.accounts[0].id }]);
});
