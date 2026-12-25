import { z } from 'zod';
import { channelTypeSchema } from './knowledge';

export const APP_NAME = 'BriefFlock';

export const roleSchema = z.enum(['brand_owner', 'brand_member', 'creator', 'ops', 'finance', 'admin']);
export type Role = z.infer<typeof roleSchema>;

export const userStatusSchema = z.enum(['active', 'warned', 'restricted', 'locked']);

const identifierSchema = z.string().trim().min(1).max(254).transform((value, ctx) => {
  const email = value.toLowerCase();
  if (z.email().safeParse(email).success) return email;

  const phone = value.replace(/[ .()-]/g, '').replace(/^(?:\+84|0084)/, '0');
  if (/^0[35789]\d{8}$/.test(phone)) return phone;

  ctx.addIssue({ code: 'custom', message: 'Nhập email hoặc số điện thoại hợp lệ.' });
  return z.NEVER;
});

export const otpRequestSchema = z.object({ identifier: identifierSchema });
export const otpVerifySchema = otpRequestSchema.extend({
  code: z.string().trim().regex(/^\d{6}$/, 'Mã xác nhận gồm 6 chữ số.'),
});
export const signupSchema = z.object({
  signupToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  name: z.string().trim().min(1).max(120),
  role: z.enum(['brand_owner', 'creator']),
  brandName: z.string().trim().min(1).max(120).optional(),
  channelType: channelTypeSchema.optional(),
  industry: z.string().trim().min(1, 'Chọn ngành.').max(80).optional(),
}).superRefine((value, ctx) => {
  if (value.role !== 'brand_owner') return;
  for (const [path, message] of [['brandName', 'Nhập tên thương hiệu.'], ['channelType', 'Chọn thương hiệu hay kênh cá nhân.'], ['industry', 'Chọn ngành.']] as const) {
    if (value[path] === undefined) ctx.addIssue({ code: 'custom', path: [path], message });
  }
});

export const sessionUserSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  role: roleSchema,
  status: userStatusSchema,
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

export const otpRequestResponseSchema = z.object({
  /** True on a developer's machine, where the code is fixed and nothing is sent. */
  simulated: z.boolean(),
  expiresAt: z.iso.datetime(),
});
export const otpVerifyResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('signed_in'), user: sessionUserSchema }),
  z.object({ status: z.literal('signup_required'), signupToken: z.string() }),
  // Staff only: the email code was right, and the session does nothing until the authenticator step is done.
  z.object({ status: z.enum(['totp_required', 'totp_setup_required']) }),
]);
export const meResponseSchema = z.object({ user: sessionUserSchema });
export const logoutResponseSchema = z.object({ success: z.literal(true) });
export const healthResponseSchema = z.object({ status: z.literal('ok') });
export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown(),
    requestId: z.uuid(),
  }),
});

export * from './domain';
export * from './campaigns';
export * from './profiles';
export * from './files';
export * from './tasks';
export * from './chat';
export * from './payouts';
export * from './leads';
export * from './showcase';
export * from './assistant';
export * from './video';
export * from './job-runs';
export * from './brand-fields';
export * from './strategy';
export * from './research';
export * from './knowledge';
export * from './pipeline';
export * from './blueprint';
export * from './own-brand';
export * from './ai-tasks';
export * from './chat-agent';
export * from './week-plan';
export * from './learning';
export * from './occasions';
export * from './client-errors';
export * from './totp';
export * from './billing';
