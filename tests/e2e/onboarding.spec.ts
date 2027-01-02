import { expect, test, type Page } from '@playwright/test';
import { newWorkspace, verifyNumber } from './auth';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const guide = (page: Page) => page.getByRole('region', { name: 'Getting started' });
const screenshot = (page: Page, name: string) =>
  page.screenshot({
    path: '.local/qa/onboarding-' + name + '.png',
    animations: 'disabled',
    fullPage: true,
  });

test('new profile, interests, first balance and first transaction lead to a personalized dashboard', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/');
  await verifyNumber(page, '8200103011');
  await page.getByLabel('Your name', { exact: true }).fill('Meera');
  await button(page, 'Create my workspace').click();
  await expect(page.getByRole('heading', { name: 'What would you like to manage?' })).toBeVisible();
  await expect(button(page, 'Continue')).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Daily income and expenses' }).check();
  await page.getByRole('checkbox', { name: 'Savings goals and budgets' }).check();
  await screenshot(page, 'interests');
  await button(page, 'Continue').click();
  await expect(button(page, 'Savings account')).toBeVisible();
  await page.reload();
  await expect(button(page, 'Bank account')).toBeVisible();
  await button(page, 'Back').click();
  await expect(page.getByRole('checkbox', { name: 'Savings goals and budgets' })).toBeChecked();
  await button(page, 'Continue').click();
  await expect(button(page, 'Savings account')).toBeVisible();
  await screenshot(page, 'accounts');
  await button(page, 'Bank account').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Account name').fill('Salary bank');
  await dialog.getByLabel('Opening balance').fill('5000');
  await dialog.getByRole('button', { name: 'Add account', exact: true }).click();
  await expect(guide(page)).toContainText('2 of 5 · 40%');
  await expect(guide(page)).not.toContainText('credit card');
  await expect(page.locator('.net-worth-number')).toHaveText('₹5,000.00');
  await expect(page.locator('.chart')).toHaveCount(0);
  await screenshot(page, 'checklist');
  await guide(page).getByRole('button', { name: 'Add transaction' }).click();
  await dialog.getByLabel('Amount', { exact: true }).fill('100');
  await dialog.getByRole('button', { name: 'Add transaction', exact: true }).click();
  await expect(guide(page)).toContainText('3 of 5 · 60%');
  await expect(page.locator('.net-worth-number')).toHaveText('₹4,900.00');
  await expect(page.getByRole('img', { name: /Monthly income and expenses/ })).toBeVisible();
  await guide(page).getByRole('button', { name: 'Create a monthly budget' }).click();
  await expect(dialog.getByLabel('Monthly limit')).toBeVisible();
  await page.keyboard.press('Escape');
  await button(page, 'Dismiss').click();
  await expect(guide(page)).toBeHidden();
  const other = await browser.newContext({ baseURL: 'http://localhost:5174' });
  try {
    const second = await other.newPage();
    await second.goto('/');
    await verifyNumber(second, '8200103011');
    await expect(second.locator('.net-worth-number')).toHaveText('₹4,900.00');
    await expect(guide(second)).toBeHidden();
    await second.goto('/settings');
    await button(second, 'Show checklist').click();
    await second.getByRole('link', { name: 'View dashboard' }).click();
    await expect(guide(second)).toContainText('3 of 5 · 60%');
    await guide(second).getByRole('link', { name: 'Edit interests' }).click();
    await second.getByRole('checkbox', { name: 'Savings goals and budgets' }).uncheck();
    await button(second, 'Save interests').click();
    await expect(second.locator('.net-worth-number')).toHaveText('₹4,900.00');
    await expect(guide(second)).toBeHidden();
    await second.reload();
    await expect(second.locator('.net-worth-number')).toBeVisible();
    await expect(guide(second)).toBeHidden();
  } finally {
    await other.close();
  }
});

