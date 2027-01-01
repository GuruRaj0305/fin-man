// Wrangler supplies secret names only. Never copy provider values into CI.
import { readFileSync } from 'node:fs';
const names = new Set(JSON.parse(readFileSync(0, 'utf8')).map((secret) => secret.name));
for (const key of ['SESSION_SECRET', 'FAST2SMS_API_KEY', 'FAST2SMS_OTP_ID']) {
  if (!names.has(key))
    throw new Error('Configure the Worker secret ' + key + ' before releasing mobile sign-in.');
}
