import { z } from 'zod';

const day = z.iso.date('Chọn ngày.');
const optional = (max: number) => z.string().trim().max(max, `Tối đa ${max} ký tự.`);

/**
 * An occasion or a season staff enter once a year (design 8). Days are solar days of that year: a lunar one is looked up
 * by the person entering it, never computed in code.
 */
const fields = z.object({
  name: z.string().trim().min(2, 'Ghi tên dịp.').max(80, 'Tối đa 80 ký tự.'),
  startsOn: day, endsOn: day,
  /** How many days before it starts posts about it make sense. */
  leadDays: z.int('Nhập số ngày.').min(0, 'Từ 0 đến 90 ngày.').max(90, 'Từ 0 đến 90 ngày.'),
  /** Industry codes from the settings; empty means every industry. */
  industries: z.array(z.string().trim().min(1).max(80)).max(30).transform((codes) => [...new Set(codes)]),
  /** A hint on how to tell it, read by the model. */
  note: optional(300),
  /** Where the days come from, for whoever checks them; never put in a prompt. */
  source: optional(300),
}).strict();
export const occasionInputSchema = fields.refine((value) => value.endsOn >= value.startsOn, { path: ['endsOn'], message: 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' });
export type OccasionInput = z.infer<typeof occasionInputSchema>;

export const occasionSchema = z.object({ ...fields.shape, id: z.uuid(), year: z.int() });
export type Occasion = z.infer<typeof occasionSchema>;
export const occasionsSchema = z.object({ data: z.array(occasionSchema) });
