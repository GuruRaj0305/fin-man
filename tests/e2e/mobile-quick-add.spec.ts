import { expect, test, type Page } from '@playwright/test';
import {
  EXPENSE_DATE_ERROR,
  localDate,
  type Account,
  type AuthStatus,
  type Dataset,
} from '@folio/shared';

const timezoneId = 'Asia/Kolkata';
test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  timezoneId,
});

async function workspace(page: Page) {
  const post = async <T>(path: string, data: unknown): Promise<T> => {
    const response = await page.request.post('/api/v1' + path, {
      headers: {
        'X-Finance-Client': 'web',
        'X-Finance-Timezone': timezoneId,
        'CF-Connecting-IP': '192.0.2.171',
      },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const status: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json();
  await post(status.needs_setup ? '/auth/setup' : '/auth/register', {
    name: 'Mobile quick add',
    email: 'mobile-quick-' + Date.now() + '@example.test',
    password: 'local quick add test password',
  });
  const dialog = page.getByRole('dialog');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const open = () => page.getByRole('button', { name: 'Quick add transaction' }).tap();
  const snapshot = async (): Promise<Dataset> =>
    (await page.request.get('/api/v1/snapshot')).json();
  const save = async () => {
    await button('Add transaction').tap();
    await expect(dialog).toBeHidden();
  };
  return { post, dialog, button, open, snapshot, save };
}

test('amount keypad, recent choices and review keep the draft until an explicit save', async ({
  page,
}) => {
  const { post, dialog, button, open, snapshot, save } = await workspace(page);
  const bank = await post<Account>('/accounts', { name: 'Everyday', type: 'bank' });
  await post('/accounts', { name: 'Wallet', type: 'cash' });
  await post('/accounts', { name: 'Old bank', type: 'bank', archived: true });
  await post('/transactions', {
    type: 'expense',
    amount: 16225,
    account_id: bank.id,
    date: '2025-01-01',
    category_id: 'cat_food',
  });
  await page.goto('/transactions');
  await open();
  const amount = dialog.getByLabel('Amount', { exact: true });
  await expect(button('Add transaction')).toHaveCount(0);
  await expect(button('Continue')).toBeDisabled();
  await expect(dialog.getByLabel('Note', { exact: true })).toBeHidden();
  for (const invalid of ['0', '-1', '0.001', '10000000001']) {
    await amount.fill(invalid);
    await expect(button('Continue')).toBeDisabled();
  }
  await amount.fill('');
  for (const key of ['3', '7', 'Backspace', '8', '.', '2', '5']) await button(key).tap();
  await expect(amount).toHaveValue('38.25');
  await page.screenshot({ path: '.local/qa/quick-amount.png' });
  await button('Continue').tap();
  await expect(button('Old bank')).toHaveCount(0);
  await expect(dialog.getByRole('region', { name: 'Recent' })).toContainText('Everyday');
  await page.screenshot({ path: '.local/qa/quick-account.png' });
  await button('Everyday').tap();
  await expect(dialog.getByRole('region', { name: 'Recent' })).toContainText('Food');
  await page.screenshot({ path: '.local/qa/quick-category.png' });
  await button('Food').tap();
  await expect(dialog).toHaveAccessibleName('Review transaction');
  await page.screenshot({ path: '.local/qa/quick-review.png' });
  await button('Pick date').tap();
  const date = dialog.getByLabel('Date', { exact: true });
  await date.fill('2099-12-30');
  await expect(dialog.getByRole('alert')).toHaveText(EXPENSE_DATE_ERROR);
  await expect(button('Add transaction')).toBeDisabled();
  await button('Yesterday').tap();
  const yesterday = await date.inputValue();
  await dialog.getByText('Note and tags').tap();
  await dialog.getByLabel('Note', { exact: true }).fill('Lunch\nwith friends');
  await dialog.getByLabel('Tags (comma separated)').fill('Home, home, food');
  await button('Back').tap();
  const search = dialog.getByRole('searchbox');
  await search.fill('transp');
  await button('Refresh categories').tap();
  await expect(button('Refresh categories')).toBeEnabled();
  await expect(search).toHaveValue('transp');
  await button('Transport').tap();
  await expect(dialog.getByLabel('Note', { exact: true })).toHaveValue('Lunch\nwith friends');
  await expect(button('Yesterday')).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog).toContainText('₹38.25');
  expect((await snapshot()).transactions).toHaveLength(1);
  await save();
  const data = await snapshot();
  expect(data.transactions).toHaveLength(2);
  expect(data.transactions.find((t) => t.amount === 3825)).toMatchObject({
    date: yesterday,
    type: 'expense',
    account_id: bank.id,
    category_id: 'cat_transport',
    note: 'Lunch\nwith friends',
    tags: ['Home', 'food'],
  });

  await open();
  await dialog.getByRole('button', { name: /₹38.25/ }).tap();
  await button('Everyday').tap();
  await button('Transport').tap();
  await button('Edit amount and type').tap();
  await expect(amount).toHaveValue('38.25');
  await button('Full form').tap();
  await expect(amount).toHaveValue('38.25');
  await expect(dialog.getByRole('combobox', { name: 'Category' })).toHaveValue('Transport');
  await button('Close dialog').tap();
  expect((await snapshot()).transactions).toHaveLength(2);
});

test('small screens skip a sole account, filter transfer destinations and use card dates', async ({
  page,
}) => {
  const { post, dialog, button, open, snapshot, save } = await workspace(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/transactions');
  await open();
  await button('₹50').tap();
  await expect(button('Cash')).toBeVisible();
  expect((await snapshot()).accounts).toHaveLength(0);
  const bank = await post<Account>('/accounts', { name: 'Savings', type: 'savings' });
  const today = localDate(new Date(), timezoneId);
  const card = await post<Account>('/accounts', {
    name: 'Daily',
    type: 'credit_card',
    card: {
      statement_day: 5,
      due_day: 12,
      last_four: '1234',
      credit_limit: 100000,
      opening_date: today,
    },
  });
  await button('Refresh accounts').tap();
  await button('Savings').tap();
  await button('Back').tap();
  await button('Back').tap();
  await expect(dialog.getByLabel('Amount', { exact: true })).toHaveValue('50');
  await expect(button('Continue')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: '.local/qa/quick-small.png' });
  await button('income').tap();
  await button('₹100').tap();
  await expect(dialog).toHaveAccessibleName('Choose category');
  await button('Salary').tap();
  await save();
  await open();
  await button('transfer').tap();
  await button('₹50').tap();
  await expect(dialog).toHaveAccessibleName('Transfer to');
  await expect(button('Savings')).toHaveCount(0);
  await dialog.getByRole('button', { name: /Daily.*1234/ }).tap();
  await expect(dialog).toContainText('This records a card payment');
  await save();

  await open();
  await button('refund').tap();
  await button('₹50').tap();
  await button('Food').tap();
  await button('Yesterday').tap();
  await expect(dialog.getByRole('alert')).toContainText('card tracking date');
  await expect(button('Add transaction')).toBeDisabled();
  await button('Today').tap();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: '.local/qa/quick-dark.png' });
  await save();
  expect((await snapshot()).transactions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: 'income',
        amount: 10000,
        category_id: 'cat_salary',
        account_id: bank.id,
      }),
      expect.objectContaining({
        type: 'transfer',
        amount: 5000,
        account_id: bank.id,
        to_account_id: card.id,
        category_id: null,
      }),
      expect.objectContaining({
        type: 'refund',
        amount: 5000,
        account_id: card.id,
        category_id: 'cat_food',
        date: today,
      }),
    ]),
  );
});

