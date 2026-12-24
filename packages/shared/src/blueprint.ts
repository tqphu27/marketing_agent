import { z } from 'zod';
import { jobRunStateSchema, type JobRunState } from './job-runs';
import { scriptQualitySchema } from './ai-tasks';
import { knowledgeLevelSchema } from './knowledge';
import { maxAutoRewrites, maxModelCallsPerPost, pipelineStepSchema, type PipelineStep, type PipelineWait } from './pipeline';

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
  what: 'Một lượt gọi mô hình riêng chấm kịch bản theo tiêu chí trong kho (hoặc bộ tiêu chí mặc định). Dưới ngưỡng thì viết lại một lần kèm nhận xét, giữ bản điểm cao hơn rồi vẫn giao bài. Ngưỡng và bật/tắt đặt ở tab Mô hình. Chấm lỗi thì không chặn bài.',
  built: true,
};
const revision: BlueprintCheck = {
  rule: 'revision', label: 'Sửa theo yêu cầu',
  what: 'Lần sửa theo yêu cầu phải do mô hình hoặc app ngoài viết, vì khung không đọc được yêu cầu. Chưa có mô hình thì giữ bản cũ và báo chủ thương hiệu.', built: true,
};
const revisionFailed: BlueprintBranch = {
  when: `Lần sửa vẫn không xong sau ${maxAutoRewrites} lần tự viết lại`, then: 'Bỏ lần sửa, trả lại bản cũ cho chủ thương hiệu kèm lý do, không tính lượt sửa', by: 'system', outcome: 'stop',
  moves: [['queued', 'committed']], event: 'revision_stopped',
};
const tone: BlueprintCheck = { rule: 'tone', label: 'Giọng văn', what: 'Chấm chung trong lượt chấm kịch bản: đúng giọng thương hiệu, nghe như người thật nói. Tính vào điểm chấm. Caption chưa được chấm giọng.', built: true };
const rules: BlueprintRead = { label: 'Luật quảng cáo (cụm từ bị cấm)', source: 'knowledge', knowledgeKind: 'rule' };
const lessons = { label: 'Bài học đã xác nhận, còn hạn, tối đa 3 (chỉ khi dùng mô hình hay app ngoài)', source: 'owner' } as const;
const principles: BlueprintRead = { label: 'Vài nguyên tắc, công thức hợp với việc (gợi ý, khi dùng mô hình hay app ngoài)', source: 'knowledge', knowledgeKind: 'principle' };
const template: BlueprintRead = { label: 'Khung kịch bản video dự phòng', source: 'knowledge', knowledgeKey: 'story_video.script' };
const retries: BlueprintBranch[] = [
  {
    when: 'Chủ thương hiệu bấm "Thử lại" trên thẻ "Bài đang dừng"', then: 'Làm lại bước đã dừng; hồ sơ đã đổi thì viết lại từ kịch bản. Vẫn là bài đó, không trừ credit thêm',
    by: 'owner', outcome: 'retry', moves: [['needs_review', 'queued']],
  },
  { when: 'Nhân viên cho chạy lại thay chủ thương hiệu', then: 'Bước chạy lại từ dữ liệu hiện tại', by: 'staff', outcome: 'retry', moves: [], event: 'staff_retried' },
];
const rewrite: BlueprintBranch = {
  when: 'Trượt một lớp kiểm tra', then: `Tự viết lại tối đa ${maxAutoRewrites} lần, lần sau đọc lý do trượt lần trước (bản theo khung thì không viết lại vì sẽ ra y như cũ)`,
  by: 'system', outcome: 'retry', moves: [], event: 'auto_rewrite',
};
const stopped: BlueprintBranch = {
  when: `Hết lần tự viết lại, lỗi kỹ thuật hết lượt thử, hoặc bài đã dùng hết ${maxModelCallsPerPost} lượt gọi mô hình`,
  then: 'Dừng bài, chưa trừ credit, gửi thẻ "Bài đang dừng" kèm lý do: thử lại, sửa hồ sơ, hoặc bỏ bài', by: 'owner', outcome: 'review', moves: [['queued', 'needs_review']], deadline: 'story',
};
const requeued: BlueprintBranch = {
  when: 'Việc bị mất khỏi hàng đợi', then: 'Tự xếp lại một lần; vẫn mất thì dừng bài và báo chủ thương hiệu', by: 'system', outcome: 'retry', moves: [], event: 'requeued',
};
const failed = [rewrite, stopped, ...retries];
/** Only steps written by a model can run out of allowance. */
const allowance: BlueprintBranch[] = [
  { when: 'Gói hết hạn mức', then: 'Báo chủ thương hiệu rồi chờ, không thử lại vô ích', by: 'owner', outcome: 'wait', moves: [['queued', 'waiting_allowance']], deadline: 'story' },
  { when: 'Gói có thêm hạn mức', then: 'Tự làm tiếp trong một phút', by: 'system', outcome: 'next', moves: [['waiting_allowance', 'queued']] },
  { when: 'Hết hạn chờ thêm hạn mức', then: 'Dừng bài, không trừ credit; đang sửa bài thì giữ bản cũ', by: 'system', outcome: 'stop', moves: [['waiting_allowance', 'cancelled_no_charge'], ['waiting_allowance', 'committed']], deadline: 'story' },
];

