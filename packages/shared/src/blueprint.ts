import { z } from 'zod';
import { jobRunStateSchema, type JobRunState } from './job-runs';
import { scriptQualitySchema } from './ai-tasks';
import { knowledgeLevelSchema } from './knowledge';
import { pipelineStepSchema, type PipelineStep, type PipelineWait } from './pipeline';

/**
 * The pipeline as designed: for each step, what it reads, what it makes, which checks run in which order, where it
 * branches and who can step in. The brain page draws this; tests hold it to the code (every allowed state change is
 * named by exactly the branches here, every check rule the generator returns is listed). Change the workflow, change
 * this, or the tests fail.
 */
export type BlueprintRead = { label: string; source: 'knowledge' | 'facts' | 'owner' | 'previous'; knowledgeKey?: string; knowledgeKind?: 'rule' | 'principle' };
export type BlueprintCheck = { rule: string; label: string; what: string; built: boolean };
export type BlueprintBranch = {
  when: string; then: string; by: PipelineWait; outcome: 'next' | 'wait' | 'review' | 'stop' | 'retry';
  moves: [JobRunState | 'new', JobRunState][]; event?: string; deadline?: 'story' | 'card';
};
export type BlueprintStep = {
  step: PipelineStep; type: 'job' | 'gate'; purpose: string; reads: BlueprintRead[]; makes: string; checks: BlueprintCheck[];
  branches: BlueprintBranch[]; people: string; gaps: string[];
};

const structure = (what: string): BlueprintCheck => ({ rule: 'schema', label: 'Cấu trúc', what, built: true });
const knowledgeReady: BlueprintCheck = { rule: 'knowledge', label: 'Kiến thức', what: 'Lấy khung, luật và vài nguyên tắc hợp với việc. Ngành chưa có khung riêng thì dùng khung chung, không dừng bài.', built: true };
const banned: BlueprintCheck = { rule: 'hard_rule', label: 'Cụm từ bị cấm', what: 'Không chứa cụm từ trong các luật đang dùng (ví dụ "ngon nhất", "rẻ nhất").', built: true };
const judge: BlueprintCheck = {
  rule: 'judge', label: 'Điểm chấm',
  what: 'Một mô hình thứ hai chấm kịch bản theo tiêu chí script_qc. Mặc định chỉ ghi điểm. Khi có ngưỡng chặn (chỉ đặt được khi số liệu cho thấy điểm thấp đi cùng việc chủ thương hiệu bắt sửa), kịch bản do mô hình viết dưới ngưỡng dừng ở "Chờ kiểm tra", chưa trừ credit.',
  built: true,
};
const revision: BlueprintCheck = {
  rule: 'revision', label: 'Sửa theo yêu cầu',
  what: 'Lần sửa theo yêu cầu phải do mô hình hoặc app ngoài viết, vì khung không đọc được yêu cầu. Chưa có mô hình thì dừng ở "Chờ kiểm tra" cho nhân viên.', built: true,
};
const revisionFailed: BlueprintBranch = {
  when: 'Lần sửa trượt kiểm tra lần thứ hai', then: 'Bỏ lần sửa, trả lại bản cũ cho chủ thương hiệu kèm lý do, không tính lượt sửa', by: 'system', outcome: 'stop',
  moves: [['queued', 'committed']], event: 'revision_stopped',
};
const tone: BlueprintCheck = { rule: 'tone', label: 'Giọng văn', what: 'Một mô hình thứ hai chấm giọng văn và độ tự nhiên theo tiêu chí trong kho.', built: false };
const rules: BlueprintRead = { label: 'Luật quảng cáo (cụm từ bị cấm)', source: 'knowledge', knowledgeKind: 'rule' };
const lessons = { label: 'Bài học đã xác nhận, còn hạn, tối đa 3 (chỉ khi dùng mô hình hay app ngoài)', source: 'owner' } as const;
const principles: BlueprintRead = { label: 'Vài nguyên tắc, công thức hợp với việc (gợi ý, khi dùng mô hình hay app ngoài)', source: 'knowledge', knowledgeKind: 'principle' };
const template: BlueprintRead = { label: 'Khung kịch bản video dự phòng', source: 'knowledge', knowledgeKey: 'story_video.script' };
const retry: BlueprintBranch = {
  when: 'Nhân viên xem lý do và cho chạy lại', then: 'Bước chạy lại từ dữ liệu hiện tại', by: 'staff', outcome: 'retry',
  moves: [['needs_review', 'queued']], event: 'staff_retried',
};
const failed = (then = 'Dừng ở "Chờ kiểm tra", chưa trừ credit, báo chủ thương hiệu là đang kiểm tra thêm'): BlueprintBranch => ({
  when: 'Trượt một lớp kiểm tra', then, by: 'staff', outcome: 'review', moves: [['queued', 'needs_review']],
});