test('flexible cash logs purchases and lost cash without creating a balance on mobile', async ({
  page,
}) => {
  const { dialog, button, open, snapshot, save } = await workspace(page);
  await page.goto('/transactions');
  await open();
  await button('₹50').tap();
  await button('Cash').tap();
  await button('Food').tap();
  await expect(dialog).toContainText('No wallet balance');
  await button('Close dialog').tap();
  expect((await snapshot()).accounts).toHaveLength(0);
  await open();
  await button('₹50').tap();
  await button('Cash').tap();
  await button('Food').tap();
  await save();
  await open();
  await button('₹100').tap();
  await button('Lost cash').tap();
  await expect(dialog).toContainText('separately from spending');
  await button('Record loss').tap();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'View transaction: Lost cash' })).toBeVisible();
  await expect(page.getByText('Future date · excluded')).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit Lost cash' }).tap();
  await dialog.getByLabel('Amount', { exact: true }).fill('20');
  await button('Save changes').tap();
  await expect(dialog).toBeHidden();
  const data = await snapshot();
  expect(data.accounts).toHaveLength(1);
  expect(data.cash_losses).toMatchObject([{ amount: 2000 }]);
  await page.goto('/accounts');
  const wallet = page.locator('.account-card');
  await expect(wallet).toContainText('Flexible cash');
  await expect(wallet).toContainText('Spent₹50.00');
  await expect(wallet).toContainText('Lost₹20.00');
  await expect(wallet).not.toContainText('Opening balance');
  await wallet.getByRole('link', { name: 'Cash', exact: true }).tap();
  await expect(page.locator('.cash-summary')).toContainText('₹50.00');
  await expect(page.getByRole('columnheader', { name: 'Balance after' })).toHaveCount(0);
  await expect(page.getByText('Current balance')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: '.local/qa/flexible-cash-mobile.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Record lost cash' }).tap();
  await dialog.getByLabel('Amount', { exact: true }).fill('10');
  await button('Continue').tap();
  await button('Record loss').tap();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.cash-summary')).toContainText('Lost₹30.00');
  await page.getByRole('button', { name: 'Edit Cash', exact: true }).tap();
  await expect(dialog.getByLabel('Opening balance')).toHaveCount(0);
  await dialog.getByRole('radio', { name: /Track balance/ }).check();
  await dialog.getByLabel('Opening balance').fill('200');
  await button('Save changes').tap();
  await expect(page.locator('.account-detail-balance')).toContainText('₹120.00');
});
test('cash is a one-tap alternative to a sole bank account', async ({ page }) => {
  const { post, open, button, save, snapshot } = await workspace(page);
  await post('/accounts', { name: 'Everyday', type: 'bank', opening_balance: 50000 });
  await page.goto('/transactions');
  await open();
  await button('₹50').tap();
  await button('Use cash').tap();
  await button('Food').tap();
  await save();
  const data = await snapshot();
  expect(data.accounts.find((a) => a.id === data.transactions[0].account_id)).toMatchObject({
    type: 'cash',
    flexible_cash: true,
  });
  await page.goto('/accounts/' + data.transactions[0].account_id);
  await page.getByRole('button', { name: 'Cash income' }).tap();
  await button('₹100').tap();
  await button('Salary').tap();
  await save();
  await expect(page.locator('.cash-figures')).toContainText('Income₹100.00');
  await page.getByRole('button', { name: 'Spent cash' }).tap();
  await button('₹50').tap();
  await button('Food').tap();
  await save();
  await expect(page.locator('.cash-figures')).toContainText('Spent₹100.00');
  expect(
    (await snapshot()).transactions.every((t) => t.account_id === data.transactions[0].account_id),
  ).toBe(true);
});