/** The owner cancels a post that has not been delivered: whatever step is open stops. */
const cancelled: BlueprintStep['branches'][number] = {
  when: 'Chủ thương hiệu huỷ hoặc bỏ bài khi chưa giao, hoặc bài dừng quá hạn mà chưa chọn', then: 'Dừng bài, không trừ credit', by: 'owner', outcome: 'stop', event: 'post_cancelled',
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
      ...failed,
    ],
    people: 'Chủ thương hiệu chọn khi bài dừng.', gaps: [],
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
      banned, judge, tone, revision,
    ],
    branches: [
      { when: 'Chủ thương hiệu duyệt kế hoạch', then: 'Xếp vào hàng đợi', by: 'system', outcome: 'next', moves: [['new', 'queued']] },
      { when: 'Kiểu bài cần điều thật mà chưa có', then: 'Gửi thẻ hỏi đúng điều đó, chờ chủ thương hiệu', by: 'owner', outcome: 'wait', moves: [['queued', 'waiting_user']], deadline: 'story' },
      { when: 'Chủ thương hiệu kể câu chuyện (đã kiểm giá, liên hệ, cụm từ cấm)', then: 'Viết tiếp đúng bước này', by: 'owner', outcome: 'next', moves: [['waiting_user', 'queued']], event: 'story_answered' },
      { when: 'Chủ thương hiệu dừng bài, hoặc hết hạn chờ', then: 'Dừng bài, không trừ credit', by: 'owner', outcome: 'stop', moves: [['waiting_user', 'cancelled_no_charge']], event: 'story_declined', deadline: 'story' },
      { when: 'Đang sửa bài mà thiếu câu chuyện và chủ thương hiệu không kể', then: 'Bỏ lần sửa, giữ bản cũ', by: 'owner', outcome: 'stop', moves: [['waiting_user', 'committed']], deadline: 'story' },
      { when: 'Qua mọi kiểm tra', then: 'Viết caption và brief quay/dựng song song', by: 'system', outcome: 'next', moves: [['queued', 'committed']] },
      { when: 'Điểm chấm dưới ngưỡng', then: 'Viết lại một lần kèm nhận xét, giữ bản điểm cao hơn, rồi giao bình thường', by: 'system', outcome: 'retry', moves: [], event: 'auto_rewrite' },
      ...failed, revisionFailed, ...allowance,
    ],
    people: 'Chủ thương hiệu kể câu chuyện, và chọn khi bài dừng.', gaps: [],
  },
  {
    step: 'caption_write', type: 'job',
    purpose: 'Viết caption và hashtag từ kịch bản vừa duyệt qua kiểm tra.',
    reads: [{ label: 'Kịch bản và đúng phiên bản kiến thức kịch bản đã dùng', source: 'previous' }, template, rules, principles, lessons],
    makes: 'Caption có thông điệp và lời mời hợp kiểu bài, tối đa 5 hashtag do người viết chọn.',
    checks: [knowledgeReady, structure('Caption và hashtag trong giới hạn.'),
      { rule: 'fact_match', label: 'So khớp dữ kiện', what: 'Theo khung: giữ đúng thông điệp, món, giá, địa chỉ như kịch bản. Do mô hình hay app ngoài viết: không bắt buộc nhắc tên món, sản phẩm hay dịch vụ; không giá khác giá thương hiệu, không số điện thoại hay con số ngoài hồ sơ, câu chuyện và kịch bản.', built: true }, banned, revision],
    branches: [
      { when: 'Kịch bản qua kiểm tra', then: 'Xếp vào hàng đợi', by: 'system', outcome: 'next', moves: [['new', 'queued']] },
      { when: 'Qua mọi kiểm tra', then: 'Sang gom bộ khi brief cũng xong', by: 'system', outcome: 'next', moves: [['queued', 'committed']] },
      ...failed, revisionFailed, ...allowance,
    ],
    people: 'Chủ thương hiệu chọn khi bài dừng.', gaps: [],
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
      ...failed, revisionFailed, ...allowance,
    ],
    people: 'Chủ thương hiệu chọn khi bài dừng.', gaps: [],
  },
  {
    step: 'bundle', type: 'job',
    purpose: 'Gom kịch bản, caption và brief thành một bộ, kiểm tra lại với dữ kiện mới nhất rồi trừ credit đúng một lần.',
    reads: [{ label: 'Ba đầu ra đã qua kiểm tra', source: 'previous' }, { label: 'Dữ kiện thương hiệu hiện tại', source: 'facts' }, { label: 'Số dư credit', source: 'facts' }],
    makes: 'Bộ nội dung trong mục Nội dung, một dòng trừ credit, thẻ "Duyệt bộ nội dung" cho chủ thương hiệu.',
    checks: [{ rule: 'fact_match', label: 'Kiểm tra lại dữ kiện', what: 'Chạy lại kiểm tra kịch bản với giá, địa chỉ hiện tại nhưng giữ phiên bản kiến thức cũ.', built: true },
      { rule: 'credit', label: 'Đủ credit', what: 'Số dư phải đủ số credit dự kiến của bài.', built: true }],
    branches: [
      { when: 'Dữ kiện thương hiệu đổi trong lúc làm', then: `Tự viết lại từ kịch bản theo dữ kiện mới, tối đa ${maxAutoRewrites} lần, chưa trừ credit`, by: 'system', outcome: 'retry', moves: [], event: 'auto_rewrite' },
      { when: 'Viết lại rồi mà vẫn không khớp dữ kiện', then: 'Dừng bài, chưa trừ credit, gửi thẻ "Bài đang dừng"', by: 'owner', outcome: 'review', moves: [['committed', 'needs_review'], ['queued', 'needs_review']], deadline: 'story' },
      { when: 'Thiếu credit', then: 'Gửi thẻ nạp credit, chờ chủ thương hiệu', by: 'owner', outcome: 'wait', moves: [['committed', 'waiting_credit'], ['queued', 'waiting_credit']], deadline: 'story' },
      { when: 'Chủ thương hiệu nạp thêm credit', then: 'Gom bộ lại', by: 'owner', outcome: 'next', moves: [['waiting_credit', 'queued']] },
      { when: 'Hết hạn chờ nạp', then: 'Dừng bài, không trừ credit', by: 'system', outcome: 'stop', moves: [['waiting_credit', 'cancelled_no_charge']], deadline: 'story' },
      { when: 'Đang sửa bài mà hết hạn chờ nạp', then: 'Bỏ lần sửa, giữ bản cũ', by: 'system', outcome: 'stop', moves: [['waiting_credit', 'committed']], deadline: 'story' },
      { when: 'Đủ credit và kiểm tra lại đạt', then: 'Trừ credit, giao bộ nội dung (lần sửa miễn phí thì không trừ)', by: 'system', outcome: 'next', moves: [['queued', 'committed']], event: 'credit_charged' },
    ],
    people: 'Chủ thương hiệu nạp credit; chọn khi bài dừng.', gaps: [],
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
export const pipelineBlueprint: BlueprintStep[] = designed.map((step) => (step.type === 'job' ? { ...step, branches: [...step.branches, cancelled, requeued, paused] } : step));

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

