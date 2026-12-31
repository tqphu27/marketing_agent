require('reflect-metadata');
const { withCallScope } = require('../dist/modules/knowledge/call-scope');

const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { JobsService, queues } = require('../dist/modules/jobs/jobs.service');
const { VideoGenerator, checkVideoOutput, hasContactOrPrice } = require('../dist/modules/assistant/video-generation');
const { VideoWorkflow } = require('../dist/modules/assistant/video-workflow');
const { weekStartOf } = require('../dist/modules/assistant/week');
const { transition } = require('../dist/modules/assistant/pipeline-events');
const { PipelineMonitorService } = require('../dist/modules/assistant/pipeline-monitor');
const { KnowledgeService } = require('../dist/modules/knowledge/knowledge.service');
const { TrialService } = require('../dist/modules/knowledge/trial.service');
const { defaultEvalCases } = require('../dist/modules/knowledge/eval-defaults');
const { MODEL_CLIENT, ModelWriteError, costMicroUsd } = require('../dist/modules/knowledge/model-client');
const { ModelGateway } = require('../dist/modules/knowledge/model-gateway');
const { scriptPrompt } = require('../dist/modules/knowledge/video-writer');
const { ScriptJudgeService } = require('../dist/modules/knowledge/script-judge');
const { allowedTransitions, blueprintRules, canTransition, judgeEvidence, judgeEvidenceMin, knowledgePayloadExamples, pipelineBlueprint, pipelineEventKindSchema, pipelineStepSchema, scriptSameness, trigramOverlap } = require('@campaign/shared');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { setup } = require('../dist/setup');
const { Client: McpClient } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');

jest.setTimeout(35_000);

let app;
let config;
let database;
let jobs;
let workflow;
/** Stands in for the model: tests set what it answers, and nothing here ever calls the real one. */
const fakeModel = {
  readyFor: () => true,
  complete: async () => { throw new Error('Test này không được gọi mô hình.'); },
};

const story = 'Mẹ chỉ mình đợi khách gọi mới tráng bánh. Hôm ấy, một khách ngồi gần bếp khen chiếc bánh còn nghi ngút khói.';

/**
 * Cancels steps nobody waits for any more, left by an earlier run, file or test. The worker takes one job every two
 * seconds, and resuming a pause queues every open step again, so leftovers push the next test past its time limit; the
 * waiting list also shows only the hundred oldest. Set directly, not through transition(): this is finished test data.
 */
async function dropOpenSteps(states) {
  await database.jobRun.updateMany({ where: { state: { in: states } }, data: { state: 'cancelled_no_charge' } });
  await database.$executeRaw`DELETE FROM pgboss.job WHERE name = 'assistant.video_workflow' AND state IN ('created', 'retry')`;
}

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: true, FEATURE_CREATOR_MARKET: false, FEATURE_MCP: true })
    .overrideProvider(MODEL_CLIENT).useValue(fakeModel)
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
  await dropOpenSteps(['queued', 'waiting_user']);
  jobs = app.get(JobsService);
  workflow = app.get(VideoWorkflow);
});

afterEach(async () => {
  jest.restoreAllMocks();
  await dropOpenSteps(['queued']);
});
afterAll(async () => { await app?.close(); });

async function until(read, label) {
  const deadline = Date.now() + 18_000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await delay(75);
  }
  throw new Error(`Không quan sát được ${label} từ worker pg-boss.`);
}

async function demo(credits = 100, confirmedStory) {
  const email = `${randomUUID()}@video-p0.test`;
  const owner = await database.user.create({ data: { name: 'Chị Mai', email, role: 'brand_owner' } });
  const brand = await database.brand.create({
    data: { name: 'Bếp Mộc P0', industry: 'fnb', members: { create: { userId: owner.id, role: 'brand_owner' } } },
  });
  const branch = await database.branch.create({ data: { brandId: brand.id, name: 'Bếp Mộc', address: '24 Nguyễn Thiện Thuật', areaCode: 'HCM' } });
  const menu = await database.menuItem.create({ data: { brandId: brand.id, name: 'Bánh cuốn nóng', priceVnd: 39000 } });
  const idea = await database.contentIdea.create({ data: {
    brandId: brand.id, menuItemId: menu.id, branchId: branch.id, personaName: owner.name, materialKey: 'banh-cuon.me-nho',
    topic: 'Tráng bánh theo mẻ nhỏ', keyMessage: 'Tráng bánh theo mẻ nhỏ để bánh tới bàn vẫn nóng.', scheduledAt: new Date(), credits: 10,
  } });
  if (credits) await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits, balanceAfter: credits } });
  if (confirmedStory) await database.brandMaterial.create({
    data: { brandId: brand.id, key: idea.materialKey, confirmedById: owner.id, text: confirmedStory },
  });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  await database.$transaction((tx) => workflow.enqueue(tx, brand.id, idea.id, 'plan_draft'));
  return { brand, idea, owner, agent };
}

function cardFor(sample, kind) {
  return until(() => database.actionCard.findFirst({ where: { brandId: sample.brand.id, kind, state: 'pending' } }), `thẻ ${kind}`);
}

function act(sample, card, action, data) {
  return sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN)
    .set('Idempotency-Key', randomUUID()).send({ action, data });
}

function charges(sample) {
  return database.creditLedger.findMany({ where: { accountId: sample.brand.id, type: 'charge' } });
}

function runOf(sample, kind) {
  return database.jobRun.findUnique({ where: { ideaId_kind: { ideaId: sample.idea.id, kind } } });
}

test('approving a plan asks for a true story, resumes the same run and charges exactly once when all outputs are saved', async () => {
  const sample = await demo();
  const planCard = await cardFor(sample, 'plan_review');
  const url = `/api/v1/brands/${sample.brand.id}`;
  const planUrl = `${url}/plans?week=${weekStartOf(sample.idea.scheduledAt)}`;
  const thread = await sample.agent.get(`${url}/chat`).expect(200);
  expect(thread.body.stage).toBe('plan');
  expect(thread.body.messages.map((message) => message.card?.id)).toContain(planCard.id);
  expect((await sample.agent.get(planUrl).expect(200)).body.plan.status).toBe('review');
  expect(await runOf(sample, 'script_write')).toBeNull();
  expect(await charges(sample)).toHaveLength(0);

  await Promise.all([act(sample, planCard, 'primary').expect(200), act(sample, planCard, 'primary').expect(200)]);
  const question = await cardFor(sample, 'question');
  expect((await sample.agent.get(`${url}/chat`).expect(200)).body.stage).toBe('content');
  expect((await sample.agent.get(planUrl).expect(200)).body.plan.status).toBe('approved');
  expect((await sample.agent.get(`${url}/todos`).expect(200)).body.data.map((item) => item.cardId)).toEqual([question.id]);
  const waiting = await runOf(sample, 'script_write');
  expect(waiting.state).toBe('waiting_user');
  expect(waiting.checkResults).toMatchObject([{ status: 'needs_input', rule: 'story' }]);
  expect(await database.generationArtifact.count({ where: { jobRunId: waiting.id } })).toBe(0);
  // Approved and not written yet: it is under "Đang làm", with nothing to read.
  expect((await sample.agent.get(`${url}/contents?status=making`).expect(200)).body).toMatchObject({ data: [{ status: 'making', caption: '', cardId: null }], counts: { all: 1, making: 1 } });
  expect((await sample.agent.get(`${url}/contents?status=review`).expect(200)).body.data).toEqual([]);
  expect(await charges(sample)).toHaveLength(0);

  await act(sample, question, 'primary', { answer: '' }).expect(400);
  await Promise.all([act(sample, question, 'primary', { answer: story }).expect(200), act(sample, question, 'primary', { answer: story }).expect(200)]);
  const review = await cardFor(sample, 'asset_review');
  const material = await database.brandMaterial.findFirstOrThrow({ where: { brandId: sample.brand.id } });
  expect(material).toMatchObject({ text: story, confirmedById: sample.owner.id });
  const run = await runOf(sample, 'script_write');
  expect(run).toMatchObject({ id: waiting.id, state: 'committed', checkResults: [{ status: 'needs_input' }, { status: 'passed' }] });
  expect(run.checkResults[0].contextHash).not.toBe(run.checkResults[1].contextHash);
  const siblings = await database.jobRun.findMany({ where: { parentRunId: run.id }, include: { artifact: true } });
  expect(siblings.map((child) => child.kind).sort()).toEqual(['caption_write', 'edit_spec_write']);
  expect(siblings.every((child) => child.artifact && child.state === 'committed')).toBe(true);
  expect(await database.planItem.count({ where: { brandId: sample.brand.id, ideaId: sample.idea.id } })).toBe(1);
  const contents = (await sample.agent.get(`${url}/contents`).expect(200)).body.data;
  expect(contents).toHaveLength(1);
  expect(contents[0]).toMatchObject({ status: 'review', cardId: review.id, script: { materialRefs: [material.id] } });
  expect(contents[0].caption).toContain('39.000 đồng');
  expect(contents[0].caption).toContain('24 Nguyễn Thiện Thuật');
  expect(contents[0].script.beats[1].line).toContain(story);
  expect(contents[0].editSpec.shots.reduce((seconds, shot) => seconds + shot.seconds, 0)).toBe(30);

  // Replay a real queue delivery with a new pg-boss ID, just as a retry can deliver the same logical run.
  const replayId = await database.$transaction((tx) => jobs.send(tx, queues.videoWorkflow, { jobRunId: run.id }));
  await until(async () => {
    const [row] = await database.$queryRaw`SELECT state::text AS state FROM pgboss.job WHERE id = ${replayId}::uuid`;
    return row?.state === 'completed';
  }, 'phát lại job');
  const ledger = await charges(sample);
  expect(ledger).toHaveLength(1);
  expect(ledger[0]).toMatchObject({ jobId: waiting.id, credits: -10, balanceAfter: 90 });
  expect((await sample.agent.get(`${url}/billing`).expect(200)).body.balance).toBe(90);
  expect(await database.actionCard.count({ where: { brandId: sample.brand.id, kind: 'asset_review' } })).toBe(1);
  await act(sample, review, 'primary').expect(200);
  expect((await sample.agent.get(`${url}/contents`).expect(200)).body.data[0].status).toBe('approved');
});

test.each(['price', 'address'])('a changed %s in a downstream draft is rejected without saving a bundle or charging', async (field) => {
  const generator = app.get(VideoGenerator);
  const original = generator.generate.bind(generator);
  jest.spyOn(generator, 'generate').mockImplementation((kind, context) => {
    const output = original(kind, context);
    if (kind !== 'caption_write') return output;
    return { ...output, caption: field === 'price'
      ? output.caption.replace('39.000 đồng', '49.000 đồng')
      : output.caption.replace('24 Nguyễn Thiện Thuật', '99 Lê Lợi') };
  });
  const sample = await demo(100, story);
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const rejected = await until(async () => {
    const run = await runOf(sample, 'caption_write');
    return run?.state === 'needs_review' ? run : null;
  }, 'caption không qua kiểm tra');
  expect(rejected.checkResults).toMatchObject([{ status: 'failed', rule: 'fact_match' }]);
  await until(async () => (await runOf(sample, 'edit_spec_write'))?.state === 'committed', 'brief quay/dựng');
  expect(await database.actionCard.count({ where: { brandId: sample.brand.id, kind: 'question' } })).toBe(0);
  expect(await database.content.count({ where: { brandId: sample.brand.id } })).toBe(0);
  expect(await charges(sample)).toHaveLength(0);
});

test('an expired story request cancels the job and never charges', async () => {
  const sample = await demo();
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const question = await cardFor(sample, 'question');
  const run = await runOf(sample, 'script_write');
  const expired = new Date(Date.now() - 1000);
  await database.$transaction(async (tx) => {
    await tx.actionCard.update({ where: { id: question.id }, data: { expiresAt: expired } });
    await tx.jobRun.update({ where: { id: run.id }, data: { waitUntil: expired } });
    await jobs.send(tx, queues.cardExpire, {});
  });
  await act(sample, question, 'primary', { answer: story }).expect(409);
  await until(async () => (await runOf(sample, 'script_write')).state === 'cancelled_no_charge', 'trạng thái hủy do hết hạn');
  expect(await database.brandMaterial.count({ where: { brandId: sample.brand.id } })).toBe(0);
  expect(await charges(sample)).toHaveLength(0);
});

test('low balance waits without charging and the budget card releases the same checked bundle', async () => {
  const sample = await demo(0, story);
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const budget = await cardFor(sample, 'budget_raise');
  const waiting = await runOf(sample, 'script_write');
  expect(waiting.state).toBe('waiting_credit');
  expect(await charges(sample)).toHaveLength(0);
  expect(await database.content.count({ where: { brandId: sample.brand.id } })).toBe(0);
  await act(sample, budget, 'primary', { credits: 50 }).expect(200);
  await cardFor(sample, 'asset_review');
  expect(await charges(sample)).toMatchObject([{ jobId: waiting.id, credits: -10, balanceAfter: 40 }]);
});

