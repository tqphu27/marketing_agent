const { execFile } = require('node:child_process');
const { join } = require('node:path');
const { readTrialCase, storeTrialCase, trialCases, trialGroups, groupOf } = require('../dist/cli/chat-trial-cases');

/** The trial itself, as the owner runs it, with the fake chat model. */
const run = (...args) => new Promise((resolve) => {
  execFile(process.execPath, ['-r', join(__dirname, 'fake-chat-model.cjs'), join(__dirname, '../dist/cli/chat-trial.js'), '--model', 'openai/fake', ...args],
    { env: { ...process.env, AI_DEFAULT_ROUTE: '' }, maxBuffer: 20_000_000 }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
});

test('every case has its own name and reads back as it was written', () => {
  expect(new Set(trialCases.map((sample) => sample.name)).size).toBe(trialCases.length);
  for (const sample of trialCases) expect(readTrialCase(storeTrialCase(sample))).toEqual(sample);
});

// The food group is left out: one of its cases needs a second model to grade it.
test.each(Object.keys(trialGroups).filter((group) => group !== 'quan_an'))('group %s runs on its own brands', async (group) => {
  const own = trialCases.filter((sample) => groupOf(sample) === group);
  const { stdout, stderr } = await run('--group', group);
  expect(stderr).toBe('');
  for (const sample of own) expect(stdout).toContain(` ${sample.name} (`);
  expect(stdout).toContain(`Nhóm ${trialGroups[group]} (--group ${group})`);
  expect(stdout).not.toContain('chat không chạy');
  expect(stdout).not.toContain('Lời gọi lỗi');
}, 180_000);

test('an unknown group is refused before anything is made', async () => {
  const { code, stderr } = await run('--group', 'khong-co');
  expect(code).toBe(1);
  expect(stderr).toContain('Không có nhóm');
});
