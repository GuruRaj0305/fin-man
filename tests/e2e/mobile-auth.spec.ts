import { test, expect } from '@playwright/test';
import { verifyNumber } from './auth';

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
  await page.getByLabel('Your name', { exact: true }).fill('Mobile user');
  await page.getByRole('button', { name: 'Create my workspace' }).click();
  await expect(
    page.getByRole('heading', { name: 'A little clarity. A lot of possibility.' }),
  ).toBeVisible();
  await page.goto('/settings');
  await expect(page.getByText('Signed in as Mobile user', { exact: false })).toContainText(
    '+91 8000000002',
  );
  await expect(page.getByText('Change password')).toHaveCount(0);
  await page.getByRole('button', { name: 'Log out everywhere' }).click();
  await expect(mobile).toBeVisible();
});
