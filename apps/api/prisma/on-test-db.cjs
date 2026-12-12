const { spawnSync } = require('node:child_process');

const { DATABASE_URL, TEST_DATABASE_URL } = process.env;
const commands = {
  migrate: [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
  seed: [require.resolve('tsx/cli'), 'prisma/seed.ts'],
};
const command = commands[process.argv[2]];
if (!TEST_DATABASE_URL || TEST_DATABASE_URL === DATABASE_URL || !command) {
  console.error('TEST_DATABASE_URL phải trỏ tới database kiểm thử riêng.');
  process.exit(1);
}
const result = spawnSync(process.execPath, command, {
  env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
  stdio: 'inherit',
});
process.exitCode = result.status ?? 1;
