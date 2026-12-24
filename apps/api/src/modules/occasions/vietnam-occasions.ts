import { createHash } from 'node:crypto';
import { occasionInputSchema, type OccasionInput } from '@campaign/shared';
import type { PrismaClient } from '@prisma/client';

/**
 * The common Vietnamese occasions of one year, loaded by `occasions:seed` and then edited by staff like any other. The
 * team reads them as suggestions; every brand still approves its own plan. Lunar days were looked up on 24/12/2026 and
 * are written out, never computed here. A lunar day nobody could confirm stays off the list.
 */
const fixed = 'Ngày cố định hằng năm';
const calendar = 'Lịch âm Việt Nam (giờ +7, cách tính Hồ Ngọc Đức), đối chiếu';
const fptshop = 'https://fptshop.com.vn/tin-tuc/for-gamers/lich-am-2027-dinh-mui-lich-am-duong-12-thang-ngay-le-va-lich-nghi-218617';
const lunar = `${calendar} ${fptshop}`;
const lunarPress = `${calendar} vtcnews.vn (ar1053523, ar1053141) và xemlicham.com/lich-nghi-le/2027`;

type Row = [key: string, name: string, startsOn: string, endsOn: string, leadDays: number, note: string, source: string];

const year2027: Row[] = [
  ['new-year', 'Tết Dương lịch', '01-01', '01-01', 14, '', fixed],
  ['kitchen-gods', 'Ông Công Ông Táo', '01-30', '01-30', 7, '23 tháng Chạp âm lịch.', lunar],
  ['tet', 'Tết Nguyên đán', '02-06', '02-08', 30, 'Mùng 1 đến mùng 3 Tết Đinh Mùi. Người mua chuẩn bị từ tháng Chạp.', lunarPress],
  ['valentine', 'Valentine', '02-14', '02-14', 10, '', fixed],
  ['first-full-moon', 'Rằm tháng Giêng', '02-20', '02-20', 7, '15 tháng Giêng âm lịch.', lunar],
  ['women-day', 'Quốc tế Phụ nữ 8/3', '03-08', '03-08', 14, '', fixed],
  ['hung-kings', 'Giỗ Tổ Hùng Vương', '04-16', '04-16', 10, '10 tháng 3 âm lịch, ngày nghỉ lễ.', lunarPress],
  ['reunification', 'Nghỉ lễ 30/4 và 1/5', '04-30', '05-01', 21, 'Kỳ nghỉ, nhiều người đi chơi và du lịch.', fixed],
  ['mother-day', 'Ngày của Mẹ', '05-09', '05-09', 14, '', 'Chủ nhật thứ hai của tháng 5'],
  ['children-day', 'Quốc tế Thiếu nhi 1/6', '06-01', '06-01', 14, '', fixed],
  ['double-five', 'Tết Đoan Ngọ', '06-09', '06-09', 7, 'Mùng 5 tháng 5 âm lịch.', lunar],
  ['father-day', 'Ngày của Cha', '06-20', '06-20', 14, '', 'Chủ nhật thứ ba của tháng 6'],
  ['family-day', 'Ngày Gia đình Việt Nam', '06-28', '06-28', 10, '', fixed],
  ['vu-lan', 'Lễ Vu Lan', '08-16', '08-16', 10, 'Rằm tháng 7 âm lịch.', lunar],
  ['national-day', 'Quốc khánh 2/9', '09-02', '09-02', 14, '', fixed],
  ['school-opening', 'Khai giảng năm học mới', '09-05', '09-05', 30, 'Mùa tựu trường.', fixed],
  ['mid-autumn', 'Tết Trung thu', '09-15', '09-15', 30, 'Rằm tháng 8 âm lịch.', lunar],
  ['entrepreneur-day', 'Ngày Doanh nhân Việt Nam', '10-13', '10-13', 10, '', fixed],
  ['vietnam-women-day', 'Phụ nữ Việt Nam 20/10', '10-20', '10-20', 14, '', fixed],
  ['halloween', 'Halloween', '10-31', '10-31', 14, '', fixed],
  ['singles-day', 'Ngày mua sắm 11/11', '11-11', '11-11', 10, '', fixed],
  ['teachers-day', 'Nhà giáo Việt Nam 20/11', '11-20', '11-20', 14, '', fixed],
  ['black-friday', 'Black Friday', '11-26', '11-26', 14, '', 'Thứ Sáu sau lễ Tạ ơn (thứ Năm thứ tư của tháng 11)'],
  ['twelve-twelve', 'Ngày mua sắm 12/12', '12-12', '12-12', 10, '', fixed],
  ['christmas', 'Giáng sinh', '12-24', '12-25', 21, '', fixed],
];

export const vietnamOccasions: readonly { key: string; input: OccasionInput }[] = year2027.map(([key, name, startsOn, endsOn, leadDays, note, source]) => ({
  key: `2027:${key}`,
  input: occasionInputSchema.parse({ name, startsOn: `2027-${startsOn}`, endsOn: `2027-${endsOn}`, leadDays, industries: [], note, source }),
}));

/** The id an occasion of the list always gets, so a later run knows it even after staff renamed or removed it. */
export function occasionSeedId(key: string) {
  const hex = createHash('sha256').update(`occasion:${key}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Adds the occasions that were never loaded. One already there (by id or by name in that year) is left as it is, and one
 * staff removed stays removed: the removal is in the audit log.
 */
export async function seedOccasions(db: PrismaClient, list = vietnamOccasions) {
  return db.$transaction(async (tx) => {
    // Two runs at once would both find an occasion missing.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('occasions:seed'))`;
    let created = 0;
    for (const { key, input } of list) {
      const id = occasionSeedId(key);
      const year = Number(input.startsOn.slice(0, 4));
      if (await tx.occasion.findFirst({ where: { OR: [{ id }, { name: input.name, year }] }, select: { id: true } })) continue;
      if (await tx.auditEvent.findFirst({ where: { entity: 'occasion', entityId: id, to: 'deleted' }, select: { id: true } })) continue;
      await tx.occasion.create({ data: { ...input, id, year, startsOn: new Date(`${input.startsOn}T00:00:00Z`), endsOn: new Date(`${input.endsOn}T00:00:00Z`) } });
      await tx.auditEvent.create({ data: { entity: 'occasion', entityId: id, to: 'created', reason: input.name } });
      created += 1;
    }
    return { created, skipped: list.length - created };
  });
}
