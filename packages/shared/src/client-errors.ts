import { z } from 'zod';

/** What the browser may say about a failure: where it happened, never the message, which can quote what was typed. */
export const clientErrorSchema = z.strictObject({
  name: z.string().max(80),
  stack: z.string().max(8_000),
  path: z.string().max(500),
});
export type ClientError = z.infer<typeof clientErrorSchema>;
