import { z } from 'zod';
import { brandAnswerLimit, brandFields, brandFieldSchema } from './brand-fields';
import { itemKindSchema } from './video';
import { maxWeekPosts } from './week-plan';
import { maxPillars, minPillars, strategyBodyLimit } from './strategy';

/**
 * Tools the chat may call (plan 10.4, steps 6a and 6b). Read tools return short JSON. `tao_bai_moi` and `tu_len_bai` hand the team a post
 * (nothing is charged, and the owner approves its plan on a card); `tao_ho_so_tu_link` opens links the owner sent; the rest only prepare cards the owner taps. Brand and
 * user always come from the session, never from a tool's input; a `ma` is looked up inside the brand.
 */
export const chatToolNames = [
  'xem_thuong_hieu', 'xem_ke_hoach', 'xem_noi_dung', 'xem_chi_phi', 'xem_viec_can_lam', 'de_xuat_nap_credit',
  'gan_chu_de', 'tao_bai_moi', 'tu_len_bai', 'yeu_cau_sua', 'de_xuat_ghi_nho', 'hoi_tiep_ho_so',
  'xem_so_lieu', 'de_xuat_sua_ho_so', 'de_xuat_luu_chuyen', 'tao_ho_so_tu_link',
  'de_xuat_doi_ngay', 'de_xuat_huy_bai',
  'lap_ke_hoach_tuan', 'de_xuat_sua_dia_chi',
  'xem_bai', 'xem_cau_chuyen', 'tim_tin_cu', 'bao_da_dang', 'gui_so_lieu', 'de_xuat_sua_chien_luoc',
  // Only offered while the server may search the web (design section 5, tier A).
  'tra_cuu_web',
] as const;
/** Searches one message may run. */
export const maxChatSearches = 3;
export type ChatToolName = (typeof chatToolNames)[number];

export const adminProposalTools = ['tao_bai_moi', 'yeu_cau_sua', 'de_xuat_ghi_nho', 'de_xuat_sua_ho_so', 'lap_ke_hoach_tuan', 'de_xuat_doi_ngay', 'de_xuat_huy_bai'] as const;
export const adminProposalToolSchema = z.enum(adminProposalTools);
export type AdminProposalTool = z.infer<typeof adminProposalToolSchema>;

/** The owner's own words that name a post; checked against what they wrote, so "bài đó" is asked back, not guessed. */
const canCu = z.string().trim().min(1).max(200);

const ngay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày viết dạng YYYY-MM-DD.').refine((value) => !Number.isNaN(Date.parse(value)), 'Ngày không có thật.');
const figure = z.int().min(0).max(1_000_000_000);

/** Where something the owner said is kept: a part of the profile, or a loose note for what has no part there. */
export const chatLooseTopics = ['tone', 'promotion', 'branch', 'other'] as const;
export const chatNoteTopicSchema = z.enum([...chatLooseTopics, ...brandFields]);

