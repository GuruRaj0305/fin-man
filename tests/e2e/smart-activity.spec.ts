import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { localDate, type AuthStatus, type Dataset, type Account } from '@folio/shared';
test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  timezoneId: 'Asia/Kolkata',
});

async function workspace(page: Page, client: number) {
  const api = async <T>(path: string, data: unknown): Promise<T> => {
    const r = await page.request.post('/api/v1' + path, {
      headers: { 'X-Finance-Client': 'web', 'CF-Connecting-IP': '192.0.2.' + client },
      data,
    });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const status: AuthStatus = await (await page.request.get('/api/v1/auth/status')).json();
  await api(status.needs_setup ? '/auth/setup' : '/auth/register', {
    name: 'Smart Activity',
    email: 'smart-' + client + '-' + Date.now() + '@example.test',
    password: 'locally isolated smart tests',
  });
  const bank = await api<Account>('/accounts', {
    name: 'Everyday',
    type: 'bank',
    opening_balance: 1000000,
  });
  const snapshot = async (): Promise<Dataset> =>
    (await page.request.get('/api/v1/snapshot')).json();
  const dialog = page.getByRole('dialog');
  const panel = page.getByRole('region', { name: 'Smart Activity' });
  const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click();
  const capture = async (text: string) => {
    await panel.getByRole('button', { name: 'Smart Add', exact: true }).tap();
    await dialog.getByLabel('Payment message or sentence').fill(text);
    await click('Review payment');
    await expect(dialog.getByRole('heading')).toHaveText('Review payment');
  };
  const approve = async () => {
    await click('Approve payment');
    await expect(dialog).toBeHidden();
  };
  return { api, bank, dialog, panel, click, capture, approve, snapshot };
}
test('Smart Add learns corrections, restores drafts and warns on duplicates before approval', async ({
  page,
}) => {
  const { dialog, panel, click, capture, approve, snapshot } = await workspace(page, 232);
  await page.goto('/');
  await page.getByRole('button', { name: 'Quick add transaction' }).tap();
  await click('Smart Add');
  await dialog.getByLabel('Payment message or sentence').fill('OTP 111111 for INR 100');
  await click('Review payment');
  await expect(dialog.getByRole('alert')).toContainText('security message');
  await dialog
    .getByLabel('Payment message or sentence')
    .fill('INR 350.50 debited from A/c XX8123 to Swiggy. Ref 100000000111. Avl bal 5000');
  await click('Review payment');
  await expect(dialog.getByLabel('Note')).toHaveValue(/Swiggy/);
  expect((await snapshot()).transactions).toHaveLength(0);
  await page.reload();
  await panel.locator('.smart-open').first().tap();
  await expect(dialog.getByLabel('Amount', { exact: true })).toHaveValue('350.50');
  await expect(dialog.getByLabel('Category')).toHaveValue('cat_food');
  await dialog.getByLabel('Account', { exact: true }).selectOption({ label: 'Everyday' });
  await dialog.getByLabel('Category').selectOption('cat_shopping');
  await approve();
  await capture('INR 350.50 debited from A/c XX8123 to Swiggy. Ref 100000000112.');
  await expect(dialog).toContainText('Already recorded?');
  await expect(dialog.locator('.smart-preview')).toContainText('Everyday · Shopping');
  await dialog.getByRole('button', { name: /Edit details/ }).tap();
  await expect(dialog.getByLabel('Category')).toHaveValue('cat_shopping');
  await expect(dialog.getByLabel('Account', { exact: true })).toHaveValue(
    (await snapshot()).accounts[0].id,
  );
  await expect(dialog.getByRole('button', { name: 'Approve payment' })).toBeDisabled();
  await click('Close dialog');
  await panel.getByRole('button', { name: /Ignore/ }).tap();
  await expect(panel).toContainText('Payment ignored');
  await capture('Yesterday spent 120 on petrol using cash');
  await approve();
  const data = await snapshot();
  expect(data.accounts.find((a) => a.type === 'cash')?.flexible_cash).toBe(true);
  expect(data.transactions.map((t) => t.amount).sort()).toEqual([12000, 35050]);
});
test('bank CSV separates ready rows from ambiguous payments and detects repeated imports', async ({
  page,
}) => {
  const { dialog, panel, click, snapshot } = await workspace(page, 233);
  await page.goto('/transactions');
  const csv =
    'Txn Date,Narration,Withdrawal Amt.,Deposit Amt.\n12/01/2026,UPI/Swiggy,350,\n12/01/2026,Salary,,"45,000"\n12/01/2026,Unknown,420,\n12/01/2026,ATM withdrawal,2000,';
  const upload = async () => {
    await panel.getByRole('button', { name: 'Import statement' }).tap();
    await dialog
      .getByLabel('Choose CSV statement')
      .setInputFiles({ name: 'statement.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await click('Review 4 payments');
    await expect(dialog).toBeHidden();
  };
  await upload();
  await expect(panel.getByRole('button', { name: 'Approve 2 ready' })).toBeVisible();
  await page.screenshot({ path: '.local/qa/smart-inbox.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await panel.getByRole('button', { name: 'Approve 2 ready' }).tap();
  expect((await snapshot()).transactions).toHaveLength(0);
  await click('Confirm approval');
  await expect(dialog).toBeHidden();
  const data = await snapshot();
  expect(data.transactions.map((t) => t.amount).sort()).toEqual([35000, 4500000]);
  await panel.locator('.smart-open').filter({ hasText: 'ATM' }).tap();
  await expect(dialog.locator('.smart-preview')).toContainText('Everyday → New cash wallet');
  await click('Approve payment');
  await expect(dialog).toBeHidden();
  await upload();
  await expect(panel.getByRole('button', { name: /Duplicates/ })).toContainText('5');
  expect((await snapshot()).transactions).toHaveLength(3);
});
test('recognizes a screenshot locally and receives a payment through the installed app share target', async ({
  page,
}) => {
  const { dialog, panel, click, snapshot } = await workspace(page, 234);
  const policy = readFileSync('apps/web/public/_headers', 'utf8').match(
    /Content-Security-Policy: (.+)/,
  )![1];
  await page.context().route(/\/(?:transactions|ocr\/.*\.js)$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'content-security-policy': policy },
    });
  });
  const external: string[] = [];
  page.on('request', (request) => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith('http://localhost:5174/'))
      external.push(request.url());
  });
  await page.goto('/transactions');
  await panel.getByRole('button', { name: 'Smart Add' }).tap();
  const image = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 960;
    c.height = 360;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = 'black';
    ctx.font = '52px Arial';
    ctx.fillText('Paid INR 250.00 to Uber', 52, 120);
    ctx.fillText('Payment successful', 52, 230);
    return c.toDataURL().split(',')[1];
  });
  await dialog.getByLabel('Choose payment screenshot').setInputFiles({
    name: 'payment.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image, 'base64'),
  });
  await expect(dialog.getByLabel('Payment message or sentence')).toHaveValue(/250\.00/);
  await click('Review payment');
  await expect(dialog.locator('.smart-preview')).toContainText('₹250.00');
  await click('Close dialog');
  await expect(panel).toContainText('Transport');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.evaluate(() => {
    const form = document.createElement('form');
    form.action = '/receive-payment';
    form.method = 'POST';
    form.enctype = 'multipart/form-data';
    const input = document.createElement('input');
    input.name = 'text';
    input.value = 'Paid INR 360 to Swiggy';
    form.appendChild(input);
    document.body.appendChild(form);
    form.submit();
  });
  await expect(dialog.getByLabel('Payment message or sentence')).toHaveValue(
    'Paid INR 360 to Swiggy',
  );
  expect(page.url()).not.toContain('Swiggy');
  await click('Review payment');
  await expect(dialog.locator('.smart-preview')).toContainText('₹360.00');
  await page.screenshot({ path: '.local/qa/smart-review.png' });
  expect((await snapshot()).transactions).toHaveLength(0);
  expect(external).toEqual([]);
});
test('respects disabled learning and isolates pending suggestions on a shared browser', async ({
  page,
}) => {
  const { api, bank, dialog, panel, click, capture, approve } = await workspace(page, 236);
  await page.goto('/transactions');
  await panel.getByRole('button', { name: 'Smart Activity settings' }).tap();
  await dialog.getByRole('checkbox', { name: /Remember/ }).uncheck();
  await click('Save preferences');
  await capture('INR 37 debited from A/c XX2891 to Swiggy');
  await dialog.getByLabel('Account', { exact: true }).selectOption(bank.id);
  await approve();
  await capture('INR 45 debited from A/c XX2891 to Uber');
  await expect(dialog.getByLabel('Account', { exact: true })).toHaveValue('');
  await click('Close dialog');
  await expect(panel).toContainText('Uber');
  await api('/auth/logout', {});
  const second = await workspace(page, 237);
  await page.reload();
  await expect(second.panel).toContainText('Turn a message');
  await expect(second.panel).not.toContainText('Uber');
  await second.panel.getByRole('button', { name: 'Smart Activity settings' }).tap();
  await expect(second.dialog.getByRole('checkbox', { name: /Remember/ })).toBeChecked();
});
test('approves collections, EMI splits and SIPs through the original ledgers', async ({ page }) => {
  const { api, dialog, capture, approve, snapshot } = await workspace(page, 235);
  const date = localDate(new Date(), 'Asia/Kolkata');
  const loan = await api<Account>('/accounts', {
    name: 'Phone loan',
    type: 'loan',
    lender: 'Cloud Bank',
    on_behalf_of: 'Rahul',
    principal: 500000,
    start_date: date,
    emi: 100000,
    rate_bps: 0,
  });
  await api('/investments', { name: 'Index fund', asset_type: 'mutual_fund' });
  await page.goto('/transactions');
  for (const [text, kind] of [
    ['Received 1000 from Rahul for EMI', 'collection'],
    ['Paid 1000 to Cloud Bank EMI', 'emi'],
    ['Paid 1500 for Index fund SIP', 'buy'],
  ]) {
    await capture(text);
    await expect(dialog.getByLabel('Record as')).toHaveValue(kind);
    if (kind !== 'buy')
      await expect(dialog.getByLabel('Loan', { exact: true })).toHaveValue(loan.id);
    await approve();
  }
  const data = await snapshot();
  expect(data.loan_collections).toMatchObject([{ amount: 100000 }]);
  expect(data.loan_payments).toMatchObject([{ principal: 100000 }]);
  expect(data.investment_entries).toMatchObject([{ amount: 150000 }]);
  expect(data.transactions.map((t) => t.type).sort()).toEqual(['emi_collection', 'emi_payment']);
});

