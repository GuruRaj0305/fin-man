import { expect, test, type Page } from '@playwright/test';
import type { AuthStatus, Connection, Dataset, PersonalLoan } from '@folio/shared';

test.use({
  isMobile: true,
  hasTouch: true,
  viewport: { width: 390, height: 844 },
  timezoneId: 'Asia/Kolkata',
});

async function post<T>(p: Page, path: string, data: unknown = {}) {
  const response = await p.request.post('/api/v1' + path, {
    headers: {
      'X-Finance-Client': 'web',
      'X-Finance-Timezone': 'Asia/Kolkata',
      'CF-Connecting-IP': '192.0.2.218',
    },
    data,
  });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json() as Promise<T>;
}
const status = async (p: Page): Promise<AuthStatus> =>
  (await p.request.get('/api/v1/auth/status')).json();
async function register(p: Page, name: string) {
  await post(p, (await status(p)).needs_setup ? '/auth/setup' : '/auth/register', {
    name,
    email: name + '-' + Date.now() + '@example.test',
    password: 'a private installment test password',
  });
  await post(p, '/accounts', { type: 'bank', name: name + ' account', opening_balance: 200000 });
  return (await status(p)).user!.id;
}
async function submit(p: Page, name: string) {
  const dialog = p.getByRole('dialog');
  await dialog.getByRole('button', { name, exact: true }).click();
  await expect(dialog).toBeHidden();
}
async function choose(p: Page, name: string, account: string) {
  const dialog = p.getByRole('dialog');
  await dialog.getByRole('combobox', { name, exact: true }).fill(account);
  await dialog.getByRole('option', { name: account, exact: true }).click();
}
async function createPlan(page: Page, forward: boolean) {
  await register(page, 'Asha');
  await page.goto('/loans');
  await page.getByRole('button', { name: 'Add loan', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const field = (name: string) => dialog.getByLabel(name, { exact: true });
  await dialog.getByRole('button', { name: 'Someone else' }).tap();
  await field('Account name').fill('Personal plan');
  await field('Lender').fill('Private lender');
  await field('Start date').fill('2026-01-10');
  await dialog.getByRole('button', { name: 'Continue' }).tap();
  await field('Principal').fill('1000');
  await dialog.getByRole('button', { name: 'Continue' }).tap();
  await field('Who is this for?').fill('Ravi');
  if (forward) {
    await field('Record the deposit and transfer').check();
    await field('Date sent').fill('2026-01-11');
  }
  await dialog.getByRole('button', { name: 'Continue' }).tap();
  await field('Annual interest rate (%)').fill('12');
  await field('EMI (optional)').fill('510');
  await dialog.getByRole('button', { name: 'Continue' }).tap();
  await submit(page, 'Add loan');
  const panel = page.getByRole('region', { name: 'Collections' });
  await expect(panel).toContainText('Collect ₹510.00');
  return panel;
}

test('collect a partial instalment, pay the lender and recover the difference on mobile', async ({
  page,
}) => {
  const panel = await createPlan(page, true);
  const dialog = page.getByRole('dialog');
  await panel.getByText('Record collection').click();
  await dialog.getByLabel('Amount', { exact: true }).fill('210');
  await dialog.getByRole('button', { name: 'Continue' }).tap();
  await submit(page, 'Record collection');
  await expect(panel).toContainText('Collect ₹300.00');
  await page.getByRole('button', { name: 'Record lender payment', exact: true }).click();
  await dialog.getByRole('button', { name: 'Continue' }).tap();
  const tap = (name: string) => dialog.getByRole('button', { name, exact: true }).tap();
  await tap('I know the principal paid');
  await tap('₹500');
  await tap('Edit Payment split');
  await tap('I know the interest paid');
  await expect(dialog.getByLabel('Interest paid', { exact: true })).toHaveValue('');
  await tap('1');
  await tap('0');
  await tap('Continue');
  await expect(dialog.getByText('Remaining principal', { exact: true })).toBeVisible();
  await tap('Edit Payment split');
  await dialog.getByRole('button', { name: 'Calculate from annual rate' }).tap();
  await expect(dialog.getByText('Asha account', { exact: true })).toBeVisible();
  await submit(page, 'Record payment');
  await expect(panel).toContainText('You covered₹300.00');
  await panel.getByText('Collection history', { exact: false }).click();
  await expect(panel).toContainText('Asha account');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await panel.screenshot({ path: '.local/qa/collections-mobile.png', animations: 'disabled' });
  await panel.getByText('Record collection').click();
  await dialog.getByRole('button', { name: 'Full form' }).click();
  await dialog.getByRole('button', { name: /With next EMI/ }).click();
  await expect(dialog.getByLabel('Amount', { exact: true })).toHaveValue('805.00');
  await dialog.getByRole('button', { name: /Shortfall/ }).click();
  await submit(page, 'Record collection');
  await expect(panel).toContainText('Net collected₹510.00');
  const snapshot: Dataset = await (await page.request.get('/api/v1/snapshot')).json();
  expect(snapshot.transactions.map((t) => t.type).sort()).toEqual([
    'emi_collection',
    'emi_collection',
    'emi_forwarded',
    'emi_payment',
    'emi_proceeds',
  ]);
  await page.goto('/personal-loans');
  await expect(page.getByRole('link', { name: /Private EMI plan/ })).toContainText('₹500.00');
  await expect(page.getByText('Keep every loan in view')).toHaveCount(0);
});

test('friends confirm a shared EMI collection without sharing bank details', async ({
  page,
  browser,
  baseURL,
}) => {
  const panel = await createPlan(page, false);
  const friend = await browser.newPage({
    baseURL,
    viewport: { width: 390, height: 844 },
    timezoneId: 'Asia/Kolkata',
  });
  try {
    const user_id = await register(friend, 'Ravi');
    const link = await post<Connection>(page, '/connections', { user_id });
    await post(friend, '/connections/' + link.id + '/accept');
    await panel.getByText('Share with a connection').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /Ravi/ }).tap();
    await dialog.getByRole('button', { name: 'Continue' }).tap();
    const send = page.waitForResponse(
      (r) => r.url().endsWith('/share') && r.request().method() === 'POST',
    );
    await submit(page, 'Send loan request');
    const loan: PersonalLoan = await (await send).json();
    expect(loan.amount).toEqual(101500);
    await friend.goto('/personal-loans/' + loan.id);
    await friend.getByRole('button', { name: 'Accept loan', exact: true }).click();
    await expect(friend.locator('body')).not.toContainText('Private lender');
    await friend
      .getByRole('dialog')
      .getByRole('checkbox', { name: /Record/ })
      .check();
    await choose(friend, 'Received into', 'Ravi account');
    await submit(friend, 'Accept loan');
    await page.reload();
    await panel.getByText('Request collection').click();
    await dialog.getByRole('button', { name: 'Continue' }).tap();
    await submit(page, 'Send repayment request');
    await expect(panel).toContainText('Net collected₹0.00');
    await friend.reload();
    await friend.getByRole('button', { name: 'Confirm repayment', exact: true }).click();
    await choose(friend, 'Paid from', 'Ravi account');
    await submit(friend, 'Confirm repayment');
    await page.reload();
    await expect(panel).toContainText('Net collected₹510.00');
    await expect(panel).toContainText('Next EMI covered');
    await expect(panel).toContainText('Agreement balance₹505.00');
    await panel.screenshot({
      path: '.local/qa/shared-collections-mobile.png',
      animations: 'disabled',
    });
  } finally {
    await friend.close();
  }
});
