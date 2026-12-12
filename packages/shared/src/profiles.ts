import { z } from 'zod';
import { creatorTierSchema, verificationStatusSchema } from './domain';
import { httpsUrlSchema } from './campaigns';

const name = z.string().trim().min(1).max(180);
const area = z.string().trim().min(1).max(80);
const profileVersion = z.int().nonnegative();

export const branchInputSchema = z.object({ name, address: z.string().trim().min(1).max(500), areaCode: area });
export const branchResponseSchema = branchInputSchema.extend({ id: z.uuid() });
export const brandInputSchema = z.object({
  name,
  legalName: name.nullable().optional(),
  taxCode: z.string().trim().min(1).max(40).nullable().optional(),
  industry: area,
  version: profileVersion,
});
export const brandResponseSchema = brandInputSchema.required().extend({ id: z.uuid(), verificationStatus: verificationStatusSchema });

export const socialInputSchema = z.object({
  channel: area, url: httpsUrlSchema, followersDeclared: z.int().min(0).max(2_147_483_647),
});
export const creatorInputSchema = z.object({
  areaCode: area.nullable(),
  interests: z.array(z.string().trim().min(1).max(120)).max(30),
  payoutLastFour: z.string().regex(/^\d{4}$/).nullable().optional(),
  accounts: z.array(socialInputSchema).max(30),
  version: profileVersion,
}).refine((input) => new Set(input.accounts.map((account) => account.channel)).size === input.accounts.length, {
  path: ['accounts'], message: 'Mỗi kênh chỉ thêm một tài khoản.',
});
export const creatorProfileResponseSchema = z.object({
  id: z.uuid(),
  areaCode: area.nullable(),
  interests: z.array(z.string()),
  payoutAccountMasked: z.string().nullable(),
  channels: z.array(socialInputSchema),
  tier: creatorTierSchema,
  verificationStatus: verificationStatusSchema,
  version: profileVersion,
  onTimeRate: z.number(),
  passRate: z.number(),
});
export const verificationTypeSchema = z.enum(['brand', 'creator']);
export const verificationItemSchema = z.object({
  id: z.uuid(),
  name,
  type: verificationTypeSchema,
  verificationStatus: verificationStatusSchema,
  version: profileVersion,
  simulated: z.literal(true),
  fileIds: z.array(z.uuid()).default([]),
});
export const creatorVerificationRequestSchema = z.object({
  version: profileVersion,
  acceptedTerms: z.literal(true),
});
export const brandVerificationRequestSchema = z.object({
  version: profileVersion,
  fileIds: z.array(z.uuid()).min(1).max(10),
});
export const brandMemberSchema = z.object({
  id: z.uuid(),
  name,
  email: z.email().nullable(),
  role: z.enum(['brand_owner', 'brand_member']),
});
export const addBrandMemberSchema = z.object({ email: z.email().toLowerCase() });

export type BrandInput = z.infer<typeof brandInputSchema>;
export type BranchInput = z.infer<typeof branchInputSchema>;
export type CreatorInput = z.infer<typeof creatorInputSchema>;
