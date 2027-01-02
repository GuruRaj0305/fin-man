import { strict as assert } from 'node:assert';
import { readFileSync, accessSync } from 'node:fs';
import { experimental_readRawConfig as config } from 'wrangler';

const read = (path) => config({ config: path }).rawConfig;
const worker = read('apps/api/wrangler.smart.toml');
const pages = read('.local/smart-pages/wrangler.toml');
const original = read('apps/api/wrangler.toml');
assert.equal(worker.name, 'folio-finance-smart-api');
assert.equal(worker.vars.APP_ORIGIN, 'https://foliosmart.app');
const android = readFileSync('android/src/in/gururajhr/folio/Vault.java', 'utf8');
assert.ok(android.includes(`static final String ORIGIN = "${worker.vars.APP_ORIGIN}";`));
assert.equal(worker.vars.ENVIRONMENT, 'production');
assert.equal(worker.workers_dev, false);
assert.equal(worker.preview_urls, false);
assert.ok(!worker.route && !worker.routes?.length);
const [live] = original.d1_databases;
assert.deepEqual(worker.d1_databases, [
  { binding: 'DB', database_name: 'folio-finance', database_id: live.database_id },
]);
assert.equal(pages.name, 'folio-finance-smart');
assert.equal(pages.pages_build_output_dir, './dist');
assert.deepEqual(pages.services, [{ binding: 'API', service: worker.name }]);
assert.deepEqual(pages.env.preview.services, []);
const dir = '.local/smart-pages/dist/';
assert.ok(
  readFileSync(dir + 'index.html', 'utf8').includes(
    '<title>Folio Smart · Personal finance</title>',
  ),
);
const manifest = JSON.parse(readFileSync(dir + 'manifest.webmanifest', 'utf8'));
assert.equal(manifest.short_name, 'Folio Smart');
assert.equal(manifest.share_target.action, '/receive-payment');
for (const path of [
  'sw.js',
  'index.html',
  '_routes.json',
  'receive-payment.js',
  'ocr/worker.min.js',
  'ocr/tesseract-core-lstm.wasm.js',
  'ocr/tesseract-core-simd-lstm.wasm.js',
  'ocr/eng.traineddata.gz',
  'folio-smart.apk',
])
  accessSync(dir + path);
console.log('Verified Smart-only Cloudflare targets, shared D1 binding and release files.');
