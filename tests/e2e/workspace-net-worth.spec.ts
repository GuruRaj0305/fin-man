import { test, expect } from '@playwright/test';
import type { Account, AuthStatus } from '@folio/shared';

test('overview explains a negative net worth on desktop and mobile', async ({ page }) => {
  const post = async <T>(path: string, data: unknown): Promise<T> => {
    const response = await page.request.post('/api/v1' + path, {
      headers: {
        'X-Finance-Client': 'web',
        'CF-Connecting-IP': '192.0.2.201',
        'X-Finance-Timezone': 'UTC',
      },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const status: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json();
  await post(status.needs_setup ? '/auth/setup' : '/auth/register', {
    name: 'Demo',
    email: 'overview-' + Date.now() + '@example.test',
    password: 'test overview password',
  });
  const date = '2026-01-01';
  const bank = await post<Account>('/accounts', {
    name: 'Current',
    type: 'bank',
    opening_balance: 80000,
  });
  await post('/private-loans', {
    id: crypto.randomUUID(),
    direction: 'lend',
    counterparty_name: 'Friend',
    amount: 200000,
    funding: 'payment',
    account_id: bank.id,
    date,
  });
  await post('/accounts', {
    type: 'credit_card',
    name: 'Active card',
    opening_balance: -500000,
    card: { credit_limit: 1000000, opening_date: date, statement_day: 15, due_day: 1 },
  });
  await page.setViewportSize({ width: 1920, height: 970 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Toggle dark mode' }).click();
  const panel = page.getByRole('region', { name: 'Net worth breakdown' });
  await expect(page.locator('.net-worth-number')).toHaveText('-₹4,200.00');
  await expect(panel.getByRole('heading', { name: /What I own/ })).toContainText('₹2,000.00');
  await expect(panel.getByRole('heading', { name: /What I owe/ })).toContainText('₹6,200.00');
  await expect(panel.getByRole('link', { name: /Negative account balances/ })).toContainText(
    '₹1,200.00',
  );
  await page.screenshot({ path: '.local/qa/net-worth-desktop.png', animations: 'disabled' });
  await panel.locator('summary').filter({ hasText: 'My money' }).click();
  await panel.locator('summary').filter({ hasText: 'Total loans' }).click();
  await expect(panel.getByRole('link', { name: /Personal borrowing/ })).toHaveAttribute(
    'href',
    '/personal-loans',
  );
  await expect(panel.getByRole('link', { name: /Savings/ })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: 'Toggle dark mode' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await panel.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await panel.screenshot({ path: '.local/qa/net-worth-mobile.png', animations: 'disabled' });
});
