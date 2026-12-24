import { z } from 'zod';
import { jobRunKindSchema, jobRunStateSchema, knowledgeRefSchema } from './job-runs';
import { brandFieldSchema } from './brand-fields';
import { itemKindSchema } from './video';
import { askedSectionSchema, strategyOverviewSchema } from './strategy';

/**
 * Layered knowledge (report 7 and 8.5): System → Industry → Sub-industry → Brand. Each piece is versioned; staff edit a
 * draft and publish it, and every job records the versions it read.
 */
export const knowledgeLevelSchema = z.enum(['system', 'industry', 'sub_industry', 'brand']);
export const knowledgeKindSchema = z.enum(['rule', 'question_set', 'script_template', 'rubric', 'exemplar', 'principle', 'concept_pattern', 'prompt', 'voice']);
export const knowledgeStatusSchema = z.enum(['draft', 'published', 'archived']);
export const knowledgeMergeSchema = z.enum(['override', 'additive', 'locked']);
export const channelTypeSchema = z.enum(['personal', 'business']);
export type KnowledgeLevel = z.infer<typeof knowledgeLevelSchema>;
export type KnowledgeKind = z.infer<typeof knowledgeKindSchema>;
export type KnowledgeStatus = z.infer<typeof knowledgeStatusSchema>;
export type KnowledgeMerge = z.infer<typeof knowledgeMergeSchema>;
export type ChannelType = z.infer<typeof channelTypeSchema>;

export const knowledgeLevels = knowledgeLevelSchema.options;
export const knowledgeLevelLabels: Record<KnowledgeLevel, string> = {
  system: 'Hệ thống', industry: 'Ngành', sub_industry: 'Nhóm nhỏ', brand: 'Thương hiệu',
};
export const knowledgeKindLabels: Record<KnowledgeKind, string> = {
  rule: 'Luật', question_set: 'Bộ câu hỏi', script_template: 'Khung kịch bản', rubric: 'Tiêu chí chấm',
  exemplar: 'Bài mẫu', principle: 'Nguyên tắc', concept_pattern: 'Công thức concept', prompt: 'Lời dặn', voice: 'Giọng thương hiệu',
};
export const knowledgeStatusLabels: Record<KnowledgeStatus, string> = { draft: 'Bản nháp', published: 'Đang dùng', archived: 'Đã lưu trữ' };
export const knowledgeMergeLabels: Record<KnowledgeMerge, string> = {
  override: 'Tầng dưới được thay', additive: 'Cộng dồn với các tầng', locked: 'Khoá, tầng dưới không thay được',
};
export const channelTypeLabels: Record<ChannelType, string> = { personal: 'Kênh cá nhân', business: 'Doanh nghiệp, cửa hàng' };

/** Keys the video pipeline reads. A key may exist at several levels; the most specific published one wins unless a wider one is locked. */
export const knowledgeSlots = {
  storyScript: 'story_video.script', storyQuestion: 'story_video.question',
  /** For products, services and topics, and for a dish whose price or address the main template needs and is not on file. */
  openScript: 'story_video.script-open', openQuestion: 'story_video.question-open', scriptQc: 'cos.06.script-qc', brandVoice: 'brand.voice',
} as const;
/** The instructions a model task reads (plan 9.2): kind `prompt`, key `prompt.<task>`. */
export const promptKeyOf = (task: string) => `prompt.${task}`;

const text = (max: number) => z.string().trim().min(1).max(max);
const id = z.string().trim().regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/, 'Chỉ dùng chữ thường không dấu, số, dấu chấm, gạch ngang.').max(80);

/** Words a template may use; the generator fills them from the brand's typed facts and the owner's confirmed story. */
export const templatePlaceholders = {
  dish: 'Tên món, sản phẩm, dịch vụ hoặc chủ đề', dish_lower: 'Tên đó viết thường', price: 'Giá', address: 'Địa chỉ chi nhánh',
  persona: 'Người kể', story: 'Câu chuyện chủ thương hiệu đã xác nhận', key_message: 'Thông điệp chính',
  greeting: 'Lời chào của thương hiệu', pronoun: 'Thương hiệu tự xưng (viết hoa chữ đầu)',
} as const;
/** What `{greeting}` and `{pronoun}` become for a shop with no voice yet: the team's own way of speaking. */
export const defaultVoice = { greeting: 'Chào bạn!', selfPronoun: 'mình' } as const;
export type TemplatePlaceholder = keyof typeof templatePlaceholders;
const placeholderPattern = /\{([a-z_]+)\}/g;
export const placeholdersIn = (value: string) => [...value.matchAll(placeholderPattern)].map((match) => match[1]);
/** A part in [[…]] is said only when the facts it names are on file: "[[Ghé {address} nhé.]]" goes when there is no address. */
const optionalPattern = /\[\[([\s\S]*?)\]\]/g;
/** The placeholders a line cannot do without: those outside its optional parts. */
export const requiredPlaceholdersIn = (value: string) => placeholdersIn(value.replace(optionalPattern, ''));
export function renderTemplate(template: string, values: Record<TemplatePlaceholder, string>) {
  const kept = template.replace(optionalPattern, (_whole, part: string) => (placeholdersIn(part).some((name) => values[name as TemplatePlaceholder] === '') ? '' : part));
  return kept.replace(placeholderPattern, (whole, name: string) => (name in values ? values[name as TemplatePlaceholder] : whole));
}