export const chatToolInputSchemas = {
  xem_thuong_hieu: z.object({}).strict(),
  xem_ke_hoach: z.object({ tuan: z.enum(['tuan_nay', 'tuan_sau']).nullable() }).strict(),
  xem_noi_dung: z.object({ trang_thai: z.enum(['tat_ca', 'cho_duyet', 'da_dang']).nullable() }).strict(),
  xem_chi_phi: z.object({}).strict(),
  xem_viec_can_lam: z.object({}).strict(),
  de_xuat_nap_credit: z.object({ so_credit: z.int().min(50).max(5000), ly_do: z.string().trim().min(3).max(200) }).strict(),
  gan_chu_de: z.object({ loai: z.enum(['bai', 'ke_hoach']), ma: z.uuid(), can_cu: canCu }).strict(),
  tao_bai_moi: z.object({
    mon: z.string().trim().min(1).max(120), chu_de: z.string().trim().min(5).max(200), y_chinh: z.string().trim().min(10).max(300),
    ngay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày viết dạng YYYY-MM-DD.').nullable(), chi_nhanh: z.string().trim().max(500).nullable(),
    chuyen: z.string().trim().min(20, 'Câu chuyện cần ít nhất 20 ký tự.').max(1000).nullable(),
  }).strict(),
  tu_len_bai: z.object({
    so_bai: z.int().min(1).max(3), mon: z.string().trim().min(1).max(120).nullable(),
    ngay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày viết dạng YYYY-MM-DD.').nullable(),
  }).strict(),
  yeu_cau_sua: z.object({ ma: z.uuid(), yeu_cau: z.string().trim().min(3).max(1000), can_cu: canCu }).strict(),
  de_xuat_ghi_nho: z.object({ loai: chatNoteTopicSchema, noi_dung: z.string().trim().min(2).max(brandAnswerLimit) }).strict()
    .refine((row) => row.noi_dung.length <= 300 || brandFieldSchema.safeParse(row.loai).success, 'Ghi chú lẻ tối đa 300 ký tự.'),
  hoi_tiep_ho_so: z.object({}).strict(),
  xem_so_lieu: z.object({ khoang: z.enum(['7_ngay', '30_ngay', '90_ngay']).nullable() }).strict(),
  de_xuat_sua_ho_so: z.object({
    viec: z.enum(['them', 'sua', 'ngung']), muc: z.string().trim().min(1).max(120), ten_moi: z.string().trim().min(1).max(120).nullable(),
    loai: itemKindSchema.nullable(), gia: z.int().min(1000, 'Giá tính bằng đồng, tối thiểu 1.000.').max(100_000_000).nullable(), ghi_chu: z.string().trim().min(1).max(300).nullable(),
    bo_gia: z.boolean(),
  }).strict().refine((row) => !(row.bo_gia && row.gia !== null), 'Đã bỏ giá thì để gia là null.'),
  de_xuat_luu_chuyen: z.object({ chuyen: z.string().trim().min(20, 'Câu chuyện cần ít nhất 20 ký tự.').max(2000) }).strict(),
  tao_ho_so_tu_link: z.object({ link: z.array(z.string().trim().min(4).max(500)).min(1).max(5) }).strict(),
  de_xuat_doi_ngay: z.object({
    ma: z.uuid(), ngay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày viết dạng YYYY-MM-DD.'),
    gio: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ viết dạng HH:MM.').nullable(), can_cu: canCu,
  }).strict(),
  de_xuat_huy_bai: z.object({ ma: z.uuid(), can_cu: canCu }).strict(),
  lap_ke_hoach_tuan: z.object({
    tuan: z.enum(['tuan_nay', 'tuan_sau']).nullable(), so_bai: z.int().min(1).max(maxWeekPosts).nullable(), dan_do: z.string().trim().min(3).max(500).nullable(),
  }).strict(),
  de_xuat_sua_dia_chi: z.object({
    viec: z.enum(['them', 'sua', 'ngung']), dia_chi_cu: z.string().trim().min(1).max(500).nullable(), dia_chi_moi: z.string().trim().min(5, 'Địa chỉ cần đủ số nhà và tên đường.').max(500).nullable(),
    ten: z.string().trim().min(1).max(180).nullable(), khu_vuc: z.string().trim().min(1).max(80).nullable(),
  }).strict(),
  xem_bai: z.object({ ma: z.uuid() }).strict(),
  xem_cau_chuyen: z.object({ key: z.string().trim().min(1).max(200) }).strict(),
  tim_tin_cu: z.object({ tu_khoa: z.string().trim().min(2).max(100).nullable(), tu_ngay: ngay.nullable(), den_ngay: ngay.nullable() }).strict()
    .refine((row) => row.tu_khoa || row.tu_ngay || row.den_ngay, 'Cần từ khoá hoặc ngày.'),
  bao_da_dang: z.object({ ma: z.uuid(), can_cu: canCu, link: z.string().trim().min(4).max(500).nullable(), ngay: ngay.nullable() }).strict(),
  gui_so_lieu: z.object({
    ma: z.uuid(), can_cu: canCu, luot_xem: figure, thich: figure.nullable(), binh_luan: figure.nullable(), chia_se: figure.nullable(), luu: figure.nullable(),
  }).strict(),
  de_xuat_sua_chien_luoc: z.object({
    muc: z.enum(['goal', 'audience', 'position', 'pillars', 'rhythm', 'tried']), noi_dung: z.string().trim().min(5).max(strategyBodyLimit).nullable(),
    tru_cot: z.array(z.object({
      ten: z.string().trim().min(2).max(60), ti_le: z.int().min(1).max(100), muc_dich: z.string().trim().min(2).max(160), goc_ke: z.array(z.string().trim().min(2).max(80)).max(4),
    }).strict()).min(minPillars).max(maxPillars).nullable(),
    so_bai_moi_tuan: z.int().min(1).max(maxWeekPosts).nullable(), ly_do: z.string().trim().min(5).max(300), can_cu: canCu,
  }).strict()
    .refine((row) => (row.muc === 'pillars' ? row.tru_cot !== null : row.noi_dung !== null), 'Mục pillars điền tru_cot, mục khác điền noi_dung.')
    .refine((row) => row.muc !== 'pillars' || (row.tru_cot ?? []).reduce((sum, item) => sum + item.ti_le, 0) === 100, 'Tỉ lệ các trụ cột phải cộng đúng 100.'),
  tra_cuu_web: z.object({ cau_hoi: z.string().trim().min(5).max(300) }).strict(),
} satisfies Record<ChatToolName, z.ZodType>;

