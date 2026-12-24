import { z } from 'zod';
import { channelTypeSchema } from './knowledge';

export const leadInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  business: z.string().trim().min(1).max(180),
  contact: z.string().trim().min(5).max(254),
  channelType: channelTypeSchema,
  industry: z.string().trim().min(1, 'Chọn ngành.').max(80),
  need: z.string().trim().min(1).max(2000),
});
export const leadResponseSchema = leadInputSchema.extend({
  // Requests from the old form have a branch count and neither of these two.
  channelType: channelTypeSchema.nullable(), industry: z.string().nullable(), branchCount: z.int().nullable(),
  id: z.uuid(), createdAt: z.iso.datetime(), status: z.enum(['new', 'contacted']),
});
export type LeadInput = z.infer<typeof leadInputSchema>;