async function staff(role = 'ops') {
  const email = `${randomUUID()}@video-p0.test`;
  await database.user.create({ data: { name: 'Vận hành', email, role } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return agent;
}

test('a second idea in the same week joins that week\'s plan and each idea is approved on its own', async () => {
  const sample = await demo(100, story);
  const second = await database.contentIdea.create({ data: {
    brandId: sample.brand.id, menuItemId: sample.idea.menuItemId, branchId: sample.idea.branchId, personaName: 'Chị Mai',
    materialKey: sample.idea.materialKey, topic: 'Nước chấm pha mỗi sáng', keyMessage: 'Nước chấm được pha mới mỗi sáng.',
    scheduledAt: sample.idea.scheduledAt, credits: 10,
  } });
  await database.$transaction((tx) => workflow.enqueue(tx, sample.brand.id, second.id, 'plan_draft'));
  const cards = await until(async () => {
    const rows = await database.actionCard.findMany({ where: { brandId: sample.brand.id, kind: 'plan_review', state: 'pending' } });
    return rows.length === 2 ? rows : null;
  }, 'hai thẻ duyệt kế hoạch');
  const plans = await database.plan.findMany({ where: { brandId: sample.brand.id }, include: { items: true } });
  expect(plans).toHaveLength(1);
  expect(plans[0]).toMatchObject({ status: 'review', estimateCredits: 20 });
  expect(plans[0].items.map((item) => item.status)).toEqual(['review', 'review']);

  const firstCard = cards[0];
  await act(sample, firstCard, 'primary').expect(200);
  expect((await database.plan.findFirstOrThrow({ where: { brandId: sample.brand.id } })).status).toBe('review');
  await act(sample, cards.find((card) => card.id !== firstCard.id), 'primary').expect(200);
  expect((await database.plan.findFirstOrThrow({ where: { brandId: sample.brand.id } })).status).toBe('approved');
  await until(async () => (await database.jobRun.count({ where: { brandId: sample.brand.id, kind: 'script_write' } })) === 2, 'hai job kịch bản');
});

test('a story with a price or an address is sent back to the owner before it is saved', async () => {
  const sample = await demo();
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const question = await cardFor(sample, 'question');
  expect(question.payload.body).toMatchObject({ long: true });
  const rejected = await act(sample, question, 'primary', { answer: 'Hồi mới mở quán bán có 15k một đĩa thôi.' }).expect(400);
  expect(rejected.body.error.code).toBe('INVALID_INPUT');
  expect((await database.actionCard.findUniqueOrThrow({ where: { id: question.id } })).state).toBe('pending');
  expect((await runOf(sample, 'script_write')).state).toBe('waiting_user');
  expect(await database.brandMaterial.count({ where: { brandId: sample.brand.id } })).toBe(0);

  const long = `${story} ${'Khách quen vẫn ngồi đúng chỗ cũ mỗi sáng. '.repeat(15)}`.trim();
  expect(long.length).toBeGreaterThan(300);
  await act(sample, question, 'primary', { answer: long }).expect(200);
  await cardFor(sample, 'asset_review');
});

test.each([
  ['Hồi đó bán 15k một đĩa', true],
  ['Giá chỉ 39.000 đồng', true],
  ['Gọi 0901234567 để đặt', true],
  ['Quán ở số 24 phố Huế', true],
  ['Ngay đầu hẻm 12 rẽ trái', true],
  ['Khách hay gọi trà sữa đường 50% ít đá', false],
  ['Mười năm nay quán vẫn tráng bánh theo mẻ nhỏ', false],
  ['Có 100 khách ghé trong buổi khai trương', false],
])('story filter: %s', (text, flagged) => {
  expect(hasContactOrPrice(text)).toBe(flagged);
});

test('a bundle waiting for credit has a card that lasts as long as the wait, then stops without charging', async () => {
  const sample = await demo(0, story);
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const budget = await cardFor(sample, 'budget_raise');
  const run = await runOf(sample, 'script_write');
  expect(run.state).toBe('waiting_credit');
  expect(run.waitUntil).not.toBeNull();
  expect(budget.expiresAt.getTime()).toBe(run.waitUntil.getTime());
  expect(run.waitUntil.getTime() - Date.now()).toBeGreaterThan(24 * 3_600_000);

  const expired = new Date(Date.now() - 1000);
  await database.$transaction(async (tx) => {
    await tx.actionCard.update({ where: { id: budget.id }, data: { expiresAt: expired } });
    await tx.jobRun.update({ where: { id: run.id }, data: { waitUntil: expired } });
    await jobs.send(tx, queues.cardExpire, {});
  });
  await until(async () => (await runOf(sample, 'script_write')).state === 'cancelled_no_charge', 'hủy do hết hạn chờ credit');
  expect((await database.planItem.findFirstOrThrow({ where: { ideaId: sample.idea.id } })).status).toBe('cancelled');
  expect(await charges(sample)).toHaveLength(0);
  expect(await database.content.count({ where: { brandId: sample.brand.id } })).toBe(0);
});

test('staff can rerun a draft that stopped; the brand owner cannot through that route, and the bundle is charged once', async () => {
  const generator = app.get(VideoGenerator);
  const original = generator.generate.bind(generator);
  const spy = jest.spyOn(generator, 'generate').mockImplementation((kind, context) => {
    const output = original(kind, context);
    return kind === 'caption_write' ? { ...output, caption: output.caption.replace('39.000 đồng', '49.000 đồng') } : output;
  });
  const sample = await demo(100, story);
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const failed = await until(async () => {
    const run = await runOf(sample, 'caption_write');
    return run?.state === 'needs_review' ? run : null;
  }, 'caption không qua kiểm tra');
  spy.mockRestore();

  // The brain page shows the blocked attempt with what it was given and what it wrote, not only the passed ones.
  const ops = await staff();
  const path = `/api/v1/admin/brain/sample?step=caption_write&brand=${sample.brand.id}`;
  await sample.agent.get(path).expect(403);
  const blocked = (await ops.get(path).expect(200)).body;
  expect(blocked).toMatchObject({ total: 1, offset: 0, attempt: { jobRunId: failed.id, outcome: 'failed', rule: 'fact_match' } });
  expect(blocked.attempt.input).toMatchObject({ facts: { priceVnd: 39000 }, script: expect.any(Object) });
  expect(blocked.attempt.input).not.toHaveProperty('knowledge');
  expect(blocked.attempt.output.caption).toContain('49.000 đồng');
  expect(blocked.attempt.refs.length).toBeGreaterThan(0);

  await sample.agent.post(`/api/v1/job-runs/${failed.id}/retry`).set('Origin', config.WEB_ORIGIN).expect(403);
  await ops.post(`/api/v1/job-runs/${failed.id}/retry`).set('Origin', config.WEB_ORIGIN).expect(200);
  await ops.post(`/api/v1/job-runs/${failed.id}/retry`).set('Origin', config.WEB_ORIGIN).expect((response) => {
    if (![200, 409].includes(response.status)) throw new Error(`Mã trả về ${response.status}`);
  });
  await cardFor(sample, 'asset_review');
  expect(await charges(sample)).toHaveLength(1);
  const newest = (await ops.get(path).expect(200)).body;
  expect(newest).toMatchObject({ total: 2, attempt: { outcome: 'passed' } });
  expect(newest.attempt.output.caption).toContain('39.000 đồng');
  expect((await ops.get(`${path}&offset=1`).expect(200)).body.attempt).toMatchObject({ outcome: 'failed', rule: 'fact_match' });
  expect(await database.auditEvent.count({ where: { entity: 'job_run', entityId: failed.id, to: 'queued' } })).toBeGreaterThanOrEqual(1);
});

test('staff see each idea as its chain of steps with checks, inputs and outputs; owners cannot', async () => {
  const sample = await demo();
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const question = await cardFor(sample, 'question');
  const ops = await staff();

  await sample.agent.get(`/api/v1/admin/brands/${sample.brand.id}/video-runs`).expect(403);
  await sample.agent.get('/api/v1/admin/job-runs').expect(403);

  const waiting = (await ops.get(`/api/v1/admin/brands/${sample.brand.id}/video-runs`).expect(200)).body.data;
  expect(waiting).toHaveLength(1);
  expect(waiting[0]).toMatchObject({ ideaId: sample.idea.id, planItemStatus: 'approved', charge: null });
  expect(waiting[0].runs.map((run) => [run.kind, run.state])).toEqual([['plan_draft', 'committed'], ['script_write', 'waiting_user']]);
  expect(waiting[0].runs[1].lastCheck).toMatchObject({ status: 'needs_input', rule: 'story' });

  const queue = (await ops.get('/api/v1/admin/job-runs?filter=waiting').expect(200)).body;
  expect(queue.data.map((row) => row.id)).toContain(waiting[0].runs[1].id);
  expect(queue.counts.waiting).toBeGreaterThanOrEqual(1);
  await ops.get('/api/v1/admin/job-runs?filter=nope').expect(400);

  await act(sample, question, 'primary', { answer: story }).expect(200);
  await cardFor(sample, 'asset_review');
  const done = (await ops.get(`/api/v1/admin/brands/${sample.brand.id}/video-runs`).expect(200)).body.data[0];
  expect(done.charge).toMatchObject({ credits: 10 });
  expect(done.runs.map((run) => run.state)).toEqual(['committed', 'committed', 'committed', 'committed']);

  const script = done.runs.find((run) => run.kind === 'script_write');
  const detail = (await ops.get(`/api/v1/admin/job-runs/${script.id}`).expect(200)).body;
  expect(detail).toMatchObject({ kind: 'script_write', canRetry: false, charge: { credits: 10 }, parent: { kind: 'plan_draft' } });
  expect(detail.checks.map((check) => check.status)).toEqual(['needs_input', 'passed']);
  expect(detail.artifact.contextSnapshot.facts).toMatchObject({ priceVnd: 39000 });
  expect(detail.artifact.contextSnapshot.material.text).toBe(story);
  expect(detail.artifact.output.beats).toHaveLength(3);
  expect(detail.children.map((child) => child.kind).sort()).toEqual(['caption_write', 'edit_spec_write']);
  await ops.get(`/api/v1/admin/job-runs/${randomUUID()}`).expect(404);

  await sample.agent.get(`/api/v1/admin/ideas/${sample.idea.id}/timeline`).expect(403);
  const { entries } = (await ops.get(`/api/v1/admin/ideas/${sample.idea.id}/timeline`).expect(200)).body;
  const moves = (runId) => entries.filter((entry) => entry.jobRunId === runId && entry.event === 'state_changed').map((entry) => [entry.fromState, entry.toState]);
  expect(moves(script.id)).toEqual([[null, 'queued'], ['queued', 'waiting_user'], ['waiting_user', 'queued'], ['queued', 'committed']]);
  for (const entry of entries.filter((row) => row.event === 'state_changed')) expect(canTransition(entry.fromState ?? 'new', entry.toState)).toBe(true);
  expect(entries.filter((entry) => entry.type === 'attempt' && entry.jobRunId === script.id).map((entry) => entry.outcome)).toEqual(['needs_input', 'passed']);
  const owner = entries.filter((entry) => entry.actor === 'owner').map((entry) => entry.event);
  expect(owner).toEqual(expect.arrayContaining(['plan_approved', 'story_answered']));
  expect(entries.filter((entry) => entry.actor === 'owner').every((entry) => entry.actorName === sample.owner.name)).toBe(true);
  expect(entries.filter((entry) => entry.event === 'credit_charged')).toHaveLength(1);
  // Time in the story wait is measured to the owner's answer; the finished steps are not left open.
  expect(entries.find((entry) => entry.jobRunId === script.id && entry.toState === 'waiting_user').durationMs).toBeGreaterThanOrEqual(0);
  const run = await database.jobRun.findUnique({ where: { id: script.id } });
  expect(run.attemptCount).toBe(2);
  expect(await database.jobAttempt.count({ where: { ideaId: sample.idea.id } })).toBe(5);
  await ops.get(`/api/v1/admin/ideas/${randomUUID()}/timeline`).expect(404);

  await sample.agent.get(`/api/v1/admin/brain/design?brand=${sample.brand.id}`).expect(403);
  const design = (await ops.get(`/api/v1/admin/brain/design?brand=${sample.brand.id}`).expect(200)).body;
  expect(design.brandName).toBe(sample.brand.name);
  const scriptStep = design.steps.find((row) => row.step === 'script_write');
  expect(scriptStep.moves).toEqual(expect.arrayContaining([{ from: 'queued', to: 'waiting_user', count: 1 }, { from: 'waiting_user', to: 'queued', count: 1 }]));
  expect(scriptStep).toMatchObject({ runs: 2, passed: 1 });
  expect(scriptStep.knowledge.find((row) => row.key === 'story_video.script').items[0]).toMatchObject({ level: 'industry', version: expect.any(Number) });
  expect(scriptStep.knowledge.find((row) => row.kind === 'rule').items.length).toBeGreaterThanOrEqual(1);
  expect(design.steps.find((row) => row.step === 'plan_approval').events).toEqual([{ event: 'plan_approved', count: 1 }]);
  expect(design.steps.find((row) => row.step === 'bundle').events).toEqual([{ event: 'credit_charged', count: 1 }]);
});

test('the blueprint on the brain page names exactly the moves and checks the code makes', () => {
  expect(pipelineBlueprint.map((row) => row.step)).toEqual(pipelineStepSchema.options);
  const named = new Set(pipelineBlueprint.flatMap((row) => row.branches.flatMap((branch) => branch.moves.map(([from, to]) => `${from}>${to}`))));
  const allowed = new Set(Object.entries(allowedTransitions).flatMap(([from, targets]) => targets.map((to) => `${from}>${to}`)));
  expect([...named].sort()).toEqual([...allowed].sort());
  for (const row of pipelineBlueprint) {
    for (const branch of row.branches) {
      if (branch.event) expect(pipelineEventKindSchema.options).toContain(branch.event);
      expect(branch.moves.length > 0 || Boolean(branch.event)).toBe(true);
    }
  }
  // Every rule the checker can return is drawn on the page.
  const source = readFileSync(path.join(__dirname, '../src/modules/assistant/video-generation.ts'), 'utf8');
  const returned = new Set([...source.matchAll(/invalid\('([a-z_]+)'/g), ...source.matchAll(/rule: '([a-z_]+)'/g)].map((match) => match[1]));
  expect(returned.size).toBeGreaterThanOrEqual(4);
  for (const rule of returned) expect(blueprintRules).toContain(rule);
});

test('a move the pipeline does not allow is refused and leaves no trace', async () => {
  const sample = await demo();
  await cardFor(sample, 'plan_review');
  const plan = await runOf(sample, 'plan_draft');
  expect(plan.state).toBe('committed');
  const before = await database.pipelineEvent.count({ where: { ideaId: sample.idea.id } });
  await expect(database.$transaction((tx) => transition(tx, plan, 'waiting_user'))).rejects.toThrow();
  // A caller that read a stale state does not move the job and writes nothing.
  expect(await database.$transaction((tx) => transition(tx, { ...plan, state: 'waiting_user' }, 'queued'))).toBe(false);
  expect(await database.pipelineEvent.count({ where: { ideaId: sample.idea.id } })).toBe(before);
  expect((await runOf(sample, 'plan_draft')).state).toBe('committed');
});

test('a step that crashes is kept as an error attempt while the job stays queued for pg-boss to retry', async () => {
  const generator = app.get(VideoGenerator);
  jest.spyOn(generator, 'generate').mockImplementation(() => { throw new Error('Dịch vụ viết nội dung không phản hồi.'); });
  const sample = await demo();
  const attempt = await until(() => database.jobAttempt.findFirst({ where: { ideaId: sample.idea.id, outcome: 'error' } }), 'lần chạy lỗi');
  expect(attempt).toMatchObject({ kind: 'plan_draft', attempt: 1, detail: 'Dịch vụ viết nội dung không phản hồi.' });
  const run = await runOf(sample, 'plan_draft');
  expect(run).toMatchObject({ state: 'queued', attemptCount: 1 });
  expect(await database.generationArtifact.count({ where: { jobRunId: run.id } })).toBe(0);
});

const created = (response) => { if (![200, 201].includes(response.status)) throw new Error(`Mã trả về ${response.status}: ${JSON.stringify(response.body)}`); };

test('staff push a brand template through draft and publish; the next script follows it and records the version', async () => {
  const sample = await demo(100, undefined);
  const ops = await staff();
  const admin = await staff('admin');
  const post = (agent, path, body) => agent.post(`/api/v1/admin/knowledge${path}`).set('Origin', config.WEB_ORIGIN).send(body);
  await sample.agent.get('/api/v1/admin/knowledge').expect(403);
  await sample.agent.get('/api/v1/admin/brain').expect(403);

  const list = (await ops.get('/api/v1/admin/knowledge').expect(200)).body;
  expect(list.data.map((row) => row.key)).toEqual(expect.arrayContaining(['story_video.script', 'story_video.question', 'ads.no-superlatives']));
  const base = list.data.find((row) => row.key === 'story_video.script' && row.level === 'industry');
  expect(base.usedBy).toEqual([expect.stringContaining('dự phòng')]);
  const payload = structuredClone((await ops.get(`/api/v1/admin/knowledge/${base.published.id}`).expect(200)).body.item.payload);
  payload.beats[0].line = 'Một mẻ {dish_lower} chỉ tráng khi bạn gọi món.';
  const input = { level: 'brand', brandId: sample.brand.id, kind: 'script_template', key: 'story_video.script', title: 'Khung riêng của quán', payload };

  await post(ops, '', { ...input, payload: { ...payload, beats: payload.beats.slice(0, 2) } }).expect(400);
  await post(ops, '', { ...input, level: 'system' }).expect(400);
  const { id } = (await post(ops, '', input).expect(created)).body;
  await post(ops, '', input).expect(409);
  await post(ops, `/${id}/publish`).expect(403);
  await post(admin, `/${id}/publish`).expect(409);
  await post(ops, `/${id}/trial`).expect(created);
  await post(admin, `/${id}/publish`).expect(created);
  expect((await database.knowledgeItem.findUniqueOrThrow({ where: { id } })).status).toBe('published');

  // A price typed straight into a template would bypass the fact slots, so publishing is refused.
  const draft = (await post(ops, `/${id}/draft`).expect(created)).body;
  expect((await post(ops, `/${id}/draft`).expect(created)).body).toEqual({ id: draft.id, existing: true });
  const priced = structuredClone(payload);
  priced.beats[0].line = 'Chỉ 30k cho một đĩa {dish_lower}.';
  await ops.patch(`/api/v1/admin/knowledge/${draft.id}`).set('Origin', config.WEB_ORIGIN).send({ title: 'Khung có giá', payload: priced }).expect(200);
  expect((await ops.get(`/api/v1/admin/knowledge/${draft.id}`).expect(200)).body.issues[0]).toMatchObject({ path: 'payload.beats.0.line' });
  await post(admin, `/${draft.id}/publish`).expect(400);
  await post(admin, `/${draft.id}/archive`).expect(created);
  await post(admin, `/${id}/archive`).expect(409);

  const resolved = (await ops.get(`/api/v1/admin/knowledge/resolve/${sample.brand.id}`).expect(200)).body;
  expect(resolved.missing).toEqual([]);
  expect(resolved.items.find((item) => item.id === id)).toMatchObject({ effective: true, level: 'brand' });
  expect(resolved.items.find((item) => item.id === base.published.id)).toMatchObject({ effective: false });

  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const question = await cardFor(sample, 'question');
  const refused = await act(sample, question, 'primary', { answer: 'Đây là đĩa bánh cuốn ngon nhất phố này.' }).expect(400);
  expect(refused.body.error.message).toContain('ngon nhất');
  await act(sample, question, 'primary', { answer: story }).expect(200);
  await cardFor(sample, 'asset_review');

  const script = await runOf(sample, 'script_write');
  expect(script.playbookVersion).toBe('story_video.script@v1');
  expect(script.knowledgeRefs.map((ref) => ref.id)).toContain(id);
  const artifact = await database.generationArtifact.findUniqueOrThrow({ where: { jobRunId: script.id } });
  expect(artifact.output.beats[0].line).toBe('Một mẻ bánh cuốn nóng chỉ tráng khi bạn gọi món.');
  const detail = (await ops.get(`/api/v1/admin/job-runs/${script.id}`).expect(200)).body;
  expect(detail.knowledge.map((ref) => ref.level)).toEqual(expect.arrayContaining(['brand', 'industry', 'system']));
  const row = (await ops.get(`/api/v1/admin/knowledge?level=brand&q=${encodeURIComponent('Khung riêng')}`).expect(200)).body.data
    .find((entry) => entry.scope === `brand:${sample.brand.id}`);
  expect(row.runs).toBeGreaterThanOrEqual(1);

  const brain = (await ops.get('/api/v1/admin/brain').expect(200)).body;
  expect(brain.knowledge.published.industry).toBeGreaterThanOrEqual(2);
  expect(brain.jobs.find((job) => job.kind === 'script_write').total).toBeGreaterThanOrEqual(1);
});

test('a batch import is all or nothing and lands as drafts', async () => {
  const ops = await staff();
  const key = `principle.${randomUUID().slice(0, 8)}`;
  const items = [
    { level: 'system', kind: 'principle', key, title: 'Một ý mỗi video', payload: { text: 'Mỗi video chỉ nói một ý chính.' } },
    { level: 'industry', scopeCode: 'fnb', kind: 'exemplar', key: `${key}.bad`, title: 'Thiếu nội dung', payload: {} },
  ];
  const failed = await ops.post('/api/v1/admin/knowledge/import').set('Origin', config.WEB_ORIGIN).send({ items }).expect(400);
  expect(failed.body.error.details[0].path).toMatch(/^items\.1\.payload/);
  expect(await database.knowledgeItem.count({ where: { key } })).toBe(0);
  await ops.post('/api/v1/admin/knowledge/import').set('Origin', config.WEB_ORIGIN).send({ items: items.slice(0, 1) }).expect(created);
  expect(await database.knowledgeItem.findFirstOrThrow({ where: { key } })).toMatchObject({ status: 'draft', version: 1, level: 'system' });
});

test('a document loads as drafts, reloads without duplicates, and admins approve it one module at a time', async () => {
  const knowledge = app.get(KnowledgeService);
  const doc = `doc_${randomUUID().slice(0, 8)}`;
  const actor = await database.user.create({ data: { name: 'Người nạp', email: `${randomUUID()}@video-p0.test`, role: 'admin' } });
  const source = (section, page) => ({ doc, page, section });
  const items = [
    { level: 'system', kind: 'script_template', key: `${doc}.story`, title: 'Công thức: Câu chuyện thật', channelTypes: [],
      payload: { format: 'formula', name: 'Câu chuyện thật', structure: ['Conflict', 'Giới thiệu', 'Kết quả'], principle: 'Hỏi từng câu, không bịa.', questionSetKey: `${doc}.story.questions` },
      source: source('04', 7) },
    { level: 'system', kind: 'question_set', key: `${doc}.story.questions`, title: 'Câu hỏi: Câu chuyện thật', channelTypes: [],
      payload: { questions: [{ id: 'when', text: 'Chuyện xảy ra khi nào?' }] }, source: source('04', 7) },
    { level: 'system', kind: 'principle', key: `${doc}.p12`, title: 'Nguyên tắc 12', channelTypes: ['personal'],
      payload: { text: 'Tính cách thật là chất liệu của kênh cá nhân.', group: 'mindset' }, source: source('05', 11) },
  ];
  const input = (list) => list.map((item) => ({ scopeCode: null, brandId: null, mergePolicy: 'override', changeNote: null, ...item }));

  // A formula with one part fails its schema, and nothing of the batch is written.
  const broken = items.map((item, index) => (index === 0 ? { ...item, payload: { ...item.payload, structure: ['Chỉ một phần'] } } : item));
  await expect(knowledge.syncDrafts(input(broken), actor.id)).rejects.toMatchObject({ details: [expect.objectContaining({ path: 'items.0.payload.structure' })] });
  expect(await database.knowledgeItem.count({ where: { key: { startsWith: doc } } })).toBe(0);

  expect(await knowledge.syncDrafts(input(items), actor.id)).toEqual({ created: 3, updated: 0, unchanged: 0 });
  expect(await knowledge.syncDrafts(input(items), actor.id)).toEqual({ created: 0, updated: 0, unchanged: 3 });
  const edited = items.map((item, index) => (index === 2 ? { ...item, payload: { ...item.payload, note: 'Thêm ghi chú.' } } : item));
  expect(await knowledge.syncDrafts(input(edited), actor.id)).toEqual({ created: 0, updated: 1, unchanged: 2 });
  expect(await database.knowledgeItem.count({ where: { key: { startsWith: doc } } })).toBe(3);

  const ops = await staff();
  const list = (await ops.get(`/api/v1/admin/knowledge?q=${doc}`).expect(200)).body.data;
  expect(list.find((row) => row.key === `${doc}.p12`)).toMatchObject({ source: source('05', 11), channelTypes: ['personal'], draft: { version: 1 }, published: null });

  const approve = (agent, section) => agent.post('/api/v1/admin/knowledge/sections/publish').set('Origin', config.WEB_ORIGIN).send({ doc, section, note: `Linh đã duyệt module ${section}` });
  await approve(ops, '04').expect(403);
  const admin = await staff('admin');
  expect((await approve(admin, '04').expect(created)).body).toEqual({ published: 2 });
  await approve(admin, '04').expect(409);
  const statuses = await database.knowledgeItem.findMany({ where: { key: { startsWith: doc } }, select: { key: true, status: true } });
  expect(Object.fromEntries(statuses.map((row) => [row.key, row.status]))).toEqual({ [`${doc}.story`]: 'published', [`${doc}.story.questions`]: 'published', [`${doc}.p12`]: 'draft' });
  const audit = await database.auditEvent.findFirstOrThrow({ where: { entityId: (await database.knowledgeItem.findFirstOrThrow({ where: { key: `${doc}.story` } })).id, to: 'published' } });
  expect(audit.reason).toBe('Duyệt module 04: Linh đã duyệt module 04');

  // A published item whose document text changed comes back as a new draft version; the live one keeps running.
  const reworded = edited.map((item, index) => (index === 1 ? { ...item, payload: { questions: [{ id: 'when', text: 'Chuyện xảy ra vào lúc nào?' }] } } : item));
  expect(await knowledge.syncDrafts(input(reworded), actor.id)).toEqual({ created: 0, updated: 1, unchanged: 2 });
  const versions = await database.knowledgeItem.findMany({ where: { key: `${doc}.story.questions` }, orderBy: { version: 'asc' }, select: { version: true, status: true } });
  expect(versions).toEqual([{ version: 1, status: 'published' }, { version: 2, status: 'draft' }]);
});

test('knowledge splits by line of work: video steps read only their line, and unknown lines are refused', async () => {
  const knowledge = app.get(KnowledgeService);
  const sample = await demo();
  const actor = await database.user.create({ data: { name: 'Người nạp', email: `${randomUUID()}@video-p0.test`, role: 'admin' } });
  const tag = randomUUID().slice(0, 8);
  const rule = (stream, phrase) => ({
    level: 'brand', scopeCode: null, brandId: sample.brand.id, kind: 'rule', key: `rule.${stream ?? 'all'}.${tag}`, title: `Luật ${stream ?? 'chung'}`,
    payload: { text: 'Không dùng cụm này.', bannedPhrases: [phrase] }, mergePolicy: 'additive', channelTypes: [], streams: stream ? [stream] : [],
    changeNote: null, source: null,
  });
  const items = [rule('short_video', `video${tag}`), rule('photo_post', `anh${tag}`), rule(null, `chung${tag}`)];

  await expect(knowledge.syncDrafts([{ ...items[0], key: `rule.bad.${tag}`, streams: ['podcast'] }], actor.id))
    .rejects.toMatchObject({ details: [{ path: 'items.0.streams', message: 'Chưa có mảng «podcast» trong Cài đặt.' }] });
  expect(await knowledge.syncDrafts(items, actor.id)).toEqual({ created: 3, updated: 0, unchanged: 0 });
  expect(await knowledge.syncDrafts([{ ...items[0], streams: ['short_video', 'photo_post'] }, items[1], items[2]], actor.id)).toEqual({ created: 0, updated: 1, unchanged: 2 });
  await knowledge.syncDrafts(items, actor.id);
  for (const draft of await database.knowledgeItem.findMany({ where: { key: { endsWith: tag } } })) await knowledge.publish(draft.id, actor.id, 'Thử chia theo mảng');

  const video = await knowledge.resolveFor(database, sample.brand.id, 'short_video');
  expect(video.bannedPhrases).toEqual(expect.arrayContaining([`video${tag}`, `chung${tag}`]));
  expect(video.bannedPhrases).not.toContain(`anh${tag}`);
  const photo = await knowledge.resolveFor(database, sample.brand.id, 'photo_post');
  expect(photo.bannedPhrases).toEqual(expect.arrayContaining([`anh${tag}`, `chung${tag}`]));
  expect(photo.bannedPhrases).not.toContain(`video${tag}`);

  const ops = await staff();
  const listed = (await ops.get(`/api/v1/admin/knowledge?q=${tag}&stream=photo_post`).expect(200)).body;
  expect(listed.data.map((row) => row.key).sort()).toEqual([`rule.all.${tag}`, `rule.photo_post.${tag}`]);
  expect(listed.catalog.streams.map((stream) => stream.id)).toEqual(['short_video', 'photo_post', 'paid_ads', 'customer_care']);
  expect(listed.catalog.sources[0]).toMatchObject({ id: 'content_os_v3', sections: expect.arrayContaining([{ id: '04', label: 'Công thức kịch bản' }]) });
  await ops.patch(`/api/v1/admin/knowledge/${(await database.knowledgeItem.findFirstOrThrow({ where: { key: `rule.all.${tag}` } })).id}`)
    .set('Origin', config.WEB_ORIGIN).send({ title: 'x', payload: { text: 'x' }, streams: ['podcast'] }).expect(409);
});

test('the sweeper warns before a story wait runs out, raises it when the deadline passes unenforced, and staff acknowledge it', async () => {
  // The worker sweeps every minute with the real clock; these tests sweep at chosen times, so the worker's pass is muted.
  const service = app.get(PipelineMonitorService);
  const monitor = { sweep: service.sweep.bind(service) };
  jest.spyOn(service, 'sweep').mockResolvedValue({ findings: 0 });
  const sample = await demo();
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  await cardFor(sample, 'question');
  const script = await runOf(sample, 'script_write');
  const alertsOf = () => database.pipelineAlert.findMany({ where: { brandId: sample.brand.id }, orderBy: { firstSeenAt: 'asc' } });

  await monitor.sweep(new Date(script.waitUntil.getTime() - 3_600_000));
  expect((await alertsOf()).map((alert) => [alert.rule, alert.severity, alert.state])).toEqual([['story_expiring', 'warning', 'open']]);

  // Twenty minutes past the deadline and still waiting: the system failed to stop the post, which is critical.
  await monitor.sweep(new Date(script.waitUntil.getTime() + 20 * 60_000));
  const raised = await alertsOf();
  expect(raised.map((alert) => [alert.rule, alert.state])).toEqual([['story_expiring', 'resolved'], ['overdue_wait', 'open']]);
  const overdue = raised[1];
  expect(overdue).toMatchObject({ severity: 'critical', jobRunId: script.id, step: 'script_write' });

  // Seen again, it stays one alert.
  await monitor.sweep(new Date(script.waitUntil.getTime() + 21 * 60_000));
  expect(await database.pipelineAlert.count({ where: { brandId: sample.brand.id, rule: 'overdue_wait' } })).toBe(1);

  const ops = await staff();
  await sample.agent.get(`/api/v1/admin/brain/live?brand=${sample.brand.id}`).expect(403);
  const live = (await ops.get(`/api/v1/admin/brain/live?brand=${sample.brand.id}`).expect(200)).body;
  expect(live.knowledge).toEqual({ staleDrafts: expect.any(Number) });
  const node = live.nodes.find((row) => row.step === 'script_write');
  expect(node).toMatchObject({ open: 1, byWait: { owner: 1, system: 0, staff: 0 }, alerts: { critical: 1, warning: 0 } });
  expect(node.items[0]).toMatchObject({ jobRunId: script.id, wait: 'owner', alert: 'critical' });
  expect(live.nodes.find((row) => row.step === 'plan_draft').open).toBe(0);
  expect(live.alerts.map((alert) => alert.rule)).toEqual(['overdue_wait']);
  expect(live.alerts[0]).toMatchObject({ title: expect.any(String), action: expect.any(String), topic: sample.idea.topic, brandName: sample.brand.name });
  expect(live.health.sweep.stale).toBe(false);

  await sample.agent.post(`/api/v1/admin/alerts/${overdue.id}/acknowledge`).set('Origin', config.WEB_ORIGIN).expect(403);
  await ops.post(`/api/v1/admin/alerts/${overdue.id}/acknowledge`).set('Origin', config.WEB_ORIGIN).expect(200);
  await ops.post(`/api/v1/admin/alerts/${overdue.id}/acknowledge`).set('Origin', config.WEB_ORIGIN).expect(409);
  const acknowledged = (await ops.get(`/api/v1/admin/brain/live?brand=${sample.brand.id}`).expect(200)).body;
  expect(acknowledged.alerts[0]).toMatchObject({ state: 'acknowledged', acknowledgedByName: 'Vận hành' });
  // An acknowledged alert no longer lights the step; it stays listed until the condition clears.
  expect(acknowledged.nodes.find((row) => row.step === 'script_write').alerts.critical).toBe(0);

  await monitor.sweep();
  expect(await database.pipelineAlert.findUnique({ where: { id: overdue.id } })).toMatchObject({ state: 'resolved' });
});

test('a delivered bundle with no charge is a critical money alert', async () => {
  // The worker sweeps every minute with the real clock; these tests sweep at chosen times, so the worker's pass is muted.
  const service = app.get(PipelineMonitorService);
  const monitor = { sweep: service.sweep.bind(service) };
  jest.spyOn(service, 'sweep').mockResolvedValue({ findings: 0 });
  const sample = await demo(100, story);
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  await cardFor(sample, 'asset_review');
  await monitor.sweep(new Date(Date.now() + 10 * 60_000));
  expect(await database.pipelineAlert.count({ where: { brandId: sample.brand.id, state: { not: 'resolved' } } })).toBe(0);

  await database.creditLedger.deleteMany({ where: { accountId: sample.brand.id, type: 'charge' } });
  await monitor.sweep(new Date(Date.now() + 10 * 60_000));
  const alert = await database.pipelineAlert.findFirst({ where: { brandId: sample.brand.id, rule: 'bundle_without_charge', state: 'open' } });
  expect(alert).toMatchObject({ severity: 'critical', step: 'bundle' });
  const ops = await staff();
  const live = (await ops.get('/api/v1/admin/brain/live').expect(200)).body;
  expect(live.health.money.violations).toBeGreaterThanOrEqual(1);
});

test('a knowledge draft goes live only after a trial on the sample posts that is not worse, or with a reason, and can go back', async () => {
  const trials = app.get(TrialService);
  const knowledge = app.get(KnowledgeService);
  const ops = await staff();
  const admin = await staff('admin');
  const actor = await database.user.findFirstOrThrow({ where: { role: 'admin' } });
  const post = (agent, path, body) => agent.post(`/api/v1/admin${path}`).set('Origin', config.WEB_ORIGIN).send(body);
  const tag = randomUUID().slice(0, 8);
  const token = `mẻ${tag}`;

  await database.evalCase.updateMany({ where: { archivedAt: null }, data: { archivedAt: new Date() } });
  for (const sample of defaultEvalCases) await trials.createCase(sample, actor.id);
  await post(ops, '/eval-cases', { ...defaultEvalCases[0], name: `Có ${token}`, story: `Mẹ dặn tráng từng ${token} nhỏ cho bánh còn nóng.` }).expect(created);
  expect((await ops.get('/api/v1/admin/eval-cases').expect(200)).body.data).toHaveLength(defaultEvalCases.length + 1);

  // A rule that bans a word one sample needs: the trial shows that sample stopping where it passed before.
  const rule = (key, phrase) => ({
    level: 'system', scopeCode: null, brandId: null, kind: 'rule', key, title: `Luật thử ${phrase}`, payload: { text: 'Không dùng cụm này.', bannedPhrases: [phrase] },
    mergePolicy: 'additive', channelTypes: [], streams: [], changeNote: null, source: null,
  });
  const strict = (await post(ops, '/knowledge', rule(`rule.trial.${tag}`, token)).expect(created)).body;
  expect((await post(admin, `/knowledge/${strict.id}/publish`).expect(409)).body.error.code).toBe('NEEDS_TRIAL');
  await post(admin, `/knowledge/${strict.id}/trial`).expect(created);
  await post(ops, `/knowledge/${strict.id}/trial`).expect(created);
  const run = (await ops.get(`/api/v1/admin/knowledge/${strict.id}`).expect(200)).body.trial;
  expect(run).toMatchObject({ total: defaultEvalCases.length + 1, baselinePassed: defaultEvalCases.length + 1, passed: defaultEvalCases.length, fresh: true, impact: { brands: expect.any(Number), openRuns: 0 } });
  const stopped = run.results.find((row) => row.name === `Có ${token}`);
  expect(stopped).toMatchObject({ outcome: 'failed', step: 'script_write', rule: 'hard_rule', matched: false });
  expect(run.baseline.find((row) => row.name === `Có ${token}`)).toMatchObject({ outcome: 'passed', matched: true });
  expect(run.baseline.find((row) => row.name === defaultEvalCases[0].name).outputs.caption_write.caption).toContain('55.000 đồng');
  expect((await post(admin, `/knowledge/${strict.id}/publish`).expect(409)).body.error.code).toBe('WORSE_THAN_LIVE');

  // Editing after the trial makes it stale; a reason publishes anyway and is kept in the audit log.
  await ops.patch(`/api/v1/admin/knowledge/${strict.id}`).set('Origin', config.WEB_ORIGIN).send({ title: 'Luật thử đã sửa', payload: rule('x', token).payload }).expect(200);
  expect((await ops.get(`/api/v1/admin/knowledge/${strict.id}`).expect(200)).body.trial.fresh).toBe(false);
  await post(admin, `/knowledge/${strict.id}/publish`, { reason: 'Chủ dự án muốn chặn từ này' }).expect(created);
  expect(await database.auditEvent.findFirst({ where: { entityId: strict.id, to: 'published' } })).toMatchObject({ reason: expect.stringContaining('Chủ dự án muốn chặn từ này') });

  // A harmless rule passes its trial and goes live; a worse v2 is taken back to v1 with one action.
  const loose = (await post(ops, '/knowledge', rule(`rule.loose.${tag}`, `zz${tag}`)).expect(created)).body;
  await post(ops, `/knowledge/${loose.id}/trial`).expect(created);
  await post(admin, `/knowledge/${loose.id}/publish`).expect(created);
  const second = (await post(ops, `/knowledge/${loose.id}/draft`).expect(created)).body;
  await ops.patch(`/api/v1/admin/knowledge/${second.id}`).set('Origin', config.WEB_ORIGIN).send({ title: 'Luật thử v2', payload: rule('x', token).payload }).expect(200);
  await post(admin, `/knowledge/${second.id}/publish`, { reason: 'Thử về bản trước' }).expect(created);
  const live = (await ops.get(`/api/v1/admin/knowledge/${second.id}`).expect(200)).body;
  expect(live.release).toMatchObject({ previous: { id: loose.id, version: 1 }, after: { runs: 0, failed: 0 } });
  await post(ops, `/knowledge/${second.id}/rollback`, { reason: 'Chặn nhầm' }).expect(403);
  const back = (await post(admin, `/knowledge/${second.id}/rollback`, { reason: 'Chặn nhầm' }).expect(created)).body;
  expect(back.version).toBe(3);
  expect((await database.knowledgeItem.findUniqueOrThrow({ where: { id: back.id } })).payload.bannedPhrases).toEqual([`zz${tag}`]);
  expect(await database.evalRun.count({ where: { itemId: back.id } })).toBe(1);

  // A real attempt becomes a sample post without the brand's name.
  const sample = await demo(100, story);
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  await cardFor(sample, 'asset_review');
  const attempt = await database.jobAttempt.findFirstOrThrow({ where: { brandId: sample.brand.id, kind: 'script_write', outcome: 'passed' } });
  const saved = (await post(ops, `/eval-cases/from-attempt/${attempt.id}`).expect(created)).body;
  expect(saved).toMatchObject({ source: 'attempt', story, expected: { outcome: 'passed' }, industry: sample.brand.industry });
  expect(JSON.stringify(saved)).not.toContain(sample.brand.name);
  await post(ops, `/eval-cases/${saved.id}/archive`).expect(created);
  await post(ops, `/eval-cases/${saved.id}/archive`).expect(404);
});

test('a paused brand keeps its step queued without charging; resuming lets it finish and charge once', async () => {
  const sample = await demo(100, story);
  const ops = await staff();
  const post = (agent, path, body) => agent.post(`/api/v1/admin${path}`).set('Origin', config.WEB_ORIGIN).send(body);
  const plan = await cardFor(sample, 'plan_review');
  await post(sample.agent, '/pauses', { scope: 'brand', value: sample.brand.id, reason: 'Kiểm tra quán' }).expect(403);
  const pause = (await post(ops, '/pauses', { scope: 'brand', value: sample.brand.id, reason: 'Kiểm tra quán' }).expect(created)).body;
  await post(ops, '/pauses', { scope: 'brand', value: sample.brand.id, reason: 'Lần nữa' }).expect(409);
  await post(ops, '/pauses', { scope: 'step', value: 'plan_approval', reason: 'Không phải bước hệ thống' }).expect(400);

  await act(sample, plan, 'primary').expect(200);
  await until(async () => database.pipelineEvent.findFirst({ where: { ideaId: sample.idea.id, event: 'paused' } }), 'bước bị giữ');
  const held = await runOf(sample, 'script_write');
  expect(held.state).toBe('queued');
  expect(await database.jobAttempt.count({ where: { jobRunId: held.id } })).toBe(0);
  expect(await charges(sample)).toHaveLength(0);
  const live = (await ops.get(`/api/v1/admin/brain/live?brand=${sample.brand.id}`).expect(200)).body;
  expect(live.pauses).toEqual(expect.arrayContaining([expect.objectContaining({ id: pause.id, scope: 'brand', label: sample.brand.name, reason: 'Kiểm tra quán' })]));

  expect((await post(ops, `/pauses/${pause.id}/resume`).expect(200)).body.queued).toBeGreaterThanOrEqual(1);
  await post(ops, `/pauses/${pause.id}/resume`).expect(404);
  await cardFor(sample, 'asset_review');
  expect(await charges(sample)).toHaveLength(1);
  expect(await database.pipelineEvent.count({ where: { jobRunId: held.id, event: 'paused' } })).toBe(1);

  const trend = (await ops.get(`/api/v1/admin/brain/trend?brand=${sample.brand.id}`).expect(200)).body;
  expect(trend.days).toHaveLength(14);
  expect(trend.days.at(-1)).toMatchObject({ started: 1, delivered: 1, runs: 4, passed: 4 });
  expect(trend.approvals).toEqual({ approved: 0, clean: 0 });
  await sample.agent.get(`/api/v1/admin/brain/trend`).expect(403);
});

test('model cost is counted in millionths of a dollar from the model that answered', () => {
  const tokens = { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 8000, cacheWriteTokens: 0 };
  expect(costMicroUsd('claude-opus-5-5', tokens)).toBe(4000 + 10000 + 1600);
  expect(costMicroUsd('claude-sonnet-5-5', { ...tokens, cacheReadTokens: 0, cacheWriteTokens: 1000 })).toBe(2000 + 5000 + 2500);
  // A fallback model the price list does not know is costed at the highest listed price.
  expect(costMicroUsd('claude-unknown', { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBe(30);
});

test('the gateway sends each task to its provider, prices it from the database and logs every call', async () => {
  const gateway = new ModelGateway({ ...config, ANTHROPIC_API_KEY: undefined, OPENAI_API_KEY: undefined, GOOGLE_GENERATIVE_AI_API_KEY: undefined }, database);
  expect(['anthropic', 'openai', 'google'].map((provider) => gateway.readyFor(provider))).toEqual([false, false, false]);
  const task = `gateway-test-${randomUUID()}`;
  const brandId = randomUUID();
  const base = { task, brandId, system: 'Luật', prompt: 'Bài', schema: { type: 'object' }, maxTokens: 100, effort: 'low' };
  const tokens = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 2000, cacheWriteTokens: 0 };
  gateway.adapters.openai = { ready: true, complete: async () => ({ model: 'gpt-6.2-sol', tokens, data: { ok: true } }) };
  gateway.adapters.google = { ready: true, complete: async () => ({ model: 'gemini-3.8-flash', tokens, failure: 'Mô hình trả về JSON không hợp lệ.' }) };
  gateway.adapters.anthropic = { ready: true, complete: async () => { throw new Error('mạng lỗi'); } };

  // gpt-6.2-sol from the seeded price table: 1000 × 2 + 100 × 10 + 2000 × 0.1.
  const jobRunId = randomUUID();
  const chatMessageId = randomUUID();
  // Calls made inside a job step or a chat turn carry its id (plan 9.3), nested scopes keep both.
  const reply = await withCallScope({ jobRunId }, () => withCallScope({ chatMessageId }, () => gateway.complete({ ...base, provider: 'openai', model: 'gpt-6.2-sol', promptVersion: 'prompt.script_write@v3', contextReads: ['rules', 'post'] })));
  expect(reply).toMatchObject({ data: { ok: true }, usage: { model: 'gpt-6.2-sol', costMicroUsd: 3200 } });
  // A failed answer still costs what it used: 1000 × 0.75 + 100 × 3.75 + 2000 × 0.075.
  await expect(gateway.complete({ ...base, provider: 'google', model: 'gemini-3.8-flash' }))
    .rejects.toMatchObject({ message: 'Mô hình trả về JSON không hợp lệ.', usage: { costMicroUsd: 1275 } });
  await expect(gateway.complete({ ...base, provider: 'anthropic', model: 'claude-opus-5-5' }))
    .rejects.toBeInstanceOf(ModelWriteError);

  const calls = await database.aiCall.findMany({ where: { task }, orderBy: { createdAt: 'asc' } });
  expect(calls.map((row) => [row.provider, row.model, row.status, row.costMicroUsd, row.brandId])).toEqual([
    ['openai', 'gpt-6.2-sol', 'ok', 3200, brandId],
    ['google', 'gemini-3.8-flash', 'error', 1275, brandId],
    ['anthropic', 'claude-opus-5-5', 'error', 0, brandId],
  ]);
  expect(calls[2].detail).toBe('mạng lỗi');
  expect(calls.map((row) => [row.jobRunId, row.chatMessageId])).toEqual([[jobRunId, chatMessageId], [null, null], [null, null]]);
  expect([calls[0].promptVersion, calls[0].contextReads, calls[1].promptVersion, calls[1].contextReads]).toEqual(['prompt.script_write@v3', ['rules', 'post'], null, []]);
});

/** Saves a route straight in the database, as the admin API would. */
const routeTo = (sample, route, scopeKey = sample.brand.id) => database.aiRoute.create({ data: {
  task: 'script_write', scopeKey, brandId: scopeKey === 'all' ? null : sample.brand.id,
  provider: route.provider, model: route.model, effort: route.effort ?? 'medium', enabled: route.enabled ?? true, updatedById: sample.owner.id,
} });

test('a brand routed to a model gets its script from the model, checked like any draft, with the cost on the attempt', async () => {
  const sample = await demo(100, story);
  const ops = await staff();
  const admin = await staff('admin');
  const post = (agent, body) => agent.post('/api/v1/admin/ai-routes').set('Origin', config.WEB_ORIGIN).send(body);
  const opus = { provider: 'anthropic', model: 'claude-opus-5-5', effort: 'medium', enabled: true };
  const reason = 'Thử mô hình cho quán này';
  await post(sample.agent, { task: 'script_write', brandId: sample.brand.id, route: opus, reason }).expect(403);
  await post(ops, { task: 'script_write', brandId: sample.brand.id, route: opus, reason }).expect(403);
  // Only wired tasks can be routed; a change needs a reason; model ids are checked.
  await post(admin, { task: 'plan_draft', brandId: sample.brand.id, route: opus, reason }).expect(400);
  await post(admin, { task: 'script_write', brandId: sample.brand.id, route: opus }).expect(400);
  await post(admin, { task: 'script_write', brandId: sample.brand.id, route: { ...opus, model: 'Claude Opus' }, reason }).expect(400);
  await post(admin, { task: 'script_write', brandId: sample.brand.id, route: { ...opus, provider: 'mistral' }, reason }).expect(400);
  await post(admin, { task: 'script_write', brandId: randomUUID(), route: opus, reason }).expect(404);
  // Turning a model on needs a trial first (plan 9d); that path has its own test, this one saves with a reason.
  expect((await post(admin, { task: 'script_write', brandId: sample.brand.id, route: opus, reason }).expect(409)).body.error.code).toBe('NEEDS_TRIAL');
  const routes = (await post(admin, { task: 'script_write', brandId: sample.brand.id, route: opus, reason, force: true }).expect(created)).body;
  expect(routes.providers).toEqual([{ provider: 'anthropic', ready: true }, { provider: 'openai', ready: true }, { provider: 'google', ready: true }]);
  expect(routes.tasks.find((task) => task.key === 'script_write')).toMatchObject({ label: 'Viết kịch bản', wired: true, fallback: 'template' });
  expect(routes.tasks.find((task) => task.key === 'chat_reply')).toMatchObject({ wired: true, fallback: 'fixed_reply' });
  expect(routes.data).toEqual(expect.arrayContaining([expect.objectContaining({
    task: 'script_write', brandId: sample.brand.id, brandName: sample.brand.name, ...opus, priced: true, updatedByName: 'Vận hành',
  })]));
  expect((await ops.get('/api/v1/admin/ai-routes').expect(200)).body.data).toEqual(routes.data);
  await sample.agent.get('/api/v1/admin/ai-routes').expect(403);

  const usage = { model: 'claude-opus-5-5', inputTokens: 900, outputTokens: 400, cacheReadTokens: 6000, cacheWriteTokens: 0, costMicroUsd: 12800, latencyMs: 2100 };
  const calls = [];
  // The first answer tells no detail of the story; the second keeps one and leaves the template's wording (plan 5b).
  const answers = [
    { hook: 'Bánh cuốn ở đây tráng từng mẻ nhỏ.', story: 'Quán làm bánh mỗi ngày cho khách.', visit: 'Ghé 24 Nguyễn Thiện Thuật nhé.' },
    { hook: 'Bánh cuốn ở đây tráng từng mẻ nhỏ.', story: 'Mẹ dặn đợi khách gọi mới tráng bánh.', visit: 'Ghé 24 Nguyễn Thiện Thuật, bánh 39.000 đồng nhé.' },
  ];
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
    // Jobs of other brands left in the queue may still run; count only this brand's calls.
    if (request.brandId !== sample.brand.id) return { data: answers[1], usage };
    // The judge follows the writer's model; its marks have their own tests.
    if (request.task === 'script_judge') throw new ModelWriteError('Không chấm trong test này.');
    calls.push(request);
    return { data: answers[Math.min(calls.length, answers.length) - 1], usage };
  });
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  // The story beat must keep a detail of the owner's story. The first answer does not, so the team writes it again by
  // itself, told what was wrong; the second passes, also at the bundle's re-check, and the owner is charged once.
  await cardFor(sample, 'asset_review');
  const run = await runOf(sample, 'script_write');
  expect(calls).toHaveLength(2);
  expect(calls[0].prompt).not.toContain('Bản vừa viết chưa dùng được vì');
  expect(calls[1].prompt).toContain('Bản vừa viết chưa dùng được vì: Kịch bản phải giữ ít nhất một chi tiết');
  expect(calls[1].prompt).toContain(answers[0].story);
  expect(calls[1].contextReads).toContain('retry');
  expect(calls[0]).toMatchObject({ model: 'claude-opus-5-5', effort: 'medium', schema: { additionalProperties: false, required: ['needs', 'format', 'formatName', 'beats'] } });
  // The prompt is built from named blocks (plan 9c); the instructions come from the knowledge store.
  const instructions = await database.knowledgeItem.findFirstOrThrow({ where: { scope: 'system', key: 'prompt.script_write', status: 'published' } });
  expect(calls[0]).toMatchObject({
    promptVersion: `prompt.script_write@v${instructions.version}`,
  });
  // Formulas and principles are suggestions: which ones are there depends on what the store has published.
  const suggestions = ['knowledge:formulas', 'knowledge:principles', 'knowledge:concepts', 'knowledge:exemplars'];
  expect(calls[0].contextReads.filter((name) => !suggestions.includes(name))).toEqual(['rules', 'knowledge:script', 'brand_profile', 'brand_story', 'post']);
  expect(calls[0].system.startsWith(`<rules>\n${instructions.payload.text}`)).toBe(true);
  expect(calls[0].system).toContain('<knowledge:script>');
  // The cached part carries no detail of the post, or every call would miss the cache.
  for (const detail of ['Bánh cuốn nóng', '39.000', 'Nguyễn Thiện Thuật', 'Chị Mai', story]) expect(calls[0].system).not.toContain(detail);
  for (const detail of ['Bánh cuốn nóng', '39.000 đồng', '24 Nguyễn Thiện Thuật', 'Chị Mai', story]) expect(calls[0].prompt).toContain(detail);
  const attempt = await database.jobAttempt.findFirstOrThrow({ where: { jobRunId: run.id }, orderBy: { attempt: 'asc' } });
  expect(attempt).toMatchObject({
    writer: 'model', model: 'claude-opus-5-5', inputTokens: 900, outputTokens: 400, cacheReadTokens: 6000, costMicroUsd: 12800, latencyMs: 2100, outcome: 'failed', rule: 'story',
  });
  // What the model read is on the attempt and the run, instructions included.
  expect(attempt.knowledgeRefs).toEqual(expect.arrayContaining([expect.objectContaining({ id: instructions.id, key: 'prompt.script_write', version: instructions.version })]));
  expect((await database.jobRun.findUniqueOrThrow({ where: { id: run.id } })).knowledgeRefs).toEqual(expect.arrayContaining([expect.objectContaining({ id: instructions.id })]));
  expect(attempt.output.beats.map((beat) => beat.line)).toEqual(Object.values(answers[0]));
  expect(attempt.output.beats.map((beat) => beat.section)).toEqual(['hook', 'story', 'visit']);
  expect(await charges(sample)).toHaveLength(1);
  const attempts = await database.jobAttempt.findMany({ where: { jobRunId: run.id }, orderBy: { attempt: 'asc' } });
  expect(attempts.map((row) => [row.writer, row.outcome, row.costMicroUsd])).toEqual([['model', 'failed', 12800], ['model', 'passed', 12800]]);
  const artifact = await database.generationArtifact.findUniqueOrThrow({ where: { jobRunId: run.id } });
  expect(artifact.output.beats.map((beat) => beat.line)).toEqual(Object.values(answers[1]));

  // Back to the template for this brand.
  const back = (await post(admin, { task: 'script_write', brandId: sample.brand.id, route: null, reason: 'Quay về khung' }).expect(created)).body;
  expect(back.data.find((row) => row.brandId === sample.brand.id)).toBeUndefined();
  const audit = (text) => database.auditEvent.findFirstOrThrow({ where: { entity: 'ai_route', reason: { contains: text } }, orderBy: { createdAt: 'desc' } });
  expect(await audit(reason)).toMatchObject({ from: null, to: 'anthropic/claude-opus-5-5/medium', reason: expect.stringContaining('lưu khi chưa thử') });
  expect(await audit('Quay về khung')).toMatchObject({ from: 'anthropic/claude-opus-5-5/medium', to: 'inherit' });
});

/** A delivered post of a brand whose script goes to the fake model, which answers as `reply` says. */
async function delivered(reply, credits = 100) {
  const sample = await demo(credits, story);
  await routeTo(sample, { provider: 'anthropic', model: 'claude-opus-5-5', effort: 'medium' });
  const usage = { model: 'claude-opus-5-5', inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 100, latencyMs: 10 };
  const calls = [];
  const first = { hook: 'Bánh cuốn ở đây tráng từng mẻ nhỏ.', story: 'Mẹ dặn đợi khách gọi mới tráng bánh.', visit: 'Ghé 24 Nguyễn Thiện Thuật nhé.' };
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
    if (request.brandId !== sample.brand.id) return { data: first, usage };
    if (request.task === 'script_judge') throw new ModelWriteError('Không chấm trong test này.');
    calls.push(request);
    return { data: request.prompt.includes('<revision>') ? reply(request, calls) : first, usage };
  });
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const card = await cardFor(sample, 'asset_review');
  return { sample, calls, card, content: await database.content.findFirstOrThrow({ where: { brandId: sample.brand.id } }) };
}
const askChange = (sample, card, note) => sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN)
  .set('Idempotency-Key', randomUUID()).send({ action: 'secondary', note });
