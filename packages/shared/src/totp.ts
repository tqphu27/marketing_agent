import { z } from 'zod';

/** Accounts of the people running the product; they sign in with a second factor. */
export const staffRoles = ['ops', 'finance', 'admin'] as const;
export const isStaffRole = (role: string) => (staffRoles as readonly string[]).includes(role);

/** Six digits from the authenticator app, or a recovery code. Spaces, dashes and letter case do not matter. */
export const totpCodeSchema = z.object({
  code: z.string().trim().max(40).transform((value) => value.replace(/[\s-]/g, '').toUpperCase())
    .pipe(z.string().regex(/^(?:\d{6}|[A-Z2-7]{16})$/, 'Nhập 6 chữ số trong ứng dụng, hoặc một mã khôi phục.')),
});
/** Setting up again (a new phone) needs a code from the app in use; the first time there is none. */
export const totpSetupSchema = z.object({ code: totpCodeSchema.shape.code.optional() });

export const totpStatusSchema = z.object({
  enabled: z.boolean(),
  /** The server demands a second factor from staff, so it cannot be turned off. */
  required: z.boolean(),
  /** False on a server with no encryption key: nothing can be set up. */
  ready: z.boolean(),
  recoveryCodesLeft: z.int().nonnegative(),
});
export const totpSetupResponseSchema = z.object({ secret: z.string(), uri: z.string() });
export const totpRecoveryCodesSchema = z.object({ recoveryCodes: z.array(z.string()) });
