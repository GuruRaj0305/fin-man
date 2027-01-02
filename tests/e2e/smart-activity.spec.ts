import { newWorkspace } from './auth';
import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { localDate, type Dataset, type Account } from '@folio/shared';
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
  await newWorkspace(page, 'Smart Activity');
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
    await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('Review payment');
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
  await expect(dialog.locator('.payment-context')).toContainText('Swiggy');
  expect((await snapshot()).transactions).toHaveLength(0);
  await page.reload();
  await panel.locator('.smart-open').first().tap();
  await expect(dialog.locator('.payment-context')).toContainText('350.50');
  await expect(dialog.locator('select')).toHaveCount(0);
  await click('Everyday');
  await expect(dialog.locator('.smart-preview')).toContainText('Everyday · Food');
  await expect(dialog.locator('.payment-reference')).toContainText('100000000111');
  await click('Edit details');
  await dialog.getByRole('button', { name: /Category.*Food/ }).tap();
  await click('Shopping');
  await approve();
  await capture('INR 350.50 debited from A/c XX8123 to Swiggy. Ref 100000000112.');
  await expect(dialog).toContainText('Already recorded?');
  await expect(dialog.locator('.smart-preview')).toContainText('Everyday · Shopping');
  await click('Edit details');
  await expect(dialog.locator('.payment-fields')).toContainText('Shopping');
  await expect(dialog.locator('.payment-fields')).toContainText('Everyday');
  await click('Back');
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
async function paymentImage(page: Page, message: string) {
  const image = await page.evaluate((line) => {
    const c = document.createElement('canvas');
    c.width = 960;
    c.height = 360;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = 'black';
    ctx.font = '52px Arial';
    ctx.fillText(line, 52, 120);
    ctx.fillText('Payment successful', 52, 230);
    return c.toDataURL().split(',')[1];
  }, message);
  return { name: 'payment.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') };
}
test('the same merchant can use a bank, then a card, then a receipt with no account details', async ({
  page,
}) => {
  const { api, bank, dialog, panel, capture, click, approve, snapshot } = await workspace(
    page,
    244,
  );
  const card = await api<Account>('/accounts', {
    name: 'Travel',
    type: 'credit_card',
    card: {
      statement_day: 5,
      due_day: 12,
      last_four: '3456',
      credit_limit: 100000,
      opening_date: '2025-01-01',
    },
  });
  await page.goto('/transactions');
  await capture('Paid ₹100 to City Bus from Everyday');
  await expect(dialog.locator('.smart-preview')).toContainText('Everyday · Transport');
  await approve();

  const open = panel.getByRole('button', { name: 'Smart Add', exact: true });
  const upload = dialog.getByLabel('Choose payment screenshot');
  await open.tap();
  await upload.setInputFiles({
    name: 'rupee-3.png',
    mimeType: 'image/png',
    buffer: readFileSync(new URL('./fixtures/rupee-3.png', import.meta.url)),
  });
  await expect(dialog.locator('.smart-preview')).toContainText('Travel · ••3456 · Transport');
  await approve();

  await open.tap();
  await upload.setInputFiles(await paymentImage(page, 'Paid INR 250 to City Bus'));
  await expect(dialog).toContainText('Which account did you pay from?');
  await expect(dialog.getByRole('button', { name: 'Approve payment' })).toBeHidden();
  await click('Everyday');
  await expect(dialog.locator('.smart-preview')).toContainText('Everyday · Transport');
  await approve();
  expect((await snapshot()).transactions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ amount: 10000, account_id: bank.id }),
      expect.objectContaining({ amount: 300, account_id: card.id }),
      expect.objectContaining({ amount: 25000, account_id: bank.id }),
    ]),
  );
});

