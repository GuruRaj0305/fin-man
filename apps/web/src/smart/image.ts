import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import { needsOriginalReceipt } from './parse';
import { readReceipt } from './receipt';
import type { Progress } from './reader';

export function openWorker(report: Progress) {
  // Tesseract 6 reports some language-load failures only via errorHandler.
  return new Promise<Worker>((resolve, reject) => {
    createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: '/ocr/worker.min.js',
      corePath: '/ocr',
      langPath: '/ocr',
      workerBlobURL: false,
      cacheMethod: 'write',
      cachePath: 'folio-eng-4.0.0-best-int',
      errorHandler: reject,
      logger: ({ status, progress }) => {
        if (status === 'recognizing text')
          report({ label: 'Reading screenshot…', percent: Math.round(progress * 100) });
      },
    }).then(resolve, reject);
  });
}

function darkBackground(bitmap: ImageBitmap) {
  const sample = document.createElement('canvas');
  sample.width = sample.height = 24;
  const ctx = sample.getContext('2d')!;
  if (!('filter' in ctx)) return false;
  ctx.drawImage(bitmap, 0, 0, 24, 24);
  const pixels = ctx.getImageData(0, 0, 24, 24).data;
  let dark = 0;
  for (let i = 0; i < pixels.length; i += 4)
    if (pixels[i + 3] > 240 && pixels[i] + pixels[i + 1] + pixels[i + 2] < 300) dark++;
  return dark > 24 * 24 * 0.75;
}

async function recognize(
  worker: Worker,
  bitmap: ImageBitmap,
  signal: AbortSignal,
  report: Progress,
  dark: boolean,
) {
  const canvas = document.createElement('canvas');
  // Avoid enlarging already legible phone screenshots. Keep the original
  // resolution limits for small text and for the unfiltered fallback.
  const scale = Math.min(
    2,
    1440 / bitmap.width,
    3000 / bitmap.height,
    dark ? Math.max(1, 1080 / bitmap.width) : 2,
  );
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  // Invert once instead of asking the engine to retry each light-on-dark line.
  // Keep the original pixels for the independent glyph and amount checks.
  let input = canvas;
  if (dark) {
    input = document.createElement('canvas');
    input.width = canvas.width;
    input.height = canvas.height;
    const out = input.getContext('2d')!;
    out.filter = 'grayscale(1) contrast(2) invert(1)';
    out.drawImage(canvas, 0, 0);
  }

  // The last receipt may have ended in digit-only, single-line mode.
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    tessedit_char_whitelist: '',
  });
  signal.throwIfAborted();
  const { data } = await worker.recognize(input, {}, { text: true, blocks: true });
  signal.throwIfAborted();
  report({ label: 'Checking payment details…' });
  const result = await readReceipt(ctx, data, worker, signal);
  return { result, confidence: data.confidence };
}

export async function scan(worker: Worker, file: File, signal: AbortSignal, report: Progress) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw new Error('Choose a PNG, JPEG or WebP screenshot.');
  const bitmap = await createImageBitmap(file);
  try {
    signal.throwIfAborted();
    if (darkBackground(bitmap)) {
      const { result, confidence } = await recognize(worker, bitmap, signal, report, true);
      if (!needsOriginalReceipt(result.text, confidence)) return result;
      signal.throwIfAborted();
    }
    return (await recognize(worker, bitmap, signal, report, false)).result;
  } finally {
    bitmap.close();
  }
}
