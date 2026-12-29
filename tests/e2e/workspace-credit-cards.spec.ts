import { test, expect } from '@playwright/test';
import type { AuthStatus, Dataset } from '@folio/shared';

test('mobile card setup, purchase, refund and payment refresh balances and reports', async ({
  page,
}) => {
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post('/api/v1' + path, {
      headers: { 'X-Finance-Client': 'web', 'CF-Connecting-IP': '192.0.2.195' },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  const status: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json();
  await post(status.needs_setup ? '/auth/setup' : '/auth/register', {
    name: 'Cards workspace',
    email: 'cards-' + Date.now() + '@example.test',
    password: 'local cards test password',
  });
  await post('/accounts', { name: 'Salary bank', type: 'bank', opening_balance: 100000 });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/transactions');
  const mobile = page.getByRole('navigation', { name: 'Mobile navigation' });
  const home = page.getByRole('banner').getByRole('link', { name: 'Folio overview' });
  const cards = mobile.getByRole('link', { name: 'Credit cards', exact: true });
  await expect(mobile.getByRole('link').first()).toHaveAccessibleName('Credit cards');
  await expect(mobile.getByRole('link', { name: 'Overview' })).toHaveCount(0);
  await expect(page.getByRole('banner')).not.toContainText('Transactions', { useInnerText: true });
  await page.getByRole('button', { name: 'Toggle dark mode' }).click();
  await page.screenshot({ path: '.local/qa/mobile-navigation.png', animations: 'disabled' });
  await home.click();
  await expect(page.locator('.net-worth-number')).toBeVisible();
  await cards.click();
  await expect(cards).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Add credit card' }).click();
  const dialog = page.getByRole('dialog');
  const save = async (name: string) => {
    await dialog.getByRole('button', { name, exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  await dialog.getByLabel('Card nickname').fill('My daily card');
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByLabel('Credit limit').fill('1000');
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByLabel('Last four digits').fill('0123');
  await dialog
    .getByLabel('Statement day')
    .fill(await page.evaluate(() => String(new Date().getDate())));
  await dialog.getByLabel('Track from').fill('2025-01-01');
  await dialog.getByLabel('Payment due day').fill('15');
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await save('Add credit card');
  await page.getByRole('link', { name: 'My daily card' }).click();
  await expect(page.locator('.credit-digits')).toContainText('0123');
  await expect(cards).toHaveAttribute('aria-current', 'page');
  const balance = page.locator('.credit-balance strong');
  await expect(balance).toHaveText('₹0.00');
  for (const [action, amount, total] of [
    ['Add purchase', '350.50', '₹350.50'],
    ['Record refund', '50', '₹300.50'],
  ]) {
    await page.getByRole('button', { name: action, exact: true }).click();
    await dialog.getByRole('button', { name: 'Full form' }).click();
    await dialog.getByLabel('Amount', { exact: true }).fill(amount);
    await save('Add transaction');
    await expect(balance).toHaveText(total);
  }
  await page.getByRole('button', { name: 'Record payment' }).click();
  await dialog.getByLabel('Amount', { exact: true }).fill('100');
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog.getByText('Salary bank', { exact: true })).toBeVisible();
  await save('Record payment');
  await expect(balance).toHaveText('₹200.50');
  await expect(page.locator('.credit-balance')).toContainText('₹799.50');
  await expect(page.getByText('Card payment', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete My daily card' })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({
    path: '.local/qa/credit-card-mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByLabel('Statement period').selectOption({ index: 2 });
  await expect(page.getByText('Nothing here just yet')).toBeVisible();
  await page.getByLabel('Statement period').selectOption({ index: 1 });
  await expect(page.getByText('Card payment', { exact: true })).toBeVisible();
  await home.click();
  await expect(page.locator('.net-worth-number')).toHaveText('₹699.50');
  await expect(page.getByRole('link', { name: /Credit card debt/ })).toContainText('₹200.50');
  await page.goto('/reports');
  await expect(page.locator('.metric').filter({ hasText: 'Total expenses' })).toContainText(
    '₹300.50',
  );

  const data: Dataset = await (await page.request.get('/api/v1/snapshot')).json();
  const purchase = data.transactions.find((t) => t.type === 'expense')!;
  const category = data.categories.find(
    (c) => c.type === 'expense' && c.id !== purchase.category_id,
  )!;
  const preview = async (account: string) => {
    await page.goto('/settings');
    const csv = `date,type,amount,account,category\n${purchase.date},refund,100,${account},${category.name}`;
    await page
      .getByLabel('Import CSV transactions')
      .setInputFiles({ name: 'refund.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await dialog.getByRole('button', { name: 'Preview & validate' }).click();
  };
  await preview('My daily card');
  await dialog.getByLabel('Type IMPORT to confirm').fill('IMPORT');
  await save('Import transactions');
  await page.goto('/reports');
  await expect(page.locator('.metric').filter({ hasText: 'Total expenses' })).toContainText(
    '₹200.50',
  );
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '100 percent');
  await post('/accounts', { name: 'My daily card', type: 'bank' });
  await preview('My daily card');
  await expect(dialog.getByRole('alert')).toContainText('matches multiple accounts');
});

test('desktop account creation, quick add and ordinary transfers use the same card ledger', async ({
  page,
}) => {
  const status: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json();
  const headers = { 'X-Finance-Client': 'web', 'CF-Connecting-IP': '192.0.2.196' };
  const response = await page.request.post(
    '/api/v1/auth/' + (status.needs_setup ? 'setup' : 'register'),
    {
      headers,
      data: {
        name: 'Card payments',
        email: 'payments-' + Date.now() + '@example.test',
        password: 'local payments test password',
      },
    },
  );
  expect(response.ok()).toBe(true);
  await page.request.post('/api/v1/accounts', {
    headers,
    data: { name: 'Savings', type: 'savings', opening_balance: 100000 },
  });
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Add account', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Account type').selectOption('credit_card');
  await dialog.getByLabel('Card nickname').fill('Travel');
  await dialog.getByLabel('Credit limit').fill('500');
  await dialog.getByLabel('Statement day').fill('29');
  await dialog.getByLabel('Payment due day').fill('12');
  await dialog.getByLabel('Opening debt').fill('100');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  const outstanding = page.locator('.credit-balance strong');
  await expect(outstanding).toHaveText('₹100.00');
  const choose = async (label: string, term: string) => {
    await dialog.getByRole('combobox', { name: label, exact: true }).fill(term);
    await dialog.getByRole('option', { name: new RegExp(term) }).click();
  };
  for (const [type, value] of [
    ['expense', '450'],
    ['transfer', '550'],
  ]) {
    await page.getByRole('button', { name: 'Quick add transaction' }).click();
    await dialog.getByRole('button', { name: type, exact: true }).click();
    if (type === 'transfer') {
      await choose('Account', 'Savings');
      await choose('To account', 'Travel');
    } else await choose('Account', 'Travel');
    await dialog.getByLabel('Amount', { exact: true }).fill(value);
    await dialog.getByRole('button', { name: 'Add transaction' }).click();
    await expect(dialog).toBeHidden();
    if (type === 'expense') {
      await expect(outstanding).toHaveText('₹550.00');
      await expect(page.locator('.credit-balance')).toContainText('Over limit');
    }
  }
  await expect(outstanding).toHaveText('₹0.00');
  await page.getByRole('button', { name: 'Archive Travel' }).click();
  await expect(page.getByRole('button', { name: 'Add purchase' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Restore Travel' }).click();
  await expect(page.getByRole('button', { name: 'Add purchase' })).toBeVisible();
  await page.goto('/cards');
  await expect(page.getByRole('banner')).toContainText('Credit cards', { useInnerText: true });
  await expect(page.getByRole('navigation', { name: 'Mobile navigation' })).toBeHidden();
  await expect(page.getByRole('link', { name: 'Travel' })).toBeVisible();
  await page.screenshot({
    path: '.local/qa/credit-cards-desktop.png',
    fullPage: true,
    animations: 'disabled',
  });
});