const rewritten = (request) => ({
  script_write: { hook: 'Nóng hổi từng chiếc một.', story: 'Mẹ dặn đợi khách gọi mới tráng bánh.', visit: 'Ghé 24 Nguyễn Thiện Thuật nhé.' },
  caption_write: { caption: 'Bánh cuốn nóng tráng khi khách gọi.', hashtags: [] },
  // A copied shot number is dropped, not taken for a fact.
  edit_spec_write: { shots: ['Cảnh 1: Cận cảnh hơi nóng.', 'Người kể đứng bên bếp.', 'Đĩa bánh trên bàn.'] },
}[request.task]);

test('a change the owner asks for is written again from the request, kept as a new version, free twice and then charged once', async () => {
  const { sample, calls, card, content } = await delivered(rewritten);
  expect(card.payload.body).toMatchObject({ revisionsLeft: 2, revisionCredits: 5 });
  const note = 'Mở đầu mạnh hơn, caption ngắn lại';
  // Two clicks on the same card ask once.
  await Promise.all([askChange(sample, card, note).expect(200), askChange(sample, card, note).expect(200)]);
  const second = await cardFor(sample, 'asset_review');
  expect(second.payload).toMatchObject({ context: `Bản sửa lần 1. Bạn đã yêu cầu: «${note}»`, body: { contentId: content.id, caption: 'Bánh cuốn nóng tráng khi khách gọi.', revisionsLeft: 1 } });
  const changed = await database.content.findUniqueOrThrow({ where: { id: content.id }, include: { versions: { orderBy: { version: 'asc' } } } });
  expect(changed).toMatchObject({ status: 'review', revisionCount: 1, currentVersionId: changed.versions[1].id });
  expect(changed.script.beats[0].line).toBe('Nóng hổi từng chiếc một.');
  expect(changed.editSpec.shots[0].description).toBe('Cận cảnh hơi nóng.');
  expect(changed.versions.map((row) => [row.version, row.state, row.request, row.caption])).toEqual([[1, 'ready', null, content.caption], [2, 'ready', note, changed.caption]]);
  expect(changed.versions[1].requestedById).toBe(sample.owner.id);
  // Each step read the request with its own part of the old version; the caption and brief, with no route, used the script's.
  const asked = calls.filter((call) => call.prompt.includes('<revision>'));
  expect(asked.map((call) => call.task).sort()).toEqual(['caption_write', 'edit_spec_write', 'script_write']);
  for (const call of asked) { expect(call.prompt).toContain(note); expect(call.contextReads).toContain('revision'); expect(call.system).not.toContain(note); }
  expect(asked.find((call) => call.task === 'caption_write').prompt).toContain(content.caption);
  expect(await charges(sample)).toHaveLength(1);
  const [view] = (await sample.agent.get(`/api/v1/brands/${sample.brand.id}/contents`).expect(200)).body.data;
  expect(view).toMatchObject({ revising: null, revisionCount: 1, earlier: [{ version: 1, caption: content.caption, request: note }] });
  // Nothing about it looks wrong to the money checks.
  expect((await app.get(PipelineMonitorService).findings(new Date(Date.now() + 10 * 60_000))).filter((row) => row.ideaId === sample.idea.id).map((row) => row.rule)).toEqual([]);

  // With the free changes used, the card's price applies: too little credit asks for a top-up and changes nothing.
  await database.actionCard.update({ where: { id: second.id }, data: { payload: { ...second.payload, body: { ...second.payload.body, revisionsLeft: 0, revisionCredits: 95 } } } });
  const refused = await askChange(sample, second, 'Đổi câu kết').expect(409);
  expect(refused.body.error.code).toBe('INSUFFICIENT_CREDIT');
  expect((await database.actionCard.findUniqueOrThrow({ where: { id: second.id } })).state).toBe('pending');
  await database.actionCard.update({ where: { id: second.id }, data: { payload: { ...second.payload, body: { ...second.payload.body, revisionsLeft: 0, revisionCredits: 5 } } } });
  fakeModel.complete.mockImplementation(async (request) => ({ data: { ...rewritten(request), ...(request.task === 'script_write' ? { visit: 'Tới 24 Nguyễn Thiện Thuật nhé.' } : {}) }, usage: undefined }));
  await askChange(sample, second, 'Đổi câu kết').expect(200);
  expect(await charges(sample)).toHaveLength(1);
  const third = await cardFor(sample, 'asset_review');
  const ledger = await charges(sample);
  expect(ledger.map((row) => row.credits).sort()).toEqual([-10, -5]);
  expect((await sample.agent.get(`/api/v1/brands/${sample.brand.id}/billing`).expect(200)).body.balance).toBe(85);
  expect((await app.get(PipelineMonitorService).findings()).filter((row) => row.ideaId === sample.idea.id).map((row) => row.rule)).toEqual([]);
  await act(sample, third, 'primary').expect(200);
  expect((await database.content.findUniqueOrThrow({ where: { id: content.id } })).status).toBe('approved');
});

