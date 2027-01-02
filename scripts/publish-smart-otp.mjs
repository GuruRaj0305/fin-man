// Send only OTP credentials over stdin. Never upload the whole development environment.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { spawn } from 'node:child_process';
import { root } from './runtime.mjs';

const settings = parseEnv(readFileSync(root + 'apps/api/.env', 'utf8'));
const keys = ['FAST2SMS_API_KEY', 'FAST2SMS_WHATSAPP_OTP_ID', 'FAST2SMS_OTP_ID'];
const values = Object.fromEntries(
  keys.map((key) => [key, settings[key]?.trim()]).filter(([, value]) => value),
);
if (!values.FAST2SMS_API_KEY || !(values.FAST2SMS_WHATSAPP_OTP_ID || values.FAST2SMS_OTP_ID)) {
  throw new Error(
    'Add a Fast2SMS API key and at least one Smart OTP template ID to apps/api/.env. Nothing was uploaded.',
  );
}
if (values.FAST2SMS_WHATSAPP_OTP_ID === values.FAST2SMS_OTP_ID)
  throw new Error('WhatsApp and SMS require different Smart OTP template IDs.');
const worker = spawn(
  process.execPath,
  [
    root + 'scripts/worker.mjs',
    'secret',
    'bulk',
    '--config',
    'wrangler.smart.toml',
    '--name',
    'folio-finance-smart-api',
  ],
  { stdio: ['pipe', 'inherit', 'inherit'] },
);
worker.stdin.end(JSON.stringify(values));
worker.on('close', (code) => {
  process.exitCode = code ?? 1;
});