test('Android transfers drafts only to their owner and creates a capped rule after explicit approval', async ({
  page,
}) => {
  const { bank, panel, dialog, approve, snapshot } = await workspace(page, 238);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Chrome FolioSmartAndroid/1' });
  });
  await page.goto('/transactions');
  await expect(panel).toBeVisible();
  await page.evaluate(() => {
    const channel = new MessageChannel();
    const native = channel.port1;
    const alert = {
      id: crypto.randomUUID(),
      date: '2025-12-03',
      amount: 12300,
      source: 'app.test',
      app: 'Bank',
      direction: 'out',
      description: 'Swiggy',
      mask: '9876',
      merchant: 'Swiggy',
      eligible: true,
    };
    const state = {
      enabled: true,
      access: true,
      owner: 'wrong user',
      pending: [alert],
      rules: [] as unknown[],
      recent: [],
      scheduled: 0,
      balances: {},
      sources: ['Bank'],
      full: false,
    };
    const report = () => native.postMessage(JSON.stringify(state));
    native.onmessage = (event: MessageEvent<string>) => {
      const m = JSON.parse(event.data);
      if (m.action === 'bind') {
        report();
        state.owner = m.owner;
        report();
        report();
      } else if (m.action === 'ack') {
        state.pending = [];
        report();
      } else if (m.action === 'learn') {
        state.rules = [{ ...m.rule, key: 'example' }];
        report();
      } else if (m.action === 'forget') {
        state.rules = [];
        report();
      }
    };
    window.postMessage('folio-android-v1', window.location.origin, [channel.port2]);
  });
  await expect(panel.locator('.smart-open')).toHaveCount(1);
  await panel.locator('.smart-open').tap();
  await dialog.getByLabel('Account', { exact: true }).selectOption(bank.id);
  const opt = dialog.getByRole('checkbox', { name: /Automatically record/ });
  await expect(opt).not.toBeChecked();
  await opt.check();
  expect((await snapshot()).transactions).toHaveLength(0);
  await approve();
  await panel.locator('.phone-settings summary').tap();
  await expect(panel.locator('.phone-rule')).toContainText('Expense up to ₹123.00');
  expect((await snapshot()).transactions).toHaveLength(1);
  await panel.getByRole('button', { name: 'Remove rule' }).tap();
  await expect(panel.locator('.phone-rule')).toHaveCount(0);
});