test('the scan fills Smart Add and can be cancelled while the reader loads', async ({ page }) => {
  const { dialog, panel, click, snapshot } = await workspace(page, 243);
  // Hold the first worker request so the loading state is deterministic on fast devices.
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.context().route(
    '**/ocr/worker.min.js',
    async (route) => {
      await ready;
      await route.continue();
    },
    { times: 1 },
  );
  await page.goto('/transactions');
  const open = panel.getByRole('button', { name: 'Smart Add', exact: true });
  const upload = dialog.getByLabel('Choose payment screenshot');
  const file = new URL('./fixtures/dark-payment-receipt.png', import.meta.url);
  await open.tap();
  await upload.setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: readFileSync(file),
  });
  try {
    await expect(dialog.getByRole('progressbar', { name: 'Scan progress' })).toBeVisible();
    await expect(dialog.getByRole('status')).toHaveText('Preparing the reader…');
    await expect(dialog.getByLabel('Payment message or sentence')).toBeHidden();
    await expect(upload).toBeHidden();
    await expect(dialog.getByRole('button', { name: 'Review payment' })).toBeHidden();
    await dialog.screenshot({ path: '.local/qa/smart-scan.png', animations: 'disabled' });
    await page.setViewportSize({ width: 640, height: 320 });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await expect(dialog.getByText('Processed on this device')).toBeInViewport({ ratio: 1 });
    await dialog.screenshot({ path: '.local/qa/smart-scan-landscape.png' });
    await click('Close dialog');
    await expect(dialog).toBeHidden();
  } finally {
    release();
  }
  await open.tap();
  await expect(upload).toBeVisible();
  await upload.setInputFiles({
    name: 'unreadable.png',
    mimeType: 'image/png',
    buffer: Buffer.from('invalid'),
  });
  await expect(dialog.getByRole('alert')).toContainText('Could not read the image');
  await expect(dialog.getByLabel('Payment message or sentence')).toBeVisible();
  await expect(upload).toBeVisible();
  expect((await snapshot()).transactions).toHaveLength(0);
});

test('a screenshot missing an amount can be corrected before review', async ({ page }) => {
  const { dialog, panel, click, snapshot } = await workspace(page, 241);
  await page.goto('/transactions');
  await panel.getByRole('button', { name: 'Smart Add' }).tap();
  await dialog
    .getByLabel('Choose payment screenshot')
    .setInputFiles(await paymentImage(page, 'Paid to Uber'));
  await expect(dialog.getByRole('alert')).toContainText('No payment amount found');
  const message = dialog.getByLabel('Payment message or sentence');
  await expect(message).toHaveValue(/Uber/);
  await message.fill('Paid INR 250 to Uber');
  await click('Review payment');
  await expect(dialog).toContainText('Which account did you pay from?');
  await click('Everyday');
  await expect(dialog.locator('.smart-preview')).toContainText('₹250.00');
  await expect(dialog.locator('.smart-label')).toContainText('Screenshot');
  expect((await snapshot()).transactions).toHaveLength(0);
});
test('automatically reviews a screenshot locally and receives text through the installed app share target', async ({
  page,
  baseURL,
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
  const origin = new URL(baseURL!).origin;
  page.on('request', (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== origin)
      external.push(request.url());
  });
  await page.goto('/transactions');
  await panel.getByRole('button', { name: 'Smart Add' }).tap();
  await dialog
    .getByLabel('Choose payment screenshot')
    .setInputFiles(await paymentImage(page, 'Paid INR 250.00 to Uber'));
  await expect(dialog.locator('.payment-context')).toContainText('₹250.00');
  await expect(dialog).toContainText('Which account did you pay from?');
  await expect(dialog.locator('.smart-label')).toContainText('Screenshot');
  await click('Close dialog');
  await expect(dialog).toBeHidden();
  await expect(panel.locator('.smart-open')).toHaveCount(1);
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
  await click('Everyday');
  await expect(dialog.locator('.smart-preview')).toContainText('₹360.00');
  await page.screenshot({ path: '.local/qa/smart-review.png' });
  expect((await snapshot()).transactions).toHaveLength(0);
  expect(external).toEqual([]);
});
test('learns automatically and keeps matches and drafts private on a shared browser', async ({
  page,
}) => {
  const { api, bank, dialog, panel, click, capture, approve } = await workspace(page, 236);
  await page.goto('/transactions');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Smart Activity settings' })).toHaveCount(0);
  await capture('INR 37 debited from A/c XX2891 to Swiggy');
  await dialog.getByRole('button', { name: bank.name, exact: true }).tap();
  await approve();
  await capture('INR 45 debited from A/c XX2891 to Uber');
  await expect(dialog.locator('.smart-preview')).toContainText('Everyday · Transport');
  await click('Close dialog');
  await expect(panel).toContainText('Uber');
  await api('/auth/logout', {});
  const second = await workspace(page, 237);
  await page.reload();
  await expect(second.panel).toContainText('Turn a message');
  await expect(second.panel).not.toContainText('Uber');
  await second.capture('INR 55 debited from A/c XX2891 to Uber');
  await expect(second.dialog).toContainText('Which account did you pay from?');
  await second.click('Everyday');
  await second.approve();
  await second.capture('INR 65 debited from A/c XX2891 to Swiggy');
  await expect(second.dialog.locator('.smart-preview')).toContainText('Everyday · Food');
});
test('approves collections, EMI splits and SIPs through the original ledgers', async ({ page }) => {
  const { api, dialog, click, capture, approve, snapshot } = await workspace(page, 235);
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
    ['Received 1000 from Rahul for EMI Ref 001000111', 'Loan collection'],
    ['Paid 1000 to Cloud Bank EMI UTR 001000112', 'EMI payment'],
    ['Paid 1500 for Index fund SIP UTR 001000113', 'Investment purchase'],
  ]) {
    await capture(text);
    if (kind !== 'Investment purchase') await click('Everyday');
    await expect(dialog.locator('.smart-preview')).toContainText(kind);
    if (kind !== 'Investment purchase')
      await expect(dialog.locator('.smart-preview')).toContainText(loan.name);
    await approve();
  }
  const data = await snapshot();
  expect(data.loan_collections).toMatchObject([{ amount: 100000, payment_reference: '001000111' }]);
  expect(data.transactions.map((t) => t.payment_reference).sort()).toEqual([
    '001000111',
    '001000112',
  ]);
  expect(data.loan_payments).toMatchObject([{ principal: 100000 }]);
  expect(data.investment_entries).toMatchObject([
    { amount: 150000, payment_reference: '001000113' },
  ]);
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
      reference: '088776655443',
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
  await dialog.getByRole('button', { name: bank.name, exact: true }).tap();
  const opt = dialog.getByRole('checkbox', { name: /Automatically record/ });
  await expect(opt).not.toBeChecked();
  await opt.check();
  expect((await snapshot()).transactions).toHaveLength(0);
  await approve();
  await panel.locator('.phone-settings summary').tap();
  await expect(panel.locator('.phone-rule')).toContainText('Expense up to ₹123.00');
  await expect(panel).toContainText('Listening for new payment alerts');
  expect((await snapshot()).transactions[0].payment_reference).toBe('088776655443');
  expect((await snapshot()).transactions).toHaveLength(1);
  await panel.getByRole('button', { name: 'Remove rule' }).tap();
  await expect(panel.locator('.phone-rule')).toHaveCount(0);
});

