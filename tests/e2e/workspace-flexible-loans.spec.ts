import { expect, test } from '@playwright/test';
import type { AuthStatus, Dataset } from '@folio/shared';

test('group two EMI plans, carry forward a financed balance and record a statement split on mobile', async ({
  page,
}) => {
  const post = async (path: string, data: unknown) => {
    const r = await page.request.post('/api/v1' + path, {
      headers: { 'X-Finance-Client': 'web', 'CF-Connecting-IP': '192.0.2.211' },
      data,
    });
    expect(r.ok(), await r.text()).toBe(true);
  };
  const status: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json();
  await post(status.needs_setup ? '/auth/setup' : '/auth/register', {
    name: 'Plans',
    email: 'plans-' + Date.now() + '@example.test',
    password: 'flexible loans test password',
  });
  await post('/accounts', { type: 'bank', name: 'Salary', opening_balance: 5000000 });
  const snapshot = async (): Promise<Dataset> =>
    (await page.request.get('/api/v1/snapshot')).json();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/loans');
  await page.getByRole('button', { name: 'Add loan', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Full form' }).click();
  const field = (label: string) => dialog.getByLabel(label, { exact: true });
  const save = async (name = 'Save changes') => {
    await dialog.getByRole('button', { name, exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  await field('Account name').fill('June withdrawal');
  await field('Lender').fill('Slice');
  await field('Start date').fill('2025-06-23');
  await field('Principal').fill('30000');
  await field('Financed fee (optional)').fill('1062');
  await expect(dialog).toContainText('₹31,062.00');
  await dialog.getByRole('checkbox', { name: 'Already repaying this loan' }).check();
  await field('Balance date').fill('2025-11-27');
  await field('Remaining principal').fill('16205.34');
  await expect(dialog).toContainText('₹14,856.66');
  await field('EMI (optional)').fill('2912.23');
  await field('Tenure (months)').fill('12');
  await field('Next EMI date').fill('2025-12-29');
  await expect(field('Annual interest rate (%)')).toHaveValue('');
  await expect(dialog.getByRole('checkbox', { name: /Use estimated/ })).not.toBeChecked();
  await page.screenshot({ path: '.local/qa/loan-setup-mobile.png', animations: 'disabled' });
  await save();
  const lender = page.getByRole('region', { name: 'Slice loans' });
  await expect(lender).toContainText('₹16,205.34');
  await expect(lender).toContainText('Rate unknown');
  await lender.getByRole('button', { name: 'Add EMI plan' }).click();
  await dialog.getByRole('button', { name: 'Full form' }).click();
  await expect(field('Lender')).toHaveValue('Slice');
  await field('Account name').fill('Laptop');
  await field('Principal').fill('12000');
  await field('Tenure (months)').fill('12');
  await field('Annual interest rate (%)').fill('0');
  await save();
  await expect(lender).toContainText('2 active');
  await expect(lender.locator('.lender-heading')).toContainText('₹28,205.34');
  await expect(lender.locator('.lender-heading')).toContainText('₹3,912.23');
  expect((await snapshot()).transactions).toHaveLength(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({
    path: '.local/qa/lender-mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
  await lender.getByRole('link', { name: 'June withdrawal' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'June withdrawal' })).toBeVisible();
  await expect(page.locator('.loan-breakdown')).toContainText('₹14,856.66');
  await page.getByRole('button', { name: 'Record payment', exact: true }).click();
  await dialog.getByRole('button', { name: 'Full form' }).click();
  await field('Amount').fill('3000');
  await field('Principal remaining after payment').fill('13500');
  await expect(dialog).toContainText('₹294.66');
  await dialog.getByRole('combobox', { name: 'Paid from' }).fill('Salary');
  await dialog.getByRole('option', { name: 'Salary' }).click();
  await page.screenshot({ path: '.local/qa/loan-payment-mobile.png', animations: 'disabled' });
  await save('Record payment');
  await expect(page.locator('.metric-grid')).toContainText('₹13,500.00');
  await expect(page.locator('.metric-grid')).toContainText('₹294.66');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({
    path: '.local/qa/loan-detail-mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Edit loan' }).click();
  await field('Annual interest rate (%)').fill('12');
  await save();
  await expect(page.getByRole('heading', { name: 'Amortization schedule' })).toBeVisible();
  for (const table of ['.loan-history', '.loan-schedule'])
    expect(await page.locator(table).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const data = await snapshot();
  expect(data.loan_payments).toMatchObject([
    { amount: 300000, principal: 270534, interest: 29466, allocation: 'manual' },
  ]);
  expect(data.transactions).toHaveLength(1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Toggle dark mode' }).click();
  await page.getByRole('link', { name: 'All loans' }).click();
  await expect(lender.locator('.lender-heading')).toContainText('₹25,500.00');
  await expect(lender.getByRole('link', { name: 'Laptop' })).toContainText('₹12,000.00');
  await page.screenshot({ path: '.local/qa/lender-desktop.png', animations: 'disabled' });
  await lender.getByRole('button', { name: 'Add EMI plan' }).click();
  await field('Account name').fill('Second withdrawal');
  await field('Lender').fill('slice');
  await field('Principal').fill('31062');
  await dialog.getByRole('checkbox', { name: 'Already repaying this loan' }).check();
  await field('Statement shows').selectOption('paid');
  await field('Principal already paid').fill('14856.66');
  await expect(dialog).toContainText('₹16,205.34');
  await field('EMI (optional)').fill('2912.23');
  await field('Tenure (months)').fill('12');
  await dialog.getByRole('checkbox', { name: /Use estimated/ }).check();
  await save();
  await expect(page.locator('.lender-group')).toHaveCount(1);
  await expect(lender.getByRole('link', { name: 'Second withdrawal' })).toContainText(
    'Est. 22.33%',
  );
  await expect(lender.locator('.lender-heading')).toContainText('₹41,705.34');
  await lender.getByRole('link', { name: 'Laptop' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Laptop' })).toBeVisible();
  await expect(page.getByText('Your first payment is a step worth recording.')).toBeVisible();
});
