import { afterEach, expect, it, vi } from 'vitest';
import { needsOriginalReceipt } from '../../apps/web/src/smart/parse';
import { ScreenshotReader } from '../../apps/web/src/smart/reader';

const { scan, terminate, openWorker } = vi.hoisted(() => {
  const terminate = vi.fn();
  return {
    terminate,
    openWorker: vi.fn(async () => ({ terminate })),
    scan: vi.fn(async () => ({ text: 'Paid ₹75', confirmAmount: false })),
  };
});
vi.mock('../../apps/web/src/smart/image', () => ({ scan, openWorker }));

const file = new File([], 'sample.png', { type: 'image/png' });
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('shares a preload across scans and releases the reader after a minute of inactivity', async () => {
  vi.useFakeTimers();
  const reader = new ScreenshotReader();
  const signal = new AbortController().signal;
  reader.warm();
  reader.warm();
  await reader.scan(file, signal, vi.fn());
  await vi.advanceTimersByTimeAsync(50_000);
  await reader.scan(file, signal, vi.fn());
  await vi.advanceTimersByTimeAsync(50_000);
  expect(openWorker).toHaveBeenCalledTimes(1);
  expect(scan).toHaveBeenCalledTimes(2);
  expect(terminate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(terminate).toHaveBeenCalledTimes(1);
});

it('cancels a stuck scan and starts the next one with a fresh worker', async () => {
  const reader = new ScreenshotReader();
  const job = new AbortController();
  scan.mockImplementationOnce(() => new Promise(() => {}));
  const first = reader.scan(file, job.signal, vi.fn());
  await vi.waitFor(() => expect(scan).toHaveBeenCalledOnce());
  job.abort();
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  expect(terminate).toHaveBeenCalledOnce();
  await expect(reader.scan(file, new AbortController().signal, vi.fn())).resolves.toMatchObject({
    text: 'Paid ₹75',
  });
  expect(openWorker).toHaveBeenCalledTimes(2);
  reader.close();
});

it('retries a failed warm-up on file selection', async () => {
  const reader = new ScreenshotReader();
  openWorker.mockRejectedValueOnce(new Error('Offline'));
  reader.warm();
  await vi.waitFor(() => expect(openWorker).toHaveBeenCalledOnce());
  await reader.scan(file, new AbortController().signal, vi.fn());
  expect(openWorker).toHaveBeenCalledTimes(2);
  reader.close();
});

it('rechecks low confidence and incomplete receipts without discarding warnings', () => {
  const text =
    'Payment successful\n30 Dec 2025\nPaid to\nCity Bus\n₹3\nDebited from\nXXXX3456\n₹3\nUTR 123456789012';
  expect(needsOriginalReceipt(text, 95)).toBe(false);
  expect(needsOriginalReceipt(text, 60)).toBe(true);
  for (const part of ['successful', '30 Dec 2025', 'City Bus', 'XXXX3456', 'UTR']) {
    expect(needsOriginalReceipt(text.replace(part, ''), 95), part).toBe(true);
  }
  expect(needsOriginalReceipt('Payment failed', 30)).toBe(false);
  expect(needsOriginalReceipt('Your OTP is 123456', 30)).toBe(false);
});
