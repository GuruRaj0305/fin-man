// Local recovery for a pre-OTP workspace without a signed-in device.
// Use a private SQL file to keep the number out of shell and process arguments.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { root, workerEnvironment } from './runtime.mjs';

function execute(args) {
  const result = spawnSync(
    process.execPath,
    [
      root + 'node_modules/wrangler/bin/wrangler.js',
      'd1',
      'execute',
      'DB',
      '--local',
      '--json',
      ...args,
    ],
    { cwd: root + 'apps/api', env: workerEnvironment(), encoding: 'utf8' },
  );
  if (result.status !== 0)
    throw new Error(
      'Local D1 operation failed. Check the migration and whether the number is already in use.',
    );
  return JSON.parse(result.stdout)[0].results;
}

const accounts = execute([
  '--command',
  'SELECT id,name FROM users WHERE mobile IS NULL ORDER BY id',
]);
if (!accounts.length) {
  console.log('No local workspaces need a mobile number.');
} else {
  console.table(accounts);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const id = await prompt.question('Local workspace ID (blank to cancel) ');
    if (id) {
      const account = accounts.find((row) => String(row.id) === id);
      if (!account) throw new Error('Choose an unlinked workspace ID.');
      const mobile = (await prompt.question('Confirmed 10-digit Indian mobile number ')).trim();
      if (!/^[6-9][0-9]{9}$/.test(mobile)) throw new Error('Invalid Indian mobile number.');
      if (
        (await prompt.question(
          `Allow the owner of •••• ${mobile.slice(-4)} to claim local workspace ${id} after OTP verification? Type LINK `,
        )) === 'LINK'
      ) {
        const folder = mkdtempSync(root + '.local/enrollment-');
        try {
          const file = folder + '/reserve.sql';
          writeFileSync(
            file,
            `UPDATE users SET mobile='${mobile}' WHERE id=${account.id} AND mobile IS NULL AND mobile_verified_at IS NULL RETURNING id;`,
            { mode: 0o600 },
          );
          if (execute(['--file', file]).length !== 1)
            throw new Error('Workspace has already been linked.');
          console.log('Number reserved. Sign in with this number and verify its OTP to finish.');
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
      }
    }
  } finally {
    prompt.close();
  }
}
