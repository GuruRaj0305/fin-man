import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import type { Account, AuthStatus, PersonalLoan } from '@folio/shared';

test.use({ timezoneId: 'Asia/Kolkata' });
for (const width of [1440, 390]) {
  test(`loan account creation and refresh keep drafts open at ${width}px`, async ({
    page,
    browser,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const lenderContext = await browser.newContext({ baseURL, timezoneId: 'Asia/Kolkata' }),
      lender = await lenderContext.newPage();
    async function post<T>(actor: Page, path: string, data: unknown): Promise<T> {
      const response = await actor.request.post(`/api/v1${path}`, {
        headers: {
          'X-Finance-Client': 'web',
          'X-Finance-Timezone': 'Asia/Kolkata',
          'CF-Connecting-IP': actor === page ? '192.0.2.182' : '192.0.2.181',
        },
        data,
      });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    }
    async function register(actor: Page, name: string) {
      const status: AuthStatus = await (await actor.request.get('/api/v1/auth/status')).json();
      await post(actor, status.needs_setup ? '/auth/setup' : '/auth/register', {
        name,
        email: `${name}-${width}-${Date.now()}@example.test`,
        password: 'a private account picker test password',
      });
      const auth: AuthStatus = await (await actor.request.get('/api/v1/auth/status')).json();
      return auth.user!;
    }
    const dialog = page.getByRole('dialog');
    async function createAccount(name: string, type = 'bank') {
      const opened = page.context().waitForEvent('page');
      const originalUrl = page.url();
      await dialog.getByRole('button', { name: 'Create account', exact: true }).click();
      const tab = await opened;
      await expect(tab).toHaveURL(/\/accounts\?new=1$/);
      await expect(tab.getByRole('dialog', { name: 'A new account', exact: true })).toBeVisible();
      if (await tab.evaluate(() => matchMedia('(max-width: 760px)').matches))
        await tab.getByRole('button', { name: 'Full form' }).click();
      expect(await tab.evaluate(() => window.opener === null)).toBe(true);
      await tab.getByLabel('Account name', { exact: true }).fill(name);
      await tab.getByLabel('Account type', { exact: true }).selectOption(type);
      await tab.getByRole('button', { name: 'Save changes', exact: true }).click();
      await expect(tab.getByRole('dialog')).not.toBeVisible();
      await tab.close();
      await expect(page).toHaveURL(originalUrl);
      await expect(dialog).toBeVisible();
    }
    async function refresh(label: string) {
      const input = dialog.getByRole('combobox', { name: label, exact: true });
      await input.click();
      const query = await input.inputValue();
      const response = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/snapshot') && r.request().method() === 'GET',
      );
      await dialog.getByRole('button', { name: 'Refresh accounts', exact: true }).click();
      expect((await response).status()).toBe(200);
      await expect(input).toBeFocused();
      await expect(input).toHaveValue(query);
      await expect(input).toHaveAttribute('aria-expanded', 'true');
    }
    try {
      await register(lender, 'Sender');
      const recipient = await register(page, 'Recipient');
      const source = await post<Account>(lender, '/accounts', {
        name: 'Sender bank',
        type: 'bank',
        opening_balance: 1000000,
      });
      // An investment account is intentionally ineligible for a shared loan payment.
      await post<Account>(page, '/accounts', { name: 'Investment cash', type: 'investment' });
      const connection = await post<{ id: string }>(lender, '/connections', {
        user_id: recipient.id,
      });
      await post(page, `/connections/${connection.id}/accept`, {});
      const activity = await (await page.request.get('/api/v1/social/activity')).json();
      const loan = await post<PersonalLoan>(lender, '/personal-loans', {
        id: crypto.randomUUID(),
        connection_id: connection.id,
        direction: 'lend',
        amount: 200000,
        account_id: source.id,
        date: activity.today,
      });
      await page.goto(`/personal-loans/${loan.id}`);
      await page.getByRole('button', { name: 'Accept loan', exact: true }).click();
      const accept = dialog.getByRole('button', { name: 'Accept loan', exact: true }),
        input = dialog.getByRole('combobox', { name: 'Received into', exact: true });
      await expect(accept).toBeDisabled();
      await expect(dialog).toContainText('Add an active bank, savings or cash account first.');
      await expect(
        dialog.getByRole('button', { name: 'Refresh accounts', exact: true }),
      ).toHaveCount(0);
      await input.click();
      await expect(
        dialog.getByRole('listbox', { name: 'Received into', exact: true }),
      ).toContainText('No matches');
      await expect(
        dialog.getByRole('button', { name: 'Refresh accounts', exact: true }),
      ).toBeVisible();
      await page.route('**/api/v1/snapshot', (route) =>
        route.fulfill({
          status: 503,
          json: { error: { message: 'Accounts are temporarily unavailable.' } },
        }),
      );
      await dialog.getByRole('button', { name: 'Refresh accounts', exact: true }).click();
      await expect(dialog.getByRole('alert')).toHaveText('Accounts are temporarily unavailable.');
      await expect(input).toBeFocused();
      await expect(accept).toBeDisabled();
      await page.unroute('**/api/v1/snapshot');
      const receivedName = `New receiving bank ${width}`;
      await createAccount(receivedName);
      await input.fill(receivedName);
      await refresh('Received into');
      await expect(dialog.getByRole('alert')).toHaveCount(0);
      await expect(accept).toBeDisabled();
      const receivingOption = dialog
        .getByRole('listbox', { name: 'Received into', exact: true })
        .getByRole('option', { name: receivedName, exact: true });
      await expect(receivingOption).toBeVisible();
      await expect(
        dialog.getByRole('option', { name: 'Investment cash', exact: true }),
      ).toHaveCount(0);
      await receivingOption.click();
      await expect(accept).toBeEnabled();
      const receivingId = await dialog.locator('input[type=hidden][name=account_id]').inputValue();
      await input.click();
      await mkdir('.local/qa', { recursive: true });
      await dialog.screenshot({
        path: `.local/qa/loan-accept-account-picker-${width}.png`,
        animations: 'disabled',
      });
      await accept.click();
      await expect(dialog).not.toBeVisible();
      const accepted: PersonalLoan = await (
        await page.request.get(`/api/v1/personal-loans/${loan.id}`)
      ).json();
      expect(accepted.own_account_id).toBe(receivingId);
      await page.getByRole('button', { name: 'Record repayment', exact: true }).click();
      if (width === 390) await dialog.getByRole('button', { name: 'Full form' }).click();
      await dialog.getByLabel('Amount', { exact: true }).fill('125');
      await dialog.getByLabel('Shared note').fill('Keep this repayment draft');
      const paymentDate = await dialog.getByLabel('Repayment date').inputValue(),
        repayment = dialog.getByRole('button', { name: 'Send repayment request', exact: true });
      const cashName = `New repayment cash ${width}`;
      await createAccount(cashName, 'cash');
      await expect(dialog.getByLabel('Amount', { exact: true })).toHaveValue('125');
      await expect(dialog.getByLabel('Shared note')).toHaveValue('Keep this repayment draft');
      await expect(dialog.getByLabel('Repayment date')).toHaveValue(paymentDate);
      expect(await dialog.locator('input[type=hidden][name=account_id]').inputValue()).toBe(
        receivingId,
      );
      const archived = await page.request.put(`/api/v1/accounts/${receivingId}`, {
        headers: { 'X-Finance-Client': 'web' },
        data: { name: receivedName, type: 'bank', opening_balance: 0, archived: true },
      });
      expect(archived.ok(), await archived.text()).toBe(true);
      await refresh('Paid from');
      await expect(repayment).toBeDisabled();
      await expect(dialog.locator('input[type=hidden][name=account_id]')).toHaveValue('');
      await expect(dialog.getByRole('option', { name: receivedName, exact: true })).toHaveCount(0);
      await expect(dialog.getByLabel('Amount', { exact: true })).toHaveValue('125');
      await expect(dialog.getByLabel('Shared note')).toHaveValue('Keep this repayment draft');
      await expect(dialog.getByLabel('Repayment date')).toHaveValue(paymentDate);
      await dialog.getByRole('combobox', { name: 'Paid from', exact: true }).fill(cashName);
      await dialog
        .getByRole('listbox', { name: 'Paid from', exact: true })
        .getByRole('option', { name: cashName, exact: true })
        .click();
      await expect(repayment).toBeEnabled();
      const cashId = await dialog.locator('input[type=hidden][name=account_id]').inputValue();
      await repayment.click();
      await expect(dialog).not.toBeVisible();
      const updated: PersonalLoan = await (
        await page.request.get(`/api/v1/personal-loans/${loan.id}`)
      ).json();
      expect(updated.repayments.at(-1)).toMatchObject({
        amount: 12500,
        note: 'Keep this repayment draft',
        date: paymentDate,
        own_account_id: cashId,
        status: 'pending',
      });
      expect(updated.outstanding).toBe(200000);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
    } finally {
      await lenderContext.close();
    }
  });
}
