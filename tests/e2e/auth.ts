import { expect, type Page } from '@playwright/test';

let sequence = 0;
export async function newWorkspace(page: Page, name: string, startSetup = false) {
  const serial = ++sequence;
  const mobile = '8' + String(Date.now() + serial).slice(-9);
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post('/api/v1/auth/' + path, {
      headers: { 'X-Finance-Client': 'web', 'CF-Connecting-IP': '192.0.2.' + serial },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { challenge_id, test_code } = await post('otp/request', { mobile });
  expect(test_code).toMatch(/^\d{6}$/);
  const { ticket } = await post('otp/verify', { mobile, challenge_id, code: test_code });
  await post('register', { name, mobile, ticket });
  if (!startSetup) {
    const skip = await page.request.put('/api/v1/profile/onboarding', {
      headers: { 'X-Finance-Client': 'web' },
      data: { stage: 'dismissed', interests: [] },
    });
    expect(skip.ok(), await skip.text()).toBe(true);
  }
  return mobile;
}

export async function verifyNumber(page: Page, mobile: string) {
  await page.getByRole('textbox', { name: 'Mobile number', exact: true }).fill(mobile);
  const sent = page.waitForResponse((response) => response.url().endsWith('/auth/otp/request'));
  await page.getByRole('button', { name: 'Send OTP' }).click();
  const response = await sent;
  expect(response.ok(), await response.text()).toBe(true);
  const { test_code } = await response.json();
  await expect(page.getByRole('button', { name: /Resend OTP/ })).toBeDisabled();
  await page.getByLabel('One-time code').fill(test_code);
  await page.getByRole('button', { name: 'Verify OTP' }).click();
}
