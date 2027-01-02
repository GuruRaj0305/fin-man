import { test, expect } from '@playwright/test';
import { newWorkspace, verifyNumber } from './auth';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test('mobile OTP rejects a wrong code, allows a corrected number and opens settings', async ({
  page,
}) => {
  await page.goto('/');
  const mobile = page.getByRole('textbox', { name: 'Mobile number' });
  await mobile.fill('1234');
  await page.getByRole('button', { name: 'Send OTP' }).click();
  await expect(page.getByRole('alert')).toContainText('10-digit');
  await mobile.fill('8000000001');
  const issued = page.waitForResponse((r) => r.url().endsWith('/auth/otp/request'));
  await page.getByRole('button', { name: 'Send OTP' }).click();
  const { test_code } = await (await issued).json();
  const input = page.getByLabel('One-time code');
  await expect(input).toHaveAttribute('autocomplete', 'one-time-code');
  await input.fill(test_code === '000000' ? '000001' : '000000');
  await page.getByRole('button', { name: 'Verify OTP' }).click();
  await expect(page.getByRole('alert')).toContainText('Incorrect or expired');
  await page.getByRole('button', { name: 'Change number' }).click();
  await verifyNumber(page, '8000000002');
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByText('+91 8000000002')).toBeVisible();
  await expect(page.getByRole('main').getByText('Verified', { exact: true })).toBeVisible();
  await page.screenshot({ path: '.local/qa/setup-mobile.png', fullPage: true });
  await page.getByLabel('Your name', { exact: true }).fill('Mobile user');
  await expect(page.locator('.setup-preview .user-avatar')).toHaveText('M');
  await page.getByRole('button', { name: 'Create my workspace' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).tap();
  await expect(
    page.getByRole('heading', { name: 'A little clarity. A lot of possibility.' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Toggle dark mode' }).tap();
  const trigger = page.getByRole('button', { name: 'Account menu' });
  const actions = page.getByRole('group', { name: 'Account actions' });
  await trigger.tap();
  await expect(actions).toBeInViewport({ ratio: 1 });
  await expect(actions.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await actions.getByRole('link', { name: 'Profile' }).tap();
  await expect(page).toHaveURL(/\/profile$/);
  const profile = page.getByRole('main');
  await expect(profile).toContainText('Mobile user');
  await expect(profile).toContainText('+91 8000000002');
  await expect(profile).toContainText('Mobile OTP');
  await expect(profile).toContainText('This is your only active session.');
  await page.screenshot({ path: '.local/qa/profile-mobile.png', fullPage: true });
  await expect(page.locator('input[type=password], input[type=email]')).toHaveCount(0);
  await expect(page.getByText('Change password')).toHaveCount(0);
  await profile.getByRole('button', { name: 'Edit name' }).tap();
  const name = profile.getByRole('textbox', { name: 'Display name' });
  const save = profile.getByRole('button', { name: 'Save name' });
  await name.fill('   ');
  await expect(save).toBeDisabled();
  await name.fill('  Updated name  ');
  await save.tap();
  await expect(trigger).toHaveText('U');
  await page.reload();
  await expect(profile).toContainText('Updated name');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await trigger.tap();
  await expect(actions).toContainText('Updated name');
  await actions.getByRole('link', { name: 'Settings' }).tap();
  await expect(actions).toBeHidden();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('heading', { name: 'Workspace preferences' })).toBeVisible();
  await expect(page.getByText('+91 8000000002')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Log out everywhere' })).toHaveCount(0);
  await page.goBack();
  await page.getByRole('button', { name: 'Log out everywhere' }).click();
  await expect(mobile).toBeVisible();
});

test('workspace setup requires fresh verification after changing number, expiry or reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/profile');
  const mobile = page.getByRole('textbox', { name: 'Mobile number' });
  await verifyNumber(page, '8000000093');
  await expect(page).toHaveURL(/\/welcome$/);
  await page.getByRole('button', { name: 'Change number' }).tap();
  await expect(mobile).toHaveValue('8000000093');
  await verifyNumber(page, '8000000094');
  const name = page.getByLabel('Your name', { exact: true });
  await name.fill('Ananya');
  const create = page.getByRole('button', { name: 'Create my workspace' });
  await expect(create).toBeInViewport({ ratio: 1 });
  const buttonPosition = await create.boundingBox();
  await page.screenshot({ path: '.local/qa/setup-small-dark.png', fullPage: true });
  await name.fill('a'.repeat(120));
  expect(await create.boundingBox()).toEqual(buttonPosition);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.route('**/auth/register', (route) =>
    route.fulfill({
      status: 401,
      json: { error: { message: 'Verify your mobile number again to continue.' } },
    }),
  );
  await create.tap();
  await expect(page.getByRole('alert')).toContainText('Verify your mobile number again');
  await page.getByRole('button', { name: 'Verify number again' }).tap();
  await expect(mobile).toHaveValue('8000000094');
  await verifyNumber(page, '8000000095');
  await expect(name).toHaveValue('');
  await page.reload();
  await expect(mobile).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(name).toHaveCount(0);
});

test('browser navigation cannot reopen an abandoned workspace setup', async ({ page }) => {
  await page.goto('/');
  await verifyNumber(page, '8000000096');
  await expect(page).toHaveURL(/\/welcome$/);
  await page.goBack();
  const mobile = page.getByRole('textbox', { name: 'Mobile number' });
  await expect(mobile).toHaveValue('8000000096');
  await page.goForward();
  await expect(page).toHaveURL(/\/$/);
  await expect(mobile).toBeVisible();
  await expect(page.getByLabel('Your name', { exact: true })).toHaveCount(0);
});

test('Profile can sign out a second browser without ending the current session', async ({
  page,
  browser,
}) => {
  const mobile = await newWorkspace(page, 'Session tester');
  const other = await browser.newPage();
  try {
    await other.goto('/');
    await verifyNumber(other, mobile);
    await expect(other.getByRole('button', { name: 'Account menu' })).toBeVisible();
    await page.goto('/profile');
    await expect(page.getByText(/1 other session/)).toBeVisible();
    await page.getByRole('button', { name: 'Sign out other sessions' }).tap();
    await expect(page.getByText('This is your only active session.')).toBeVisible();
    await other.reload();
    await expect(other.getByRole('heading', { name: 'Sign in to Folio' })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Session tester')).toBeVisible();
  } finally {
    await other.close();
  }
});

test('sign out from Transactions shows a failure and lets the user retry', async ({ page }) => {
  await newWorkspace(page, 'Mobile tester');
  await page.goto('/transactions');
  await page.getByRole('button', { name: 'Account menu' }).tap();
  const actions = page.getByRole('group', { name: 'Account actions' });
  const signOut = actions.getByRole('button', { name: 'Sign out' });
  await page.route(
    '**/auth/logout',
    (route) => route.fulfill({ status: 503, json: { error: { message: 'Please try again.' } } }),
    { times: 1 },
  );
  await signOut.tap();
  await expect(actions.getByRole('alert')).toHaveText('Please try again.');
  await signOut.tap();
  await expect(page.getByRole('heading', { name: 'Sign in to Folio' })).toBeVisible();
});

test('offers only configured OTP channels and sends just one request on the chosen channel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const channels: string[] = [];
  const sends: string[] = [];
  await page.route('**/auth/status', (route) =>
    route.fulfill({
      json: { authenticated: false, user: null, needs_setup: false, otp_channels: channels },
    }),
  );
  await page.route('**/auth/otp/request', (route) => {
    const { channel } = route.request().postDataJSON();
    sends.push(channel);
    return route.fulfill({
      json: { challenge_id: 'fixture', delivery: channel, expires_in: 300, resend_after: 60 },
    });
  });
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Sign-in is temporarily unavailable' }),
  ).toBeVisible();
  await expect(page.getByLabel('Mobile number')).toHaveCount(0);
  channels.push('whatsapp', 'sms');
  await page.getByRole('button', { name: 'Check again' }).tap();
  await expect(page.getByRole('radio', { name: 'WhatsApp' })).toBeChecked();
  await page.getByLabel('Mobile number').fill('8000000094');
  const send = page.getByRole('button', { name: 'Send OTP', exact: true });
  await expect(send).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('radio', { name: 'SMS' }).check();
  await send.tap();
  await expect(page.getByText(/via SMS/)).toBeVisible();
  await page.getByRole('button', { name: 'Change number or delivery method' }).tap();
  await page.getByRole('radio', { name: 'WhatsApp' }).check();
  await send.tap();
  await expect(page.getByText(/via WhatsApp/)).toBeVisible();
  expect(sends).toEqual(['sms', 'whatsapp']);
});