test('one-tap payment choices, correcting the reference and preventing a duplicate across dates', async ({
  page,
}) => {
  const { dialog, click, capture, approve, snapshot } = await workspace(page, 239);
  await page.goto('/transactions');
  await capture(
    'Paid ₹350 to Green Corner from A/c XX3456\nFee ₹5\nTransaction ID: 000987654321\nPay again\nShare receipt',
  );
  await expect(dialog).toContainText('Which amount was paid?');
  await click('₹350.00');
  await expect(dialog).toContainText('Which account did you pay from?');
  await page.screenshot({ path: '.local/qa/smart-account-choice.png' });
  await click('Everyday');
  await expect(dialog).toContainText('Choose a category');
  await expect(dialog.locator('select')).toHaveCount(0);
  await page.screenshot({ path: '.local/qa/smart-category-choice.png' });
  await click('Food');
  await click('Back');
  await click('Shopping');
  await expect(dialog.locator('.smart-preview')).toContainText('Green Corner');
  await dialog.locator('.payment-reference').tap();
  await dialog.getByLabel('Transaction ID', { exact: true }).fill('000987654320');
  await click('Continue');
  await page.screenshot({ path: '.local/qa/smart-id-review.png' });
  await approve();
  expect((await snapshot()).transactions[0]).toMatchObject({
    amount: 35000,
    note: 'Green Corner',
    payment_reference: '000987654320',
    category_id: 'cat_shopping',
  });
  await page.setViewportSize({ width: 1280, height: 820 });
  await capture('Yesterday paid ₹150 to Green Corner from Everyday. UTR 000987654320');
  await expect(dialog).toContainText('Transaction ID already recorded');
  await expect(dialog.getByRole('button', { name: 'Approve payment' })).toBeDisabled();
  await page.screenshot({ path: '.local/qa/smart-duplicate.png' });
  expect((await snapshot()).transactions).toHaveLength(1);
});

