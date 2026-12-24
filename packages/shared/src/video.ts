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

/** The kind of video a writer picked for a post. `other` carries its own name. */
export const postFormats = ['story', 'howto', 'comparison', 'qa', 'ranking', 'other'] as const;
export const postFormatSchema = z.enum(postFormats);
export type PostFormat = z.infer<typeof postFormatSchema>;
export const postFormatLabels: Record<PostFormat, string> = {
  story: 'Kể chuyện', howto: 'Hướng dẫn', comparison: 'So sánh', qa: 'Hỏi đáp', ranking: 'Xếp hạng', other: 'Kiểu khác',
};
export const postFormatName = (format: { kind: PostFormat; name?: string }) => format.name ?? postFormatLabels[format.kind];

/**
 * What a script by a model or an outside app must stay within. How many parts and shots there are, how long each runs and
 * what it is called is the writer's to choose; only the template keeps three fixed beats.
 */
export const scriptLimits = {
  minBeats: 2, maxBeats: 10, minSeconds: 10, maxSeconds: 90,
  /** The opening has to give the viewer a reason to stay this soon. */
  openingSeconds: 5, maxShots: 15,
  /** More than this many syllables a second cannot be said aloud. */
  syllablesPerSecond: 7,
} as const;

const beatSchema = z.object({
  /** What this part does, in the writer's words. The template's three are `hook`, `story` and `visit`; see `beatLabel`. */
  section: z.string().trim().min(1).max(60), seconds: z.int().positive(), line: z.string().trim().min(1).max(1200),
}).strict();
const templateBeatLabels: Record<string, string> = { hook: 'Mở đầu', story: 'Câu chuyện', visit: 'Lời kết' };
export const beatLabel = (section: string) => templateBeatLabels[section] ?? section;

/** Scripts written before formats were free have three beats, one material and no `format`; they still read. */
export const videoScriptSchema = z.object({
  keyMessage: line, personaName: line, materialRefs: z.array(z.uuid()).max(1), facts: videoFactsSchema,
  format: z.object({ kind: postFormatSchema, name: z.string().trim().min(1).max(60).optional() }).strict().optional(),
  beats: z.array(beatSchema).min(scriptLimits.minBeats).max(scriptLimits.maxBeats),
}).strict();

export const missingVideoMaterialSchema = z.object({
  /** `question`: what a writer needs to hear from the owner for the format it picked; without one the published question is asked. */
  insufficient_material: z.object({ missing: z.tuple([z.literal('story')]), reason: line, question: line.optional() }).strict(),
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
  /** What is said aloud over this shot: the script's line, word for word; on the first shot of a part that has several. */
  voice: z.string().trim().min(1).max(1200).optional(),
  /** When the words on screen appear and go, in seconds from the start of the shot. */
  textFrom: z.number().min(0).max(120).optional(), textTo: z.number().positive().max(120).optional(),
  /** How this shot hands over to the next one. */
  transition: line.optional(),
  /** The part of the script it films, from 1; a part may take several shots. Without it, shots and parts go one to one. */
  beat: z.int().positive().optional(),
}).strict();
/** Vertical video for TikTok. */
export const videoFormatSchema = z.object({ ratio: z.literal('9:16'), width: z.literal(1080), height: z.literal(1920), seconds: z.int().positive() }).strict();
export const videoEditSpecSchema = z.object({
  shots: z.array(shotSchema).min(1).max(scriptLimits.maxShots),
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
