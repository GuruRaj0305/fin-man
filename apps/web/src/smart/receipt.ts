import { PSM, type Bbox, type Page, type Worker } from 'tesseract.js';

// A rupee sign and a 3 can produce identical OCR text, even on both copies
// of the total. Look for the two separate bars at the top of the first glyph
// before excluding it. A bare number must keep its first digit.
function rupeeDigits(ctx: CanvasRenderingContext2D, { x0, y0, x1, y1 }: Bbox) {
  const margin = 3;
  const height = y1 - y0;
  const width = x1 - x0;
  if (height < 12 || width < height * 0.8 || x0 < margin) return;
  // Sample the background just outside the text for light and dark receipts.
  const stride = width + margin;
  const { data } = ctx.getImageData(x0 - margin, y0, stride, height);
  const lightness = (i: number) => (data[i] + data[i + 1] + data[i + 2]) / 3;
  const dark = lightness(0) < 128;
  const ink = (x: number, y: number) => {
    const value = lightness((stride * y + x + margin) * 4);
    return dark ? value > 128 : value < 128;
  };
  // Split on blank columns so we never crop through a digit.
  const glyphs = [];
  let start = 0;
  for (let x = 0; x <= width; x++) {
    let blank = true;
    for (let y = 0; x < width && y < height; y++) {
      if (ink(x, y)) {
        blank = false;
        break;
      }
    }
    if (!blank) continue;
    if (x > start) glyphs.push({ start, end: x });
    start = x + 1;
  }
  if (glyphs.length < 2) return;
  // Adjacent bold digits can touch after scaling. A merged pair (e.g. 11)
  // must never count as a single digit when validating the second pass.
  if (glyphs.some(({ start, end }) => end - start > height)) return;
  const sign = glyphs[0];
  const size = sign.end - sign.start;
  if (size < height * 0.35 || size > height * 0.9) return;
  let bars = 0;
  let previous = false;
  for (let y = 0; y < height * 0.42; y++) {
    let count = 0;
    for (let x = sign.start; x < sign.end; x++) if (ink(x, y)) count++;
    const full = count >= size * 0.85;
    if (full && !previous) bars++;
    previous = full;
  }
  if (bars !== 2) return;

  const digits = document.createElement('canvas');
  const left = glyphs[1].start;
  const pad = Math.round(height / 3);
  digits.width = width - left + pad * 2;
  digits.height = height + pad * 2;
  const out = digits.getContext('2d')!;
  out.fillStyle = 'white';
  out.fillRect(0, 0, digits.width, digits.height);
  if (dark) out.filter = 'invert(1)';
  out.drawImage(ctx.canvas, x0 + left, y0, width - left, height, pad, pad, width - left, height);
  return { digits, length: glyphs.length - 1 };
}

export async function readReceipt(
  ctx: CanvasRenderingContext2D,
  page: Page,
  worker: Worker,
  signal: AbortSignal,
) {
  const lines = page.blocks?.flatMap((b) => b.paragraphs.flatMap((p) => p.lines)) ?? [];
  const paid = lines.find((l) => /\bpaid\s+to\b/i.test(l.text));
  const debit = lines.find((l) => /\bdebited\s+from\b/i.test(l.text));
  if (!paid || !debit || paid.bbox.y1 >= debit.bbox.y0)
    return { text: page.text.trim(), confirmAmount: false };

  // A coloured status banner sometimes comes back as one large word.
  // Recover the status and date separately without changing the account row.
  let header = '';
  if (
    !/\b(?:transaction|payment) successful\b/i.test(page.text) &&
    paid.bbox.y0 > 0 &&
    paid.bbox.y0 < ctx.canvas.height / 2
  ) {
    const top = document.createElement('canvas');
    top.width = ctx.canvas.width;
    top.height = paid.bbox.y0;
    const out = top.getContext('2d')!;
    out.filter = 'grayscale(1) contrast(2) invert(1)';
    out.drawImage(ctx.canvas, 0, 0);
    const { data } = await worker.recognize(top);
    signal.throwIfAborted();
    header = data.text.trim();
  }

  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
    tessedit_char_whitelist: '0123456789.,',
  });
  let verified = 0;
  // Search the right column just below each label. Use the label height
  // so the search scales with text size and stays clear of reference IDs.
  for (const label of [paid, debit]) {
    const { bbox } = label;
    const line = lines.find(
      ({ bbox: box }) =>
        box.x0 > ctx.canvas.width * 0.5 &&
        box.x1 > ctx.canvas.width * 0.8 &&
        box.y0 >= bbox.y1 &&
        (label === debit || box.y1 <= debit.bbox.y0) &&
        box.y0 < bbox.y1 + (bbox.y1 - bbox.y0) * 4,
    );
    if (!line) continue;
    const crop = rupeeDigits(ctx, line.bbox);
    if (!crop) continue;
    signal.throwIfAborted();
    const { data } = await worker.recognize(crop.digits);
    signal.throwIfAborted();
    const value = data.text.trim();
    // Count separators too. A lost decimal point can change the amount 100-fold.
    if (value.length !== crop.length || !/^\d[\d,.]*$/.test(value)) continue;
    line.text = '₹' + value;
    if (data.confidence >= 80) verified++;
  }
  // Keep each reading. Different totals go through the usual amount picker.
  const text = [header, ...lines.map((l) => l.text.trim())].join('\n').trim();
  return { text, confirmAmount: verified < 2 };
}