const beat = <T extends string>(section: T) => z.object({ section: z.literal(section), seconds: z.int().min(1).max(120), line: text(600) }).strict();
const shot = z.object({ description: text(300), onScreen: z.enum(['dish', 'persona', 'address']) }).strict();

/** The template the story video writer fills today. */
export const storyTemplatePayloadSchema = z.object({
  format: z.literal('story_video'),
  beats: z.tuple([beat('hook'), beat('story'), beat('visit')]),
  duration: z.object({ min: z.int().min(5).max(180), max: z.int().min(5).max(180) }).strict(),
  caption: text(1500),
  hashtags: z.array(z.string().regex(/^#[\p{L}\p{N}_]+$/u, 'Hashtag bắt đầu bằng # và không có dấu cách.')).max(5),
  shots: z.tuple([shot, shot, shot]),
}).strict().superRefine((value, ctx) => {
  const total = value.beats.reduce((sum, item) => sum + item.seconds, 0);
  if (value.duration.min > value.duration.max) ctx.addIssue({ code: 'custom', path: ['duration'], message: 'Thời lượng tối thiểu phải nhỏ hơn tối đa.' });
  if (total < value.duration.min || total > value.duration.max) {
    ctx.addIssue({ code: 'custom', path: ['beats'], message: `Tổng thời lượng các cảnh là ${total} giây, nằm ngoài ${value.duration.min}–${value.duration.max} giây.` });
  }
  if (value.beats[0].seconds > 3) ctx.addIssue({ code: 'custom', path: ['beats', 0, 'seconds'], message: 'Hook phải nêu điều hấp dẫn trong 3 giây đầu.' });
  if (!value.beats[1].line.includes('{story}')) ctx.addIssue({ code: 'custom', path: ['beats', 1, 'line'], message: 'Cảnh câu chuyện phải chứa {story}.' });
  const lines: [string, (string | number)[]][] = [
    ...value.beats.map((item, index): [string, (string | number)[]] => [item.line, ['beats', index, 'line']]),
    [value.caption, ['caption']],
  ];
  for (const [line, path] of lines) {
    const unknown = placeholdersIn(line).filter((name) => !(name in templatePlaceholders));
    if (unknown.length) ctx.addIssue({ code: 'custom', path, message: `Không có ô {${unknown[0]}}.` });
  }
});
export type ScriptTemplatePayload = z.infer<typeof storyTemplatePayloadSchema>;

/** Stand in until staff publish their own `story_video.script-open` and `story_video.question-open`. They suit any trade and claim nothing. */
export const defaultOpenTemplate: ScriptTemplatePayload = {
  format: 'story_video',
  beats: [
    { section: 'hook', seconds: 3, line: 'Đây là chuyện thật phía sau {dish_lower}.' },
    { section: 'story', seconds: 20, line: 'Mình là {persona}. {story}' },
    { section: 'visit', seconds: 7, line: '[[Giá {price}. ]][[Ghé {address} nhé. ]]Bạn muốn hỏi thêm thì để lại bình luận nhé.' },
  ],
  duration: { min: 25, max: 35 },
  caption: '{key_message}\n\n{dish}[[, giá {price}]].[[ Địa chỉ: {address}.]] Bạn muốn hỏi thêm thì để lại bình luận nhé.',
  hashtags: [],
  shots: [
    { description: 'Cận cảnh điều đang được nhắc tới, hoặc đôi tay người đang làm.', onScreen: 'dish' },
    { description: 'Người kể nói trước máy, xen cảnh công việc thường ngày.', onScreen: 'persona' },
    { description: 'Người kể nhìn vào máy, mời người xem hỏi thêm.', onScreen: 'dish' },
  ],
};
export const defaultOpenQuestion: QuestionSetPayload = {
  questions: [{
    id: 'story', text: 'Kể một chuyện thật liên quan tới bài này: chuyện gì đã xảy ra, với ai, và vì sao bạn nhớ?',
    hint: 'Không cần ghi giá hay địa chỉ. Bấm Bỏ qua sẽ dừng bài này và không trừ credit.',
  }],
};

/** A script formula from the craft documents: its parts in order and the rule that holds it together. Every script writer reads the ones for its channel as formats to choose from; personal-channel chat reads its own. */
export const personalFormulaKeys = ['cos.04.case-study', 'cos.04.tier-list', 'cos.04.opinion'] as const;

export const formulaTemplatePayloadSchema = z.object({
  format: z.literal('formula'),
  name: text(80),
  structure: z.array(text(80)).min(2).max(12),
  principle: text(500),
  questionSetKey: id.optional(),
}).strict();
export type FormulaTemplatePayload = z.infer<typeof formulaTemplatePayloadSchema>;
export const scriptTemplatePayloadSchema = z.discriminatedUnion('format', [storyTemplatePayloadSchema, formulaTemplatePayloadSchema]);

export const questionSetPayloadSchema = z.object({
  questions: z.array(z.object({
    id, text: text(300), hint: text(300).optional(),
    /** The profile field this question fills, and whether the profile needs it (plan 14.4). */
    field: brandFieldSchema.optional(), required: z.boolean().optional(),
    /** Or the strategy section it fills once the profile is complete. */
    section: askedSectionSchema.optional(),
  }).strict()).min(1).max(20),
}).strict();
export type QuestionSetPayload = z.infer<typeof questionSetPayloadSchema>;

export const rulePayloadSchema = z.object({
  text: text(1000),
  bannedPhrases: z.array(z.string().trim().min(2).max(60)).max(100).default([]),
}).strict();
export type RulePayload = z.infer<typeof rulePayloadSchema>;

/**
 * A shop's voice (plan 7.1, 4a), with the fields of the brand-voice table in Content OS module 07. The template fills
 * `{greeting}` and `{pronoun}` from it; a model writer reads all of it.
 */
export const voicePayloadSchema = z.object({
  selfPronoun: text(20),
  audiencePronoun: text(20),
  greeting: text(120),
  intro: text(300).optional(),
  language: text(300).optional(),
  emotion: text(300).optional(),
  feedback: text(300).optional(),
  closing: text(300).optional(),
  length: text(300).optional(),
  catchphrases: text(300).optional(),
  avoidWords: text(300).optional(),
}).strict();
export type VoicePayload = z.infer<typeof voicePayloadSchema>;
export const voiceFieldLabels: Record<keyof VoicePayload, string> = {
  selfPronoun: 'Tự xưng', audiencePronoun: 'Gọi người xem là', greeting: 'Lời chào', intro: 'Cách giới thiệu', language: 'Ngôn ngữ',
  emotion: 'Cảm xúc', feedback: 'Khi góp ý hay nhắc nhở', closing: 'Cách kết', length: 'Độ dài câu',
  catchphrases: 'Câu quen dùng', avoidWords: 'Từ không dùng',
};

export const knowledgePayloadSchemas = {
  rule: rulePayloadSchema,
  question_set: questionSetPayloadSchema,
  script_template: scriptTemplatePayloadSchema,
  rubric: z.object({
    criteria: z.array(z.object({ id, text: text(300), checkedBy: z.enum(['code', 'reviewer', 'judge']) }).strict()).min(1).max(40),
  }).strict(),
  exemplar: z.object({ text: text(4000), note: text(500).optional() }).strict(),
  principle: z.object({ text: text(1000), note: text(500).optional(), group: z.enum(['mindset', 'strategy', 'script', 'feedback']).optional() }).strict(),
  concept_pattern: z.object({ name: text(160), description: text(1000), example: text(1000).optional() }).strict(),
  prompt: z.object({ text: text(8000), note: text(500).optional() }).strict(),
  voice: voicePayloadSchema,
} satisfies Record<KnowledgeKind, z.ZodType>;

/** A fresh draft of each kind starts from this, so staff see the expected shape. */
export const knowledgePayloadExamples: Record<KnowledgeKind, unknown> = {
  rule: { text: 'Không dùng từ so sánh tuyệt đối khi không có bằng chứng.', bannedPhrases: ['ngon nhất', 'rẻ nhất'] },
  question_set: { questions: [{ id: 'story', text: 'Kể một chuyện thật đã xảy ra tại quán.', hint: 'Không cần ghi giá hay địa chỉ.' }] },
  script_template: {
    format: 'story_video',
    beats: [
      { section: 'hook', seconds: 3, line: 'Bạn có biết vì sao {dish_lower} ở đây luôn nóng?' },
      { section: 'story', seconds: 20, line: 'Mình là {persona}. {story}' },
      { section: 'visit', seconds: 7, line: 'Ghé {address} thử {dish} giá {price} nhé.' },
    ],
    duration: { min: 25, max: 35 },
    caption: '{key_message}\n\nGhé {address} thử {dish} giá {price} nhé.',
    hashtags: ['#BepViet'],
    shots: [
      { description: 'Cận cảnh món vừa ra bếp.', onScreen: 'dish' },
      { description: 'Người kể chuyện tại quán.', onScreen: 'persona' },
      { description: 'Đặt món lên bàn, giữ chữ địa chỉ.', onScreen: 'address' },
    ],
  },
  rubric: { criteria: [{ id: 'hook-3s', text: 'Hook nêu điều hấp dẫn trong 3 giây đầu.', checkedBy: 'code' }] },
  exemplar: { text: 'Nội dung bài mẫu.', note: 'Vì sao bài này tốt.' },
  principle: { text: 'Một ý chính cho mỗi video.' },
  concept_pattern: { name: 'Tên công thức', description: 'Mô tả cách dựng concept.' },
  prompt: { text: 'Bạn viết kịch bản video ngắn cho một quán ăn ở Việt Nam.', note: 'Đổi gì so với bản trước.' },
  voice: {
    selfPronoun: 'cô', audiencePronoun: 'mấy đứa', greeting: 'Chào mấy đứa!', intro: 'Cô Lan, bán bún chả ở phố cổ hơn hai mươi năm.',
    language: 'Giọng Hà Nội, câu ngắn, không dùng tiếng lóng.', emotion: 'Ấm áp, hay kể chuyện cũ.', closing: 'Rủ ghé quán ăn thử, không ép.',
  },
};

/** Question sets the profile takes its wording from; each question names its `field`. */
export const profileQuestionPrefix = 'cos.02.';

/** Where each piece is read today. Kinds not listed are kept for later steps and read by no job yet. */
export function knowledgeUsedBy(kind: KnowledgeKind, key: string): string[] {
  if (kind === 'script_template' && personalFormulaKeys.some((formula) => formula === key)) return ['Gợi ý kiểu bài khi viết kịch bản', 'Trò chuyện với kênh cá nhân'];
  if (kind === 'script_template' && key === knowledgeSlots.storyScript) return ['Khung dự phòng khi bài không do mô hình hay app ngoài viết'];
  if (kind === 'question_set' && key === knowledgeSlots.storyQuestion) return ['Câu hỏi xin câu chuyện'];
  if (kind === 'script_template' && key === knowledgeSlots.openScript) return ['Khung dự phòng cho sản phẩm, dịch vụ, chủ đề, hoặc món thiếu giá, địa chỉ'];
  if (kind === 'script_template') return ['Gợi ý kiểu bài khi viết kịch bản'];
  if (kind === 'principle') return ['Gợi ý khi viết, chọn ý và soạn chiến lược: mỗi việc lấy vài mục hợp nhất'];
  if (kind === 'concept_pattern' || kind === 'exemplar') return ['Gợi ý khi viết kịch bản'];
  if (kind === 'question_set' && key === knowledgeSlots.openQuestion) return ['Câu hỏi xin câu chuyện cho sản phẩm, dịch vụ, chủ đề'];
  if (kind === 'question_set' && key.startsWith(profileQuestionPrefix)) return ['Hồ sơ thương hiệu'];
  if (kind === 'rule') return ['Lời dặn của mọi việc viết, chọn ý và chiến lược', 'Kiểm tra kịch bản, caption, brief', 'Kiểm tra câu chuyện chủ thương hiệu gửi'];
  if (kind === 'prompt' && key === promptKeyOf('script_write')) return ['Viết kịch bản (khi dùng mô hình)'];
  if (kind === 'prompt' && key === promptKeyOf('caption_write')) return ['Viết caption (khi dùng mô hình)'];
  if (kind === 'prompt' && key === promptKeyOf('edit_spec_write')) return ['Brief quay/dựng (khi dùng mô hình)'];
  if ((kind === 'prompt' && key === promptKeyOf('script_judge')) || (kind === 'rubric' && key === knowledgeSlots.scriptQc)) return ['Chấm kịch bản'];
  if (kind === 'prompt' && key === promptKeyOf('idea_suggest')) return ['Tự chọn bài mới (khi dùng mô hình)'];
  if (kind === 'prompt' && key === promptKeyOf('strategy_draft')) return ['Soạn chiến lược'];
  if (kind === 'prompt' && key === promptKeyOf('strategy_refresh')) return ['Xem lại chiến lược'];
  if (kind === 'prompt' && key === promptKeyOf('lesson_extract')) return ['Rút bài học'];
  if (kind === 'prompt' && key === promptKeyOf('research')) return ['Tìm hiểu thị trường'];
  if (kind === 'voice' && key === knowledgeSlots.brandVoice) return ['Kịch bản (lời chào, cách xưng)', 'Caption (khi dùng mô hình)', 'Chấm kịch bản'];
  return [];
}

const iso = z.iso.datetime({ offset: true });
const nullableCode = z.string().trim().regex(/^[a-z0-9_-]{1,40}$/, 'Mã chỉ gồm chữ thường không dấu, số, gạch dưới.').nullable();

export const knowledgeSourceSchema = z.object({
  doc: text(120), page: z.int().positive().optional(),
  /** The document's own module or chapter, so staff review and publish it one module at a time. */
  section: z.string().trim().regex(/^[0-9a-z_-]{1,20}$/, 'Mã module chỉ gồm chữ thường, số, gạch.').optional(),
}).strict();
export type KnowledgeSource = z.infer<typeof knowledgeSourceSchema>;

export const knowledgeSectionPublishSchema = z.object({
  doc: text(120), section: z.string().trim().regex(/^[0-9a-z_-]{1,20}$/), note: text(300),
  /** Approve even items whose trial is worse than what is in use; the note is the reason. */
  force: z.boolean().default(false),
}).strict();
export type KnowledgeSectionPublish = z.infer<typeof knowledgeSectionPublishSchema>;

const scopeFields = {
  level: knowledgeLevelSchema, scopeCode: nullableCode.default(null), brandId: z.uuid().nullable().default(null),
};
const editable = {
  title: text(160), payload: z.unknown(), mergePolicy: knowledgeMergeSchema.default('override'),
  channelTypes: z.array(channelTypeSchema).max(2).default([]),
  /** Lines of work from Settings (`knowledgeStreams`); empty means every line reads it. */
  streams: z.array(z.string().trim().regex(/^[a-z0-9][a-z0-9_-]*$/).max(80)).max(10).default([]),
  changeNote: text(500).nullable().default(null),
};

export const knowledgeInputSchema = z.object({
  ...scopeFields, kind: knowledgeKindSchema, key: id, ...editable, source: knowledgeSourceSchema.nullable().default(null),
}).strict().superRefine((value, ctx) => {
  const needsCode = value.level === 'industry' || value.level === 'sub_industry';
  if (needsCode !== (value.scopeCode !== null)) ctx.addIssue({ code: 'custom', path: ['scopeCode'], message: needsCode ? 'Nhập mã ngành hoặc nhóm nhỏ.' : 'Tầng này không có mã ngành.' });
  if ((value.level === 'brand') !== (value.brandId !== null)) ctx.addIssue({ code: 'custom', path: ['brandId'], message: value.level === 'brand' ? 'Chọn thương hiệu.' : 'Chỉ tầng Thương hiệu mới gắn với một thương hiệu.' });
});
export type KnowledgeInput = z.infer<typeof knowledgeInputSchema>;
export const knowledgeUpdateSchema = z.object(editable).strict();
export type KnowledgeUpdate = z.infer<typeof knowledgeUpdateSchema>;
export const knowledgeImportSchema = z.object({ items: z.array(knowledgeInputSchema).min(1).max(100) }).strict();
/** The import command takes a whole document; the API keeps its batch of 100. */
export const knowledgeDocumentSchema = z.object({ items: z.array(knowledgeInputSchema).min(1).max(5000) }).strict();

export const knowledgeItemSchema = z.object({
  id: z.uuid(), scope: z.string(), level: knowledgeLevelSchema, scopeCode: z.string().nullable(), brandId: z.uuid().nullable(),
  brandName: z.string().nullable(), kind: knowledgeKindSchema, key: z.string(), version: z.int(), title: z.string(),
  payload: z.unknown(), mergePolicy: knowledgeMergeSchema, channelTypes: z.array(channelTypeSchema), streams: z.array(z.string()), status: knowledgeStatusSchema,
  source: knowledgeSourceSchema.nullable(), changeNote: z.string().nullable(), createdAt: iso, updatedAt: iso,
  publishedAt: iso.nullable(), createdByName: z.string().nullable(), publishedByName: z.string().nullable(),
});
export type KnowledgeItem = z.infer<typeof knowledgeItemSchema>;

const versionRef = z.object({ id: z.uuid(), version: z.int(), at: iso });
export const knowledgeEntrySchema = z.object({
  scope: z.string(), level: knowledgeLevelSchema, scopeCode: z.string().nullable(), brandName: z.string().nullable(),
  kind: knowledgeKindSchema, key: z.string(), title: z.string(), mergePolicy: knowledgeMergeSchema,
  published: versionRef.nullable(), draft: versionRef.nullable(), usedBy: z.array(z.string()), runs: z.int(),
  source: knowledgeSourceSchema.nullable(), channelTypes: z.array(channelTypeSchema), streams: z.array(z.string()),
});
export type KnowledgeEntry = z.infer<typeof knowledgeEntrySchema>;
const knowledgeCatalogItem = z.object({ id: z.string(), label: z.string() });
export const knowledgeListSchema = z.object({
  data: z.array(knowledgeEntrySchema),
  counts: z.object({ all: z.int(), system: z.int(), industry: z.int(), sub_industry: z.int(), brand: z.int(), drafts: z.int() }),
  /** The Settings catalogs the page labels items with. */
  catalog: z.object({
    streams: z.array(knowledgeCatalogItem),
    sources: z.array(knowledgeCatalogItem.extend({ sections: z.array(knowledgeCatalogItem) })),
  }),
});
export type KnowledgeCatalog = z.infer<typeof knowledgeListSchema>['catalog'];

export const knowledgeIssueSchema = z.object({ path: z.string(), message: z.string() });
export type KnowledgeIssue = z.infer<typeof knowledgeIssueSchema>;
export const knowledgeDetailSchema = z.object({
  item: knowledgeItemSchema,
  versions: z.array(z.object({
    id: z.uuid(), version: z.int(), status: knowledgeStatusSchema, changeNote: z.string().nullable(), createdAt: iso,
    publishedAt: iso.nullable(), createdByName: z.string().nullable(),
  })),
  usedBy: z.array(z.string()), runs: z.int(), issues: z.array(knowledgeIssueSchema),
  trial: z.lazy(() => evalRunSchema).nullable(), release: z.lazy(() => knowledgeReleaseSchema).nullable(),
});
export type KnowledgeDetail = z.infer<typeof knowledgeDetailSchema>;

export const knowledgeResolvedSchema = z.object({
  brand: z.object({ id: z.uuid(), name: z.string(), industry: z.string(), subIndustry: z.string().nullable(), channelType: z.string() }),
  items: z.array(knowledgeRefSchema.extend({ kind: knowledgeKindSchema, mergePolicy: knowledgeMergeSchema, effective: z.boolean(), note: z.string().nullable() })),
  missing: z.array(z.string()),
});
export type KnowledgeResolved = z.infer<typeof knowledgeResolvedSchema>;

/** The whole loop on one screen, with live numbers: knowledge → facts → jobs → checks → approval and credit → content → metrics → lessons. */
export const brainOverviewSchema = z.object({
  since: iso,
  knowledge: z.object({ published: z.record(knowledgeLevelSchema, z.int()), drafts: z.int(), readByJobs: z.int() }),
  facts: z.object({ brands: z.int(), menuItems: z.int(), branches: z.int(), materials: z.int() }),
  jobs: z.array(z.object({ kind: jobRunKindSchema, total: z.int(), states: z.partialRecord(jobRunStateSchema, z.int()) })),
  checks: z.object({ attempts: z.int(), passed: z.int(), needsInput: z.int(), failed: z.array(z.object({ rule: z.string(), count: z.int() })) }),
  approval: z.object({ plansWaiting: z.int(), cardsPending: z.int(), waitingCredit: z.int(), charged: z.int(), chargedCredits: z.int() }),
  output: z.object({ review: z.int(), approved: z.int(), posted: z.int() }),
  strategy: strategyOverviewSchema,
  metrics: z.object({ snapshots: z.int(), posts: z.int() }),
  lessons: z.object({ active: z.int() }),
});
export type BrainOverview = z.infer<typeof brainOverviewSchema>;

/**
 * Brakes (plan GĐ3). A sample post is made up, tied to no brand: the facts, idea and story a real brand would give, and
 * what the checks should say about it. A trial runs the writer and the real checks on every sample twice, once on the
 * knowledge in use and once with the draft in place of its published version; a sample passes when the checks say what
 * it expects (a post with a banned phrase passes when the check stops it).
 */
const code = z.string().trim().regex(/^[a-z0-9][a-z0-9_-]*$/).max(80);
export const evalOutcomeSchema = z.enum(['passed', 'needs_input', 'failed']);
export type EvalOutcome = z.infer<typeof evalOutcomeSchema>;
export const evalOutcomeLabels: Record<EvalOutcome, string> = { passed: 'Ra đủ bộ', needs_input: 'Hỏi thêm chủ thương hiệu', failed: 'Bị chặn' };
export const evalExpectedSchema = z.object({
  outcome: evalOutcomeSchema, step: jobRunKindSchema.nullable().default(null), rule: z.string().trim().max(40).nullable().default(null),
}).strict();
export type EvalExpected = z.infer<typeof evalExpectedSchema>;
export const evalCaseInputSchema = z.object({
  name: text(120), channelType: channelTypeSchema, industry: code, subIndustry: code.nullable().default(null),
  facts: z.object({
    kind: itemKindSchema.default('dish'), dish: text(120), note: text(300).nullable().default(null),
    priceVnd: z.int().positive().max(100_000_000).nullable(), address: text(300).nullable(),
  }).strict(),
  idea: z.object({ topic: text(200), keyMessage: text(300), personaName: text(120) }).strict(),
  story: text(2000).nullable(),
  expected: evalExpectedSchema,
}).strict();
export type EvalCaseInput = z.infer<typeof evalCaseInputSchema>;
export const evalCaseSchema = evalCaseInputSchema.extend({ id: z.uuid(), source: z.enum(['manual', 'attempt']), createdAt: iso });
export type EvalCase = z.infer<typeof evalCaseSchema>;
export const evalCaseListSchema = z.object({ data: z.array(evalCaseSchema) });
export const evalFromAttemptSchema = z.object({ name: text(120).optional() }).strict();

export const evalResultSchema = z.object({
  caseId: z.uuid(), name: z.string(), outcome: evalOutcomeSchema, step: jobRunKindSchema.nullable(), rule: z.string().nullable(),
  detail: z.string().nullable(), matched: z.boolean(),
  /** What each step that ran wrote, by step. */
  outputs: z.record(z.string(), z.unknown()),
});
export type EvalResult = z.infer<typeof evalResultSchema>;
export const evalRunSchema = z.object({
  id: z.uuid(), itemId: z.uuid().nullable(), itemVersion: z.int().nullable(), at: iso, byName: z.string().nullable(),
  total: z.int(), passed: z.int(), baselinePassed: z.int(), results: z.array(evalResultSchema), baseline: z.array(evalResultSchema),
  /** Who the draft reaches if published: brands on its tiers, and open posts that keep the version they started with. */
  impact: z.object({ brands: z.int(), openRuns: z.int() }),
  /** The trial is after the draft's last edit. */
  fresh: z.boolean(),
});
export type EvalRun = z.infer<typeof evalRunSchema>;

/** Publishing needs a fresh trial that is not worse than what is in use, or a reason. */
export const knowledgePublishSchema = z.object({ reason: text(300).optional() }).strict();
export type KnowledgePublish = z.infer<typeof knowledgePublishSchema>;
export const knowledgeRollbackSchema = z.object({ reason: text(300) }).strict();

/** Failure rate of the steps that read a version, 7 days after it went live against 7 days before. */
export const knowledgeReleaseSchema = z.object({
  after: z.object({ runs: z.int(), failed: z.int() }), before: z.object({ runs: z.int(), failed: z.int() }),
  previous: z.object({ id: z.uuid(), version: z.int() }).nullable(),
});
export type KnowledgeRelease = z.infer<typeof knowledgeReleaseSchema>;

/**
 * A shop's lesson as staff see it (plan 7.2, 4b). Writers read only confirmed lessons still in date, at most three.
 * `promoted`: folded into an industry principle draft with lessons of other shops.
 */
export const lessonStatusSchema = z.enum(['proposed', 'confirmed']);
export const lessonStatusLabels = { proposed: 'Đề xuất', confirmed: 'Đã xác nhận' } as const;
export const brandLessonSchema = z.object({
  id: z.uuid(), text: z.string(), basedOnPosts: z.int().nonnegative(), sourceContentIds: z.array(z.uuid()).default([]), expiresAt: iso, expired: z.boolean(),
  status: lessonStatusSchema, confirmedAt: iso.nullable(), confirmedByName: z.string().nullable(), promoted: z.boolean(), isDemo: z.boolean(),
});
export type BrandLesson = z.infer<typeof brandLessonSchema>;
export const brandLessonsSchema = z.object({ data: z.array(brandLessonSchema), limit: z.int(), posts: z.array(z.object({ id: z.uuid(), topic: z.string() })).default([]) });
export const lessonInputSchema = z.object({
  text: z.string().trim().min(10, 'Bài học cần ít nhất 10 ký tự.').max(300),
  basedOnPosts: z.int().min(1).max(1000),
  sourceContentIds: z.array(z.uuid()).min(1).max(1000).optional(),
  days: z.int().min(7).max(180).default(60),
}).strict();
export type LessonInput = z.infer<typeof lessonInputSchema>;

/** Lessons alike in at least three shops of one industry: a candidate industry principle (plan 7.2). */
export const lessonPromotionSchema = z.object({
  industry: z.string(),
  lessons: z.array(z.object({ id: z.uuid(), brandId: z.uuid(), brandName: z.string(), text: z.string() })),
  brands: z.int(),
});
export type LessonPromotion = z.infer<typeof lessonPromotionSchema>;
export const lessonPromotionsSchema = z.object({ data: z.array(lessonPromotionSchema), minBrands: z.int() });
export const lessonPromoteInputSchema = z.object({
  lessonIds: z.array(z.uuid()).min(3).max(50),
  title: text(160),
  text: text(1000),
}).strict();
export type LessonPromoteInput = z.infer<typeof lessonPromoteInputSchema>;
/** Shops that must share a lesson before it is offered as an industry principle. */
export const lessonPromotionMinBrands = 3;

/**
 * How alike two shops' scripts for the same dish are (plan 7.3, 4c): the share of the shorter script's three-word runs
 * that the other script also has, as a whole percent. Words are lower-cased runs of letters and digits.
 */
export const samenessLimit = 30;
const words = (text: string) => text.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export function trigramOverlap(a: string, b: string) {
  const runs = (text: string) => {
    const list = words(text);
    return new Set(list.slice(2).map((_, index) => list.slice(index, index + 3).join(' ')));
  };
  const left = runs(a);
  const right = runs(b);
  const shorter = left.size <= right.size ? left : right;
  const longer = shorter === left ? right : left;
  if (!shorter.size) return 0;
  let shared = 0;
  for (const run of shorter) if (longer.has(run)) shared += 1;
  return Math.round((shared / shorter.size) * 100);
}

export const samenessPairSchema = z.object({ a: z.string(), b: z.string(), dish: z.string(), overlap: z.int().min(0).max(100) });
export type SamenessPair = z.infer<typeof samenessPairSchema>;

/**
 * Sample posts of the same dish at different addresses are two shops; for every such pair whose scripts both passed
 * their checks, how alike the scripts are. Highest first.
 */
export function scriptSameness(results: EvalResult[]): SamenessPair[] {
  // A script the checks stopped is still in the outputs; only one that went past its step counts.
  const written = results.filter((row) => row.step !== 'plan_draft' && row.step !== 'script_write').flatMap((row) => {
    const beats = (row.outputs.script_write as { beats?: { line?: unknown }[]; facts?: { dish?: unknown; address?: unknown } } | undefined);
    const lines = beats?.beats?.map((beat) => (typeof beat.line === 'string' ? beat.line : '')).join(' ').trim();
    const dish = beats?.facts?.dish;
    const address = beats?.facts?.address;
    if (!lines || typeof dish !== 'string' || typeof address !== 'string') return [];
    return [{ name: row.name, text: lines, dish: dish.trim().toLowerCase(), dishName: dish.trim(), address: address.trim().toLowerCase() }];
  });
  const pairs: SamenessPair[] = [];
  for (let i = 0; i < written.length; i += 1) {
    for (let j = i + 1; j < written.length; j += 1) {
      const [x, y] = [written[i], written[j]];
      if (x.dish !== y.dish || x.address === y.address) continue;
      pairs.push({ a: x.name, b: y.name, dish: x.dishName, overlap: trigramOverlap(x.text, y.text) });
    }
  }
  return pairs.sort((left, right) => right.overlap - left.overlap);
}

/** What the team remembers about a shop (plan 7.4, 4d): a fixed list of topics. */
export const factTopicSchema = z.enum(['hours', 'tone', 'avoid', 'audience', 'promotion', 'branch', 'reaction', 'other']);
export type FactTopic = z.infer<typeof factTopicSchema>;
export const factTopicLabels: Record<FactTopic, string> = {
  hours: 'Giờ mở cửa', tone: 'Giọng văn', avoid: 'Điều cần tránh', audience: 'Khách mục tiêu', promotion: 'Khuyến mãi', branch: 'Chi nhánh', reaction: 'Khách phản ứng', other: 'Khác',
};
/** Hours, things to avoid and the audience have their own place in the profile since 8b, so a new note cannot be about them. */
export const factInputTopicSchema = factTopicSchema.exclude(['hours', 'avoid', 'audience', 'reaction']);
export const factStatusSchema = z.enum(['proposed', 'confirmed', 'rejected']);
export const factStatusLabels = { proposed: 'Đề xuất', confirmed: 'Đã xác nhận', rejected: 'Không đúng' } as const;
/** A writer reads at most this many of a shop's confirmed facts, newest confirmed first. */
export const factLimit = 10;
/** Of those, at most this many say how customers took a post, so they never push the lasting ones out. */
export const reactionLimit = 3;
export const brandFactSchema = z.object({
  id: z.uuid(), topic: factTopicSchema, text: z.string(), status: factStatusSchema,
  /** Confirmed and neither invalidated nor replaced: writers may read it. */
  valid: z.boolean(), read: z.boolean(),
  invalidatedAt: iso.nullable(), replacedByText: z.string().nullable(), replacesText: z.string().nullable(),
  lastConfirmedAt: iso.nullable(), confirmedByName: z.string().nullable(), createdByName: z.string().nullable(), createdAt: iso, isDemo: z.boolean(),
});
export type BrandFact = z.infer<typeof brandFactSchema>;
export const brandFactsSchema = z.object({ data: z.array(brandFactSchema), limit: z.int() });
export const factInputSchema = z.object({
  topic: factInputTopicSchema,
  text: z.string().trim().min(5, 'Ghi nhớ cần ít nhất 5 ký tự.').max(300),
  /** A confirmed fact of the same topic that this one replaces once confirmed. */
  replacesId: z.uuid().nullable().default(null),
}).strict();
export type FactInput = z.infer<typeof factInputSchema>;