/** Words the reply must not show the owner (CLAUDE.md: never mention AI, models or internal systems). */
export const chatBannedWords = [
  // Upper case only: "ai" is Vietnamese for "who".
  /(?<![\p{L}\p{M}\p{N}_])AI(?![\p{L}\p{M}\p{N}_])/u, /trí tuệ nhân tạo/i, /\bmô hình\b/i, /\bagent\b/i, /\bchatbot\b/i, /\bprompt\b/i,
  /\bclaude\b/i, /\bgpt\b/i, /\bchatgpt\b/i, /\bgemini\b/i, /\bopenai\b/i, /\banthropic\b/i, /\bLLM\b/i,
] as const;

/**
 * The team claiming it did something only the owner can do (approve, top up, post), or a card it did not make in this
 * turn. Each claim names the tools of which one must have succeeded in the same turn; none means it can never be claimed.
 */
export const chatDoneClaims: readonly { pattern: RegExp; tools: readonly ChatToolName[] }[] = [
  { pattern: /(mình|đội|bên mình)( vừa| đã)* (nạp|duyệt|đăng|trừ)\b/i, tools: [] },
  { pattern: /(mình|đội|bên mình)( vừa| đã)+ (ghi nhận|lưu|cập nhật) (xong )?(bài|link|số liệu|lượt xem|số)/i, tools: [] },
  { pattern: /(mình|đội|bên mình)( vừa| đã)+ (sửa|viết lại) (xong|bài|video|clip|caption|kịch bản)/i, tools: [] },
  { pattern: /(mình|đội|bên mình)( vừa| đã)* (gửi|tạo|làm) (thẻ|yêu cầu) nạp/i, tools: ['de_xuat_nap_credit'] },
  { pattern: /(mình|đội|bên mình)( vừa| đã)+ (giao|xếp|lên|tạo|thêm) (thêm )?(\d+ )?(bài|video|clip)/i, tools: ['tao_bai_moi', 'tu_len_bai'] },
  { pattern: /(mình|đội|bên mình)( vừa| đã)+ (lập|soạn|lên) xong (kế hoạch|lịch)/i, tools: ['xem_ke_hoach'] },
  // A card made this turn by one of the tools that make cards; "gửi thẻ" is left out because a card from an earlier turn can be pointed at.
  { pattern: /(mình|đội|bên mình)( vừa| đã)+ (tạo|đưa|làm) (\d+ |các |những )?thẻ/i, tools: [
    'de_xuat_ghi_nho', 'yeu_cau_sua', 'de_xuat_sua_ho_so', 'de_xuat_luu_chuyen', 'hoi_tiep_ho_so', 'de_xuat_nap_credit', 'de_xuat_doi_ngay', 'de_xuat_huy_bai',
    'de_xuat_sua_dia_chi', 'bao_da_dang', 'gui_so_lieu', 'tao_ho_so_tu_link', 'lap_ke_hoach_tuan', 'de_xuat_sua_chien_luoc',
  ] },
  { pattern: /(mình|đội|bên mình)( vừa| đã)+ (ghi lại|ghi nhớ|ghi chú|lưu)/i, tools: ['de_xuat_ghi_nho', 'yeu_cau_sua', 'de_xuat_sua_ho_so', 'de_xuat_luu_chuyen', 'de_xuat_sua_chien_luoc'] },
  { pattern: /(mình|đội|bên mình)( vừa| đã)+ (ghi|điền) sẵn/i, tools: ['de_xuat_ghi_nho', 'yeu_cau_sua', 'de_xuat_sua_ho_so', 'de_xuat_luu_chuyen', 'lap_ke_hoach_tuan', 'bao_da_dang', 'gui_so_lieu', 'de_xuat_sua_chien_luoc'] },
  { pattern: /(mình|đội|bên mình)( vừa| đã)+ (sửa|đổi|cập nhật|thêm|bỏ|ngừng) (lại )?(giá|tên|món|sản phẩm|dịch vụ|địa chỉ|chi nhánh|chiến lược|trụ cột|mục tiêu)/i, tools: [] },
  { pattern: /(mình|đội|bên mình)( vừa| đã)+ (dời|chuyển|đổi|lùi|huỷ|hủy|bỏ) (xong |lại )?(ngày|lịch|giờ|bài|video|clip)/i, tools: [] },
];

