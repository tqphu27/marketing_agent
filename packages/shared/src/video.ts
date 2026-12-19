import { z } from 'zod';

const line = z.string().trim().min(1).max(300);

/** What a post is about. A dish is the only kind the food templates are written for. */
export const itemKinds = ['dish', 'product', 'service', 'topic'] as const;
export const itemKindSchema = z.enum(itemKinds);
export type ItemKind = z.infer<typeof itemKindSchema>;
export const itemKindLabels: Record<ItemKind, string> = { dish: 'Món', product: 'Sản phẩm', service: 'Dịch vụ', topic: 'Chủ đề' };

/** `dish` is the item's name, whatever its kind. With no price or address on file, a post must not state one. */
export const videoFactsSchema = z.object({
  menuItemId: z.uuid(), kind: itemKindSchema.default('dish'), dish: line, note: line.nullable().default(null),
  priceVnd: z.int().positive().nullable(), branchId: z.uuid().nullable(), address: line.nullable(),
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

/**
 * One shot of the brief for filming and editing. The first three fields are the original brief; the rest came later and are
 * optional so a brief saved before them still reads. The code, not the writer, sets `voice` (the script's line for this shot),
 * `textFrom` and `textTo`.
 */
const shotSchema = z.object({
  description: line, onScreen: line, seconds: z.int().positive(),
  /** Angle and framing: how close, from where, held or moving. */
  camera: line.optional(),
  /** What is said aloud over this shot: the script's line, word for word. */
  voice: z.string().trim().min(1).max(1200).optional(),
  /** When the words on screen appear and go, in seconds from the start of the shot. */
  textFrom: z.number().min(0).max(120).optional(), textTo: z.number().positive().max(120).optional(),
  /** How this shot hands over to the next one. */
  transition: line.optional(),
}).strict();
/** Vertical video for TikTok. */
export const videoFormatSchema = z.object({ ratio: z.literal('9:16'), width: z.literal(1080), height: z.literal(1920), seconds: z.int().positive() }).strict();
export const videoEditSpecSchema = z.object({
  shots: z.tuple([shotSchema, shotSchema, shotSchema]),
  format: videoFormatSchema.optional(),
  /** What sound to put under it. */
  music: line.optional(),
  /** Up to three extra shots to cut in if the main ones run short. */
  extras: z.array(line).max(3).optional(),
  /** What must be ready before filming: things, people, places. */
  needs: z.array(line).max(6).optional(),
}).strict();

export type VideoFacts = z.infer<typeof videoFactsSchema>;
export type VideoPlan = z.infer<typeof videoPlanSchema>;
export type VideoScript = z.infer<typeof videoScriptSchema>;
export type VideoCaption = z.infer<typeof videoCaptionSchema>;
export type VideoEditSpec = z.infer<typeof videoEditSpecSchema>;
