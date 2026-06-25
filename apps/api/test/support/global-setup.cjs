const { execSync } = require('node:child_process');
const { resolve } = require('node:path');

/** Brings the test database up to date once per run. */
module.exports = async () => {
  const url =
    process.env.TEST_DATABASE_URL ??
    'postgresql://haulboard:haulboard@localhost:5470/haulboard_test';
  if (!/test|haulboard_\w+/.test(new URL(url).pathname)) {
    throw new Error(`Refusing to run tests against ${new URL(url).pathname}`);
  }
  execSync('pnpm exec prisma migrate deploy', {
    cwd: resolve(__dirname, '../../../../packages/db'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
};
