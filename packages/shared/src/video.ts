import { z } from 'zod';

const line = z.string().trim().min(1).max(300);

export const videoFactsSchema = z.object({
  menuItemId: z.uuid(), dish: line, priceVnd: z.int().positive(), branchId: z.uuid(), address: line,
}).strict();

export const videoPlanSchema = z.object({
  ideaId: z.uuid(), topic: line, keyMessage: line, personaName: line, scheduledAt: z.iso.datetime(),
  channel: z.literal('tiktok'), type: z.literal('video'),
}).strict();

const beatSchema = z.object({
  section: z.enum(['hook', 'story', 'visit']), seconds: z.int().positive(), line: z.string().trim().min(1).max(1200),
}).strict();

export const videoScriptSchema = z.object({
  keyMessage: line, personaName: line, materialRefs: z.tuple([z.uuid()]), facts: videoFactsSchema,
  beats: z.tuple([beatSchema, beatSchema, beatSchema]),
}).strict();

export const missingVideoMaterialSchema = z.object({
  insufficient_material: z.object({ missing: z.tuple([z.literal('story')]), reason: line }).strict(),
}).strict();

export const videoCaptionSchema = z.object({
  caption: z.string().min(1).max(2200), hashtags: z.array(z.string().regex(/^#[\p{L}\p{N}_]+$/u)).max(5),
}).strict();

const shotSchema = z.object({ description: line, onScreen: line, seconds: z.int().positive() }).strict();
export const videoEditSpecSchema = z.object({ shots: z.tuple([shotSchema, shotSchema, shotSchema]) }).strict();

export type VideoFacts = z.infer<typeof videoFactsSchema>;
export type VideoPlan = z.infer<typeof videoPlanSchema>;
export type VideoScript = z.infer<typeof videoScriptSchema>;
export type VideoCaption = z.infer<typeof videoCaptionSchema>;
export type VideoEditSpec = z.infer<typeof videoEditSpecSchema>;