/** The owner cancels a post that has not been delivered: whatever step is open stops. */
const cancelled: BlueprintStep['branches'][number] = {
  when: 'Chủ thương hiệu huỷ bài khi chưa giao', then: 'Dừng bài, không trừ credit', by: 'owner', outcome: 'stop', event: 'post_cancelled',
  moves: [['queued', 'cancelled_no_charge'], ['waiting_user', 'cancelled_no_charge'], ['waiting_credit', 'cancelled_no_charge'], ['needs_review', 'cancelled_no_charge']],
};
const paused: BlueprintBranch = {
  when: 'Nhân viên đang tạm dừng (cả hệ thống, bước này hoặc thương hiệu)', then: 'Giữ nguyên, không trừ credit, thử lại sau 5 phút; chạy lại thì đi tiếp ngay',
  by: 'staff', outcome: 'wait', moves: [], event: 'paused',
};

const designed: BlueprintStep[] = [
  {
    step: 'plan_draft', type: 'job',
    purpose: 'Biến một ý tưởng đã chọn thành một mục trong kế hoạch tuần của thương hiệu.',
    reads: [{ label: 'Ý tưởng: chủ đề, thông điệp, người kể, giờ đăng', source: 'facts' }, template],
    makes: 'Một mục kế hoạch video TikTok, gộp vào kế hoạch tuần, kèm thẻ để chủ thương hiệu duyệt. Bài thuộc một tuần đội tự soạn thì cả tuần chung một thẻ.',
    checks: [knowledgeReady, structure('Đủ chủ đề, thông điệp, người kể, giờ đăng, kênh.'),
      { rule: 'hard_rule', label: 'Bám ý tưởng', what: 'Mục kế hoạch phải đúng từng chữ với ý tưởng được chọn.', built: true }],
    branches: [
      { when: 'Ý tưởng được đưa vào làm', then: 'Xếp vào hàng đợi', by: 'system', outcome: 'next', moves: [['new', 'queued']] },
      { when: 'Qua mọi kiểm tra', then: 'Lưu kế hoạch, gửi thẻ "Duyệt kế hoạch" cho chủ thương hiệu', by: 'system', outcome: 'next', moves: [['queued', 'committed']] },
      failed('Dừng ở "Chờ kiểm tra"'), retry,
    ],
    people: 'Nhân viên cho chạy lại khi trượt kiểm tra.', gaps: [],
  },
  {
    step: 'plan_approval', type: 'gate',
    purpose: 'Chủ thương hiệu quyết định bài này có được làm tiếp không. Chưa duyệt thì không viết, không tốn credit.',
    reads: [{ label: 'Thẻ "Duyệt kế hoạch" gồm lịch đăng, số credit dự kiến và số dư; hoặc thẻ cả tuần, bỏ được từng bài', source: 'owner' }],
    makes: 'Mục kế hoạch được duyệt; cả tuần được duyệt khi không còn mục nào chờ.',
    checks: [],
    branches: [
      { when: 'Chủ thương hiệu bấm duyệt', then: 'Bắt đầu viết kịch bản', by: 'owner', outcome: 'next', moves: [], event: 'plan_approved' },
    ],
    people: 'Chủ thương hiệu duyệt trong thẻ chat.',
    gaps: ['Chủ thương hiệu không duyệt thì bài nằm chờ, chưa có hạn tự dừng (thẻ hết hạn sau thời gian của thẻ).', 'Nút "Soạn lại" kèm lời dặn mới có ở thẻ cả tuần, chưa có ở thẻ của từng bài.'],
  },
  {
    step: 'script_write', type: 'job',
    purpose: 'Chọn kiểu bài hợp với ngành, mục tiêu và chất liệu rồi viết kịch bản từ dữ kiện trong hồ sơ. Chỉ hỏi chủ thương hiệu khi kiểu bài đã chọn cần điều thật chưa có.',
    reads: [
      { label: 'Kế hoạch đã duyệt', source: 'previous' },
      { label: 'Tên món, giá, địa chỉ từ hồ sơ', source: 'facts' },
      { label: 'Câu chuyện thật chủ thương hiệu đã xác nhận', source: 'owner' },
      { label: 'Chiến lược đã xác nhận: khách mục tiêu, định vị, đã thử gì (chỉ khi dùng mô hình)', source: 'owner' },
      template, { label: 'Câu hỏi xin câu chuyện', source: 'knowledge', knowledgeKey: 'story_video.question' }, rules, principles, lessons,
    ],
    makes: 'Kịch bản có kiểu bài, số đoạn và độ dài do người viết chọn. Không có mô hình hay app ngoài thì theo khung ba nhịp.',
    checks: [
      knowledgeReady,
      { rule: 'story', label: 'Điều thật', what: 'Bài kể chuyện, và bài theo khung, phải có câu chuyện chủ thương hiệu đã xác nhận; chưa có thì hỏi, không tự bịa. Kiểu khác chỉ hỏi khi người viết cần.', built: true },
      structure('Từ 2 đến 10 đoạn, mỗi đoạn có tên, độ dài và lời.'),
      { rule: 'hard_rule', label: 'Luật cứng', what: 'Đúng thông điệp, người kể và câu chuyện đã xác nhận. Bài theo khung khớp từng chữ. Bài do mô hình hay app ngoài viết: 10–90 giây, mở đầu không quá 5 giây, lời nói vừa thời lượng, giữ ít nhất một chi tiết của câu chuyện nếu có, không nêu giá khác giá thương hiệu hay số điện thoại.', built: true },
      { rule: 'fact_match', label: 'So khớp dữ kiện', what: 'Tên món, giá, địa chỉ khớp hồ sơ; câu chuyện không chứa giá hay số điện thoại. Bài do mô hình viết: không có con số nào ngoài hồ sơ, kế hoạch và câu chuyện.', built: true },
      banned, judge, revision,
    ],
    branches: [
      { when: 'Chủ thương hiệu duyệt kế hoạch', then: 'Xếp vào hàng đợi', by: 'system', outcome: 'next', moves: [['new', 'queued']] },
      { when: 'Kiểu bài cần điều thật mà chưa có', then: 'Gửi thẻ hỏi đúng điều đó, chờ chủ thương hiệu', by: 'owner', outcome: 'wait', moves: [['queued', 'waiting_user']], deadline: 'story' },
      { when: 'Chủ thương hiệu kể câu chuyện (đã kiểm giá, liên hệ, cụm từ cấm)', then: 'Viết tiếp đúng bước này', by: 'owner', outcome: 'next', moves: [['waiting_user', 'queued']], event: 'story_answered' },
      { when: 'Chủ thương hiệu dừng bài, hoặc hết hạn chờ', then: 'Dừng bài, không trừ credit', by: 'owner', outcome: 'stop', moves: [['waiting_user', 'cancelled_no_charge']], event: 'story_declined', deadline: 'story' },
      { when: 'Đang sửa bài mà thiếu câu chuyện và chủ thương hiệu không kể', then: 'Bỏ lần sửa, giữ bản cũ', by: 'owner', outcome: 'stop', moves: [['waiting_user', 'committed']], deadline: 'story' },
      { when: 'Qua mọi kiểm tra', then: 'Viết caption và brief quay/dựng song song', by: 'system', outcome: 'next', moves: [['queued', 'committed']] },
      failed(), revisionFailed, { ...retry, then: 'Viết lại kịch bản; caption và brief cũ bị bỏ để viết lại theo kịch bản mới' },
    ],
    people: 'Chủ thương hiệu kể câu chuyện; nhân viên cho chạy lại khi trượt.', gaps: [],
  },
  {
    step: 'caption_write', type: 'job',
    purpose: 'Viết caption và hashtag từ kịch bản vừa duyệt qua kiểm tra.',
    reads: [{ label: 'Kịch bản và đúng phiên bản kiến thức kịch bản đã dùng', source: 'previous' }, template, rules, principles, lessons],
    makes: 'Caption có thông điệp và lời mời hợp kiểu bài, tối đa 5 hashtag do người viết chọn.',
    checks: [knowledgeReady, structure('Caption và hashtag trong giới hạn.'),
      { rule: 'fact_match', label: 'So khớp dữ kiện', what: 'Theo khung: giữ đúng thông điệp, món, giá, địa chỉ như kịch bản. Do mô hình hay app ngoài viết: không bắt buộc nhắc tên món, sản phẩm hay dịch vụ; không giá khác giá thương hiệu, không số điện thoại hay con số ngoài hồ sơ, câu chuyện và kịch bản.', built: true }, banned, revision, tone],
    branches: [
      { when: 'Kịch bản qua kiểm tra', then: 'Xếp vào hàng đợi', by: 'system', outcome: 'next', moves: [['new', 'queued']] },
      { when: 'Qua mọi kiểm tra', then: 'Sang gom bộ khi brief cũng xong', by: 'system', outcome: 'next', moves: [['queued', 'committed']] },
      failed(), revisionFailed, retry,
    ],
    people: 'Nhân viên cho chạy lại khi trượt.', gaps: [],
  },
  {
    step: 'edit_spec_write', type: 'job',
    purpose: 'Viết brief quay và dựng: mỗi đoạn mấy cảnh, từng cảnh quay gì, bao lâu, chữ gì trên màn hình.',
    reads: [{ label: 'Kịch bản và đúng phiên bản kiến thức kịch bản đã dùng', source: 'previous' }, template, rules, principles, lessons],
    makes: 'Danh sách cảnh quay phủ đủ các đoạn và khớp thời lượng từng đoạn của kịch bản.',
    checks: [knowledgeReady, structure('Đủ cảnh quay.'),
      { rule: 'hard_rule', label: 'Luật cứng', what: 'Đoạn nào cũng có cảnh, đúng thứ tự; các cảnh của một đoạn cộng lại bằng độ dài đoạn đó.', built: true },
      { rule: 'fact_match', label: 'So khớp dữ kiện', what: 'Mô tả cảnh không chứa giá hay liên hệ. Chữ trên màn hình theo khung, hoặc do người viết chọn nhưng không giá khác, không số điện thoại, không con số ngoài hồ sơ, câu chuyện và kịch bản.', built: true }, banned, revision],
    branches: [
      { when: 'Kịch bản qua kiểm tra', then: 'Xếp vào hàng đợi', by: 'system', outcome: 'next', moves: [['new', 'queued']] },
      { when: 'Qua mọi kiểm tra', then: 'Sang gom bộ khi caption cũng xong', by: 'system', outcome: 'next', moves: [['queued', 'committed']] },
      failed(), revisionFailed, retry,
    ],
    people: 'Nhân viên cho chạy lại khi trượt.', gaps: [],
  },
  {
    step: 'bundle', type: 'job',
    purpose: 'Gom kịch bản, caption và brief thành một bộ, kiểm tra lại với dữ kiện mới nhất rồi trừ credit đúng một lần.',
    reads: [{ label: 'Ba đầu ra đã qua kiểm tra', source: 'previous' }, { label: 'Dữ kiện thương hiệu hiện tại', source: 'facts' }, { label: 'Số dư credit', source: 'facts' }],
    makes: 'Bộ nội dung trong mục Nội dung, một dòng trừ credit, thẻ "Duyệt bộ nội dung" cho chủ thương hiệu.',
    checks: [{ rule: 'fact_match', label: 'Kiểm tra lại dữ kiện', what: 'Chạy lại kiểm tra kịch bản với giá, địa chỉ hiện tại nhưng giữ phiên bản kiến thức cũ.', built: true },
      { rule: 'credit', label: 'Đủ credit', what: 'Số dư phải đủ số credit dự kiến của bài.', built: true }],
    branches: [
      { when: 'Dữ kiện thương hiệu đổi trong lúc làm', then: 'Dừng ở "Chờ kiểm tra", chưa trừ credit', by: 'staff', outcome: 'review', moves: [['committed', 'needs_review'], ['queued', 'needs_review']] },
      { when: 'Thiếu credit', then: 'Gửi thẻ nạp credit, chờ chủ thương hiệu', by: 'owner', outcome: 'wait', moves: [['committed', 'waiting_credit'], ['queued', 'waiting_credit']], deadline: 'story' },
      { when: 'Chủ thương hiệu nạp thêm credit', then: 'Gom bộ lại', by: 'owner', outcome: 'next', moves: [['waiting_credit', 'queued']] },
      { when: 'Hết hạn chờ nạp', then: 'Dừng bài, không trừ credit', by: 'system', outcome: 'stop', moves: [['waiting_credit', 'cancelled_no_charge']], deadline: 'story' },
      { when: 'Đang sửa bài mà hết hạn chờ nạp', then: 'Bỏ lần sửa, giữ bản cũ', by: 'system', outcome: 'stop', moves: [['waiting_credit', 'committed']], deadline: 'story' },
      { when: 'Đủ credit và kiểm tra lại đạt', then: 'Trừ credit, giao bộ nội dung (lần sửa miễn phí thì không trừ)', by: 'system', outcome: 'next', moves: [['queued', 'committed']], event: 'credit_charged' },
    ],
    people: 'Chủ thương hiệu nạp credit; nhân viên xem khi kiểm tra lại không đạt.', gaps: [],
  },
  {
    step: 'bundle_approval', type: 'gate',
    purpose: 'Chủ thương hiệu xem bộ nội dung đã trừ credit và duyệt để đi quay, đăng.',
    reads: [{ label: 'Thẻ "Duyệt bộ nội dung" và mục Nội dung', source: 'owner' }],
    makes: 'Bộ nội dung được duyệt.',
    checks: [],
    branches: [{ when: 'Chủ thương hiệu bấm duyệt', then: 'Bộ nội dung sang "Đã duyệt"', by: 'owner', outcome: 'next', moves: [], event: 'bundle_approved' },
      { when: 'Chủ thương hiệu yêu cầu sửa', then: 'Viết lại kịch bản, caption và brief theo yêu cầu, rồi gửi bản mới để duyệt', by: 'owner', outcome: 'retry', moves: [['committed', 'queued']], event: 'revision_requested' },
      { when: 'Chủ thương hiệu đổi ngày đăng', then: 'Chuyển bài sang ngày mới, nội dung giữ nguyên', by: 'owner', outcome: 'next', moves: [], event: 'post_moved' },
      { when: 'Chủ thương hiệu huỷ bài đã giao', then: 'Dừng bài và bỏ lần sửa đang làm nếu có; credit đã trừ không hoàn', by: 'owner', outcome: 'stop', moves: [['queued', 'committed'], ['needs_review', 'committed'], ['waiting_user', 'committed'], ['waiting_credit', 'committed']], event: 'post_cancelled' }],
    people: 'Chủ thương hiệu duyệt hoặc yêu cầu sửa trong thẻ chat.',
    gaps: ['Bài đã duyệt thì chưa yêu cầu sửa được nữa.'],
  },
];

