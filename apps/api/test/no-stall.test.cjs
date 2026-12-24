require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { maxModelCallsPerPost } = require('@campaign/shared');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { JobsService, queues } = require('../dist/modules/jobs/jobs.service');
const { VideoWorkflow } = require('../dist/modules/assistant/video-workflow');
const { statusText } = require('../dist/modules/owner-chat/chat-context');
const { AllowanceError, MODEL_CLIENT } = require('../dist/modules/knowledge/model-client');
const { ModelGateway } = require('../dist/modules/knowledge/model-gateway');
const { setup } = require('../dist/setup');

jest.setTimeout(40_000);

let app;
let config;
let database;
let jobs;
let workflow;
const fakeModel = { readyFor: () => true, complete: async () => { throw new Error('Test này không được gọi mô hình.'); } };
const story = 'Mẹ chỉ mình đợi khách gọi mới tráng bánh. Hôm ấy, một khách ngồi gần bếp khen chiếc bánh còn nghi ngút khói.';
const good = {
  script_write: { hook: 'Bánh cuốn ở đây tráng từng mẻ nhỏ.', story: 'Mẹ dặn đợi khách gọi mới tráng bánh.', visit: 'Ghé 24 Nguyễn Thiện Thuật nhé.' },
  caption_write: { caption: 'Bánh cuốn nóng tráng khi khách gọi.', hashtags: [] },
};
const priced = { ...good.script_write, hook: 'Hôm nay chỉ 19.000 đồng.' };
const usage = { model: 'claude-opus-5-5', inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 100, latencyMs: 10 };
const hour = 3_600_000;

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: true, FEATURE_CREATOR_MARKET: false })
    .overrideProvider(MODEL_CLIENT).useValue(fakeModel)
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
  jobs = app.get(JobsService);
  workflow = app.get(VideoWorkflow);
  await database.jobRun.updateMany({ where: { state: 'queued' }, data: { state: 'cancelled_no_charge' } });
  await database.$executeRaw`DELETE FROM pgboss.job WHERE name = 'assistant.video_workflow' AND state IN ('created', 'retry')`;
});
afterEach(() => { jest.restoreAllMocks(); });
afterAll(async () => { await app?.close(); });

async function until(read, label) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await delay(75);
  }
  throw new Error(`Không quan sát được ${label}.`);
}

