import { expect, test } from '@playwright/test';
import type { AuthStatus } from '@folio/shared';

test('link cards, pay one, add another and restore individual limits', async ({ page }) => {
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post('/api/v1' + path, {
      headers: { 'X-Finance-Client': 'web', 'CF-Connecting-IP': '192.0.2.203' },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  const status: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json();
  await post(status.needs_setup ? '/auth/setup' : '/auth/register', {
    name: 'Shared limits',
    email: 'limits-' + Date.now() + '@example.test',
    password: 'shared cards test password',
  });
  await post('/accounts', { name: 'Salary bank', type: 'bank', opening_balance: 100000 });
  for (const [name, balance] of [
    ['Rewards', -20000],
    ['Travel', -30000],
  ] as const) {
    await post('/accounts', {
      name,
      type: 'credit_card',
      opening_balance: balance,
      card: { credit_limit: 100000, statement_day: 10, due_day: 28, opening_date: '2026-01-01' },
    });
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/cards');
  const dialog = page.getByRole('dialog');
  const submit = async (name: string) => {
    await dialog.getByRole('button', { name, exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  const total = page.locator('.credit-totals .metric').first();
  await expect(total).toContainText('₹2,000.00');
  await page.getByRole('button', { name: 'Create shared limit' }).click();
  await dialog.getByLabel('Limit name').fill('Everyday cards');
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByLabel('Shared credit limit').fill('1000');
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByRole('checkbox', { name: /Rewards/ }).check();
  await dialog.getByRole('checkbox', { name: /Travel/ }).check();
  await page.screenshot({ path: '.local/qa/shared-limits-setup.png', animations: 'disabled' });
  await submit('Create shared limit');
  await expect(total).toContainText('₹1,000.00');
  await expect(total.locator('strong')).toHaveText('₹500.00');
  const group = page.locator('.shared-line');
  await expect(group).toContainText('₹500.00 of ₹1,000.00');
  const balances = page.locator('.credit-list .credit-balance');
  await expect(balances.locator('b')).toHaveText(['₹500.00', '₹500.00']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({
    path: '.local/qa/shared-limits-mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
  await group.getByRole('link', { name: 'Rewards' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Rewards', exact: true })).toBeVisible();
  const cardBalance = page.locator('.credit-detail .credit-balance');
  await expect(cardBalance.locator('strong')).toHaveText('₹200.00');
  await page.getByRole('button', { name: 'Record payment' }).click();
  await dialog.getByRole('button', { name: 'Full form' }).click();
  await dialog.getByRole('combobox', { name: 'Paid from' }).fill('Salary');
  await dialog.getByRole('option', { name: 'Salary bank' }).click();
  await dialog.getByLabel('Amount', { exact: true }).fill('100');
  await submit('Record payment');
  await expect(cardBalance.locator('strong')).toHaveText('₹100.00');
  await expect(cardBalance.locator('b')).toHaveText('₹600.00');
  await page.getByRole('link', { name: 'Everyday cards' }).click();
  await expect(balances.locator('b')).toHaveText(['₹600.00', '₹600.00']);
  await expect(balances.filter({ hasText: '₹300.00' })).toHaveCount(1);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await expect(page.locator('.net-worth-number')).toHaveText('₹500.00');
  const debt = page.getByRole('link', { name: /Credit card debt/ });
  await expect(debt).toContainText('₹400.00');
  await page.getByRole('button', { name: 'Toggle dark mode' }).click();
  await debt.click();
  await page.getByRole('button', { name: 'Add credit card' }).click();
  await dialog.getByLabel('Card nickname').fill('Groceries');
  await dialog.getByLabel('Limit type').selectOption({ label: 'Shared · Everyday cards' });
  await dialog.getByLabel('Statement day').fill('12');
  await dialog.getByLabel('Payment due day').fill('30');
  await submit('Save changes');
  await expect(group.getByRole('link')).toHaveCount(3);
  await expect(total.locator('strong')).toHaveText('₹600.00');
  await page.screenshot({
    path: '.local/qa/shared-limits-desktop.png',
    fullPage: true,
    animations: 'disabled',
  });
  const edit = group.getByRole('button', { name: 'Edit shared limit Everyday cards' });
  await edit.click();
  await dialog.getByLabel('Shared credit limit').fill('1500');
  await dialog.getByRole('checkbox', { name: /Groceries/ }).uncheck();
  await submit('Save changes');
  await expect(group.getByRole('link')).toHaveCount(2);
  await expect(total.locator('strong')).toHaveText('₹2,100.00');
  await edit.click();
  await dialog.getByRole('button', { name: 'Remove shared limit' }).click();
  await expect(dialog).toContainText('Remove Everyday cards?');
  await submit('Remove shared limit');
  await expect(group).toHaveCount(0);
  await expect(total.locator('strong')).toHaveText('₹2,600.00');
  await page.getByRole('link', { name: 'Rewards' }).click();
  await expect(page.getByText('Card payment', { exact: true })).toBeVisible();
});
