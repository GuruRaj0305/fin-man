import { createWorker, OEM, PSM } from 'tesseract.js';
import { readReceipt } from './receipt';

export async function scan(file: File, signal: AbortSignal, onProgress: (label: string) => void) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw new Error('Choose a PNG, JPEG or WebP screenshot.');
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  // Excessive enlargement of phone receipts can turn ₹ into a digit and distort account masks.
  const scale = Math.min(2, 1440 / bitmap.width, 3000 / bitmap.height);
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  signal.throwIfAborted();
  onProgress('Loading the on-device reader…');
  let checking = false;
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/core.wasm.js',
    langPath: '/ocr',
    workerBlobURL: false,
    cacheMethod: 'none',
    // The rejected job is handled by the capture dialog.
    errorHandler: () => {},
    logger: ({ status, progress }) => {
      if (!checking && status === 'recognizing text')
        onProgress('Reading screenshot · ' + Math.round(progress * 100) + '%');
    },
  });
  const stop = () => void worker.terminate();
  signal.addEventListener('abort', stop, { once: true });
  try {
    signal.throwIfAborted();
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
    signal.throwIfAborted();
    checking = true;
    onProgress('Checking payment details…');
    return await readReceipt(ctx, data, worker, signal);
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}
