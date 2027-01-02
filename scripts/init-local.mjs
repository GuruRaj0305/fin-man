import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { parseEnv } from 'node:util';
const path = new URL('../apps/api/.env', import.meta.url);
const legacy = new URL('.dev.vars', path);
const template = readFileSync(new URL('.env.example', path), 'utf8');
if (existsSync(legacy)) {
  if (existsSync(path))
    throw new Error(
      'Both apps/api/.dev.vars and .env exist. Merge them into .env before starting Wrangler.',
    );
  renameSync(legacy, path);
}
if (!existsSync(path)) {
  writeFileSync(
    path,
    template.replace(/^SESSION_SECRET=.*/m, 'SESSION_SECRET=' + randomBytes(48).toString('hex')),
    { mode: 0o600, flag: 'wx' },
  );
} else {
  chmodSync(path, 0o600);
  const current = parseEnv(readFileSync(path, 'utf8'));
  const missing = Object.keys(parseEnv(template)).filter(
    (key) => key.startsWith('FAST2SMS_') && !(key in current),
  );
  if (missing.length)
    appendFileSync(
      path,
      '\n# Fast2SMS Smart OTP templates (optional on localhost)\n' +
        missing.map((key) => key + '=\n').join(''),
    );
}
console.log('Private local settings are ready in apps/api/.env.');
