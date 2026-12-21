import { z } from 'zod';
import { httpsUrlSchema } from './campaigns';

export const filePurposeSchema = z.enum(['brand_verification', 'creator_verification', 'brief', 'draft', 'metrics', 'dispute', 'chat']);
export const fileMimeSchema = z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'video/mp4', 'video/quicktime', 'application/pdf']);
export const uploadRequestSchema = z.object({
  purpose: filePurposeSchema,
  mime: fileMimeSchema,
  size: z.int().min(1).max(2_147_483_647),
});
export const uploadResponseSchema = z.object({ id: z.uuid(), url: httpsUrlSchema, expiresAt: z.iso.datetime() });
export const fileResponseSchema = uploadRequestSchema.extend({ id: z.uuid(), status: z.enum(['pending', 'ready']) });
export const fileUrlResponseSchema = uploadResponseSchema;
export type UploadRequest = z.infer<typeof uploadRequestSchema>;