/** Text read again from the provider's cache costs about a tenth, so it counts as a tenth of the day's limit. */
export const chatTokensCounted = (used: { inputTokens: number; outputTokens: number; cacheTokens: number }) =>
  used.inputTokens + used.outputTokens + Math.ceil(used.cacheTokens / 10);

const iso = z.iso.datetime();

/** Limits on the owner's chat (plan 10.5). A brand's row wins over the row for all; neither: the server's defaults. */
export const chatLimitValueSchema = z.object({
  dailyTokenCap: z.int().min(1_000, 'Tối thiểu 1.000 token mỗi ngày.').max(10_000_000),
  maxToolSteps: z.int().min(1).max(20),
}).strict();
export type ChatLimitValue = z.infer<typeof chatLimitValueSchema>;

/** `limit: null` removes the row: the brand then follows the row for all brands, or the defaults. */
export const chatLimitInputSchema = z.object({
  brandId: z.uuid().nullable(),
  limit: chatLimitValueSchema.nullable(),
  reason: z.string().trim().min(5, 'Ghi lý do đổi, tối thiểu 5 ký tự.').max(500),
}).strict();
export type ChatLimitInput = z.infer<typeof chatLimitInputSchema>;

export const aiUsageBrandSchema = z.object({
  brandId: z.uuid(), brandName: z.string(),
  calls: z.int(), failedCalls: z.int(), costMicroUsd: z.int(),
  /** Chat today, in Vietnam's day, against the limit that applies to the brand. */
  chatTokensToday: z.int(), chatTurnsToday: z.int(), dailyTokenCap: z.int(),
  blockedReplies: z.int(),
});
export type AiUsageBrand = z.infer<typeof aiUsageBrandSchema>;

export const aiUsageSchema = z.object({
  days: z.int(),
  total: z.object({ calls: z.int(), failedCalls: z.int(), costMicroUsd: z.int() }),
  /** Calls with no brand, such as trials on sample posts. */
  unbranded: z.object({ calls: z.int(), costMicroUsd: z.int() }),
  brands: z.array(aiUsageBrandSchema),
  defaults: chatLimitValueSchema,
  limits: z.array(chatLimitValueSchema.extend({
    brandId: z.uuid().nullable(), brandName: z.string().nullable(), updatedAt: iso, updatedByName: z.string().nullable(),
  })),
});
export type AiUsage = z.infer<typeof aiUsageSchema>;

/** One brand's model spend by post and by chat turn, and what its chat did and had stopped. */
export const brandAiUsageSchema = z.object({
  brandId: z.uuid(), brandName: z.string(), days: z.int(),
  jobs: z.array(z.object({ jobRunId: z.uuid(), kind: z.string().nullable(), topic: z.string().nullable(), calls: z.int(), costMicroUsd: z.int(), lastAt: iso })),
  chats: z.array(z.object({ messageId: z.uuid(), text: z.string().nullable(), calls: z.int(), costMicroUsd: z.int(), lastAt: iso })),
  tools: z.array(z.object({ at: iso, tool: z.string(), status: z.string(), input: z.unknown(), latencyMs: z.int() })),
  blocked: z.array(z.object({ at: iso, reason: z.string(), text: z.string(), final: z.boolean() })),
});
export type BrandAiUsage = z.infer<typeof brandAiUsageSchema>;


export const chatObservationsSchema = z.object({
  firstTextP95Ms: z.int().nonnegative().nullable(),
  turns: z.array(z.object({
    id: z.uuid(), at: iso, question: z.string(), answer: z.string().nullable(), memorySummary: z.string().nullable(),
    tokens: z.int().nonnegative(), cacheReadShare: z.number().min(0).max(1).nullable(),
    costMicroUsd: z.int().nonnegative(), firstTextMs: z.int().nonnegative().nullable(),
    tools: z.array(z.object({
      id: z.uuid(), tool: z.string(), status: z.string(), input: z.unknown(), result: z.unknown(),
    })),
    blocks: z.array(z.object({ id: z.uuid(), reason: z.string(), text: z.string(), final: z.boolean() })),
  })),
});

export const brandLinksSchema = z.array(z.object({ id: z.uuid(), name: z.string(), linked: z.boolean() }));
