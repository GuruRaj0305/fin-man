// Wrangler supplies secret names only. Never copy provider values into CI.
import { readFileSync } from 'node:fs';
const names = new Set(JSON.parse(readFileSync(0, 'utf8')).map((secret) => secret.name));
const missing = ['SESSION_SECRET', 'FAST2SMS_API_KEY', 'FAST2SMS_OTP_ID'].filter(
  (key) => !names.has(key),
);
if (missing.length)
  throw new Error('Missing Worker secrets for mobile sign-in: ' + missing.join(', '));
