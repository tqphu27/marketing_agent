import { z } from 'zod';

export const leadInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  business: z.string().trim().min(1).max(180),
  contact: z.string().trim().min(5).max(254),
  branchCount: z.int().min(1).max(10_000),
  need: z.string().trim().min(1).max(2000),
});
export const leadResponseSchema = leadInputSchema.extend({
  id: z.uuid(), createdAt: z.iso.datetime(), status: z.enum(['new', 'contacted']),
});
export type LeadInput = z.infer<typeof leadInputSchema>;