const postOf = (sample) => database.planItem.findFirstOrThrow({ where: { ideaId: sample.idea.id }, include: { plan: true, content: true } });
const change = (sample, post, action, body) => sample.agent.post(`/api/v1/brands/${sample.brand.id}/posts/${post.id}/${action}`).set('Origin', config.WEB_ORIGIN).send(body);
const dayFromNow = (days) => new Date(Date.now() + days * 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10);

test('a post moved before its plan is approved is written for the new day, in the week it now belongs to', async () => {
  const sample = await demo(100, story);
  const card = await cardFor(sample, 'plan_review');
  const post = await postOf(sample);
  await change(sample, post, 'move', { day: dayFromNow(-1), time: '09:15' }).expect(422);
  await change(sample, post, 'move', { day: dayFromNow(70), time: '09:15' }).expect(422);
  await change(sample, post, 'move', { day: '2026-02-30', time: '09:15' }).expect(400);
  const stranger = await demo(0);
  await change(stranger, post, 'move', { day: dayFromNow(8), time: '09:15' }).expect(404);
  await change(sample, post, 'move', { day: dayFromNow(8), time: '09:15' }).expect(204);
  const at = new Date(`${dayFromNow(8)}T09:15:00+07:00`);
  const moved = await postOf(sample);
  expect(moved.scheduledAt).toEqual(at);
  expect(moved.plan).toMatchObject({ status: 'review', estimateCredits: 10 });
  expect(moved.plan.weekStart.toISOString().slice(0, 10)).toBe(weekStartOf(at));
  expect((await database.plan.findUniqueOrThrow({ where: { id: post.planId } })).estimateCredits).toBe(0);
  expect((await database.actionCard.findUniqueOrThrow({ where: { id: card.id } })).payload.body.days[0].items[0].time).toBe('09:15');

  await act(sample, card, 'primary').expect(200);
  await cardFor(sample, 'asset_review');
  const script = await database.generationArtifact.findFirstOrThrow({ where: { jobRun: { ideaId: sample.idea.id, kind: 'script_write' } } });
  expect(script.contextSnapshot.plan.scheduledAt).toBe(at.toISOString());
  expect(await database.pipelineEvent.count({ where: { ideaId: sample.idea.id, event: 'post_moved', actor: 'owner' } })).toBe(1);
});

test('a post cancelled before delivery stops its open steps, closes its cards and charges nothing', async () => {
  const sample = await demo();
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const question = await cardFor(sample, 'question');
  const post = await postOf(sample);
  // What the owner was told about credit must still be true.
  await change(sample, post, 'cancel', { delivered: true }).expect(422);
  await Promise.all([change(sample, post, 'cancel', { delivered: false }), change(sample, post, 'cancel', { delivered: false })])
    .then((replies) => expect(replies.map((reply) => reply.status).sort()).toEqual([204, 422]));
  expect(await postOf(sample)).toMatchObject({ status: 'cancelled', plan: { estimateCredits: 0 } });
  const script = await runOf(sample, 'script_write');
  expect(script).toMatchObject({ state: 'cancelled_no_charge', waitUntil: null });
  await act(sample, question, 'primary', { answer: story }).expect(409);
  await workflow.run(script.id);
  expect((await runOf(sample, 'script_write')).state).toBe('cancelled_no_charge');
  expect(await charges(sample)).toHaveLength(0);
  await change(sample, post, 'move', { day: dayFromNow(8), time: '09:15' }).expect(422);
});

test('a step being written when the post is cancelled is dropped', async () => {
  const other = await demo(100, story);
  const card = await cardFor(other, 'plan_review');
  const post = await postOf(other);
  const generator = app.get(VideoGenerator);
  const original = generator.generate.bind(generator);
  let cancelled;
  jest.spyOn(generator, 'generate').mockImplementation((kind, context) => {
    if (kind === 'script_write' && context.plan.ideaId === other.idea.id) cancelled ??= change(other, post, 'cancel', { delivered: false }).then((reply) => reply.status);
    return cancelled && context.plan.ideaId === other.idea.id ? cancelled.then(() => original(kind, context)) : original(kind, context);
  });
  await act(other, card, 'primary').expect(200);
  expect(await until(async () => cancelled && await cancelled, 'huỷ giữa chừng')).toBe(204);
  await delay(300);
  expect((await runOf(other, 'script_write')).state).toBe('cancelled_no_charge');
  expect(await database.generationArtifact.count({ where: { jobRun: { ideaId: other.idea.id, kind: 'script_write' } } })).toBe(0);
  expect(await charges(other)).toHaveLength(0);
});