/** A brand whose plan is approved. `model`: the tasks that go to the fake model; the rest use the template. */
async function shop({ model = ['script_write'], answer } = {}) {
  const email = `${randomUUID()}@no-stall.test`;
  const owner = await database.user.create({ data: { name: 'Chị Mai', email, role: 'brand_owner' } });
  const brand = await database.brand.create({ data: { name: 'Bếp Mộc', industry: 'fnb', members: { create: { userId: owner.id, role: 'brand_owner' } } } });
  const branch = await database.branch.create({ data: { brandId: brand.id, name: 'Bếp Mộc', address: '24 Nguyễn Thiện Thuật', areaCode: 'HCM' } });
  const menu = await database.menuItem.create({ data: { brandId: brand.id, name: 'Bánh cuốn nóng', priceVnd: 39000 } });
  const idea = await database.contentIdea.create({ data: {
    brandId: brand.id, menuItemId: menu.id, branchId: branch.id, personaName: owner.name, materialKey: 'banh-cuon.me-nho',
    topic: 'Tráng bánh theo mẻ nhỏ', keyMessage: 'Tráng bánh theo mẻ nhỏ để bánh tới bàn vẫn nóng.', scheduledAt: new Date(), credits: 10,
  } });
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits: 100, balanceAfter: 100 } });
  await database.brandMaterial.create({ data: { brandId: brand.id, key: idea.materialKey, confirmedById: owner.id, text: story } });
  for (const task of model) await database.aiRoute.create({ data: { task, scopeKey: brand.id, brandId: brand.id, provider: 'anthropic', model: 'claude-opus-5-5', effort: 'low', enabled: true, updatedById: owner.id } });
  const calls = [];
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (ask) => {
    if (ask.brandId === brand.id) calls.push(ask);
    return { data: await answer(ask, calls), usage };
  });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  const sample = { brand, idea, owner, agent, menu, calls };
  await database.$transaction((tx) => workflow.enqueue(tx, brand.id, idea.id, 'plan_draft'));
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  return sample;
}
const cardFor = (sample, kind) => until(() => database.actionCard.findFirst({ where: { brandId: sample.brand.id, kind, state: 'pending' } }), `thẻ ${kind}`);
const act = (sample, card, action, key = randomUUID()) => sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', key).send({ action });
const runOf = (sample, kind) => database.jobRun.findUnique({ where: { ideaId_kind: { ideaId: sample.idea.id, kind } } });
const charges = (sample) => database.creditLedger.findMany({ where: { accountId: sample.brand.id, type: 'charge' } });
const inState = (sample, kind, state) => until(async () => { const run = await runOf(sample, kind); return run?.state === state ? run : null; }, `${kind} ở ${state}`);
const messages = (sample, part) => database.chatMessage.count({ where: { brandId: sample.brand.id, text: { contains: part } } });
const working = async (sample) => (await sample.agent.get(`/api/v1/brands/${sample.brand.id}/chat`).expect(200)).body.working ?? null;
/** Leaves a step as an old server did: queued, with nothing in pg-boss that would ever run it. */
async function strand(run, ago = 24 * hour) {
  await database.$executeRaw`DELETE FROM pgboss.job WHERE name = ${queues.videoWorkflow} AND data->>'jobRunId' = ${run.id}`;
  await database.jobRun.update({ where: { id: run.id }, data: { stateEnteredAt: new Date(Date.now() - ago) } });
}
async function delivered(sample) {
  await cardFor(sample, 'asset_review');
  expect(await charges(sample)).toHaveLength(1);
  expect(await database.content.count({ where: { brandId: sample.brand.id } })).toBe(1);
  expect(await database.planItem.count({ where: { brandId: sample.brand.id } })).toBe(1);
}

test('three failed tries stop the post with a card that says why; the owner tries again and is charged once', async () => {
  let fixed = false;
  const sample = await shop({ answer: (ask) => (ask.task === 'script_judge' ? {} : fixed ? good.script_write : priced) });
  const card = await cardFor(sample, 'post_stopped');
  const run = await runOf(sample, 'script_write');
  expect(run).toMatchObject({ state: 'needs_review', attemptCount: 3 });
  expect(card.expiresAt).toEqual(run.waitUntil);
  const writes = sample.calls.filter((call) => call.task === 'script_write');
  expect(writes.map((call) => call.prompt.includes('Bản vừa viết chưa dùng được vì'))).toEqual([false, true, true]);
  expect(card.payload.body.text).toContain('Kịch bản không được nêu giá khác giá');
  expect(card.payload.body.text).toContain('Hồ sơ');
  expect(await charges(sample)).toHaveLength(0);
  // Nothing claims the team is still writing, and it is on the owner's list of things to do.
  expect(await working(sample)).toBeNull();
  expect((await sample.agent.get(`/api/v1/brands/${sample.brand.id}/todos`).expect(200)).body.data.map((row) => row.cardId)).toContain(card.id);

  fixed = true;
  const key = randomUUID();
  await Promise.all([act(sample, card, 'primary', key).expect(200), act(sample, card, 'primary', key).expect(200)]);
  await delivered(sample);
  expect((await runOf(sample, 'script_write')).id).toBe(run.id);
});

test('the owner drops a stopped post: every step ends, nothing is charged', async () => {
  const sample = await shop({ answer: (ask) => (ask.task === 'script_judge' ? {} : priced) });
  await act(sample, await cardFor(sample, 'post_stopped'), 'secondary').expect(200);
  expect((await runOf(sample, 'script_write')).state).toBe('cancelled_no_charge');
  expect((await database.planItem.findFirstOrThrow({ where: { brandId: sample.brand.id } })).status).toBe('cancelled');
  expect(await charges(sample)).toHaveLength(0);
});

