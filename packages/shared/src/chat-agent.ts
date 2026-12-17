import { z } from 'zod';

/**
 * Tools the chat may call (plan 10.4, step 6a). Read tools return short JSON; the one write tool only creates a card the
 * owner taps. Brand and user always come from the session, never from a tool's input.
 */
export const chatToolNames = [
  'xem_thuong_hieu', 'xem_ke_hoach', 'xem_noi_dung', 'xem_chi_phi', 'xem_viec_can_lam', 'de_xuat_nap_credit',
] as const;
export type ChatToolName = (typeof chatToolNames)[number];

export const chatToolInputSchemas = {
  xem_thuong_hieu: z.object({}).strict(),
  xem_ke_hoach: z.object({}).strict(),
  xem_noi_dung: z.object({ trang_thai: z.enum(['tat_ca', 'cho_duyet', 'da_dang']).nullable() }).strict(),
  xem_chi_phi: z.object({}).strict(),
  xem_viec_can_lam: z.object({}).strict(),
  de_xuat_nap_credit: z.object({ so_credit: z.int().min(50).max(5000), ly_do: z.string().trim().min(3).max(200) }).strict(),
} satisfies Record<ChatToolName, z.ZodType>;

/** Words the reply must not show the owner (CLAUDE.md: never mention AI, models or internal systems). */
export const chatBannedWords = [
  /\bAI\b/i, /trí tuệ nhân tạo/i, /\bmô hình\b/i, /\bagent\b/i, /\bchatbot\b/i, /\bprompt\b/i,
  /\bclaude\b/i, /\bgpt\b/i, /\bchatgpt\b/i, /\bgemini\b/i, /\bopenai\b/i, /\banthropic\b/i, /\bLLM\b/i,
] as const;

/**
 * The team claiming it did something only the owner can do (approve, top up, post), or a card it did not make in this
 * turn. Each claim names the tool that must have succeeded in the same turn; null means it can never be claimed.
 */
export const chatDoneClaims: readonly { pattern: RegExp; tool: ChatToolName | null }[] = [
  { pattern: /(mình|đội|bên mình)( vừa| đã)* (nạp|duyệt|đăng|trừ)\b/i, tool: null },
  { pattern: /(mình|đội|bên mình)( vừa| đã)* (gửi|tạo|làm) (thẻ|yêu cầu) nạp/i, tool: 'de_xuat_nap_credit' },
];
