import type { CatalogName, CatalogUsage, Meta } from '@campaign/shared';
import type { Prisma } from '@prisma/client';

type Name = Exclude<CatalogName, 'adLabels'> | 'knowledgeSections';
type Counted = { code: string | null; count: number };

/** Where each code is stored. Ad labels are not here: posts keep the text itself, not a code. */
export async function catalogUsage(db: Prisma.TransactionClient): Promise<CatalogUsage> {
  const found: Partial<Record<Name, Map<string, string[]>>> = {};
  const add = (name: Name, what: string, rows: Counted[]) => {
    const codes = found[name] ??= new Map<string, string[]>();
    for (const { code, count } of rows) if (code && count) codes.set(code, [...codes.get(code) ?? [], `${count} ${what}`]);
  };
  const counted = (values: (string | null)[]): Counted[] => {
    const totals = new Map<string, number>();
    for (const value of values) if (value) totals.set(value, (totals.get(value) ?? 0) + 1);
    return [...totals].map(([code, count]) => ({ code, count }));
  };
  const knowledge = { status: { not: 'archived' as const } };

  add('industries', 'thương hiệu', counted((await db.brand.findMany({ select: { industry: true } })).map((row) => row.industry)));
  add('industries', 'mục kiến thức', counted((await db.knowledgeItem.findMany({ where: { ...knowledge, level: 'industry' }, select: { scopeCode: true } })).map((row) => row.scopeCode)));
  add('industries', 'dịp', counted((await db.occasion.findMany({ select: { industries: true } })).flatMap((row) => row.industries)));
  add('industries', 'bài mẫu', counted((await db.evalCase.findMany({ where: { archivedAt: null }, select: { industry: true } })).map((row) => row.industry)));

  add('areas', 'chi nhánh', counted((await db.branch.findMany({ select: { areaCode: true } })).map((row) => row.areaCode)));
  add('areas', 'người làm nội dung', counted((await db.creatorProfile.findMany({ select: { areaCode: true } })).map((row) => row.areaCode)));
  add('areas', 'chiến dịch', counted((await db.campaign.findMany({ select: { areaCode: true } })).map((row) => row.areaCode)));

  const packages = await db.workPackage.findMany({ select: { channel: true, contentType: true } });
  add('channels', 'tài khoản mạng xã hội', counted((await db.socialAccount.findMany({ select: { channel: true } })).map((row) => row.channel)));
  add('channels', 'gói việc', counted(packages.map((row) => row.channel)));
  add('contentTypes', 'gói việc', counted(packages.map((row) => row.contentType)));
  add('templates', 'chiến dịch', counted((await db.campaign.findMany({ select: { template: true } })).map((row) => row.template)));

  const items = await db.knowledgeItem.findMany({ where: knowledge, select: { streams: true, source: true } });
  add('knowledgeStreams', 'mục kiến thức', counted(items.flatMap((row) => row.streams)));
  const sources = items.map((row) => row.source as { doc?: string; section?: string } | null);
  add('knowledgeSources', 'mục kiến thức', counted(sources.map((source) => source?.doc ?? null)));
  add('knowledgeSections', 'mục kiến thức', counted(sources.map((source) => (source?.doc && source.section ? `${source.doc}/${source.section}` : null))));

  return Object.fromEntries(Object.entries(found).map(([name, codes]) =>
    [name, Object.fromEntries([...codes!].map(([code, uses]) => [code, uses.join(', ')]))]));
}

/** The entries of `current` that `next` no longer has and something still uses, as sentences to show. */
export function removedInUse(current: Meta, next: Meta, usage: CatalogUsage): string[] {
  const problems: string[] = [];
  const check = (name: string, before: { code: string; label: string }[], after: string[]) => {
    for (const { code, label } of before) {
      const used = usage[name]?.[code];
      if (used && !after.includes(code)) problems.push(`«${label}» đang dùng ở ${used}`);
    }
  };
  for (const name of ['industries', 'areas', 'channels', 'contentTypes', 'templates', 'knowledgeStreams', 'knowledgeSources'] as const) {
    check(name, current[name].map((row) => ({ code: row.id, label: row.label })), next[name].map((row) => row.id));
  }
  const modules = (meta: Meta) => meta.knowledgeSources.flatMap((source) =>
    source.sections.map((row) => ({ code: `${source.id}/${row.id}`, label: `${source.label} · ${row.label}` })));
  check('knowledgeSections', modules(current), modules(next).map((row) => row.code));
  return problems;
}