test('a stopped caption is retried alone while the profile is the same, and from the script once it has changed', async () => {
  let fixed = false;
  const answer = (ask) => (ask.task === 'script_judge' ? {} : ask.task === 'caption_write' && !fixed ? { caption: 'Hôm nay chỉ 19.000 đồng.', hashtags: [] } : good[ask.task]);
  const same = await shop({ model: ['script_write', 'caption_write'], answer });
  const sameCard = await cardFor(same, 'post_stopped');
  const changed = await shop({ model: ['script_write', 'caption_write'], answer });
  const changedCard = await cardFor(changed, 'post_stopped');
  await database.menuItem.update({ where: { id: changed.menu.id }, data: { priceVnd: 45000 } });
  fixed = true;
  await act(same, sameCard, 'primary').expect(200);
  await act(changed, changedCard, 'primary').expect(200);
  await delivered(same);
  await delivered(changed);
  expect(await database.jobAttempt.count({ where: { ideaId: same.idea.id, kind: 'script_write' } })).toBe(1);
  expect(await database.jobAttempt.count({ where: { ideaId: changed.idea.id, kind: 'script_write' } })).toBe(2);
});

test('out of allowance waits at once, tells the owner once, and goes on by itself after a grant', async () => {
  let left = false;
  const sample = await shop({ answer: (ask) => {
    if (ask.task === 'script_judge') return {};
    if (!left) throw new AllowanceError();
    return good.script_write;
  } });
  const run = await inState(sample, 'script_write', 'waiting_allowance');
  expect(sample.calls).toHaveLength(1);
  expect(run.waitUntil).not.toBeNull();
  expect(await messages(sample, 'hết hạn mức')).toBe(1);
  expect(await working(sample)).toBeNull();
  expect(statusText('waiting_allowance')).toContain('gói hết hạn mức');
  // Nothing is tried while there is still nothing to pay with.
  await workflow.resumeAllowance();
  expect((await runOf(sample, 'script_write')).state).toBe('waiting_allowance');
  expect(sample.calls).toHaveLength(1);

  left = true;
  await database.brandModelGrant.create({ data: { id: randomUUID(), brandId: sample.brand.id, microUsd: 1_000_000 } });
  await Promise.all([workflow.resumeAllowance(), workflow.resumeAllowance()]);
  await delivered(sample);
  expect(await messages(sample, 'đã có thêm hạn mức')).toBe(1);
});

test('the gateway names a spent allowance, so nothing takes it for a passing fault', async () => {
  const gateway = new ModelGateway({ ...config, ANTHROPIC_API_KEY: undefined, OPENAI_API_KEY: undefined, GOOGLE_GENERATIVE_AI_API_KEY: undefined }, database);
  gateway.adapters.anthropic = { ready: true, complete: async () => { throw new Error('Không được gọi.'); } };
  const brand = await database.brand.create({ data: { name: 'Hết hạn mức', industry: 'fnb' } });
  await expect(gateway.complete({ task: 'script_write', brandId: brand.id, provider: 'anthropic', model: 'claude-opus-5-5', system: 'a', prompt: 'b', schema: { type: 'object' }, maxTokens: 10, effort: 'low' }))
    .rejects.toBeInstanceOf(AllowanceError);
});

test('an allowance that never comes ends the post at its deadline without a charge', async () => {
  const sample = await shop({ answer: () => { throw new AllowanceError(); } });
  const run = await inState(sample, 'script_write', 'waiting_allowance');
  await database.jobRun.update({ where: { id: run.id }, data: { waitUntil: new Date(Date.now() - 1000) } });
  await workflow.expireWaits();
  expect((await runOf(sample, 'script_write')).state).toBe('cancelled_no_charge');
  expect(await messages(sample, 'chưa có thêm hạn mức')).toBe(1);
  expect(await charges(sample)).toHaveLength(0);
});