test('a dark payment receipt skips the amount step and uses a unique saved ending for review', async ({
  page,
}) => {
  const { dialog, panel, click, snapshot, capture, api } = await workspace(page, 240);
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Edit Everyday', exact: true }).tap();
  const ending = dialog.getByLabel('Last four digits (optional)', { exact: true });
  await expect(ending).toHaveAttribute('maxlength', '4');
  await ending.fill('0067');
  await click('Save changes');
  await expect(dialog).toBeHidden();
  await expect(page.locator('.account-card')).toContainText('••0067');
  expect((await snapshot()).accounts[0].account_last_four).toBe('0067');
  await page.goto('/transactions');
  await panel.getByRole('button', { name: 'Smart Add', exact: true }).tap();
  // Keep OCR input identical across browsers and CI runners with different system fonts.
  const receipt = new URL('./fixtures/dark-payment-receipt.png', import.meta.url);
  await dialog.getByLabel('Choose payment screenshot').setInputFiles({
    name: 'dark-payment-receipt.png',
    mimeType: 'image/png',
    buffer: readFileSync(receipt),
  });
  const summary = dialog.locator('.smart-preview');
  await expect(summary).toContainText('₹75.00');
  await expect(summary).toContainText('Everyday · ••0067');
  await expect(dialog).toContainText('Only the last 2 digits');
  await expect(dialog).not.toContainText('Which amount was paid?');
  await page.screenshot({ path: '.local/qa/receipt-ending-review.png' });
  await click('Close dialog');
  await api('/accounts', { name: 'Savings', type: 'savings', account_last_four: '3367' });
  await page.reload();
  await capture('Paid 75 to Sample Cafe debited from 432101 XXXXXXXX67');
  await expect(dialog).toContainText('Several accounts or cards end in 67');
  await expect(dialog.getByRole('button', { name: /Everyday.*0067/ })).toBeVisible();
  await page.screenshot({ path: '.local/qa/receipt-ending-choices.png' });
  await dialog.getByRole('button', { name: /Savings.*3367/ }).tap();
  await expect(summary).toContainText('Savings · ••3367');
  await click('Close dialog');
  await capture('Paid ₹75 to Sample Cafe from A/c XXXX0067');
  await expect(summary).toContainText('Everyday · ••0067');
  expect((await snapshot()).transactions).toHaveLength(0);
});

test('checks both receipt totals and keeps the rupee sign out of the digits', async ({ page }) => {
  const { dialog, panel, click, snapshot, approve, api } = await workspace(page, 242);
  await api('/accounts', { name: 'Savings', type: 'savings', account_last_four: '3456' });
  await page.goto('/transactions');
  let readers = 0;
  page.on('worker', (worker) => {
    if (worker.url().endsWith('/ocr/worker.min.js')) readers++;
  });
  // Synthetic receipts use fixed pixels. The full-page reader sees "33" on
  // both rows of rupee-3.png, including the currency symbol as a digit.
  async function scan(name: string) {
    await panel.getByRole('button', { name: 'Smart Add', exact: true }).tap();
    // Start loading before a file is selected. No extra worker on reopen.
    await expect.poll(() => readers).toBe(1);
    await dialog.getByLabel('Choose payment screenshot').setInputFiles({
      name,
      mimeType: 'image/png',
      buffer: readFileSync(new URL('./fixtures/' + name, import.meta.url)),
    });
  }
  await scan('unmarked-33.png');
  const summary = dialog.locator('.smart-preview');
  const amount = summary.getByRole('button', { name: /Edit amount/ });
  await expect(amount).toContainText('₹33.00');
  await expect(dialog).toContainText('Check the amount against your receipt.');
  await expect(dialog.getByRole('button', { name: 'Approve payment' })).toBeEnabled();
  await dialog.screenshot({ path: '.local/qa/smart-scan-review.png' });
  await amount.tap();
  await expect(dialog.getByLabel('Amount', { exact: true })).toHaveValue('33.00');
  await click('3');
  await click('8');
  await click('Continue');
  await expect(amount).toContainText('₹38.00');
  await click('Close dialog');

  await scan('conflicting-totals.png');
  await expect(dialog).toContainText('Which amount was paid?');
  await expect(dialog.getByRole('button', { name: '₹3.00', exact: true })).toBeVisible();
  await click('₹33.00');
  await expect(summary).toContainText('₹33.00');
  await click('Close dialog');

  await scan('rupee-3.png');
  await expect(summary).toContainText('₹3.00');
  expect(readers).toBe(1);
  await expect(summary).toContainText('30 Dec 2025');
  await expect(summary).toContainText('City Bus');
  await expect(summary).toContainText('Savings · ••3456');
  await expect(dialog.locator('.payment-reference')).toContainText('123456789012');
  expect((await snapshot()).transactions).toHaveLength(0);
  await approve();
  expect((await snapshot()).transactions).toMatchObject([
    { amount: 300, note: 'City Bus', date: '2025-12-30', payment_reference: '123456789012' },
  ]);
});