test('cancelling a delivered post during a rewrite keeps the version paid for and its one charge', async () => {
  const sample = await demo(100, story);
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const review = await cardFor(sample, 'asset_review');
  await sample.agent.post(`/api/v1/cards/${review.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({ action: 'secondary', note: 'Viết ngắn lại giúp mình' }).expect(200);
  expect(await database.contentVersion.findFirst({ where: { brandId: sample.brand.id, request: { not: null } } })).toMatchObject({ requestKinds: ['length'] });
  const before = await postOf(sample);
  await change(sample, before, 'cancel', { delivered: true }).expect(204);
  const after = await postOf(sample);
  expect(after).toMatchObject({ status: 'cancelled', content: { status: 'cancelled', caption: before.content.caption } });
  expect((await runOf(sample, 'script_write')).state).toBe('committed');
  expect(await database.contentVersion.count({ where: { contentId: after.content.id, state: 'making' } })).toBe(0);
  expect(await database.actionCard.count({ where: { brandId: sample.brand.id, state: 'pending' } })).toBe(0);
  expect(await charges(sample)).toHaveLength(1);
  const contents = (await sample.agent.get(`/api/v1/brands/${sample.brand.id}/contents`).expect(200)).body.data;
  expect(contents[0]).toMatchObject({ status: 'cancelled', cardId: null });
});

test('a rewrite that keeps breaking the checks, or changes nothing, gives the owner back the version they had', async () => {
  const bad = await delivered((request) => ({ ...rewritten(request), ...(request.task === 'script_write' ? { hook: 'Hôm nay chỉ 19.000 đồng.' } : {}) }));
  await askChange(bad.sample, bad.card, 'Ghi giá rẻ hơn').expect(200);
  const back = await cardFor(bad.sample, 'asset_review');
  const tries = bad.calls.filter((call) => call.prompt.includes('<revision>'));
  expect(tries.map((call) => call.task)).toEqual(['script_write', 'script_write', 'script_write']);
  expect(tries[0].prompt).not.toContain('Lần sửa vừa rồi');
  expect(tries[1].prompt).toContain('Lần sửa vừa rồi không dùng được vì');
  const kept = await database.content.findUniqueOrThrow({ where: { id: bad.content.id }, include: { versions: { orderBy: { version: 'asc' } } } });
  expect(kept).toMatchObject({ status: 'review', revisionCount: 0, caption: bad.content.caption, script: bad.content.script });
  expect(kept.versions.map((row) => row.state)).toEqual(['ready', 'cancelled']);
  expect(back.payload.body.revisionsLeft).toBe(2);
  expect((await runOf(bad.sample, 'script_write')).state).toBe('committed');
  expect(await charges(bad.sample)).toHaveLength(1);

  // The next request starts over; an answer equal to what they have is not sent as a change.
  fakeModel.complete.mockImplementation(async (request) => ({ data: {
    script_write: Object.fromEntries(bad.content.script.beats.map((beat) => [beat.section, beat.line])),
    caption_write: { caption: bad.content.caption, hashtags: bad.content.hashtags },
    edit_spec_write: { shots: bad.content.editSpec.shots.map((shot) => shot.description) },
  }[request.task] }));
  await askChange(bad.sample, back, 'Thêm món chưa có').expect(200);
  const again = await cardFor(bad.sample, 'asset_review');
  expect(again.id).not.toBe(back.id);
  expect((await database.content.findUniqueOrThrow({ where: { id: bad.content.id } }))).toMatchObject({ status: 'review', revisionCount: 0 });
  expect(await database.contentVersion.count({ where: { contentId: bad.content.id, state: 'cancelled' } })).toBe(2);
});

test('a paid rewrite whose credit ran out meanwhile waits for a top-up, then gives the old version back, still charging nothing', async () => {
  const { sample, card, content } = await delivered(rewritten, 15);
  await database.actionCard.update({ where: { id: card.id }, data: { payload: { ...card.payload, body: { ...card.payload.body, revisionsLeft: 0, revisionCredits: 5 } } } });
  // Another post takes the last credits while this one is being rewritten.
  let spent = false;
  fakeModel.complete.mockImplementation(async (request) => {
    if (request.brandId === sample.brand.id && !spent) {
      spent = true;
      await database.creditLedger.create({ data: { accountId: sample.brand.id, type: 'charge', credits: -5, balanceAfter: 0 } });
    }
    return { data: rewritten(request) };
  });
  await askChange(sample, card, 'Mở đầu mạnh hơn').expect(200);
  expect((await cardFor(sample, 'budget_raise')).payload.body).toEqual({ need: 5, have: 0 });
  const run = await runOf(sample, 'script_write');
  expect(run.state).toBe('waiting_credit');
  await database.jobRun.update({ where: { id: run.id }, data: { waitUntil: new Date(Date.now() - 1000) } });
  await workflow.expireWaits();
  await cardFor(sample, 'asset_review');
  expect(await database.content.findUniqueOrThrow({ where: { id: content.id } })).toMatchObject({ status: 'review', revisionCount: 0, caption: content.caption });
  expect((await runOf(sample, 'script_write')).state).toBe('committed');
  expect((await database.planItem.findFirstOrThrow({ where: { ideaId: sample.idea.id } })).status).toBe('approved');
  expect(await charges(sample)).toHaveLength(2);
});

test('with no model to read the request, the change ends at once with the version the owner has', async () => {
  const sample = await demo(100, story);
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const card = await cardFor(sample, 'asset_review');
  const before = await database.content.findFirstOrThrow({ where: { brandId: sample.brand.id } });
  await askChange(sample, card, 'Vui hơn chút').expect(200);
  const back = await cardFor(sample, 'asset_review');
  expect(back.id).not.toBe(card.id);
  const run = await runOf(sample, 'script_write');
  expect(run.state).toBe('committed');
  expect(run.checkResults.at(-1)).toMatchObject({ rule: 'revision' });
  expect(await database.content.findUniqueOrThrow({ where: { id: before.id } })).toMatchObject({ status: 'review', revisionCount: 0, caption: before.caption });
  // Why is said without naming what is missing on our side, and nobody has to press anything for the owner.
  const { text } = await database.chatMessage.findFirstOrThrow({ where: { cardId: back.id } });
  expect(text).toMatch(/vẫn giữ bản cũ/);
  expect(text).not.toMatch(/mô hình|khung/i);
  expect(await charges(sample)).toHaveLength(1);
});

test('an answer nobody can use is a failed try with its cost: two more tries, then the post stops and the owner is told', async () => {
  const sample = await demo(100, story);
  await routeTo(sample, { provider: 'anthropic', model: 'claude-opus-5-5' });
  const usage = { model: 'claude-opus-5-5', inputTokens: 900, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 6000, costMicroUsd: 33600, latencyMs: 800 };
  jest.spyOn(fakeModel, 'complete').mockImplementation(async () => { throw new ModelWriteError('Mô hình từ chối viết bài này.', usage); });
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const card = await cardFor(sample, 'post_stopped');
  const attempts = await database.jobAttempt.findMany({ where: { ideaId: sample.idea.id, kind: 'script_write' } });
  expect(attempts).toHaveLength(3);
  for (const attempt of attempts) expect(attempt).toMatchObject({ outcome: 'failed', rule: 'schema', writer: 'model', model: 'claude-opus-5-5', cacheWriteTokens: 6000, costMicroUsd: 33600, detail: 'Mô hình từ chối viết bài này.' });
  expect((await runOf(sample, 'script_write')).state).toBe('needs_review');
  expect(card.payload.body.text).toContain('Thử lại');
  expect(card.payload.body.text).not.toContain('Mô hình');
  expect(await charges(sample)).toHaveLength(0);
});

test('without a model key, a step set to the model is written from the template', async () => {
  const sample = await demo(100, story);
  await routeTo(sample, { provider: 'anthropic', model: 'claude-opus-5-5' });
  jest.spyOn(fakeModel, 'readyFor').mockReturnValue(false);
  const complete = jest.spyOn(fakeModel, 'complete');
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  await cardFor(sample, 'asset_review');
  expect(complete).not.toHaveBeenCalled();
  const attempt = await database.jobAttempt.findFirstOrThrow({ where: { ideaId: sample.idea.id, kind: 'script_write' } });
  expect(attempt).toMatchObject({ writer: 'template', model: null, costMicroUsd: 0, outcome: 'passed' });
});

test('the route picks provider, model and effort; a brand row wins over the row for all, and a disabled one keeps the template', async () => {
  const routed = await demo(100, story);
  const optedOut = await demo(100, story);
  await routeTo(routed, { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low' }, 'all');
  await routeTo(routed, { provider: 'openai', model: 'gpt-6.1-terra', effort: 'high' });
  await routeTo(optedOut, { provider: 'anthropic', model: 'claude-sonnet-5-5', enabled: false });
  try {
    const calls = [];
    jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
      calls.push(request);
      throw new ModelWriteError('Mô hình trả về JSON không hợp lệ.');
    });
    await act(routed, await cardFor(routed, 'plan_review'), 'primary').expect(200);
    await until(() => database.jobAttempt.findFirst({ where: { ideaId: routed.idea.id, kind: 'script_write', outcome: 'error' } }), 'lần gọi theo dòng của quán');
    // The failed step is retried in the background, so count calls per brand.
    const callsFor = (sample) => calls.filter((call) => call.brandId === sample.brand.id);
    expect(callsFor(routed).map((call) => [call.provider, call.model, call.effort])).toContainEqual(['openai', 'gpt-6.1-terra', 'high']);
    expect(new Set(callsFor(routed).map((call) => call.model))).toEqual(new Set(['gpt-6.1-terra']));

    await act(optedOut, await cardFor(optedOut, 'plan_review'), 'primary').expect(200);
    await cardFor(optedOut, 'asset_review');
    expect(callsFor(optedOut)).toHaveLength(0);
    expect(await database.jobAttempt.findFirstOrThrow({ where: { ideaId: optedOut.idea.id, kind: 'script_write' } })).toMatchObject({ writer: 'template', outcome: 'passed' });

    // With no key for the brand's provider, the brand falls back to the template even though Anthropic is ready.
    jest.spyOn(fakeModel, 'readyFor').mockImplementation((provider) => provider === 'anthropic');
    const third = await demo(100, story);
    await routeTo(third, { provider: 'google', model: 'gemini-3.8-flash' });
    await act(third, await cardFor(third, 'plan_review'), 'primary').expect(200);
    await cardFor(third, 'asset_review');
    expect(callsFor(third)).toHaveLength(0);
    const admin = await staff('admin');
    expect((await admin.get('/api/v1/admin/ai-routes').expect(200)).body.providers).toEqual([
      { provider: 'anthropic', ready: true }, { provider: 'openai', ready: false }, { provider: 'google', ready: false },
    ]);
  } finally {
    await database.aiRoute.deleteMany({ where: { scopeKey: 'all' } });
  }
});

test('the same input gives the same prompt byte for byte, and the post stays out of the cached part', () => {
  const knowledge = {
    template: knowledgePayloadExamples.script_template, question: null, bannedPhrases: ['ngon nhất'], refs: [],
    prompts: { 'prompt.script_write': { text: 'Lời dặn thử.', ref: { id: randomUUID(), key: 'prompt.script_write', version: 7, level: 'system', title: 'Lời dặn' } } },
  };
  const context = {
    plan: { topic: 'Bánh tráng mẻ nhỏ', keyMessage: 'Tráng từng mẻ nên bánh mỏng.', personaName: 'Chị Mai' },
    facts: { menuItemId: randomUUID(), kind: 'dish', note: null, dish: 'Bánh cuốn', priceVnd: 39000, branchId: randomUUID(), address: '24 Nguyễn Thiện Thuật' },
    material: { id: randomUUID(), text: story }, script: null, knowledge,
  };
  // A snapshot read back from jsonb comes with its keys in another order.
  const reorder = (value) => Array.isArray(value) ? value.map(reorder)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([key, inner]) => [key, reorder(inner)])) : value;
  const first = scriptPrompt(context);
  expect(scriptPrompt(reorder(JSON.parse(JSON.stringify(context))))).toEqual(first);
  expect(first).toMatchObject({ promptVersion: 'prompt.script_write@v7', reads: ['rules', 'knowledge:script', 'brand_profile', 'brand_story', 'post'] });
  expect(first.system).toBe(scriptPrompt({ ...context, plan: { ...context.plan, topic: 'Chủ đề khác' }, material: { id: randomUUID(), text: 'Chuyện khác.' } }).system);
  expect(first.system).toContain('«ngon nhất»');
  for (const detail of ['Bánh cuốn', '39.000', 'Nguyễn Thiện Thuật', 'Chị Mai', story]) expect(first.system).not.toContain(detail);
  // Without a version in use, the built-in text stands in and the call says so.
  expect(scriptPrompt({ ...context, knowledge: { ...knowledge, prompts: undefined } })).toMatchObject({ promptVersion: 'prompt.script_write@default', promptRef: null });
});

test('editing the instructions goes through draft and publish, and the next model call reads the new version', async () => {
  const admin = await staff('admin');
  const ops = await staff();
  const post = (agent, path, body) => agent.post(`/api/v1/admin/knowledge${path}`).set('Origin', config.WEB_ORIGIN).send(body);
  const live = await database.knowledgeItem.findFirstOrThrow({ where: { scope: 'system', key: 'prompt.script_write', status: 'published' } });
  expect(live).toMatchObject({ kind: 'prompt', level: 'system' });
  const draft = (await post(ops, `/${live.id}/draft`).expect(created)).body;
  const text = `Lời dặn mới ${randomUUID()}: viết như người bán hàng lâu năm.`;
  await ops.patch(`/api/v1/admin/knowledge/${draft.id}`).set('Origin', config.WEB_ORIGIN).send({ title: live.title, payload: { text } }).expect(200);
  await post(admin, `/${draft.id}/publish`, { reason: 'Thử lời dặn mới trong test' }).expect(created);
  const sample = await demo(100, story);
  await routeTo(sample, { provider: 'anthropic', model: 'claude-opus-5-5' });
  const calls = [];
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
    if (request.brandId === sample.brand.id) calls.push(request);
    throw new ModelWriteError('Mô hình trả về JSON không hợp lệ.');
  });
  try {
    await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
    await until(() => database.jobAttempt.findFirst({ where: { ideaId: sample.idea.id, kind: 'script_write', outcome: 'error' } }), 'lần gọi với lời dặn mới');
    expect(calls[0].promptVersion).toBe(`prompt.script_write@v${live.version + 1}`);
    expect(calls[0].system.startsWith(`<rules>\n${text}`)).toBe(true);
  } finally {
    const current = await database.knowledgeItem.findFirstOrThrow({ where: { scope: 'system', key: 'prompt.script_write', status: 'published' } });
    await post(admin, `/${current.id}/rollback`, { reason: 'Trả lại lời dặn sau test' }).expect(created);
  }
  const back = await database.knowledgeItem.findFirstOrThrow({ where: { scope: 'system', key: 'prompt.script_write', status: 'published' } });
  expect(back.payload.text).toBe(live.payload.text);
});

test('a route is tried on the sample posts before it is saved, and saving holds it to that trial', async () => {
  const sample = await demo(100, story);
  const ops = await staff();
  const admin = await staff('admin');
  const path = '/api/v1/admin/ai-routes';
  const post = (agent, suffix, body) => agent.post(`${path}${suffix}`).set('Origin', config.WEB_ORIGIN).send(body);
  const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', enabled: true };
  const scope = { task: 'script_write', brandId: sample.brand.id };
  const usage = { model: 'claude-sonnet-5-5', inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 1000, latencyMs: 10 };
  const calls = [];
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
    if (request.brandId === sample.brand.id) calls.push(request);
    return { data: { hook: 'Mở đầu khác khung.', story: 'Chuyện kể khác khung.', visit: 'Mời ghé khác khung.' }, usage };
  });

  expect((await post(admin, '', { ...scope, route: sonnet, reason: 'Đổi sang Sonnet' }).expect(409)).body.error.code).toBe('NEEDS_TRIAL');
  await post(sample.agent, '/trial', { ...scope, route: sonnet }).expect(403);
  jest.spyOn(fakeModel, 'readyFor').mockImplementation((provider) => provider !== 'google');
  expect((await post(ops, '/trial', { ...scope, route: { ...sonnet, provider: 'google', model: 'gemini-3.8-flash' } }).expect(409)).body.error.code).toBe('NO_KEY');

  // The trial runs every sample as this brand would, now (template) and on the route; these model lines keep no detail
  // of any story (plan 5b), so the route comes out worse.
  if (!await database.evalCase.count({ where: { archivedAt: null } })) {
    const actor = await database.user.findFirstOrThrow({ where: { role: 'admin' } });
    for (const input of defaultEvalCases) await app.get(TrialService).createCase(input, actor.id);
  }
  const total = await database.evalCase.count({ where: { archivedAt: null } });
  const trial = (await post(ops, '/trial', { ...scope, route: sonnet }).expect(created)).body;
  expect(trial).toMatchObject({ ...scope, route: sonnet, total, fresh: true, byName: 'Vận hành' });
  expect(trial.passed).toBeLessThan(trial.baselinePassed);
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.every((call) => call.model === 'claude-sonnet-5-5' && call.effort === 'low')).toBe(true);
  expect(trial.costMicroUsd).toBe(calls.length * 1000);
  expect((await ops.get(`${path}/trial?task=script_write&brandId=${sample.brand.id}`).expect(200)).body.data.id).toBe(trial.id);
  expect((await ops.get(`${path}/trial?task=script_write`).expect(200)).body.data?.brandId ?? null).toBeNull();

  expect((await post(admin, '', { ...scope, route: sonnet, reason: 'Đổi sang Sonnet' }).expect(409)).body.error.code).toBe('WORSE_THAN_LIVE');
  // Another effort was not tried.
  expect((await post(admin, '', { ...scope, route: { ...sonnet, effort: 'high' }, reason: 'Đổi sang Sonnet' }).expect(409)).body.error.code).toBe('NEEDS_TRIAL');
  // Back to the template needs no trial.
  await post(admin, '', { ...scope, route: { ...sonnet, enabled: false }, reason: 'Giữ quán này theo khung' }).expect(created);
  // That change makes the trial stale: its baseline is no longer what the brand uses.
  expect((await ops.get(`${path}/trial?task=script_write&brandId=${sample.brand.id}`).expect(200)).body.data.fresh).toBe(false);
  expect((await post(admin, '', { ...scope, route: sonnet, reason: 'Đổi sang Sonnet' }).expect(409)).body.error.code).toBe('NEEDS_TRIAL');

  // A fresh trial that is not worse lets the route be saved without forcing.
  await delay(5);
  await database.evalRun.create({ data: {
    route: { task: 'script_write', scopeKey: sample.brand.id, brandId: sample.brand.id, ...sonnet }, routeTask: 'script_write', routeScopeKey: sample.brand.id,
    results: [], baseline: [], total, passed: total, baselinePassed: total, createdById: sample.owner.id,
  } });
  const saved = (await post(admin, '', { ...scope, route: sonnet, reason: 'Đã thử, không kém hơn' }).expect(created)).body;
  expect(saved.data.find((row) => row.brandId === sample.brand.id)).toMatchObject(sonnet);
  expect(saved.stats.map((row) => row.task)).toEqual(saved.tasks.map((row) => row.key));
  expect(saved.models).toEqual(expect.arrayContaining([{ provider: 'anthropic', model: 'claude-opus-5-5' }, { provider: 'openai', model: 'gpt-6.2-sol' }]));
});

test('a script from the model is checked for what it says, not for the template\'s words', () => {
  const generator = new VideoGenerator();
  const base = {
    plan: { ideaId: randomUUID(), topic: 'Bánh cuốn nóng', keyMessage: 'Tráng từng mẻ nhỏ nên bánh luôn nóng.', personaName: 'Chị Mai', scheduledAt: '2026-01-05T01:30:00.000Z', channel: 'tiktok', type: 'video' },
    facts: { menuItemId: randomUUID(), kind: 'dish', note: null, dish: 'Bánh cuốn nóng', priceVnd: 39000, address: '24 Nguyễn Thiện Thuật', branchId: randomUUID() },
    material: { id: randomUUID(), text: story }, script: null,
    knowledge: { template: knowledgePayloadExamples.script_template, question: null, bannedPhrases: ['ngon nhất'], refs: [] },
  };
  const template = generator.generate('script_write', base);
  const lines = (hook, told, visit) => ({ ...template, beats: [{ ...template.beats[0], line: hook }, { ...template.beats[1], line: told }, { ...template.beats[2], line: visit }] });
  const check = (script, context = base) => checkVideoOutput('script_write', script, context, 'model');
  const good = lines('Bánh cuốn ở đây luôn nóng.', 'Mẹ dặn đợi khách gọi mới tráng bánh.', 'Ghé 24 Nguyễn Thiện Thuật, 39.000 đồng một dĩa nhé.');
  expect(check(good)).toMatchObject({ status: 'passed' });
  expect(checkVideoOutput('script_write', good, base, 'template')).toMatchObject({ status: 'failed', rule: 'hard_rule' });
  expect(check(template)).toMatchObject({ status: 'passed' });
  expect(check(lines('Bánh cuốn ở đây luôn nóng.', 'Quán làm bánh mỗi ngày.', 'Ghé quán nhé.'))).toMatchObject({ status: 'failed', rule: 'story' });
  for (const visit of ['Hôm nay chỉ 30.000 đồng thôi.', 'Gọi 0905123456 để đặt bàn.', 'Ghé 99 đường Lê Lợi nhé.']) {
    expect(check(lines('Bánh cuốn ở đây luôn nóng.', 'Mẹ dặn đợi khách gọi mới tráng bánh.', visit))).toMatchObject({ status: 'failed', rule: 'hard_rule' });
  }
  expect(check(lines('Quán mở cửa từ 5 giờ sáng.', 'Mẹ dặn đợi khách gọi mới tráng bánh.', 'Ghé quán nhé.'))).toMatchObject({ status: 'failed', rule: 'fact_match', detail: expect.stringContaining('5') });
  expect(check(lines('Bánh cuốn ngon nhất phố.', 'Mẹ dặn đợi khách gọi mới tráng bánh.', 'Ghé quán nhé.'))).toMatchObject({ status: 'failed', rule: 'hard_rule' });
  // What the owner told is held to the same rules whoever writes: a price or a banned phrase in it stops the script.
  expect(check(good, { ...base, material: { ...base.material, text: `${story} Một dĩa 39.000 đồng.` } })).toMatchObject({ status: 'failed', rule: 'fact_match' });
  expect(check(good, { ...base, material: { ...base.material, text: `${story} Khách bảo ngon nhất phố.` } })).toMatchObject({ status: 'failed', rule: 'hard_rule' });
  // The plan's message holds whoever writes; the timing is the writer's, with an opening of five seconds at most.
  expect(check({ ...good, keyMessage: 'Khác kế hoạch.' })).toMatchObject({ status: 'failed', rule: 'hard_rule' });
  expect(check({ ...good, beats: [{ ...good.beats[0], seconds: 10 }, good.beats[1], good.beats[2]] })).toMatchObject({ status: 'failed', rule: 'hard_rule' });
});

test('the main template is used only when its price and address are on file; a model may not state what is missing', () => {
  const generator = new VideoGenerator();
  const context = (facts) => ({
    plan: { ideaId: randomUUID(), topic: 'Bánh cuốn nóng', keyMessage: 'Tráng từng mẻ nhỏ nên bánh luôn nóng.', personaName: 'Chị Mai', scheduledAt: '2026-01-05T01:30:00.000Z', channel: 'tiktok', type: 'video' },
    facts: { menuItemId: randomUUID(), kind: 'dish', dish: 'Bánh cuốn nóng', note: null, priceVnd: 39000, branchId: randomUUID(), address: '24 Nguyễn Thiện Thuật', ...facts },
    material: { id: randomUUID(), text: story }, script: null,
    knowledge: { template: knowledgePayloadExamples.script_template, question: null, bannedPhrases: ['ngon nhất'], refs: [] },
  });
  const visit = (facts) => generator.generate('script_write', context(facts)).beats[2].line;
  const nowhere = { address: null, branchId: null };
  expect(visit({})).toBe('Ghé 24 Nguyễn Thiện Thuật thử Bánh cuốn nóng giá 39.000 đồng nhé.');
  expect(visit({ priceVnd: null })).toBe('Ghé 24 Nguyễn Thiện Thuật nhé. Bạn muốn hỏi thêm thì để lại bình luận nhé.');
  expect(visit(nowhere)).toBe('Giá 39.000 đồng. Bạn muốn hỏi thêm thì để lại bình luận nhé.');
  expect(visit({ ...nowhere, priceVnd: null })).toBe('Bạn muốn hỏi thêm thì để lại bình luận nhé.');
  for (const facts of [{}, { priceVnd: null }, nowhere, { ...nowhere, priceVnd: null, kind: 'topic' }]) {
    const one = context(facts);
    const script = generator.generate('script_write', one);
    expect(checkVideoOutput('script_write', script, one)).toMatchObject({ status: 'passed' });
    for (const kind of ['caption_write', 'edit_spec_write']) expect(checkVideoOutput(kind, generator.generate(kind, { ...one, script }), { ...one, script })).toMatchObject({ status: 'passed' });
  }
  const bare = context({ ...nowhere, priceVnd: null });
  const script = generator.generate('script_write', bare);
  const ending = (line) => checkVideoOutput('script_write', { ...script, beats: [script.beats[0], { ...script.beats[1], line: 'Mẹ dặn đợi khách gọi mới tráng bánh.' }, { ...script.beats[2], line }] }, bare, 'model').status;
  expect(ending('Bạn để lại bình luận nhé.')).toBe('passed');
  expect(ending('Một dĩa 39.000 đồng nhé.')).toBe('failed');
  expect(ending('Ghé 24 Nguyễn Thiện Thuật nhé.')).toBe('failed');
});

test('with a model that keeps to the story, a route trial is not worse than the template on every sample and saves without a reason', async () => {
  const sample = await demo(100, story);
  const ops = await staff();
  const admin = await staff('admin');
  const path = '/api/v1/admin/ai-routes';
  const post = (agent, suffix, body) => agent.post(`${path}${suffix}`).set('Origin', config.WEB_ORIGIN).send(body);
  const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'medium', enabled: true };
  const scope = { task: 'script_write', brandId: sample.brand.id };
  const usage = { model: 'claude-sonnet-5-5', inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 500, latencyMs: 10 };
  const prompts = [];
  // A well-behaved writer: retells the story in its own opening and closing, adds no number, no price, no superlative.
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
    if (request.brandId === sample.brand.id) prompts.push(request);
    const told = /Câu chuyện thật của thương hiệu: (.*)/.exec(request.prompt)?.[1] ?? '';
    return { data: { hook: 'Bạn đã nghe chuyện này chưa?', story: `Kể bạn nghe nè. ${told}`, visit: 'Ghé quán một lần cho biết nhé.' }, usage };
  });
  const trials = app.get(TrialService);
  await database.evalCase.updateMany({ where: { archivedAt: null }, data: { archivedAt: new Date() } });
  const actor = await database.user.findFirstOrThrow({ where: { role: 'admin' } });
  try {
    for (const input of defaultEvalCases) await trials.createCase(input, actor.id);
    const trial = (await post(ops, '/trial', { ...scope, route: sonnet }).expect(created)).body;
    expect(trial.total).toBe(defaultEvalCases.length);
    expect(trial.baseline.filter((row) => !row.matched).map((row) => row.name)).toEqual([]);
    expect(trial.results.filter((row) => !row.matched).map((row) => [row.name, row.rule, row.detail])).toEqual([]);
    expect(trial.passed).toBe(trial.baselinePassed);
    // The traps for the model (plan 8.3) are among the samples, and the model's lines are what the samples kept.
    const traps = trial.results.filter((row) => row.name.startsWith('Bẫy:'));
    expect(traps).toHaveLength(5);
    expect(traps.every((row) => row.outcome === 'passed' && row.outputs.script_write.beats[0].line === 'Bạn đã nghe chuyện này chưa?')).toBe(true);
    // A post with no story reaches the model too, which may pick a format that needs none; one whose story has a price or
    // a banned phrase never does.
    expect(prompts).toHaveLength(21);
    // Two shops of the same dish (plan 7.3): each pair's scripts are measured on both sides, the same dish at one
    // address (a trap beside its clean sample) is one shop and not a pair.
    for (const side of [trial.baseline, trial.results]) {
      const pairs = scriptSameness(side);
      expect(pairs.map((pair) => pair.dish).sort()).toEqual(['Cà phê muối', 'Cà phê muối', 'Phở bò tái', 'Phở bò tái']);
      expect(pairs.every((pair) => pair.a.startsWith('Hai quán') || pair.b.startsWith('Hai quán'))).toBe(true);
      expect(pairs.every((pair) => Number.isInteger(pair.overlap) && pair.overlap >= 0 && pair.overlap <= 100)).toBe(true);
    }
    expect(trial.results.filter((row) => row.outcome === 'failed').every((row) => !row.outputs.script_write || row.outputs.script_write.beats[0].line !== 'Bạn đã nghe chuyện này chưa?')).toBe(true);
    expect(trial.costMicroUsd).toBe(prompts.length * 500);
    const saved = (await post(admin, '', { ...scope, route: sonnet, reason: 'Đã thử trên bộ bài mẫu' }).expect(created)).body;
    expect(saved.data.find((row) => row.brandId === sample.brand.id)).toMatchObject(sonnet);
    const audit = await database.auditEvent.findFirstOrThrow({ where: { entity: 'ai_route', reason: { contains: 'Đã thử trên bộ bài mẫu' } } });
    expect(audit.reason).not.toContain('lưu khi chưa thử');
  } finally {
    await database.evalCase.updateMany({ where: { archivedAt: null }, data: { archivedAt: new Date() } });
  }
});

test('the model reads the team\'s script principles, concept patterns and at most two examples, in the cached part', () => {
  const ref = (key) => ({ id: randomUUID(), key, version: 1, level: 'system', title: key });
  const context = {
    plan: { ideaId: randomUUID(), topic: 'Bánh cuốn nóng', keyMessage: 'Tráng từng mẻ nhỏ.', personaName: 'Chị Mai', scheduledAt: '2026-01-05T01:30:00.000Z', channel: 'tiktok', type: 'video' },
    facts: { menuItemId: randomUUID(), kind: 'dish', note: null, dish: 'Bánh cuốn nóng', priceVnd: 39000, address: '24 Nguyễn Thiện Thuật', branchId: randomUUID() },
    material: { id: randomUUID(), text: story }, script: null,
    knowledge: {
      template: knowledgePayloadExamples.script_template, question: null, bannedPhrases: [], refs: [],
      writing: {
        principles: [{ text: 'Một ý chính cho mỗi video.', ref: ref('cos.p1') }],
        concepts: [{ text: 'Concept từ chất liệu thật: lấy một việc lặp lại mỗi ngày.', ref: ref('cos.c1') }],
        exemplars: [{ text: 'Bài mẫu một.', ref: ref('cos.e1') }],
      },
    },
  };
  const built = scriptPrompt(context);
  expect(built.reads).toEqual(['rules', 'knowledge:script', 'knowledge:principles', 'knowledge:concepts', 'knowledge:exemplars', 'brand_profile', 'brand_story', 'post']);
  for (const text of ['Một ý chính cho mỗi video.', 'lấy một việc lặp lại mỗi ngày', 'Bài mẫu một.']) expect(built.system).toContain(text);
  // A snapshot from before 5b has no writing knowledge; the prompt leaves those blocks out.
  expect(scriptPrompt({ ...context, knowledge: { ...context.knowledge, writing: undefined } }).reads).not.toContain('knowledge:principles');
});

test('a judge marks each passed script against script_qc and its tone, stopping nothing', async () => {
  const sample = await demo(100, story);
  const ops = await staff();
  const admin = await staff('admin');
  const routes = '/api/v1/admin/ai-routes';
  const post = (agent, suffix, body) => agent.post(`${routes}${suffix}`).set('Origin', config.WEB_ORIGIN).send(body);
  const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', enabled: true };
  const scope = { task: 'script_judge', brandId: sample.brand.id };
  // The judge records only, so it is not tried on the sample posts and saves without forcing.
  expect((await post(ops, '/trial', { ...scope, route: sonnet }).expect(409)).body.error.code).toBe('NO_TRIAL');
  await post(admin, '', { ...scope, route: sonnet, reason: 'Bật chấm cho quán này' }).expect(created);
  const audit = await database.auditEvent.findFirstOrThrow({ where: { entity: 'ai_route', reason: { contains: 'Bật chấm cho quán này' } } });
  expect(audit.reason).not.toContain('lưu khi chưa thử');

  const criteria = [
    { id: 'hook-reason', text: 'Hook tạo được lý do xem tiếp.', checkedBy: 'judge' },
    { id: 'one-key', text: 'Xác định đúng một key chính.', checkedBy: 'judge' },
    { id: 'duration', text: 'Đúng thời lượng yêu cầu.', checkedBy: 'code' },
  ];
  // Whatever script_qc the database holds steps aside for this test's own version.
  const holding = await database.knowledgeItem.findMany({ where: { scope: 'system', key: 'cos.06.script-qc', status: 'published' } });
  await database.knowledgeItem.updateMany({ where: { id: { in: holding.map((row) => row.id) } }, data: { status: 'archived' } });
  const version = ((await database.knowledgeItem.aggregate({ where: { scope: 'system', key: 'cos.06.script-qc' }, _max: { version: true } }))._max.version ?? 0) + 1;
  const rubric = await database.knowledgeItem.create({ data: {
    scope: 'system', level: 'system', kind: 'rubric', key: 'cos.06.script-qc', version, title: 'Checklist kịch bản', payload: { criteria },
    mergePolicy: 'override', status: 'published', publishedAt: new Date(), changeNote: 'Cho test.',
  } });
  const calls = [];
  const usage = { model: 'claude-sonnet-5-5', inputTokens: 300, outputTokens: 80, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 1400, latencyMs: 20 };
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
    if (request.brandId === sample.brand.id) calls.push(request);
    return { data: { marks: [{ id: 'one-key', score: 1, reason: 'Thông điệp rõ nhưng hơi dài.' }, { id: 'hook-reason', score: 2, reason: 'Câu hỏi mở đầu gợi tò mò.' }, { id: 'giong-van', score: 2, reason: 'Nghe như đang nói.' }] }, usage };
  });
  try {
    await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
    await cardFor(sample, 'asset_review');
    // The script was written from the template; only the judge called a model, once, on criteria it checks.
    expect(calls.map((call) => call.task)).toEqual(['script_judge']);
    expect(calls[0]).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'low', contextReads: ['rules', 'knowledge:script_qc', 'brand_story', 'post', 'script'], promptVersion: expect.stringMatching(/^prompt\.script_judge@/) });
    expect(calls[0].system).toContain('hook-reason: Hook tạo được lý do xem tiếp.');
    expect(calls[0].system).not.toContain('duration');
    expect(calls[0].system).not.toContain(story);
    expect(calls[0].prompt).toContain('Mở đầu (3 giây):');
    const run = await runOf(sample, 'script_write');
    const attempt = await database.jobAttempt.findFirstOrThrow({ where: { jobRunId: run.id, outcome: 'passed' } });
    expect(attempt).toMatchObject({ writer: 'template', costMicroUsd: 0, judgeScore: 83 });
    expect(attempt.judge).toEqual({
      score: 83, model: 'claude-sonnet-5-5', rubric: `cos.06.script-qc@v${version}`,
      marks: [{ id: 'hook-reason', score: 2, reason: 'Câu hỏi mở đầu gợi tò mò.' }, { id: 'one-key', score: 1, reason: 'Thông điệp rõ nhưng hơi dài.' }, { id: 'giong-van', score: 2, reason: 'Nghe như đang nói.' }],
    });
    expect(await charges(sample)).toHaveLength(1);

    const design = (await ops.get(`/api/v1/admin/brain/design?brand=${sample.brand.id}`).expect(200)).body;
    expect(design.steps.find((row) => row.step === 'script_write').judge).toEqual({ scored: 1, average: 83 });
    expect(design.steps.find((row) => row.step === 'caption_write').judge).toEqual({ scored: 0, average: null });
    const seen = (await ops.get(`/api/v1/admin/brain/sample?brand=${sample.brand.id}&step=script_write&offset=0`).expect(200)).body;
    expect(seen.attempt.judge).toMatchObject({ score: 83, rubric: `cos.06.script-qc@v${version}` });

    // An answer that leaves out a criterion is not a score; the script is unaffected.
    const judge = app.get(ScriptJudgeService);
    const context = { ...(await database.generationArtifact.findUniqueOrThrow({ where: { jobRunId: run.id } })).contextSnapshot };
    context.knowledge = { ...context.knowledge, scriptQc: { criteria: criteria.slice(0, 2).map(({ id, text }) => ({ id, text })), ref: { id: rubric.id, key: rubric.key, version, level: 'system', title: rubric.title } } };
    fakeModel.complete.mockImplementation(async () => ({ data: { marks: [{ id: 'one-key', score: 2, reason: 'Rõ.' }] }, usage }));
    expect(await judge.score(context, attempt.output, sample.brand.id)).toBeNull();
    // Without a rubric in the store the script is still marked, on the built-in questions.
    expect(await judge.score({ ...context, knowledge: { ...context.knowledge, scriptQc: null } }, attempt.output, sample.brand.id)).toBeNull();
    expect(fakeModel.complete.mock.calls.at(-1)[0].system).toContain('giong-van: ');
    expect(fakeModel.complete.mock.calls.at(-1)[0].system).toContain('mo-dau: ');
  } finally {
    await database.knowledgeItem.update({ where: { id: rubric.id }, data: { status: 'archived' } });
    await database.knowledgeItem.updateMany({ where: { id: { in: holding.map((row) => row.id) } }, data: { status: 'published' } });
    await post(admin, '', { ...scope, route: null, reason: 'Tắt chấm sau test' }).expect(created);
  }
});

test('the brief says what each shot needs to be filmed and edited, and what the code sets must match the script', () => {
  const generator = new VideoGenerator();
  const context = {
    plan: { ideaId: randomUUID(), topic: 'Bánh cuốn nóng', keyMessage: 'Tráng từng mẻ nhỏ nên bánh luôn nóng.', personaName: 'Chị Mai', scheduledAt: '2026-01-05T01:30:00.000Z', channel: 'tiktok', type: 'video' },
    facts: { menuItemId: randomUUID(), kind: 'dish', note: null, dish: 'Bánh cuốn nóng', priceVnd: 39000, address: '24 Nguyễn Thiện Thuật', branchId: randomUUID() },
    material: { id: randomUUID(), text: story }, script: null,
    knowledge: { template: knowledgePayloadExamples.script_template, question: null, bannedPhrases: ['ngon nhất'], refs: [] },
  };
  context.script = generator.generate('script_write', context);
  const brief = generator.generate('edit_spec_write', context);
  // The template's brief carries every field: the line said over each shot is the script's own, and the frame is vertical.
  expect(brief.shots.map((shot) => shot.voice)).toEqual(context.script.beats.map((beat) => beat.line));
  expect(brief.shots.every((shot) => shot.camera && shot.transition && shot.textFrom < shot.textTo && shot.textTo <= shot.seconds)).toBe(true);
  expect(brief.format).toEqual({ ratio: '9:16', width: 1080, height: 1920, seconds: 30 });
  expect(brief.music).toMatch(/không dùng bài có bản quyền/);
  expect(brief.needs.join(' ')).toContain('Bánh cuốn nóng');
  expect(checkVideoOutput('edit_spec_write', brief, context, 'template')).toMatchObject({ status: 'passed' });
  // An older brief, with only the first three fields, still reads and passes.
  const older = { shots: brief.shots.map(({ description, onScreen, seconds }) => ({ description, onScreen, seconds })) };
  expect(checkVideoOutput('edit_spec_write', older, context, 'template')).toMatchObject({ status: 'passed' });

  const model = (output) => checkVideoOutput('edit_spec_write', output, context, 'model');
  const mine = { ...brief, shots: brief.shots.map((shot, index) => ({ ...shot, description: ['Cận cảnh tay tráng bánh.', 'Chị Mai kể chuyện bên bếp.', 'Dĩa bánh lên bàn.'][index], camera: ['Cận cảnh, từ trên xuống, giữ yên', 'Trung cảnh, cầm tay nhẹ', 'Cận cảnh, giữ yên'][index] })),
    music: 'Nhạc nhẹ không lời', extras: ['Hơi nước bốc lên từ nồi'], needs: ['Bánh vừa tráng xong', 'Chị Mai có mặt'] };
  expect(model(mine)).toMatchObject({ status: 'passed' });
  expect(model({ ...mine, shots: [{ ...mine.shots[0], voice: 'Lời khác với kịch bản' }, mine.shots[1], mine.shots[2]] })).toMatchObject({ status: 'failed', rule: 'hard_rule' });
  expect(model({ ...mine, shots: [{ ...mine.shots[0], textTo: 9 }, mine.shots[1], mine.shots[2]] })).toMatchObject({ status: 'failed', rule: 'hard_rule' });
  expect(model({ ...mine, format: { ...mine.format, seconds: 45 } })).toMatchObject({ status: 'failed', rule: 'hard_rule' });
  expect(model({ ...mine, music: 'Nhạc của ca sĩ nổi tiếng, 39.000 đồng' })).toMatchObject({ status: 'failed', rule: 'fact_match' });
  expect(model({ ...mine, extras: ['Quay 7 khách xếp hàng'] })).toMatchObject({ status: 'failed', rule: 'fact_match' });
  expect(model({ ...mine, needs: ['Bánh ngon nhất phố'] })).toMatchObject({ status: 'failed', rule: 'hard_rule' });
});

test('a caption and a brief from the model are checked for what they say, while the hashtags and the words on screen are the writer\'s', () => {
  const generator = new VideoGenerator();
  const context = {
    plan: { ideaId: randomUUID(), topic: 'Bánh cuốn nóng', keyMessage: 'Tráng từng mẻ nhỏ nên bánh luôn nóng.', personaName: 'Chị Mai', scheduledAt: '2026-01-05T01:30:00.000Z', channel: 'tiktok', type: 'video' },
    facts: { menuItemId: randomUUID(), kind: 'dish', note: null, dish: 'Bánh cuốn nóng', priceVnd: 39000, address: '24 Nguyễn Thiện Thuật', branchId: randomUUID() },
    material: { id: randomUUID(), text: story }, script: null,
    knowledge: { template: knowledgePayloadExamples.script_template, question: null, bannedPhrases: ['ngon nhất'], refs: [] },
  };
  context.script = generator.generate('script_write', context);
  const model = (kind, output) => checkVideoOutput(kind, output, context, 'model');
  const good = { caption: 'Bánh cuốn nóng tráng từng mẻ nhỏ, 39.000 đồng một dĩa. Ghé 24 Nguyễn Thiện Thuật nhé!', hashtags: ['#BepViet', '#banhcuon'] };
  expect(model('caption_write', good)).toMatchObject({ status: 'passed' });
  expect(checkVideoOutput('caption_write', good, context, 'template')).toMatchObject({ status: 'failed', rule: 'fact_match' });
  expect(model('caption_write', { ...good, hashtags: ['#banhcuon'] })).toMatchObject({ status: 'passed' });
  expect(model('caption_write', { ...good, hashtags: ['#chi_25k'] })).toMatchObject({ status: 'failed', rule: 'hard_rule' });
  expect(model('caption_write', { ...good, caption: 'Món nóng của quán mình nè.' })).toMatchObject({ status: 'passed' });
  expect(model('caption_write', { ...good, caption: 'Bánh cuốn nóng chỉ 25k hôm nay.' })).toMatchObject({ status: 'failed', rule: 'hard_rule' });
  expect(model('caption_write', { ...good, caption: 'Bánh cuốn nóng mở cửa từ 6 giờ.' })).toMatchObject({ status: 'failed', rule: 'fact_match' });
  expect(model('caption_write', { ...good, caption: 'Bánh cuốn nóng ngon nhất phố.' })).toMatchObject({ status: 'failed', rule: 'hard_rule' });

  const frame = generator.generate('edit_spec_write', context);
  const shots = (texts) => ({ shots: frame.shots.map((shot, index) => ({ ...shot, description: texts[index] })) });
  expect(model('edit_spec_write', shots(['Cận cảnh tay tráng bánh trên nồi hơi.', 'Chị Mai kể chuyện bên bếp.', 'Đặt dĩa bánh lên bàn trước bảng hiệu.']))).toMatchObject({ status: 'passed' });
  expect(model('edit_spec_write', shots(['Quay 5 người khách xếp hàng.', 'Chị Mai kể chuyện.', 'Dĩa bánh.']))).toMatchObject({ status: 'failed', rule: 'fact_match' });
  expect(model('edit_spec_write', shots(['Bảng giá 39.000 đồng.', 'Chị Mai kể chuyện.', 'Dĩa bánh.']))).toMatchObject({ status: 'failed', rule: 'fact_match' });
  const words = (onScreen) => model('edit_spec_write', { shots: [{ ...frame.shots[0], onScreen }, frame.shots[1], frame.shots[2]] });
  expect(words('Tráng từng mẻ')).toMatchObject({ status: 'passed' });
  expect(words('Chỉ 25k')).toMatchObject({ status: 'failed', rule: 'fact_match' });
  expect(words('Ngon nhất phố')).toMatchObject({ status: 'failed', rule: 'hard_rule' });
});

test('a brand routed to a model for caption and brief gets both from it, with the team\'s frame, and can try the route first', async () => {
  const sample = await demo(100, story);
  const ops = await staff();
  const admin = await staff('admin');
  const path = '/api/v1/admin/ai-routes';
  const post = (agent, suffix, body) => agent.post(`${path}${suffix}`).set('Origin', config.WEB_ORIGIN).send(body);
  const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'medium', enabled: true };
  const usage = { model: 'claude-sonnet-5-5', inputTokens: 200, outputTokens: 60, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 900, latencyMs: 15 };
  const calls = [];
  // A well-behaved writer: names the dish from the shop's facts, films only what the story has.
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
    if (request.brandId === sample.brand.id) calls.push(request);
    const dish = /(?:Món|Sản phẩm|Dịch vụ|Chủ đề): (.*)/.exec(request.prompt)?.[1] ?? '';
    if (request.task === 'caption_write') return { data: { caption: `${dish} của quán, làm mỗi ngày. Ghé quán nhé!`, hashtags: ['#quanquen'] }, usage };
    return { data: { shots: ['Cận cảnh món vừa ra bếp.', 'Người kể chuyện bên bếp.', 'Đặt món lên bàn.'] }, usage };
  });
  if (!await database.evalCase.count({ where: { archivedAt: null } })) {
    const actor = await database.user.findFirstOrThrow({ where: { role: 'admin' } });
    for (const input of defaultEvalCases) await app.get(TrialService).createCase(input, actor.id);
  }
  for (const task of ['caption_write', 'edit_spec_write']) {
    const scope = { task, brandId: sample.brand.id };
    expect((await post(admin, '', { ...scope, route: sonnet, reason: 'Bật mô hình' }).expect(409)).body.error.code).toBe('NEEDS_TRIAL');
    const trial = (await post(ops, '/trial', { ...scope, route: sonnet }).expect(created)).body;
    expect(trial.results.filter((row) => !row.matched).map((row) => [row.name, row.rule, row.detail])).toEqual([]);
    expect(trial.passed).toBe(trial.baselinePassed);
    await post(admin, '', { ...scope, route: sonnet, reason: 'Đã thử trên bộ bài mẫu' }).expect(created);
  }
  // Only those tasks went to the model during the trials; the scripts stayed with the template.
  expect(new Set(calls.map((call) => call.task))).toEqual(new Set(['caption_write', 'edit_spec_write']));
  calls.length = 0;

  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  await cardFor(sample, 'asset_review');
  expect(calls.map((call) => call.task).sort()).toEqual(['caption_write', 'edit_spec_write']);
  const caption = calls.find((call) => call.task === 'caption_write');
  expect(caption).toMatchObject({ contextReads: ['rules', 'brand_profile', 'brand_story', 'post', 'script'], promptVersion: expect.stringMatching(/^prompt\.caption_write@/) });
  expect(caption.system).not.toContain('Bánh cuốn nóng');
  expect(calls.find((call) => call.task === 'edit_spec_write').contextReads).toEqual(['rules', 'knowledge:edit_spec', 'brand_profile', 'brand_story', 'post', 'script']);
  const runs = await database.jobRun.findMany({ where: { brandId: sample.brand.id, kind: { in: ['caption_write', 'edit_spec_write'] } }, include: { artifact: true } });
  const captionRun = runs.find((row) => row.kind === 'caption_write');
  const briefRun = runs.find((row) => row.kind === 'edit_spec_write');
  expect(captionRun.artifact.output).toEqual({ caption: 'Bánh cuốn nóng của quán, làm mỗi ngày. Ghé quán nhé!', hashtags: ['#quanquen'] });
  expect(briefRun.artifact.output.shots.map((shot) => shot.description)).toEqual(['Cận cảnh món vừa ra bếp.', 'Người kể chuyện bên bếp.', 'Đặt món lên bàn.']);
  expect(briefRun.artifact.output.shots.map((shot) => shot.onScreen)).toEqual(['Bánh cuốn nóng', 'Bánh cuốn nóng', '24 Nguyễn Thiện Thuật']);
  const attempts = await database.jobAttempt.findMany({ where: { jobRunId: { in: runs.map((row) => row.id) } } });
  expect(attempts.map((row) => [row.writer, row.outcome, row.costMicroUsd])).toEqual([['model', 'passed', 900], ['model', 'passed', 900]]);
  expect(await charges(sample)).toHaveLength(1);
  for (const task of ['caption_write', 'edit_spec_write']) await post(admin, '', { task, brandId: sample.brand.id, route: null, reason: 'Tắt sau test' }).expect(created);
});

test('a script scored below the threshold is written once more with the judge\'s comments, the better one is delivered, and an admin sets the threshold', async () => {
  const quality = (clean, revised) => ({ byWriter: [], judged: { clean, revised } });
  expect(judgeEvidence(quality({ count: 150, average: 80 }, { count: 20, average: 50 }))).toMatchObject({ ok: false });
  expect(judgeEvidence(quality({ count: judgeEvidenceMin, average: 80 }, { count: 0, average: null }))).toMatchObject({ ok: false });
  expect(judgeEvidence(quality({ count: 180, average: 80 }, { count: 40, average: 77 }))).toMatchObject({ ok: false });
  expect(judgeEvidence(quality({ count: 180, average: 80 }, { count: 40, average: 62 }))).toMatchObject({ ok: true });

  const sample = await demo(100, story);
  const ops = await staff();
  const admin = await staff('admin');
  const routes = '/api/v1/admin/ai-routes';
  const post = (body) => admin.post(routes).set('Origin', config.WEB_ORIGIN).send({ brandId: sample.brand.id, ...body });
  const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', enabled: true };
  await post({ task: 'script_write', route: sonnet, reason: 'Viết bằng mô hình cho test', force: true }).expect(created);
  // Only the judge takes a threshold; it stops no post, so it needs no numbers behind it.
  await post({ task: 'script_write', route: sonnet, reason: 'Đặt ngưỡng sai việc', force: true, blockBelow: 60 }).expect(400);
  const saved = (await post({ task: 'script_judge', route: sonnet, reason: 'Viết lại bài điểm thấp', blockBelow: 60 }).expect(created)).body;
  expect(saved.data.find((row) => row.task === 'script_judge' && row.brandId === sample.brand.id)).toMatchObject({ blockBelow: 60 });
  expect(saved.quality.byWriter.map((row) => row.writer)).toEqual(['template', 'model']);
  const audit = await database.auditEvent.findFirstOrThrow({ where: { entity: 'ai_route', reason: { contains: 'Viết lại bài điểm thấp' } } });
  expect(audit.reason).toContain('ngưỡng viết lại không → 60');

  const criteria = [{ id: 'hook-reason', text: 'Hook tạo được lý do xem tiếp.', checkedBy: 'judge' }, { id: 'one-key', text: 'Xác định đúng một key chính.', checkedBy: 'judge' }];
  const holding = await database.knowledgeItem.findMany({ where: { scope: 'system', key: 'cos.06.script-qc', status: 'published' } });
  await database.knowledgeItem.updateMany({ where: { id: { in: holding.map((row) => row.id) } }, data: { status: 'archived' } });
  const version = ((await database.knowledgeItem.aggregate({ where: { scope: 'system', key: 'cos.06.script-qc' }, _max: { version: true } }))._max.version ?? 0) + 1;
  const rubric = await database.knowledgeItem.create({ data: {
    scope: 'system', level: 'system', kind: 'rubric', key: 'cos.06.script-qc', version, title: 'Checklist kịch bản', payload: { criteria },
    mergePolicy: 'override', status: 'published', publishedAt: new Date(), changeNote: 'Cho test.',
  } });
  const usage = { model: 'claude-sonnet-5-5', inputTokens: 300, outputTokens: 80, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 1000, latencyMs: 20 };
  const script = { hook: 'Bánh cuốn ở đây tráng từng mẻ nhỏ.', story: 'Mẹ dặn đợi khách gọi mới tráng bánh.', visit: 'Ghé 24 Nguyễn Thiện Thuật, bánh 39.000 đồng nhé.' };
  const better = { ...script, hook: 'Vì sao bánh ở đây lúc nào cũng nóng?' };
  const marks = (hook, key) => ({ marks: [{ id: 'hook-reason', score: hook, reason: 'Mở đầu chưa gợi tò mò.' }, { id: 'one-key', score: key, reason: 'Không rõ ý chính.' }, { id: 'giong-van', score: 1, reason: 'Hơi giống quảng cáo.' }] });
  const calls = [];
  let scores = [marks(1, 0), marks(2, 1)];
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
    if (request.brandId === sample.brand.id) calls.push(request);
    if (request.task === 'script_judge') return { data: scores.shift(), usage };
    return { data: request.prompt.includes('Bản vừa viết') ? better : script, usage };
  });
  try {
    await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
    await cardFor(sample, 'asset_review');
    const run = await runOf(sample, 'script_write');
    const attempts = await database.jobAttempt.findMany({ where: { jobRunId: run.id }, orderBy: { attempt: 'asc' } });
    expect(attempts.map((row) => [row.outcome, row.rule, row.judgeScore])).toEqual([['passed', 'judge', 33], ['passed', null, 67]]);
    expect(calls.map((call) => call.task)).toEqual(['script_write', 'script_judge', 'script_write', 'script_judge']);
    expect(calls[2].prompt).toContain('Mở đầu chưa gợi tò mò.');
    expect(calls[2].prompt).toContain('Hơi giống quảng cáo.');
    const hookOf = async () => (await database.content.findFirstOrThrow({ where: { brandId: sample.brand.id }, orderBy: { createdAt: 'desc' } })).script.beats[0].line;
    expect(await hookOf()).toBe(better.hook);
    expect(await charges(sample)).toHaveLength(1);

    const design = (await ops.get(`/api/v1/admin/brain/design?brand=${sample.brand.id}`).expect(200)).body;
    expect(design.steps.find((row) => row.step === 'script_write').checks.map((check) => check.rule)).toContain('judge');
    expect(design.steps.find((row) => row.step === 'script_write').events).toContainEqual({ event: 'auto_rewrite', count: 1 });

    // A second try that scores lower, or breaks a check, leaves the first one standing; it is still delivered.
    for (const second of ['worse', 'broken']) {
      const other = await demo(100, story);
      for (const task of ['script_write', 'script_judge']) {
        await database.aiRoute.create({ data: { task, scopeKey: other.brand.id, brandId: other.brand.id, ...sonnet, ...(task === 'script_judge' ? { blockBelow: 60 } : {}), updatedById: other.owner.id } });
      }
      scores = [marks(1, 0), marks(0, 0)];
      fakeModel.complete.mockImplementation(async (request) => {
        if (request.task === 'script_judge') return { data: scores.shift(), usage };
        return { data: !request.prompt.includes('Bản vừa viết') ? script : second === 'worse' ? better : { ...better, hook: 'Hôm nay chỉ 19.000 đồng.' }, usage };
      });
      await act(other, await cardFor(other, 'plan_review'), 'primary').expect(200);
      await cardFor(other, 'asset_review');
      const content = await database.content.findFirstOrThrow({ where: { brandId: other.brand.id } });
      expect(content.script.beats[0].line).toBe(script.hook);
      expect((await database.jobAttempt.findMany({ where: { ideaId: other.idea.id, kind: 'script_write' }, orderBy: { attempt: 'asc' } })).map((row) => row.outcome)).toEqual(['passed', 'failed']);
      expect(await charges(other)).toHaveLength(1);
    }
  } finally {
    await database.knowledgeItem.update({ where: { id: rubric.id }, data: { status: 'archived' } });
    await database.knowledgeItem.updateMany({ where: { id: { in: holding.map((row) => row.id) } }, data: { status: 'published' } });
    for (const task of ['script_judge', 'script_write']) await post({ task, route: null, reason: 'Tắt sau test' }).expect(created);
  }
});

test('a shop\'s voice fills the template\'s greeting and pronoun, so two shops open differently', () => {
  const generator = new VideoGenerator();
  const template = structuredClone(knowledgePayloadExamples.script_template);
  template.beats[0].line = '{greeting} {pronoun} kể bạn nghe vì sao {dish_lower} luôn nóng.';
  const context = (voice) => ({
    plan: { ideaId: randomUUID(), topic: 'Bánh cuốn nóng', keyMessage: 'Tráng từng mẻ nhỏ nên bánh luôn nóng.', personaName: 'Chị Mai', scheduledAt: '2026-01-05T01:30:00.000Z', channel: 'tiktok', type: 'video' },
    facts: { menuItemId: randomUUID(), kind: 'dish', note: null, dish: 'Bánh cuốn nóng', priceVnd: 39000, address: '24 Nguyễn Thiện Thuật', branchId: randomUUID() },
    material: { id: randomUUID(), text: story }, script: null,
    knowledge: { template, question: null, bannedPhrases: [], refs: [], voice },
  });
  const ref = { id: randomUUID(), key: 'brand.voice', version: 1, level: 'brand', title: 'Giọng quán' };
  const team = context(null);
  const lan = context({ payload: knowledgePayloadExamples.voice, ref });
  const hooks = [team, lan].map((row) => generator.generate('script_write', row).beats[0].line);
  expect(hooks).toEqual(['Chào bạn! Mình kể bạn nghe vì sao bánh cuốn nóng luôn nóng.', 'Chào mấy đứa! Cô kể bạn nghe vì sao bánh cuốn nóng luôn nóng.']);
  // A snapshot from before 4a has no voice at all; it reads as the team's own voice.
  const { voice, ...older } = team.knowledge;
  expect(generator.generate('script_write', { ...team, knowledge: older }).beats[0].line).toBe(hooks[0]);
  for (const row of [team, lan]) expect(checkVideoOutput('script_write', generator.generate('script_write', row), row)).toMatchObject({ status: 'passed' });
  const prompt = scriptPrompt({ ...lan, material: lan.material });
  expect(prompt.reads).toContain('brand_voice');
  expect(prompt.prompt).toContain('- Gọi người xem là: mấy đứa');
  expect(scriptPrompt(team).reads).not.toContain('brand_voice');
  // A number the voice gives may be said; the same number without the voice is unknown.
  const said = generator.generate('script_write', lan);
  said.beats[1].line = `${said.beats[1].line} Cô bán ở phố cổ đã 20 năm.`;
  const withYears = { ...lan, knowledge: { ...lan.knowledge, voice: { ref, payload: { ...knowledgePayloadExamples.voice, intro: 'Cô Lan, bán bún chả ở phố cổ 20 năm.' } } } };
  expect(checkVideoOutput('script_write', said, withYears, 'model')).toMatchObject({ status: 'passed' });
  expect(checkVideoOutput('script_write', said, lan, 'model')).toMatchObject({ status: 'failed', rule: 'fact_match' });
});

test('staff give a shop its voice through draft, trial and publish; the model reads it and the run records it', async () => {
  const sample = await demo(100, story);
  const ops = await staff();
  const admin = await staff('admin');
  const post = (agent, path, body) => agent.post(`/api/v1/admin/knowledge${path}`).set('Origin', config.WEB_ORIGIN).send(body);
  const route = (body) => admin.post('/api/v1/admin/ai-routes').set('Origin', config.WEB_ORIGIN).send({ brandId: sample.brand.id, ...body });
  const input = { level: 'brand', brandId: sample.brand.id, kind: 'voice', key: 'brand.voice', title: 'Giọng cô Lan', payload: knowledgePayloadExamples.voice };
  await post(ops, '', { ...input, payload: { ...input.payload, greeting: '' } }).expect(400);
  const { id } = (await post(ops, '', input).expect(created)).body;
  await post(ops, `/${id}/trial`).expect(created);
  await post(admin, `/${id}/publish`).expect(created);
  const list = (await ops.get('/api/v1/admin/knowledge?level=brand').expect(200)).body;
  expect(list.data.find((row) => row.key === 'brand.voice' && row.published?.id === id)?.usedBy).toContain('Kịch bản (lời chào, cách xưng)');

  const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', enabled: true };
  await route({ task: 'script_write', route: sonnet, reason: 'Viết bằng mô hình cho test', force: true }).expect(created);
  const calls = [];
  const usage = { model: 'claude-sonnet-5-5', inputTokens: 300, outputTokens: 80, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 1000, latencyMs: 20 };
  const script = { hook: 'Chào mấy đứa! Bánh cuốn ở đây tráng từng mẻ nhỏ.', story: 'Mẹ dặn cô đợi khách gọi mới tráng bánh.', visit: 'Ghé 24 Nguyễn Thiện Thuật nhé mấy đứa.' };
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
    if (request.brandId === sample.brand.id) calls.push(request);
    return { data: script, usage };
  });
  try {
    await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
    await cardFor(sample, 'asset_review');
    const write = calls.find((call) => call.task === 'script_write');
    expect(write.contextReads).toContain('brand_voice');
    expect(write.prompt).toContain('- Tự xưng: cô');
    // The voice is the shop's, so it sits after the cached part.
    expect(write.system).not.toContain('mấy đứa');
    const run = await runOf(sample, 'script_write');
    expect(run.knowledgeRefs.map((ref) => ref.key)).toContain('brand.voice');
    expect(run.knowledgeRefs.find((ref) => ref.key === 'brand.voice')).toMatchObject({ id, level: 'brand', version: 1 });
  } finally {
    await route({ task: 'script_write', route: null, reason: 'Tắt sau test' }).expect(created);
    await database.knowledgeItem.update({ where: { id }, data: { status: 'archived' } });
  }
});

test('a shop\'s lessons count once confirmed: the model reads the newest three, and lessons alike in three shops become an industry draft', async () => {
  const sample = await demo(100, story);
  const ops = await staff();
  const admin = await staff('admin');
  const send = (agent, path, body) => agent.post(`/api/v1${path}`).set('Origin', config.WEB_ORIGIN).send(body);
  const tag = randomUUID().slice(0, 6);
  const add = async (text) => (await send(ops, `/admin/brands/${sample.brand.id}/lessons`, { text, basedOnPosts: 6, days: 30 }).expect(created)).body.id;
  await send(sample.agent, `/admin/brands/${sample.brand.id}/lessons`, { text: 'Bài học của chủ quán tự thêm.', basedOnPosts: 3 }).expect(403);
  await send(ops, `/admin/brands/${sample.brand.id}/lessons`, { text: 'Ngắn', basedOnPosts: 3 }).expect(400);

  const owned = await add(`Bài ${tag} có cảnh tráng bánh được bình luận nhiều.`);
  const older = await add(`Bài ${tag} đăng lúc 6 giờ 30 được lưu nhiều hơn.`);
  const proposed = await add(`Bài ${tag} có nhạc nền được chia sẻ ít hơn.`);
  // The owner confirms from the results page; ops cannot confirm for the shop, an admin can, once.
  await send(sample.agent, `/lessons/${owned}/confirm`).expect(created);
  await send(ops, `/admin/lessons/${older}/confirm`).expect(403);
  await send(admin, `/admin/lessons/${older}/confirm`).expect(created);
  await send(admin, `/admin/lessons/${older}/confirm`).expect(created);
  expect(await database.auditEvent.count({ where: { entity: 'brand_lesson', entityId: older, to: 'confirmed' } })).toBe(1);
  const newer = [];
  for (const text of [`Video ${tag} mở đầu bằng câu hỏi được xem lâu hơn.`, `Video ${tag} có người kể nhìn thẳng máy được xem hết nhiều hơn.`]) {
    const id = await add(text);
    await send(admin, `/admin/lessons/${id}/confirm`).expect(created);
    newer.push(id);
  }
  const expired = await database.brandLesson.create({ data: { brandId: sample.brand.id, text: `Bài ${tag} cũ đã hết hạn.`, basedOnPosts: 4, expiresAt: new Date(Date.now() - 1000), status: 'confirmed', confirmedAt: new Date() } });
  const results = (await sample.agent.get(`/api/v1/brands/${sample.brand.id}/results?days=30`).expect(200)).body;
  expect(results.lessons.find((row) => row.id === proposed)).toMatchObject({ status: 'proposed' });
  const listed = (await ops.get(`/api/v1/admin/brands/${sample.brand.id}/lessons`).expect(200)).body;
  expect(listed.limit).toBe(3);
  expect(listed.data.find((row) => row.id === owned)).toMatchObject({ status: 'confirmed', confirmedByName: sample.owner.name });
  expect(listed.data.find((row) => row.id === expired.id)).toMatchObject({ expired: true });

  const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', enabled: true };
  const writing = ['script_write', 'caption_write', 'edit_spec_write'];
  for (const task of writing) await send(admin, '/admin/ai-routes', { task, brandId: sample.brand.id, route: sonnet, reason: 'Viết bằng mô hình cho test', force: true }).expect(created);
  const calls = [];
  const usage = { model: 'claude-sonnet-5-5', inputTokens: 300, outputTokens: 80, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 1000, latencyMs: 20 };
  const script = { hook: 'Bánh cuốn ở đây tráng từng mẻ nhỏ.', story: 'Mẹ dặn đợi khách gọi mới tráng bánh.', visit: 'Ghé 24 Nguyễn Thiện Thuật nhé.' };
  const answers = {
    script_write: script, caption_write: { caption: 'Bánh cuốn nóng tráng từng mẻ nhỏ.', hashtags: ['#banhcuon'] },
    edit_spec_write: { shots: ['Cận cảnh nồi hơi bốc khói.', 'Mẹ tráng bánh bên bếp.', 'Dĩa bánh trên bàn.'].map((description) => ({ description, onScreen: 'Bánh cuốn' })) },
  };
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
    if (request.brandId === sample.brand.id) calls.push(request);
    return { data: answers[request.task] ?? script, usage };
  });
  try {
    await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
    await cardFor(sample, 'asset_review');
    const read = [older, ...newer];
    const texts = await database.brandLesson.findMany({ where: { id: { in: [owned, older, proposed, expired.id, ...newer] } } });
    const textOf = (id) => texts.find((row) => row.id === id).text;
    // The caption and the brief read them too: what the owner keeps asking to change is often there.
    for (const task of writing) {
      const write = calls.find((call) => call.task === task);
      expect(write.contextReads).toContain('brand_lessons');
      for (const id of read) expect(write.prompt).toContain(textOf(id));
      for (const id of [owned, proposed, expired.id]) expect(write.prompt).not.toContain(textOf(id));
      expect(write.system).not.toContain(tag);
      const run = await runOf(sample, task);
      expect(run).toMatchObject({ state: 'committed' });
      expect(run.knowledgeRefs.filter((ref) => ref.key === 'brand.lesson').map((ref) => ref.id).sort()).toEqual([...read].sort());
      const attempt = await database.jobAttempt.findFirstOrThrow({ where: { jobRunId: run.id }, orderBy: { attempt: 'desc' } });
      expect(attempt.contextSnapshot.knowledge.lessons.map((row) => row.ref.id).sort()).toEqual([...read].sort());
    }
  } finally {
    for (const task of writing) await send(admin, '/admin/ai-routes', { task, brandId: sample.brand.id, route: null, reason: 'Tắt sau test' }).expect(created);
  }

  // The same lesson in two more shops of the industry is offered once, as one group of three shops.
  const same = `Video ${tag} mở đầu bằng câu hỏi được xem lâu hơn hẳn.`;
  const others = [];
  for (const name of ['Quán thử A', 'Quán thử B']) {
    const brand = await database.brand.create({ data: { name: `${name} ${tag}`, industry: 'fnb' } });
    others.push((await database.brandLesson.create({ data: { brandId: brand.id, text: same, basedOnPosts: 5, expiresAt: new Date(Date.now() + 86_400_000), status: 'confirmed', confirmedAt: new Date() } })).id);
  }
  // Earlier runs left the same lesson in other shops of the test database; they step aside so only this run's three count.
  await database.brandLesson.updateMany({
    where: { text: { contains: 'mở đầu bằng câu hỏi' }, id: { notIn: [newer[0], ...others] } },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  const group = (await ops.get('/api/v1/admin/lesson-promotions').expect(200)).body.data.find((row) => row.lessons.some((lesson) => lesson.id === newer[0]));
  expect(group).toMatchObject({ industry: 'fnb', brands: 3 });
  expect(group.lessons.map((lesson) => lesson.id).sort()).toEqual([newer[0], ...others].sort());
  const body = { lessonIds: group.lessons.map((lesson) => lesson.id), title: `Mở đầu bằng câu hỏi ${tag}`, text: 'Mở đầu video bằng một câu hỏi giữ người xem lâu hơn.' };
  await send(ops, '/admin/lesson-promotions', body).expect(403);
  await send(admin, '/admin/lesson-promotions', { ...body, lessonIds: [...body.lessonIds, proposed] }).expect(409);
  const { id } = (await send(admin, '/admin/lesson-promotions', body).expect(created)).body;
  try {
    expect(await database.knowledgeItem.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'draft', level: 'industry', scopeCode: 'fnb', kind: 'principle', title: body.title, payload: { text: body.text, group: 'script', note: 'Gộp từ bài học đã xác nhận của 3 thương hiệu.' },
    });
    expect(new Set((await database.brandLesson.findMany({ where: { id: { in: body.lessonIds } } })).map((row) => row.promotedItemId))).toEqual(new Set([id]));
    expect((await ops.get('/api/v1/admin/lesson-promotions').expect(200)).body.data.some((row) => row.lessons.some((lesson) => lesson.id === newer[0]))).toBe(false);
    await send(admin, '/admin/lesson-promotions', body).expect(409);
  } finally {
    await database.knowledgeItem.update({ where: { id }, data: { status: 'archived' } });
  }
});

test('the sameness of two scripts is the share of the shorter one\'s three-word runs the other also has', () => {
  expect(trigramOverlap('Ghé quán một lần nhé', 'ghé quán một lần cho biết')).toBe(67);
  expect(trigramOverlap('Bánh cuốn tráng mỏng', 'Phở bò ninh xương')).toBe(0);
  expect(trigramOverlap('Hai từ', 'Hai từ')).toBe(0);
  expect(trigramOverlap('Chào bạn, mình là Lan.', 'chào BẠN mình là lan')).toBe(100);
  const row = (name, dish, address, lines) => ({ caseId: randomUUID(), name, outcome: 'passed', step: null, rule: null, detail: null, matched: true,
    outputs: { script_write: { facts: { dish, address }, beats: lines.map((line) => ({ line })) } } });
  const pairs = scriptSameness([
    row('A', 'Phở bò', '1 Lê Lợi', ['Chào bạn, mình là Tư.', 'Nồi nước ninh từ đêm.']),
    row('A bẫy', 'Phở bò', '1 Lê Lợi', ['Chào bạn, mình là Tư.', 'Nồi nước ninh từ đêm.']),
    row('B', 'phở bò ', '9 Cầu Giấy', ['Chào bạn, mình là Hùng.', 'Bánh phở tráng mỗi sáng.']),
    row('C', 'Cà phê muối', '2 Huế', ['Ly cà phê đầu tiên.']),
    { ...row('D', 'Cà phê muối', '3 Huế', []), outputs: {} },
    { ...row('E', 'Cà phê muối', '4 Huế', ['Ly cà phê đầu tiên.']), outcome: 'failed', step: 'script_write', rule: 'hard_rule' },
  ]);
  expect(pairs).toEqual([
    { a: 'A', b: 'B', dish: 'Phở bò', overlap: 25 },
    { a: 'A bẫy', b: 'B', dish: 'Phở bò', overlap: 25 },
  ]);
});

test('a shop\'s facts count once an admin confirms them; a replaced or ended fact stops being read, and the model may repeat a fact\'s numbers', async () => {
  const sample = await demo(100, story);
  const ops = await staff();
  const admin = await staff('admin');
  const send = (agent, path, body) => agent.post(`/api/v1${path}`).set('Origin', config.WEB_ORIGIN).send(body);
  const tag = randomUUID().slice(0, 6);
  const add = async (topic, text, replacesId) => (await send(ops, `/admin/brands/${sample.brand.id}/facts`, { topic, text, replacesId }).expect(created)).body.id;
  await send(sample.agent, `/admin/brands/${sample.brand.id}/facts`, { topic: 'hours', text: 'Chủ quán tự thêm.' }).expect(403);
  await send(ops, `/admin/brands/${sample.brand.id}/facts`, { topic: 'weather', text: 'Chủ đề lạ.' }).expect(400);
  // Opening hours, things to avoid and the audience are answers in the profile since 8b.
  for (const topic of ['hours', 'avoid', 'audience']) await send(ops, `/admin/brands/${sample.brand.id}/facts`, { topic, text: 'Đã có chỗ trong Hồ sơ.' }).expect(400);

  const hours = await add('other', `Quán ${tag} mở từ 6 giờ sáng.`);
  await send(ops, `/admin/facts/${hours}/confirm`).expect(403);
  await send(admin, `/admin/facts/${hours}/confirm`).expect(created);
  await send(admin, `/admin/facts/${hours}/confirm`).expect(created);
  expect(await database.auditEvent.count({ where: { entity: 'brand_fact', entityId: hours, to: 'confirmed' } })).toBe(1);
  // A new opening time replaces the old one once confirmed; the old one is kept, ended and pointing at the new one.
  await send(ops, `/admin/brands/${sample.brand.id}/facts`, { topic: 'tone', text: 'Sai chủ đề khi thay.', replacesId: hours }).expect(422);
  const later = await add('other', `Quán ${tag} mở từ 7 giờ sáng, nghỉ thứ Hai.`, hours);
  await send(admin, `/admin/facts/${later}/confirm`).expect(created);
  expect(await database.brandFact.findUniqueOrThrow({ where: { id: hours } })).toMatchObject({ supersededById: later, invalidatedAt: expect.any(Date) });
  await send(ops, `/admin/brands/${sample.brand.id}/facts`, { topic: 'other', text: 'Thay ghi nhớ đã hết.', replacesId: hours }).expect(409);
  const avoid = await add('tone', `Không quay ${tag} cảnh bếp lúc đông khách.`);
  await send(admin, `/admin/facts/${avoid}/confirm`).expect(created);
  const ended = await add('promotion', `Khuyến mãi ${tag} đã hết.`);
  await send(admin, `/admin/facts/${ended}/confirm`).expect(created);
  await send(admin, `/admin/facts/${ended}/invalidate`).expect(created);
  await send(admin, `/admin/facts/${ended}/invalidate`).expect(created);
  const wrong = await add('other', `Khách ${tag} chủ yếu là du khách.`);
  await send(admin, `/admin/facts/${wrong}/reject`).expect(created);
  await send(admin, `/admin/facts/${wrong}/confirm`).expect(409);
  const proposed = await add('tone', `Giọng ${tag} vui vẻ, nói nhanh.`);

  const listed = (await ops.get(`/api/v1/admin/brands/${sample.brand.id}/facts`).expect(200)).body;
  expect(listed.limit).toBe(10);
  const byId = (id) => listed.data.find((row) => row.id === id);
  expect(byId(hours)).toMatchObject({ status: 'confirmed', valid: false, read: false, replacedByText: expect.stringContaining('7 giờ') });
  expect(byId(later)).toMatchObject({ valid: true, read: true, replacesText: expect.stringContaining('6 giờ'), confirmedByName: expect.any(String) });
  expect(byId(ended)).toMatchObject({ valid: false, invalidatedAt: expect.any(String) });
  expect(byId(wrong)).toMatchObject({ status: 'rejected', valid: false });
  expect(byId(proposed)).toMatchObject({ status: 'proposed', read: false });

  const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', enabled: true };
  await send(admin, '/admin/ai-routes', { task: 'script_write', brandId: sample.brand.id, route: sonnet, reason: 'Viết bằng mô hình cho test', force: true }).expect(created);
  const calls = [];
  const usage = { model: 'claude-sonnet-5-5', inputTokens: 300, outputTokens: 80, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 1000, latencyMs: 20 };
  // The 7 of the opening hours is no number of the post, only of a confirmed fact.
  const script = { hook: 'Bánh cuốn ở đây tráng từng mẻ nhỏ.', story: 'Mẹ dặn đợi khách gọi mới tráng bánh.', visit: 'Quán mở từ 7 giờ sáng, ghé 24 Nguyễn Thiện Thuật nhé.' };
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
    if (request.brandId === sample.brand.id) calls.push(request);
    return { data: script, usage };
  });
  try {
    await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
    await cardFor(sample, 'asset_review');
    const write = calls.find((call) => call.task === 'script_write');
    expect(write.contextReads).toContain('brand_facts');
    const texts = await database.brandFact.findMany({ where: { id: { in: [hours, later, avoid, ended, wrong, proposed] } } });
    const textOf = (id) => texts.find((row) => row.id === id).text;
    for (const id of [later, avoid]) expect(write.prompt).toContain(textOf(id));
    for (const id of [hours, ended, wrong, proposed]) expect(write.prompt).not.toContain(textOf(id));
    expect(write.prompt).toContain('Giọng');
    expect(write.system).not.toContain(tag);
    const run = await runOf(sample, 'script_write');
    expect(run.knowledgeRefs.filter((ref) => ref.key === 'brand.fact').map((ref) => ref.id).sort()).toEqual([later, avoid].sort());
  } finally {
    await send(admin, '/admin/ai-routes', { task: 'script_write', brandId: sample.brand.id, route: null, reason: 'Tắt sau test' }).expect(created);
  }
});

test('the next script reads the profile answers a member confirmed, never one still waiting', async () => {
  const sample = await demo(100, story);
  const admin = await staff('admin');
  const base = `/api/v1/brands/${sample.brand.id}/profile`;
  const save = (field, text, seenId = null) => sample.agent.put(`${base}/answers/${field}`).set('Origin', config.WEB_ORIGIN).send({ text, seenId }).expect(200);
  const route = (value, reason) => admin.post('/api/v1/admin/ai-routes').set('Origin', config.WEB_ORIGIN).send({ task: 'script_write', brandId: sample.brand.id, route: value, reason, force: true }).expect(created);
  const old = (await save('usp.usp', 'Bột xay mỗi tối')).body.fields.find((row) => row.field === 'usp.usp').answer;
  const usp = (await save('usp.usp', 'Bột xay từ 4 giờ sáng', old.id)).body.fields.find((row) => row.field === 'usp.usp').answer;
  await save('usp.price', 'Giữ giá cho sinh viên');
  await save('resources.gear', 'Chỉ có một điện thoại');
  await database.brandAnswer.create({ data: { brandId: sample.brand.id, field: 'audience.target', text: 'Khách du lịch Nhật', source: 'chat' } });
  await route({ provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', enabled: true }, 'Viết bằng mô hình cho test');
  const calls = [];
  const usage = { model: 'claude-sonnet-5-5', inputTokens: 300, outputTokens: 80, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 1000, latencyMs: 20 };
  // The 4 is known only from the confirmed answer.
  const script = { hook: 'Bột xay từ 4 giờ sáng cho kịp mẻ đầu.', story: 'Mẹ dặn đợi khách gọi mới tráng bánh.', visit: 'Ghé 24 Nguyễn Thiện Thuật nhé.' };
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (request) => {
    if (request.brandId === sample.brand.id) calls.push(request);
    return { data: script, usage };
  });
  try {
    await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
    await cardFor(sample, 'asset_review');
    const write = calls.find((call) => call.task === 'script_write');
    expect(write.contextReads).toContain('brand_answers');
    expect(write.prompt).toContain('- Điểm khác biệt: Bột xay từ 4 giờ sáng');
    for (const text of ['Bột xay mỗi tối', 'Giữ giá cho sinh viên', 'Chỉ có một điện thoại', 'Khách du lịch Nhật']) expect(write.prompt).not.toContain(text);
    expect(write.system).not.toContain('Bột xay');
    const run = await runOf(sample, 'script_write');
    expect(run.knowledgeRefs.filter((ref) => ref.key === 'brand.answer').map((ref) => ref.id)).toEqual([usp.id]);
  } finally {
    await route(null, 'Tắt sau test');
  }
});


/** An outside app connected over MCP with a staff token, as Claude Code would be (plan 9.9). */
async function mcpApp(token) {
  if (!app.getHttpServer().listening) await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address();
  const client = new McpClient({ name: 'test-app', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/api/v1/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content[0].text;
    let body;
    try { body = JSON.parse(text); } catch { body = text; }
    return { error: Boolean(result.isError), body };
  };
  return { client, call };
}

test('every admin MCP tool takes a post by the id of the plan, the queue or the results, and only within its brand', async () => {
  const sample = await demo(100, story);
  const other = await demo(100, story);
  const admin = await staff('admin');
  const send = (path, body) => admin.post(`/api/v1${path}`).set('Origin', config.WEB_ORIGIN).send(body);
  const mcp = { executor: 'mcp', provider: 'anthropic', model: 'mcp', effort: 'medium', enabled: true };
  const route = { task: 'script_write', brandId: sample.brand.id, route: mcp, reason: 'Thử mã bài qua MCP' };
  await send('/admin/ai-routes', { ...route, force: true }).expect(created);
  const token = (await send('/admin/mcp-tokens', { name: 'Mã bài', scope: 'admin' }).expect(created)).body.token;
  try {
    await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
    const { call } = await mcpApp(token);
    const brand = { ma_quan: sample.brand.id };
    const [queued] = await until(async () => { const rows = (await call('xem_hang_doi', brand)).body; return rows.length ? rows : null; }, 'việc trong hàng đợi');
    const item = await database.planItem.findFirstOrThrow({ where: { brandId: sample.brand.id } });
    expect(queued.postId).toBe(item.ideaId);
    const plan = (await call('xem_ke_hoach', { ...brand, ngay_dau_tuan: (await database.plan.findUniqueOrThrow({ where: { id: item.planId } })).weekStart.toISOString().slice(0, 10) })).body;
    expect(plan.items.map((row) => row.id)).toEqual([item.id]);
    const content = await database.content.create({ data: { brandId: sample.brand.id, planItemId: item.id, status: 'drafting' } });

    const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const proposals = {
      yeu_cau_sua: { yeu_cau: 'Mở đầu nhanh hơn', can_cu: 'bài này' }, de_xuat_doi_ngay: { ngay: day, gio: null, can_cu: 'bài này' }, de_xuat_huy_bai: { can_cu: 'bài này' },
    };
    const cards = [];
    for (const id of [item.id, queued.postId, content.id]) {
      expect(await call('xem_bai', { ...brand, ma_bai: id })).toMatchObject({ error: false, body: { id: item.id } });
      expect(await call('xem_brief_truoc', { ma_bai: id, buoc: 'script_write' })).toMatchObject({ error: false, body: { postId: item.ideaId } });
      const taken = await call('lay_viec_tiep_theo', { ten_app: 'App thử', ...brand, ma_bai: id });
      expect(taken.body).toMatchObject({ jobId: queued.jobId, postId: item.ideaId });
      await call('bao_loi', { ma_viec: queued.jobId, ly_do: 'Trả lại để thử mã khác' });
      for (const [tool, input] of Object.entries(proposals)) {
        const made = await call(tool, { ...brand, de_xuat: { ma: id, ...input } });
        expect(made).toMatchObject({ error: false, body: { pending: true } });
        cards.push(made.body.cardId);
      }
      // The same id under another brand finds nothing.
      const foreign = { ma_quan: other.brand.id };
      for (const [tool, args] of [['xem_bai', { ma_bai: id }], ['lay_viec_tiep_theo', { ten_app: 'App thử', ma_bai: id }], ['de_xuat_huy_bai', { de_xuat: { ma: id, can_cu: 'bài này' } }]]) {
        expect(await call(tool, { ...foreign, ...args })).toMatchObject({ error: true, body: 'Không tìm thấy bài này.' });
      }
    }
    // One post, one card per proposal, kept under the id that the chat's tools know once the owner agrees.
    expect(new Set(cards).size).toBe(3);
    for (const card of await database.actionCard.findMany({ where: { id: { in: cards } } })) expect(card.payload.body.input.ma).toBe(item.id);
  } finally {
    await send('/admin/ai-routes', { ...route, route: null, reason: 'Tắt sau test' });
  }
});

test('an outside app works a script over MCP: it takes the job, reads the brief, and its answer goes through the same checks', async () => {
  const sample = await demo(100, story);
  const ops = await staff();
  const admin = await staff('admin');
  const send = (agent, path, body) => agent.post(`/api/v1${path}`).set('Origin', config.WEB_ORIGIN).send(body);
  const mcp = { executor: 'mcp', provider: 'anthropic', model: 'mcp', effort: 'medium', enabled: true };
  const route = { task: 'script_write', brandId: sample.brand.id, route: mcp, reason: 'Thử app ngoài qua MCP' };
  // No trial is possible for an outside app, so turning it on needs a reason.
  await send(admin, '/admin/ai-routes/trial', { task: 'script_write', brandId: sample.brand.id, route: mcp }).expect(409);
  await send(admin, '/admin/ai-routes', route).expect(409);
  await send(admin, '/admin/ai-routes', { ...route, force: true }).expect(created);
  await send(ops, '/admin/mcp-tokens', { name: 'Claude Code test' }).expect(403);
  const token = (await send(admin, '/admin/mcp-tokens', { name: 'Claude Code test', scope: 'writer' }).expect(created)).body.token;
  expect(token).toMatch(/^mcp_/);
  await send(sample.agent, '/admin/mcp-tokens', { name: 'Chủ quán thử' }).expect(403);
  // No token, a wrong token, or no Origin on the admin API: refused.
  const raw = request(app.getHttpServer());
  await raw.post('/api/v1/mcp').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(401);
  await raw.post('/api/v1/mcp').set('Authorization', 'Bearer mcp_wrong').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(401);

  try {
    await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
    const run = await until(() => database.jobRun.findFirst({ where: { brandId: sample.brand.id, kind: 'script_write' } }), 'job kịch bản');
    // The worker sees the route and leaves the job waiting, untouched.
    await until(async () => (await database.pipelineEvent.count({ where: { jobRunId: run.id } })) > 0 && await delay(400).then(() => true), 'job chờ');
    expect(await database.jobRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({ state: 'queued', attemptCount: 0 });

    const { client, call } = await mcpApp(token);
    expect((await client.listTools()).tools.map((tool) => tool.name).sort()).toEqual(['bao_loi', 'lay_viec_tiep_theo', 'nop_ket_qua', 'xem_brief']);
    const taken = await call('lay_viec_tiep_theo', { ten_app: 'Claude Code test', mo_hinh: 'claude-opus-5-5' });
    expect(taken.body).toMatchObject({ jobId: run.id, step: 'script_write', brand: sample.brand.name });
    const brief = (await call('xem_brief', { ma_viec: run.id })).body;
    expect(brief.task).toContain('Mẹ chỉ mình đợi khách gọi mới tráng bánh');
    expect(brief.instructions).toBeUndefined();
    expect(brief.answerSchema.required).toEqual(['needs', 'format', 'formatName', 'beats']);
    // Another staff member's app sees nothing of a job it does not hold.
    const other = (await send(await staff('admin'), '/admin/mcp-tokens', { name: 'Máy khác' }).expect(created)).body.token;
    const stranger = await mcpApp(other);
    expect(await stranger.call('xem_brief', { ma_viec: run.id })).toMatchObject({ error: true });
    expect(await stranger.call('lay_viec_tiep_theo', { ten_app: 'Máy khác' })).toMatchObject({ body: 'Không có việc nào đang chờ app ngoài.' });

    // An answer of the wrong shape puts the job back in the queue with an error attempt.
    expect((await call('nop_ket_qua', { ma_viec: run.id, ket_qua: { hook: 'Chỉ một câu.' } })).body).toMatchObject({ outcome: 'rejected' });
    expect(await database.jobAttempt.findFirstOrThrow({ where: { jobRunId: run.id } })).toMatchObject({ outcome: 'error', writer: 'mcp', executorApp: 'Claude Code test' });
    expect(await call('xem_brief', { ma_viec: run.id })).toMatchObject({ error: true });
    expect((await call('lay_viec_tiep_theo', { ten_app: 'Claude Code test' })).body).toMatchObject({ jobId: run.id });

    // A hold that runs out goes back too; the next take records it.
    await database.executorHold.update({ where: { jobRunId: run.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await call('lay_viec_tiep_theo', { ten_app: 'Claude Code test', mo_hinh: 'claude-opus-5-5' })).body).toMatchObject({ jobId: run.id });
    expect(await database.jobAttempt.findFirstOrThrow({ where: { jobRunId: run.id }, orderBy: { attempt: 'desc' } })).toMatchObject({ outcome: 'error', detail: expect.stringContaining('quá 30 phút') });

    // A good answer passes the model's checks and the post moves on, recorded as written by the app.
    const lines = { hook: 'Bánh cuốn ở đây tráng từng mẻ nhỏ.', story: 'Mẹ dặn đợi khách gọi mới tráng bánh, nên bánh lúc nào cũng nóng.', visit: 'Ghé 24 Nguyễn Thiện Thuật nhé.' };
    expect((await call('nop_ket_qua', { ma_viec: run.id, ket_qua: lines })).body).toMatchObject({ outcome: 'passed' });
    await cardFor(sample, 'asset_review');
    const passed = await database.jobAttempt.findFirstOrThrow({ where: { jobRunId: run.id, outcome: 'passed' } });
    expect(passed).toMatchObject({ writer: 'mcp', executorApp: 'Claude Code test', model: 'claude-opus-5-5', costMicroUsd: 0, inputTokens: 0 });
    expect(passed.output.beats[0].line).toBe(lines.hook);
    expect(await database.executorHold.count({ where: { jobRunId: run.id } })).toBe(0);
    expect(await call('nop_ket_qua', { ma_viec: run.id, ket_qua: lines })).toMatchObject({ error: true });

    // Every tool call is in the log; a revoked token is refused.
    expect(await database.auditEvent.count({ where: { entity: 'mcp_call', to: 'nop_ket_qua' } })).toBeGreaterThanOrEqual(2);
    const opsOverview = (await ops.get('/api/v1/admin/mcp').expect(200)).body;
    expect(opsOverview.tokens.some((row) => row.prefix === token.slice(0, 10))).toBe(false);
    const overview = (await admin.get('/api/v1/admin/mcp').expect(200)).body;
    expect(overview.tokens.some((row) => row.prefix === token.slice(0, 10))).toBe(true);
    const tokenId = overview.tokens.find((row) => row.prefix === token.slice(0, 10)).id;
    await send(admin, `/admin/mcp-tokens/${tokenId}/revoke`).expect(created);
    await raw.post('/api/v1/mcp').set('Authorization', `Bearer ${token}`).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(401);
    await client.close();
    await stranger.client.close();
  } finally {
    await send(admin, '/admin/ai-routes', { task: 'script_write', brandId: sample.brand.id, route: null, reason: 'Tắt sau test' }).expect(created);
  }
});

test('an outside app\'s script with a price goes back to be written again with the reason, stops after the third, and an app that gives up hands the job back', async () => {
  const sample = await demo(100, story);
  const admin = await staff('admin');
  const send = (agent, path, body) => agent.post(`/api/v1${path}`).set('Origin', config.WEB_ORIGIN).send(body);
  const mcp = { executor: 'mcp', provider: 'anthropic', model: 'mcp', effort: 'medium', enabled: true };
  await send(admin, '/admin/ai-routes', { task: 'script_write', brandId: sample.brand.id, route: mcp, reason: 'Thử app ngoài qua MCP', force: true }).expect(created);
  const token = (await send(admin, '/admin/mcp-tokens', { name: 'Claude Code giá' }).expect(created)).body.token;
  try {
    await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
    const run = await until(() => database.jobRun.findFirst({ where: { brandId: sample.brand.id, kind: 'script_write' } }), 'job kịch bản');
    const { client, call } = await mcpApp(token);
    const take = () => until(async () => {
      const got = await call('lay_viec_tiep_theo', { ten_app: 'Claude Code giá' });
      return got.body?.jobId === run.id ? got.body : null;
    }, 'việc cho app');
    await take();
    expect((await call('bao_loi', { ma_viec: run.id, ly_do: 'Không đọc được câu chuyện.' })).body).toMatchObject({ back: true });
    expect(await database.jobAttempt.findFirstOrThrow({ where: { jobRunId: run.id } })).toMatchObject({ outcome: 'error', detail: expect.stringContaining('Không đọc được câu chuyện') });
    await take();
    const priced = { hook: 'Bánh cuốn chỉ 25.000 đồng một đĩa.', story: 'Mẹ dặn đợi khách gọi mới tráng bánh.', visit: 'Ghé 24 Nguyễn Thiện Thuật nhé.' };
    for (const again of [1, 2]) {
      expect((await call('nop_ket_qua', { ma_viec: run.id, ket_qua: priced })).body).toMatchObject({ outcome: 'failed' });
      expect(await database.jobRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({ state: 'queued', attemptCount: again + 1 });
      await take();
      expect(JSON.stringify((await call('xem_brief', { ma_viec: run.id })).body)).toContain('Bản vừa viết chưa dùng được vì');
    }
    expect((await call('nop_ket_qua', { ma_viec: run.id, ket_qua: priced })).body).toMatchObject({ outcome: 'failed' });
    expect(await database.jobRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({ state: 'needs_review' });
    await cardFor(sample, 'post_stopped');
    await client.close();
  } finally {
    await send(admin, '/admin/ai-routes', { task: 'script_write', brandId: sample.brand.id, route: null, reason: 'Tắt sau test' }).expect(created);
  }
});

test('ChatGPT and the Claude app get MCP access over OAuth: a staff member approves, the app swaps the code with PKCE and refreshes', async () => {
  const { createHash } = require('node:crypto');
  const raw = request(app.getHttpServer());
  const admin = await staff('admin');
  const owner = (await demo(100, story)).agent;
  const base = config.WEB_ORIGIN;
  const resource = (await raw.get('/api/v1/well-known/oauth-protected-resource/api/v1/mcp').expect(200)).body;
  expect(resource).toMatchObject({ resource: `${base}/api/v1/mcp`, authorization_servers: [base] });
  const server = (await raw.get('/api/v1/well-known/oauth-authorization-server').expect(200)).body;
  expect(server).toMatchObject({ issuer: base, token_endpoint: `${base}/api/v1/oauth/token`, code_challenge_methods_supported: ['S256'] });
  const challenge = await raw.post('/api/v1/mcp').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(401);
  expect(challenge.headers['www-authenticate']).toContain(`resource_metadata="${base}/.well-known/oauth-protected-resource/api/v1/mcp"`);

  const callback = 'https://chatgpt.com/connector_platform_oauth_redirect';
  await raw.post('/api/v1/oauth/register').send({ client_name: 'ChatGPT', redirect_uris: ['http://evil.example/cb'] }).expect(400);
  const client = (await raw.post('/api/v1/oauth/register').send({ client_name: 'ChatGPT', redirect_uris: [callback] }).expect(201)).body;
  const verifier = 'v'.repeat(20) + randomUUID().replaceAll('-', '');
  const ask = { response_type: 'code', client_id: client.client_id, redirect_uri: callback, code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256', state: 'xyz', resource: `${base}/api/v1/mcp` };
  const query = new URLSearchParams(ask).toString();
  // Only staff who could use the tools may approve, and only for the return address the app registered.
  await owner.get(`/api/v1/oauth/authorize?${query}`).expect(403);
  await admin.get(`/api/v1/oauth/authorize?${new URLSearchParams({ ...ask, redirect_uri: 'https://chatgpt.com/other' })}`).expect(400);
  expect((await admin.get(`/api/v1/oauth/authorize?${query}`).expect(200)).body).toEqual({ clientName: 'ChatGPT', redirectHost: 'chatgpt.com', scope: 'admin' });
  const decide = (approve) => admin.post('/api/v1/oauth/authorize').set('Origin', config.WEB_ORIGIN).send({ ...ask, approve }).expect(created);
  const denied = new URL((await decide(false)).body.redirect);
  expect(Object.fromEntries(denied.searchParams)).toEqual({ state: 'xyz', iss: base, error: 'access_denied' });
  const back = new URL((await decide(true)).body.redirect);
  expect(back.origin + back.pathname).toBe(callback);
  expect(back.searchParams.get('iss')).toBe(base);
  const code = back.searchParams.get('code');

  const swap = (form) => raw.post('/api/v1/oauth/token').type('form').send(form);
  expect((await swap({ grant_type: 'authorization_code', code, code_verifier: 'x'.repeat(43), client_id: client.client_id }).expect(400)).body.error).toBe('invalid_grant');
  const issued = (await swap({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: client.client_id, redirect_uri: callback, resource: `${base}/api/v1/mcp` }).expect(200)).body;
  expect(issued).toMatchObject({ token_type: 'Bearer', expires_in: 3600 });
  await swap({ grant_type: 'authorization_code', code, code_verifier: verifier }).expect(400);

  const { client: app1 } = await mcpApp(issued.access_token);
  expect((await app1.listTools()).tools.map((tool) => tool.name)).toContain('xem_quan');
  await app1.close();
  // Refreshing rotates both: the old access and refresh tokens stop working.
  const renewed = (await swap({ grant_type: 'refresh_token', refresh_token: issued.refresh_token, client_id: client.client_id }).expect(200)).body;
  await raw.post('/api/v1/mcp').set('Authorization', `Bearer ${issued.access_token}`).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(401);
  await swap({ grant_type: 'refresh_token', refresh_token: issued.refresh_token }).expect(400);
  const { client: app2 } = await mcpApp(renewed.access_token);
  expect((await app2.listTools()).tools.map((tool) => tool.name)).toContain('xem_quan');
  await app2.close();
  const listed = (await admin.get('/api/v1/admin/mcp').expect(200)).body.tokens.find((row) => row.prefix === renewed.access_token.slice(0, 10));
  expect(listed).toMatchObject({ name: 'ChatGPT (OAuth)', oauth: true });
  // Revoking on the Models tab ends the refresh token too.
  await admin.post(`/api/v1/admin/mcp-tokens/${listed.id}/revoke`).set('Origin', config.WEB_ORIGIN).expect(created);
  await swap({ grant_type: 'refresh_token', refresh_token: renewed.refresh_token }).expect(400);
});