test('a fault that outlasts every retry reaches the dead letter queue, stops the post, and "Thử lại" delivers it once', async () => {
  let broken = true;
  const sample = await shop({ answer: (ask) => {
    if (ask.task === 'script_judge') return {};
    if (broken) throw new Error('mạng lỗi');
    return good.script_write;
  } });
  const run = await until(async () => { const row = await runOf(sample, 'script_write'); return row?.attemptCount ? row : null; }, 'lần chạy lỗi');
  expect(run.state).toBe('queued');
  // pg-boss still means to try again, so nothing is settled yet.
  await workflow.settleStuck(run.id);
  expect((await runOf(sample, 'script_write')).state).toBe('queued');
  // As pg-boss leaves it after the last retry: the job has failed for good and its copy is in the dead letter queue.
  await until(async () => (await database.$executeRaw`UPDATE pgboss.job SET state = 'failed', completed_on = now() WHERE name = ${queues.videoWorkflow} AND data->>'jobRunId' = ${run.id} AND state = 'retry'`) > 0, 'job chờ thử lại');
  await database.$transaction((tx) => jobs.send(tx, `${queues.videoWorkflow}.failed`, { jobRunId: run.id }));
  const card = await cardFor(sample, 'post_stopped');
  expect(await runOf(sample, 'script_write')).toMatchObject({ state: 'needs_review' });
  expect(card.payload.body.text).toContain('trục trặc');
  expect(card.payload.body.text).not.toContain('mạng lỗi');
  expect(await charges(sample)).toHaveLength(0);
  broken = false;
  await act(sample, card, 'primary').expect(200);
  await delivered(sample);
});

test('steps stuck since before this existed are queued once more; one lost again stops and tells its owner', async () => {
  const sample = await shop({ answer: (ask) => (ask.task === 'script_judge' ? {} : good.script_write) });
  await delivered(sample);
  const stuck = await database.contentIdea.create({ data: {
    brandId: sample.brand.id, menuItemId: sample.menu.id, personaName: 'Chị Mai', materialKey: sample.idea.materialKey,
    topic: 'Nước chấm mỗi sáng', keyMessage: 'Nước chấm được pha mới mỗi sáng.', scheduledAt: new Date(), credits: 10,
  } });
  const run = await database.jobRun.create({ data: { brandId: sample.brand.id, ideaId: stuck.id, kind: 'plan_draft', promptVersion: 'x', playbookVersion: 'x' } });
  await strand(run);
  await workflow.rescueStuck();
  await until(async () => (await database.jobRun.findUniqueOrThrow({ where: { id: run.id } })).state === 'committed', 'bài kẹt chạy lại');
  expect(await database.pipelineEvent.count({ where: { jobRunId: run.id, event: 'requeued' } })).toBe(1);

  const lost = await database.contentIdea.create({ data: { ...stuck, id: randomUUID(), topic: 'Bếp lúc năm giờ' } });
  const again = await database.jobRun.create({ data: { brandId: sample.brand.id, ideaId: lost.id, kind: 'plan_draft', promptVersion: 'x', playbookVersion: 'x' } });
  await strand(again);
  await database.pipelineEvent.create({ data: { brandId: sample.brand.id, ideaId: lost.id, jobRunId: again.id, kind: 'plan_draft', step: 'plan_draft', event: 'requeued', actor: 'system' } });
  await workflow.rescueStuck();
  expect((await database.jobRun.findUniqueOrThrow({ where: { id: again.id } })).state).toBe('needs_review');
  await cardFor(sample, 'post_stopped');
});

test('a post that stopped in silence before gets its card and its deadline, once', async () => {
  const sample = await shop({ answer: (ask) => (ask.task === 'script_judge' ? {} : priced) });
  const card = await cardFor(sample, 'post_stopped');
  await database.actionCard.update({ where: { id: card.id }, data: { state: 'expired' } });
  await database.jobRun.updateMany({ where: { ideaId: sample.idea.id, state: 'needs_review' }, data: { waitUntil: null } });
  await Promise.all([workflow.rescueStuck(), workflow.rescueStuck()]);
  await workflow.rescueStuck();
  expect(await database.actionCard.count({ where: { brandId: sample.brand.id, kind: 'post_stopped', state: 'pending' } })).toBe(1);
  expect((await runOf(sample, 'script_write')).waitUntil).not.toBeNull();
});