test('restores pending payments and learns across browsers without setup', async ({
  page,
  browser,
  baseURL,
}) => {
  const { panel, dialog, click, capture, approve, snapshot } = await workspace(page, 245);
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(r.postData() ?? '');
  });
  await page.goto('/transactions');
  await capture('INR 123 debited from A/c XX0199 to Swiggy. Avl bal INR 991122');
  await click('Everyday');
  await approve();
  await capture('Paid ₹90 to Uber');
  await click('Keep for later');
  await expect(dialog).toBeHidden();
  await expect(panel).toContainText('Uber');
  expect(writes.join(' ')).not.toContain('991122');
  expect(writes.join(' ')).not.toContain('debited from');
  expect(
    await page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name)),
  ).not.toContain('folio-activity');

  const clean = await browser.newContext({ baseURL });
  try {
    await clean.addCookies(await page.context().cookies());
    const fresh = await clean.newPage();
    await fresh.goto('/transactions');
    const activity = fresh.getByRole('region', { name: 'Smart Activity' });
    await expect(activity).toContainText('Uber');
    await activity.getByRole('button', { name: 'Smart Add', exact: true }).click();
    const modal = fresh.getByRole('dialog');
    await modal
      .getByLabel('Payment message or sentence')
      .fill('INR 200 debited from A/c XX0199 to Swiggy');
    await modal.getByRole('button', { name: 'Review payment' }).click();
    await expect(modal.locator('.smart-preview')).toContainText('Everyday · Food');
    await modal.getByRole('button', { name: 'Edit details' }).click();
    await modal.getByRole('button', { name: /Category.*Food/ }).click();
    await modal.getByRole('button', { name: 'Shopping', exact: true }).click();
    await modal.getByRole('button', { name: 'Approve payment' }).click();
    await expect(modal).toBeHidden();
  } finally {
    await clean.close();
  }
  await page.reload();
  await capture('INR 201 debited from A/c XX0199 to Swiggy');
  await expect(dialog.locator('.smart-preview')).toContainText('Everyday · Shopping');
  expect((await snapshot()).transactions).toHaveLength(2);
});

test('moves old browser data only on request and drops legacy merchant account defaults', async ({
  page,
}) => {
  const { panel, bank, dialog, capture, click } = await workspace(page, 246);
  const { user } = await (await page.request.get('/api/v1/auth/status')).json();
  const key = JSON.stringify([user.id, user.created_at, 'INR']);
  await page.goto('/');
  await page.evaluate(
    ({ key, account }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('folio-activity', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('inboxes');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('inboxes', 'readwrite');
          tx.objectStore('inboxes').put(
            {
              drafts: [
                {
                  id: crypto.randomUUID(),
                  source: 'text',
                  date: '2025-01-01',
                  kind: 'expense',
                  amount: 5500,
                  category: 'cat_food',
                  account: '',
                  destination: '',
                  related: '',
                  mask: '',
                  note: 'Local cafe',
                  merchant: 'local cafe',
                  warning: '',
                  recurring: false,
                },
              ],
              memory: {
                accounts: { '0013': account },
                merchants: { 'expense/swiggy': { category: 'cat_shopping', account } },
              },
              learning: true,
            },
            key,
          );
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    { key, account: bank.id },
  );
  await page.goto('/transactions');
  const move = panel.getByRole('button', { name: 'Move to workspace' });
  await expect(move).toBeVisible();
  await expect(panel.locator('.smart-open')).toHaveCount(0);
  await page.route(
    '**/api/v1/activity/inbox',
    (route) => route.fulfill({ status: 503, json: {} }),
    { times: 1 },
  );
  await move.click();
  await expect(panel.getByRole('alert')).toContainText('Could not finish moving');
  await move.click();
  await expect(panel).toContainText('Local cafe');
  await expect(move).toBeHidden();
  await page.reload();
  await expect(panel).toContainText('Local cafe');
  await expect(move).toBeHidden();
  await capture('Paid ₹100 to Swiggy');
  await expect(dialog).toContainText('Which account did you pay from?');
  await click('Everyday');
  await expect(dialog.locator('.smart-preview')).toContainText('Everyday · Shopping');
  await click('Close dialog');
  await capture('Paid ₹101 to Swiggy from A/c XX0013');
  await expect(dialog.locator('.smart-preview')).toContainText('Everyday · Shopping');
});
