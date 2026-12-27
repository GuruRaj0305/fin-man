import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import type { AuthStatus, Connection } from '@folio/shared';

test.use({ timezoneId: 'Asia/Kolkata' });
for (const width of [1440, 390]) {
  test(`connections organize people, requests, search and safe actions at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const status: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json();
    const registration = await page.request.post(
      `/api/v1/auth/${status.needs_setup ? 'setup' : 'register'}`,
      {
        headers: {
          'X-Finance-Client': 'web',
          'CF-Connecting-IP': width === 1440 ? '192.0.2.160' : '192.0.2.161',
        },
        data: {
          name: 'Jordan Lee',
          email: `connection-layout-${width}-${Date.now()}@example.test`,
          password: 'a private connection layout test password',
        },
      },
    );
    expect(registration.ok(), await registration.text()).toBe(true);
    const auth: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json(),
      userId = auth.user!.id;
    let rows: Connection[] = [];
    await page.route('**/api/v1/connections', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      await route.fulfill({ json: { data: rows } });
    });
    await page.route('**/api/v1/people/search?*', async (route) => {
      const email = new URL(route.request().url()).searchParams.get('email');
      await route.fulfill({
        json: { data: rows.filter((c) => c.person.email === email).map((c) => c.person) },
      });
    });
    await page.goto('/connections');
    await expect(page.getByRole('heading', { name: 'Your circle starts here' })).toBeVisible();
    await page.locator('.heading-actions').getByRole('button', { name: 'Find a friend' }).click();
    await expect(page.getByLabel('Friend’s email address')).toBeFocused();
    await mkdir('.local/qa', { recursive: true });
    await page.screenshot({
      path: `.local/qa/connections-empty-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    const fixtures = [
      ['accepted', 'Maya Patel', 'maya@example.test', false],
      [
        'accepted',
        'Alexandria Verylongfamilyname-Williams',
        'alexandria.verylongaddress@example.test',
        false,
      ],
      ['pending', 'Sam Rivera', 'sam@example.test', true],
      ['pending', 'Noah Chen', 'noah@example.test', false],
      ['blocked', 'Taylor Morgan', 'taylor@example.test', false],
      ['rejected', 'Ari Singh', 'ari@example.test', false],
      ['removed', 'Casey Park', 'casey@example.test', true],
      ['cancelled', 'Robin James', 'robin@example.test', false],
    ] as const;
    rows = fixtures.map(([connectionStatus, name, email, incoming], i) => ({
      id: `connection-${i}`,
      requester_id: incoming ? userId + i + 100 : userId,
      recipient_id: incoming ? userId : userId + i + 100,
      status: connectionStatus,
      can_request: ['removed', 'cancelled'].includes(connectionStatus),
      person: { id: userId + i + 100, name, email },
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
    await filter.fill('MAYA@EXAMPLE');
    await expect(
      page.getByRole('article', { name: 'Connection with Maya Patel', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('article', { name: /Connection with Alexandria/ })).toHaveCount(0);
    await filter.fill('no matching person');
    await expect(page.getByRole('heading', { name: 'No matching people' })).toBeVisible();
    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Request loan', exact: true })).toHaveCount(2);
    const options = page.getByRole('button', { name: 'More options for maya@example.test' });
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
    await page.getByLabel('Friend’s email address').fill('maya@example.test');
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