test('a price changed while the post was being made has it written again, not stopped', async () => {
  let sample = null;
  let moved = false;
  const answer = async (ask) => {
    if (ask.task === 'script_judge') return {};
    if (ask.task === 'caption_write' && !moved) {
      moved = true;
      await database.menuItem.updateMany({ where: { brandId: ask.brandId }, data: { priceVnd: 45000 } });
    }
    // Whatever price the profile holds when it is written.
    const price = /45\.000/.test(ask.prompt) ? '45.000' : '39.000';
    return ask.task === 'script_write' ? { ...good.script_write, visit: `Ghé 24 Nguyễn Thiện Thuật, bánh ${price} đồng nhé.` } : good[ask.task];
  };
  sample = await shop({ model: ['script_write', 'caption_write'], answer });
  await delivered(sample);
  expect((await database.content.findFirstOrThrow({ where: { brandId: sample.brand.id } })).script.beats.at(-1).line).toContain('45.000');
  expect(await database.pipelineEvent.count({ where: { ideaId: sample.idea.id, step: 'bundle', event: 'auto_rewrite' } })).toBe(1);
});

test('a judge that fails, or finds the script weak, never keeps the post from its owner', async () => {
  const sample = await shop({ answer: (ask) => { if (ask.task === 'script_judge') throw new Error('mô hình chấm lỗi'); return good.script_write; } });
  await delivered(sample);
  // No judge route was set: it follows the writer's model, and one failed score is not asked for again.
  expect(sample.calls.map((call) => call.task)).toEqual(['script_write', 'script_judge']);
});

test('a post has a ceiling of model calls between two pushes by a person', async () => {
  const sample = await shop({ answer: async (ask, calls) => {
    if (ask.task === 'script_judge') return {};
    if (calls.length === 1) {
      const run = await runOf(await until(() => sampleOf(ask.brandId), 'thương hiệu'), 'script_write');
      await database.aiCall.createMany({ data: Array.from({ length: maxModelCallsPerPost }, () => ({ task: 'script_write', brandId: ask.brandId, provider: 'anthropic', model: 'claude-opus-5-5', status: 'ok', jobRunId: run.id })) });
      return priced;
    }
    return good.script_write;
  } });
  const card = await cardFor(sample, 'post_stopped');
  expect(sample.calls).toHaveLength(1);
  expect((await runOf(sample, 'script_write')).checkResults.at(-1)).toMatchObject({ rule: 'call_limit' });
  // Pressing "Thử lại" is a new push.
  await act(sample, card, 'primary').expect(200);
  await delivered(sample);
});
async function sampleOf(brandId) {
  const idea = await database.contentIdea.findFirst({ where: { brandId } });
  return idea && { idea };
}

test('a paused step is not shown to its owner as being written', async () => {
  const sample = await shop({ answer: (ask) => (ask.task === 'script_judge' ? {} : good.script_write) });
  await delivered(sample);
  const idea = await database.contentIdea.create({ data: { brandId: sample.brand.id, menuItemId: sample.menu.id, personaName: 'Chị Mai', materialKey: 'x', topic: 'Bài chờ', keyMessage: 'Bài chờ.', scheduledAt: new Date(), credits: 10 } });
  await database.jobRun.create({ data: { brandId: sample.brand.id, ideaId: idea.id, kind: 'caption_write', promptVersion: 'x', playbookVersion: 'x' } });
  expect(await working(sample)).toBe('write');
  const pause = await database.pipelinePause.create({ data: { scope: 'brand', value: sample.brand.id, reason: 'Kiểm tra', pausedById: sample.owner.id } });
  expect(await working(sample)).toBeNull();
  await database.pipelinePause.update({ where: { id: pause.id }, data: { resumedAt: new Date() } });
  await database.jobRun.updateMany({ where: { ideaId: idea.id }, data: { state: 'cancelled_no_charge' } });
});