/** Every step the system runs can be held by a pause. */
export const pipelineBlueprint: BlueprintStep[] = designed.map((step) => (step.type === 'job' ? { ...step, branches: [...step.branches, ...(step.step === 'plan_draft' ? [] : [cancelled]), paused] } : step));

/** Every check rule the generator can return, plus the planned ones. Used by tests to keep the two in step. */
export const blueprintRules = [...new Set(pipelineBlueprint.flatMap((step) => step.checks.map((check) => check.rule)))];

export const blueprintKnowledgeSchema = z.object({
  key: z.string().nullable(), kind: z.string().nullable(),
  items: z.array(z.object({ id: z.uuid(), title: z.string(), level: knowledgeLevelSchema, version: z.int(), key: z.string() })),
});

export const brainDesignSchema = z.object({
  since: z.iso.datetime({ offset: true }),
  quality: scriptQualitySchema,
  deadlines: z.object({ storyHours: z.int(), cardHours: z.int() }),
  brandName: z.string().nullable(),
  steps: z.array(z.object({
    step: pipelineStepSchema,
    knowledge: z.array(blueprintKnowledgeSchema),
    runs: z.int(), passed: z.int(),
    /** Seven days of judge scores on passed scripts (plan 8.4, 5c): how many were scored and their mean, 0–100. */
    judge: z.object({ scored: z.int(), average: z.int().nullable() }),
    checks: z.array(z.object({ rule: z.string(), outcome: z.string(), count: z.int() })),
    moves: z.array(z.object({ from: z.union([jobRunStateSchema, z.literal('new')]), to: jobRunStateSchema, count: z.int() })),
    events: z.array(z.object({ event: z.string(), count: z.int() })),
  })),
});
export type BrainDesign = z.infer<typeof brainDesignSchema>;

