import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

// Tesseract expects a fixed language file name. Serve its worker, WASM and
// English model from the same origin. The worker selects one core at runtime.
export function ocrAssets(): Plugin {
  const resolve = createRequire(import.meta.url).resolve;
  const files = new Map([
    ['ocr/worker.min.js', resolve('tesseract.js/dist/worker.min.js')],
    ['ocr/worker.min.js.LICENSE.txt', resolve('tesseract.js/dist/worker.min.js.LICENSE.txt')],
    ['ocr/tesseract-core-lstm.wasm.js', resolve('tesseract.js-core/tesseract-core-lstm.wasm.js')],
    [
      'ocr/tesseract-core-simd-lstm.wasm.js',
      resolve('tesseract.js-core/tesseract-core-simd-lstm.wasm.js'),
    ],
    // Previously installed PWAs may still request the original URL until updated.
    ['ocr/core.wasm.js', resolve('tesseract.js-core/tesseract-core-lstm.wasm.js')],
    ['ocr/LICENSE', resolve('tesseract.js-core/LICENSE')],
    ['ocr/eng.traineddata.gz', resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')],
  ]);
  return {
    name: 'folio-ocr-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = files.get(req.url?.slice(1) ?? '');
        if (!path) return next();
        res.setHeader(
          'Content-Type',
          path.endsWith('.js') ? 'application/javascript' : 'application/octet-stream',
        );
        res.end(readFileSync(path));
      });
    },
    generateBundle() {
      for (const [fileName, path] of files)
        this.emitFile({ type: 'asset', fileName, source: readFileSync(path) });
    },
  };
}
