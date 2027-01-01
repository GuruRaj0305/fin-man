import { newWorkspace } from './auth';
import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import type { AuthStatus, Connection } from '@folio/shared';

test.use({ timezoneId: 'Asia/Kolkata' });
for (const width of [1440, 390]) {
  test(`connections organize people, requests, search and safe actions at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await newWorkspace(page, 'Jordan Lee');
    const auth: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json(),
      userId = auth.user!.id;
    let rows: Connection[] = [];
    await page.route('**/api/v1/connections', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      await route.fulfill({ json: { data: rows } });
    });
    await page.route('**/api/v1/people/search', async (route) => {
      const mobile = route.request().postDataJSON().mobile;
      await route.fulfill({
        json: { data: rows.filter((c) => c.person.mobile === mobile).map((c) => c.person) },
      });
    });
    await page.goto('/connections');
    await expect(page.getByRole('heading', { name: 'Your circle starts here' })).toBeVisible();
    await page.locator('.heading-actions').getByRole('button', { name: 'Find a friend' }).click();
    await expect(page.getByLabel('Friend’s mobile number')).toBeFocused();
    await mkdir('.local/qa', { recursive: true });
    await page.screenshot({
      path: `.local/qa/connections-empty-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    const fixtures = [
      ['accepted', 'Maya Patel', '9000000001', false],
      ['accepted', 'Alexandria Verylongfamilyname-Williams', '9000000002', false],
      ['pending', 'Sam Rivera', '9000000003', true],
      ['pending', 'Noah Chen', '9000000004', false],
      ['blocked', 'Taylor Morgan', '9000000005', false],
      ['rejected', 'Ari Singh', '9000000006', false],
      ['removed', 'Casey Park', '9000000007', true],
      ['cancelled', 'Robin James', '9000000008', false],
    ] as const;
    rows = fixtures.map(([connectionStatus, name, mobile, incoming], i) => ({
      id: `connection-${i}`,
      requester_id: incoming ? userId + i + 100 : userId,
      recipient_id: incoming ? userId : userId + i + 100,
      status: connectionStatus,
      can_request: ['removed', 'cancelled'].includes(connectionStatus),
      person: { id: userId + i + 100, name, mobile },
      created_at: '2026-11-20T10:00:00.000Z',
      updated_at: '2026-11-20T10:00:00.000Z',
    }));
    await page.reload();
    const received = page.getByRole('tab', { name: /^Received/ }),
      connected = page.getByRole('tab', { name: /^Connected/ }),
      history = page.getByRole('tab', { name: /^History/ });
    await expect(received).toHaveAttribute('aria-selected', 'true');
    await expect(connected).toContainText('2');
    await expect(received).toContainText('1');
    await expect(history).toContainText('4');
    await expect(
      page.getByRole('button', { name: 'Accept connection', exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: `.local/qa/connections-received-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.getByRole('button', { name: 'Reject connection', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Reject connection', exact: true }),
    ).toHaveClass(/danger/);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await connected.click();
    const filter = page.getByRole('searchbox', { name: 'Search connections' });
    await filter.fill('000001');
    await expect(
      page.getByRole('article', { name: 'Connection with Maya Patel', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('article', { name: /Connection with Alexandria/ })).toHaveCount(0);
    await filter.fill('no matching person');
    await expect(page.getByRole('heading', { name: 'No matching people' })).toBeVisible();
    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Request loan', exact: true })).toHaveCount(2);
    const options = page.getByRole('button', { name: 'More options for Maya Patel' });
    await options.click();
    await expect(options).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(options).toHaveAttribute('aria-expanded', 'false');
    await expect(options).toBeFocused();
    await options.click();
    await page.getByRole('button', { name: 'Remove connection', exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Remove connection', exact: true }),
    ).toHaveClass(/danger/);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await page.getByRole('heading', { name: 'Your circle', exact: true }).click();
    await expect(options).toHaveAttribute('aria-expanded', 'false');
    await connected.focus();
    await page.keyboard.press('ArrowRight');
    await expect(received).toBeFocused();
    await expect(received).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('End');
    await expect(history).toBeFocused();
    await expect(page.getByRole('button', { name: 'Unblock', exact: true })).toBeVisible();
    await expect(page.getByText('Request declined', { exact: true })).toBeVisible();
    await page.keyboard.press('Home');
    await expect(connected).toHaveAttribute('aria-selected', 'true');
    await page.getByLabel('Friend’s mobile number').fill('9000000001');
    await page.getByRole('button', { name: 'Find person', exact: true }).click();
    await expect(page.getByText('You’re already connected.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'View connection', exact: true }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: `.local/qa/connections-connected-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.getByRole('button', { name: 'Toggle dark mode' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.screenshot({
      path: `.local/qa/connections-dark-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    for (const viewport of [width, 768, 320]) {
      await page.setViewportSize({ width: viewport, height: 1000 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `No horizontal page overflow at ${viewport}px`,
      ).toBe(true);
    }
  });
}