test('setup handles save failures, cancel and skip without creating any records', async ({
  page,
}) => {
  await newWorkspace(page, 'Asha', true);
  await page.goto('/');
  await page.getByRole('checkbox', { name: 'Credit cards' }).check();
  await page.route('**/profile/onboarding', (route) =>
    route.fulfill({ status: 503, json: { error: { message: 'Try saving again' } } }),
  );
  await button(page, 'Continue').click();
  await expect(page.getByRole('alert')).toHaveText('Try saving again');
  await expect(page.getByRole('checkbox', { name: 'Credit cards' })).toBeChecked();
  await page.unroute('**/profile/onboarding');
  await button(page, 'Continue').click();
  await button(page, 'Credit card').click();
  await expect(page.getByLabel('Card nickname')).toBeVisible();
  await page.keyboard.press('Escape');
  await button(page, 'Skip for now').click();
  await expect(guide(page)).toContainText('Add your first credit card');
  await expect(page.locator('.chart,.net-worth-number,.worth-breakdown')).toHaveCount(0);
  await screenshot(page, 'empty');
  await button(page, 'Record income').click();
  await expect(
    page.getByRole('dialog').getByRole('button', { name: 'income', exact: true }),
  ).toHaveClass(/active/);
  await page.keyboard.press('Escape');
  await button(page, 'Add an investment').click();
  await expect(page.getByLabel('Holding name')).toBeVisible();
  await page.keyboard.press('Escape');
  await button(page, 'Add a loan or EMI').click();
  await expect(page.getByRole('dialog', { name: 'A new loan' })).toBeVisible();
  await page.keyboard.press('Escape');
  const snapshot = await (await page.request.get('/api/v1/snapshot')).json();
  expect(snapshot).toMatchObject({ accounts: [], transactions: [], holdings: [] });
  await guide(page).getByRole('link', { name: 'Take a quick tour' }).click();
  await expect(page.getByRole('dialog')).toContainText('Find your way around');
  await page.screenshot({ path: '.local/qa/onboarding-tour-desktop.png' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('existing empty workspaces can opt in, cancel edits and complete a planning checklist', async ({
  page,
}) => {
  await newWorkspace(page, 'Noor');
  // Workspaces created before the migration have no onboarding preferences.
  await page.route(
    '**/auth/status',
    async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      delete body.user.onboarding;
      await route.fulfill({ response, json: body });
    },
    { times: 1 },
  );
  await page.goto('/');
  await expect(button(page, 'Start setup')).toBeVisible();
  await screenshot(page, 'existing');
  await button(page, 'Start setup').click();
  await page.getByRole('checkbox', { name: 'Savings goals and budgets' }).check();
  await button(page, 'Continue').click();
  await button(page, 'Savings account').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Account name').fill('My savings');
  await dialog.getByLabel('Opening balance').fill('1200');
  await dialog.getByRole('button', { name: 'Add account', exact: true }).click();
  await expect(guide(page)).toContainText('1 of 3');
  await guide(page).getByRole('link', { name: 'Edit interests' }).click();
  await page.getByRole('checkbox', { name: 'Credit cards' }).check();
  await button(page, 'Cancel').click();
  await expect(guide(page)).not.toContainText('credit card');
  await guide(page).getByRole('button', { name: 'Add budget' }).click();
  await dialog.getByLabel('Expense category').selectOption({ label: 'Food' });
  await dialog.getByLabel('Monthly limit').fill('750');
  await dialog.getByRole('button', { name: 'Add budget' }).click();
  await expect(guide(page)).toContainText('2 of 3');
  await guide(page).getByRole('button', { name: 'Add goal' }).click();
  await dialog.getByLabel('Goal name').fill('Travel');
  await dialog.getByLabel('Target amount').fill('5000');
  await dialog.getByLabel('Target date').fill('2030-12-31');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(guide(page)).toBeHidden();
  await expect(page.locator('.net-worth-number')).toHaveText('₹1,200.00');
  await expect(page.getByRole('region', { name: 'Setup complete' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.net-worth-number')).toHaveText('₹1,200.00');
  await expect(page.getByRole('region', { name: 'Setup complete' })).toBeHidden();
  await expect(guide(page)).toBeHidden();
});

test('starting with a credit card shows the opening debt and completes the card checklist', async ({
  page,
}) => {
  await newWorkspace(page, 'Dana', true);
  await page.goto('/');
  await page.getByRole('checkbox', { name: 'Credit cards' }).check();
  await button(page, 'Continue').click();
  await button(page, 'Credit card').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Card nickname').fill('Everyday');
  await dialog.getByLabel('Credit limit').fill('10000');
  await dialog.getByLabel('Statement day').fill('5');
  await dialog.getByLabel('Payment due day').fill('25');
  await dialog.getByLabel('Opening debt').fill('250');
  await dialog.getByRole('button', { name: 'Add credit card', exact: true }).click();
  await expect(page.locator('.net-worth-number')).toHaveText('-₹250.00');
  await expect(guide(page)).toBeHidden();
  const complete = page.getByRole('region', { name: 'Setup complete' });
  await expect(complete).toBeVisible();
  await complete.getByRole('link', { name: 'Take a quick tour' }).click();
  await button(page, 'Skip tour').click();
  await expect(complete).toBeHidden();
  await page.reload();
  await expect(page.locator('.net-worth-number')).toHaveText('-₹250.00');
  await expect(guide(page)).toBeHidden();
});

test('losing connectivity during setup allows read-only access and resumes without saving', async ({
  page,
  context,
}) => {
  await newWorkspace(page, 'Ira', true);
  await page.goto('/');
  const cards = page.getByRole('checkbox', { name: 'Credit cards' });
  await cards.check();
  await context.setOffline(true);
  await button(page, 'Continue without saving').click();
  await expect(guide(page)).toBeVisible();
  await expect(button(page, 'Record income')).toBeDisabled();
  await context.setOffline(false);
  await page.reload();
  await expect(cards).toBeVisible();
  await expect(cards).not.toBeChecked();
});

test.describe('small screens', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
  });
  test('cash setup, a skippable tour and replay from Settings work on a phone', async ({
    page,
  }) => {
    await newWorkspace(page, 'Sam', true);
    await page.goto('/');
    await page.getByRole('checkbox', { name: 'Bank accounts and cash' }).check();
    await page.getByRole('checkbox', { name: 'Daily income and expenses' }).check();
    await screenshot(page, 'phone-interests');
    await button(page, 'Continue').tap();
    await expect(button(page, 'Cash wallet')).toBeVisible();
    await screenshot(page, 'phone-accounts');
    await button(page, 'Cash wallet').tap();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Account name').fill('My wallet');
    await dialog.getByRole('button', { name: 'Continue' }).tap();
    await dialog.getByRole('radio', { name: /Flexible/ }).tap();
    await dialog.getByRole('button', { name: 'Add account', exact: true }).tap();
    await expect(guide(page)).toContainText('2 of 3');
    await expect(page.getByText(/Flexible cash has no running balance/)).toBeVisible();
    await screenshot(page, 'phone-guide');
    await guide(page).getByRole('link', { name: 'Take a quick tour' }).tap();
    await expect(dialog).toContainText('bottom bar');
    await button(page, 'Skip tour').tap();
    await expect(dialog).toBeHidden();
    await page.goto('/settings');
    await page.getByRole('link', { name: 'Take a quick tour' }).tap();
    await expect(dialog).toContainText('Find your way around');
    await button(page, 'Next').tap();
    await expect(dialog).toContainText('plus button');
    await button(page, 'Back').tap();
    for (const [i, title] of [
      'Find your way around',
      'Quick add',
      'Choose a month',
      'Find a transaction',
      'Profile and Settings',
    ].entries()) {
      await expect(dialog.getByRole('heading')).toHaveText(title);
      await expect(dialog.locator('.tour-card')).toBeInViewport({ ratio: 1 });
      await expect(dialog.locator('.tour-highlight')).toBeInViewport();
      await page.screenshot({ path: '.local/qa/onboarding-tour-' + i + '.png' });
      await button(page, i === 4 ? 'Done' : 'Next').tap();
    }
    await expect(dialog).toBeHidden();
    await expect(guide(page)).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });

  test('long names and narrow screens keep the guide within the viewport', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await newWorkspace(page, 'A'.repeat(120), true);
    await page.goto('/');
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    await expect(button(page, 'Skip for now')).toBeVisible();
    expect(await fits()).toBe(true);
    await button(page, 'Skip for now').tap();
    await expect(guide(page)).toBeVisible();
    expect(await fits()).toBe(true);
    await screenshot(page, 'small');
    await page.reload();
    await expect(guide(page)).toBeVisible();
    await guide(page).getByRole('link', { name: 'Take a quick tour' }).tap();
    await button(page, 'Next').tap();
    await button(page, 'Next').tap();
    await expect(page.getByRole('dialog')).toContainText('Choose a month');
    for (const viewport of [
      { width: 320, height: 568 },
      { width: 568, height: 320 },
    ]) {
      await page.setViewportSize(viewport);
      await expect(page.locator('.tour-highlight')).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() =>
          page.evaluate(() => {
            const target = document.querySelector('.tour-highlight')!.getBoundingClientRect();
            const card = document.querySelector('.tour-card')!.getBoundingClientRect();
            return card.bottom <= target.top || card.top >= target.bottom;
          }),
        )
        .toBe(true);
    }
    await button(page, 'Next').tap();
    await button(page, 'Skip tour').tap();
    await expect(page.getByRole('dialog')).toBeHidden();
  });
});
