import { z } from 'zod';
import { campaignStatusSchema } from './domain';

export const showcaseSchema = z.object({
  campaign: z.object({
    name: z.string(),
    status: campaignStatusSchema,
    slots: z.number().int().nonnegative(),
    assigned: z.number().int().nonnegative(),
    deadline: z.iso.datetime().nullable(),
  }),
  reviews: z.array(z.object({
    id: z.uuid(),
    name: z.string(),
    creator: z.string(),
    thumbnail: z.string().nullable(),
  })).max(3),
}).nullable();

export type Showcase = NonNullable<z.infer<typeof showcaseSchema>>;

export const showcaseCampaignId = '7c8b6a15-11c7-4f54-9003-000000000000';
export const showcaseDraftIds = [
  '7c8b6a15-11c7-4f54-9010-000000000000',
  '7c8b6a15-11c7-4f54-9010-000000000001',
  '7c8b6a15-11c7-4f54-9010-000000000002',
];
