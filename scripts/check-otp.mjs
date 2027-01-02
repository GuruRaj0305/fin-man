// Wrangler supplies secret names only. Never copy provider values into CI.
import { readFileSync } from 'node:fs';
const names = new Set(JSON.parse(readFileSync(0, 'utf8')).map((secret) => secret.name));
const missing = ['SESSION_SECRET', 'FAST2SMS_API_KEY'].filter((key) => !names.has(key));
if (!names.has('FAST2SMS_WHATSAPP_OTP_ID') && !names.has('FAST2SMS_OTP_ID'))
  missing.push('FAST2SMS_WHATSAPP_OTP_ID or FAST2SMS_OTP_ID');
if (missing.length)
  throw new Error('Missing Worker secrets for mobile sign-in: ' + missing.join(', '));
