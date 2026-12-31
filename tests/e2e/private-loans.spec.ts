import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import type { Account, AuthStatus } from '@folio/shared';

const timezoneId = 'Asia/Kolkata';
const timezoneHeaders = { 'X-Finance-Timezone': timezoneId };
test.use({ timezoneId });
for (const width of [1440, 390]) {
  test(`private loans work without contacts or accounts and keep cash accurate at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const post = async <T>(path: string, data: unknown): Promise<T> => {
      const result = await page.request.post(`/api/v1${path}`, {
        headers: {
          'X-Finance-Client': 'web',
          ...timezoneHeaders,
          'CF-Connecting-IP': width === 1440 ? '192.0.2.171' : '192.0.2.172',
        },
        data,
      });
      expect(result.ok(), await result.text()).toBe(true);
      return result.json();
    };
    const status: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json();
    await post(status.needs_setup ? '/auth/setup' : '/auth/register', {
      name: 'Morgan Ellis',
      email: `private-${width}-${Date.now()}@example.test`,
      password: 'a private independent loan test password',
    });
    await page.goto('/connections');
    await page.getByLabel('Friend’s email address').fill(`not-a-member-${width}@example.test`);
    await page.getByRole('button', { name: 'Find person', exact: true }).click();
    await expect(page.getByText('No matching member', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Record a private loan', exact: true }).click();
    const dialog = page.getByRole('dialog');
    if (width === 390) await dialog.getByRole('button', { name: 'Full form' }).click();
    await expect(
      dialog.getByRole('button', { name: 'Private record', exact: false }),
    ).toHaveAttribute('aria-pressed', 'true');
    await dialog.getByLabel('Loan direction').selectOption('borrow');
    await dialog
      .getByLabel('Person or business name', { exact: true })
      .fill('Hometown cooperative');
    await dialog.getByLabel('Person or business', { exact: true }).selectOption('business');
    await dialog.getByLabel('How should this affect your account?').selectOption('opening');
    await dialog.getByLabel('Outstanding at start', { exact: true }).fill('500');
    await expect(dialog.getByLabel('Received into', { exact: true })).toHaveCount(0);
    await expect(dialog.getByLabel('Contact (optional)')).toHaveValue('');
    await mkdir('.local/qa', { recursive: true });
    await dialog.screenshot({
      path: `.local/qa/private-loan-opening-${width}.png`,
      animations: 'disabled',
    });
    await dialog.getByRole('button', { name: 'Save loan', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    const card = page
      .getByRole('link')
      .filter({ has: page.getByRole('heading', { name: 'Hometown cooperative', exact: true }) });
    await expect(card).toContainText('Private record');
    await expect(card).toContainText('500.00');
    const emptySnapshot = await (await page.request.get('/api/v1/snapshot')).json();
    expect(emptySnapshot.transactions).toHaveLength(0);
    expect(emptySnapshot.accounts).toHaveLength(0);
    await post<Account>('/accounts', {
      name: 'Everyday bank',
      type: 'bank',
      opening_balance: 1000000,
    });
    await card.click();
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Borrowed from Hometown cooperative' }),
    ).toBeVisible();
    await expect(
      page.getByText('No cash movement (opening balance)', { exact: true }),
    ).toBeVisible();
    for (const amount of ['300', '200']) {
      await page.getByRole('button', { name: 'Record repayment', exact: true }).click();
      if (width === 390) await dialog.getByRole('button', { name: 'Full form' }).click();
      await dialog.getByLabel('Amount', { exact: true }).fill(amount);
      await expect(
        dialog.getByRole('button', { name: 'Save repayment', exact: true }),
      ).toBeEnabled();
      await dialog.getByRole('button', { name: 'Save repayment', exact: true }).click();
      await expect(dialog).not.toBeVisible();
    }
    await expect(page.getByText('Settled', { exact: true })).toBeVisible();
    let snapshot = await (await page.request.get('/api/v1/snapshot')).json();
    expect(snapshot.transactions).toHaveLength(2);
    expect(
      snapshot.transactions.every((t: { loan_mode: string }) => t.loan_mode === 'private'),
    ).toBe(true);
    await page.screenshot({
      path: `.local/qa/private-loan-settled-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: 'Correct latest repayment', exact: true }).click();
      await dialog.getByLabel('Reason for correction').fill('Duplicate entry');
      await dialog.getByRole('button', { name: 'Apply correction', exact: true }).click();
      await expect(dialog).not.toBeVisible();
    }
    await page.getByRole('button', { name: 'Correct opening balance', exact: true }).click();
    await dialog.getByLabel('Reason for correction').fill('Debt entered twice');
    await dialog.getByRole('button', { name: 'Apply correction', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await page.goto('/personal-loans?new=private');
    if (width === 390) await dialog.getByRole('button', { name: 'Full form' }).click();
    await dialog
      .getByLabel('Person or business name', { exact: true })
      .fill('A relative without Folio');
    await dialog.getByLabel('Amount', { exact: true }).fill('250');
    await dialog.getByRole('combobox', { name: 'Paid from', exact: true }).fill('Everyday bank');
    await dialog
      .getByRole('listbox', { name: 'Paid from', exact: true })
      .getByRole('option', { name: 'Everyday bank', exact: true })
      .click();
    await dialog.getByRole('button', { name: 'Save loan', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await page.getByLabel('Show loans').selectOption('private');
    const relative = page.getByRole('link').filter({
      has: page.getByRole('heading', { name: 'A relative without Folio', exact: true }),
    });
    await relative.click();
    await page.goto('/transactions');
    const row = page.getByRole('row').filter({ hasText: 'A relative without Folio' });
    await expect(row.getByRole('button', { name: /Edit|Delete/ })).toHaveCount(0);
    await row.getByRole('button', { name: /View details/ }).click();
    await dialog.getByRole('link', { name: 'View personal loan', exact: true }).click();
    await expect(page).toHaveURL(/\/personal-loans\/private\//);
    await expect(
      page.getByRole('heading', { name: 'Lent to A relative without Folio' }),
    ).toBeVisible();
    snapshot = await (await page.request.get('/api/v1/snapshot')).json();
    expect(snapshot.private_loans).toHaveLength(2);
    const activity = await (
      await page.request.get('/api/v1/social/activity', { headers: timezoneHeaders })
    ).json();
    const overviewResponse = await page.request.get(
      `/api/v1/overview?month=${activity.today.slice(0, 7)}&today=${activity.today}`,
      { headers: timezoneHeaders },
    );
    expect(overviewResponse.ok(), await overviewResponse.text()).toBe(true);
    const overview = await overviewResponse.json();
    expect(overview.accounts[0].balance).toBe(975000);
    expect(overview.personal_lent).toBe(25000);
    expect(overview.net_worth).toBe(1000000);
    expect(overview.income + overview.expense).toBe(0);
    await page.getByRole('button', { name: 'Toggle dark mode' }).click();
    await page.screenshot({
      path: `.local/qa/private-loan-dark-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.goto('/personal-loans?new=private');
    if (width === 390) await dialog.getByRole('button', { name: 'Full form' }).click();
    await dialog.getByRole('link', { name: 'use Bank & lender loans', exact: true }).click();
    await expect(page).toHaveURL(/\/loans\?new=1/);
    await expect(dialog.getByRole('heading', { name: 'A new loan', exact: true })).toBeVisible();
    if (width === 390) await dialog.getByRole('button', { name: 'Full form' }).click();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Bank & lender loans', exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
}
