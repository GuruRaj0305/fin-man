import { expect, test, type Page, type Locator } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import {
  PERSON_SEARCH_EMAIL_ERROR,
  type Account,
  type AuthStatus,
  type PersonalLoan,
} from '@folio/shared';

async function chooseAccount(dialog: Locator, label: string, name: string) {
  await dialog.getByRole('combobox', { name: label, exact: true }).fill(name);
  await dialog
    .getByRole('listbox', { name: label, exact: true })
    .getByRole('option', { name, exact: true })
    .click();
}
test.use({ timezoneId: 'Asia/Kolkata' });
for (const width of [1440, 390]) {
  test(`friends approve connections, choose private accounts, and confirm repayments at ${width}px`, async ({
    page,
    browser,
    baseURL,
  }) => {
    test.setTimeout(150000);
    await page.setViewportSize({ width, height: 1000 });
    const friendContext = await browser.newContext({
      baseURL,
      viewport: { width, height: 1000 },
      timezoneId: 'Asia/Kolkata',
    });
    const friend = await friendContext.newPage();
    const post = async <T>(p: Page, path: string, data: unknown): Promise<T> => {
      const response = await p.request.post(`/api/v1${path}`, {
        headers: {
          'X-Finance-Client': 'web',
          'X-Finance-Timezone': 'Asia/Kolkata',
          'CF-Connecting-IP': p === page ? '192.0.2.151' : '192.0.2.152',
        },
        data,
      });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const register = async (p: Page, name: string) => {
      const status: AuthStatus = await (await p.request.get('/api/v1/auth/status')).json(),
        email = `${name.toLowerCase()}-${width}-${Date.now()}@example.test`;
      await post(p, status.needs_setup ? '/auth/setup' : '/auth/register', {
        name,
        email,
        password: 'a private shared loan test password',
      });
      const account = await post<Account>(p, '/accounts', {
        name: `${name} private bank`,
        type: 'bank',
        opening_balance: 1000000,
      });
      return { email, account };
    };
    try {
      const lender = await register(page, 'Avery'),
        borrower = await register(friend, 'Blake');
      await page.goto('/connections');
      let lookupRequests = 0;
      page.on('request', (request) => {
        if (new URL(request.url()).pathname === '/api/v1/people/search') lookupRequests++;
      });
      const emailInput = page.getByLabel('Friend’s email address');
      for (const invalid of ['', 'arvind@gmail', 'arvind@', 'arvind']) {
        await emailInput.fill(invalid);
        await page.getByRole('button', { name: 'Find person', exact: true }).click();
        await expect(page.getByRole('alert')).toHaveText(PERSON_SEARCH_EMAIL_ERROR);
        await expect(emailInput).toHaveAttribute('aria-invalid', 'true');
        await expect(emailInput).toBeFocused();
      }
      expect(lookupRequests).toBe(0);
      await mkdir('.local/qa', { recursive: true });
      await page
        .locator('section')
        .filter({ has: page.getByRole('heading', { name: 'Find someone on Folio', exact: true }) })
        .screenshot({
          path: `.local/qa/connection-email-validation-${width}.png`,
          animations: 'disabled',
        });
      await emailInput.fill(borrower.email.toUpperCase());
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(emailInput).not.toHaveAttribute('aria-invalid');
      await page.getByRole('button', { name: 'Find person', exact: true }).click();
      await expect(
        page.getByRole('button', { name: 'Send connection request', exact: true }),
      ).toBeVisible();
      expect(lookupRequests).toBe(1);
      await emailInput.fill('arvind@gmail');
      await expect(
        page.getByRole('button', { name: 'Send connection request', exact: true }),
      ).toHaveCount(0);
      expect(lookupRequests).toBe(1);
      await emailInput.fill(borrower.email);
      await page.getByRole('button', { name: 'Find person', exact: true }).click();
      await page.getByRole('button', { name: 'Send connection request', exact: true }).click();
      await expect(page.getByText('Awaiting approval', { exact: true })).toBeVisible();
      await friend.goto('/connections');
      await friend.getByRole('button', { name: 'Accept connection', exact: true }).click();
      await expect(friend.getByRole('link', { name: 'Request loan', exact: true })).toBeVisible();
      // Remote acceptance refreshes the already open lender view through the activity revision.
      const connectedTab = page.getByRole('tab', { name: /^Connected/ });
      await expect(connectedTab).toContainText('1', {
        timeout: 25000,
      });
      await connectedTab.click();
      await page.getByRole('link', { name: 'Request loan', exact: true }).click();
      const request = page.getByRole('dialog');
      if (width === 390) await request.getByRole('button', { name: 'Full form' }).click();
      await expect(request.getByRole('heading', { name: 'Request a personal loan' })).toBeVisible();
      await expect(request.locator('.loan-selected-person')).toContainText('Blake');
      await request.screenshot({
        path: `.local/qa/shared-loan-selected-${width}.png`,
        animations: 'disabled',
      });
      await expect(request.getByLabel('Find a connection')).toHaveCount(0);
      await expect(
        request.getByRole('combobox', { name: 'Connected person', exact: true }),
      ).toHaveCount(0);
      await request.getByLabel('Amount', { exact: true }).fill('2000');
      await chooseAccount(request, 'Paid from', lender.account.name);
      await request.getByLabel('Shared note').fill('Money for the trip');
      const sent = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/personal-loans') && r.request().method() === 'POST',
      );
      await request.getByRole('button', { name: 'Send loan request', exact: true }).click();
      const loan: PersonalLoan = await (await sent).json();
      await expect(request).not.toBeVisible();
      const pendingOverview = await (
        await page.request.get(`/api/v1/overview?month=${loan.date.slice(0, 7)}&today=${loan.date}`)
      ).json();
      expect(pendingOverview.accounts[0].balance).toBe(1000000);
      await friend.goto(`/personal-loans/${loan.id}`);
      await friend.getByRole('button', { name: 'Accept loan', exact: true }).click();
      const confirmation = friend.getByRole('dialog');
      await expect(confirmation.getByLabel('Received into', { exact: true })).toBeVisible();
      await confirmation.getByRole('combobox', { name: 'Received into', exact: true }).click();
      await expect(
        confirmation
          .getByRole('listbox', { name: 'Received into', exact: true })
          .getByRole('option'),
      ).toHaveText(['Blake private bank']);
      await chooseAccount(confirmation, 'Received into', borrower.account.name);
      await mkdir('.local/qa', { recursive: true });
      await confirmation.screenshot({
        path: `.local/qa/accept-personal-loan-${width}.png`,
        animations: 'disabled',
      });
      await confirmation.getByRole('button', { name: 'Accept loan', exact: true }).click();
      await expect(confirmation).not.toBeVisible();
      await expect(
        friend.getByRole('button', { name: 'Record repayment', exact: true }),
      ).toBeEnabled();
      await friend.getByRole('button', { name: 'Record repayment', exact: true }).click();
      if (width === 390) await confirmation.getByRole('button', { name: 'Full form' }).click();
      await confirmation.getByLabel('Amount', { exact: true }).fill('500');
      await chooseAccount(confirmation, 'Paid from', borrower.account.name);
      await confirmation
        .getByRole('button', { name: 'Send repayment request', exact: true })
        .click();
      await expect(confirmation).not.toBeVisible();
      await expect(
        friend.getByRole('button', { name: 'Record repayment', exact: true }),
      ).toBeDisabled();
      await page.goto(`/personal-loans/${loan.id}`);
      await page.getByRole('button', { name: 'Confirm repayment', exact: true }).click();
      await chooseAccount(request, 'Received into', lender.account.name);
      await request.getByRole('button', { name: 'Confirm repayment', exact: true }).click();
      await expect(request).not.toBeVisible();
      const final = await (await page.request.get(`/api/v1/personal-loans/${loan.id}`)).json();
      expect(final.outstanding).toBe(150000);
      expect(final.repaid).toBe(50000);
      await page.goto('/transactions');
      const row = page.getByRole('row').filter({ hasText: 'Repayment received' });
      await expect(row).toContainText('500.00');
      await expect(row.getByRole('button', { name: /Edit|Delete/ })).toHaveCount(0);
      await row.getByRole('button', { name: /View details/ }).click();
      await expect(request.getByRole('button', { name: 'Edit transaction' })).toHaveCount(0);
      await request.getByRole('link', { name: 'View personal loan' }).click();
      await page.getByRole('button', { name: 'Correct latest repayment', exact: true }).click();
      await request.getByLabel('Reason for correction').fill('This repayment was recorded twice');
      await request.getByRole('button', { name: 'Send correction request', exact: true }).click();
      await expect(request).not.toBeVisible();
      await friend.reload();
      await friend.getByRole('button', { name: 'Approve correction', exact: true }).click();
      await confirmation.getByRole('button', { name: 'Approve correction', exact: true }).click();
      await expect(confirmation).not.toBeVisible();
      const corrected = await (
        await friend.request.get(`/api/v1/personal-loans/${loan.id}`)
      ).json();
      expect(corrected.outstanding).toBe(200000);
      await page.goto('/personal-loans');
      await expect(page.getByRole('link', { name: /View loan/ })).toBeVisible();
      await page.screenshot({
        path: `.local/qa/personal-loans-${width}.png`,
        fullPage: true,
        animations: 'disabled',
      });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.getByRole('button', { name: 'Add loan', exact: true }).click();
      if (width === 390) await request.getByRole('button', { name: 'Full form' }).click();
      await request.getByLabel('Amount', { exact: true }).fill('10');
      const newRequest = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/personal-loans') && r.request().method() === 'POST',
      );
      await request.getByRole('button', { name: 'Send loan request', exact: true }).click();
      const declinedLoan: PersonalLoan = await (await newRequest).json();
      await expect(request).not.toBeVisible();
      await friend.goto(`/personal-loans/${declinedLoan.id}`);
      await friend.getByRole('button', { name: 'Reject loan', exact: true }).click();
      await confirmation.getByRole('button', { name: 'Reject loan', exact: true }).click();
      await expect(confirmation).not.toBeVisible();
      await expect(
        friend.getByText('This request did not change either person’s balance.'),
      ).toBeVisible();
      await friend.goto('/connections');
      await friend.getByRole('button', { name: `More options for ${lender.email}` }).click();
      await friend.getByRole('button', { name: 'Remove connection', exact: true }).click();
      await confirmation.getByRole('button', { name: 'Remove connection', exact: true }).click();
      await expect(confirmation).not.toBeVisible();
      await page.reload();
      await expect(page.getByRole('link', { name: /View loan/ }).first()).toBeVisible();
    } finally {
      await friendContext.close();
    }
  });
}
