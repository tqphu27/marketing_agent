'use client';

import {
  brandStrategySchema, strategySectionHints, strategySectionLabels, strategySourceLabels, type BrandStrategy, type StrategySection, type StrategyVersion,
} from '@campaign/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { Button, ErrorText, LinkButton, Load, PageHeader } from '@/components/ui';
import { carryText } from '@/features/assistant/chat';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { ResearchSection } from './research';
import { BrandFilterMenu, useBrandScope } from './brand-switch';

/** "Chiến lược": what the team follows when it picks and writes posts. `staff`: staff with a brand of their own, inside the admin area. */
export function StrategyScreen({ brand, staff = false }: { brand?: string; staff?: boolean }) {
  const scope = useBrandScope(brand);
  const current = scope.selected ?? scope.brands[0];
  return <>
    <PageHeader title="Chiến lược" description="Ba tháng tới kênh đi theo hướng nào. Đội chọn bài và viết bài theo những mục bạn đã duyệt."
      action={<BrandFilterMenu brands={scope.brands} value={current?.id ?? null} onChange={scope.setBrand} allowAll={false} />} />
    <Load loading={scope.list.isLoading} error={scope.list.error} retry={() => void scope.list.refetch()}>
      {current ? <Strategy key={current.id} brandId={current.id} home={staff ? '/admin/my-brand' : '/brand'} /> : <p className="text-muted">Bạn chưa có thương hiệu nào.</p>}
    </Load>
  </>;
}

/** The sections in reading order; voice sits between the pillars and the rhythm, and lives in the profile. */
const order: (StrategySection | 'voice')[] = ['goal', 'audience', 'position', 'pillars', 'voice', 'rhythm', 'tried', 'assumptions'];

function Strategy({ brandId, home }: { brandId: string; home: string }) {
  const path = `/brands/${brandId}/strategy`;
  const query = useApi(path, brandStrategySchema);
  const client = useQueryClient();
  const router = useRouter();
  const data = query.data;
  const { refetch } = query;
  // A draft being written arrives by itself.
  useEffect(() => {
    if (!data?.drafting) return;
    const timer = setInterval(() => void refetch(), 5000);
    return () => clearInterval(timer);
  }, [data?.drafting, refetch]);
  const change = useMutation({
    mutationFn: (input: { path: '/draft' | '/confirm'; body?: unknown }) => api(path + input.path, { method: 'POST', body: input.body, schema: brandStrategySchema }),
    onSuccess: (next) => {
      client.setQueryData<BrandStrategy>([path], next);
      for (const key of [`/brands/${brandId}/chat`, `/brands/${brandId}/todos`]) void client.invalidateQueries({ queryKey: [key] });
    },
    // Someone else answered first: show what stands now.
    onError: () => void refetch(),
  });
  const chat = `${home}?brand=${brandId}`;
  const edit = (section: StrategySection) => {
    carryText(brandId, `Mình muốn sửa mục ${strategySectionLabels[section]} trong chiến lược: `);
    router.push(chat);
  };

  return <Load loading={query.isLoading} error={query.error} retry={() => void refetch()}>
    {data && <div className="strategy">
      <Head data={data} chat={chat} profile={`${home}/profile?brand=${brandId}`} pending={change.isPending}
        draft={() => change.mutate({ path: '/draft' })} confirm={(ids) => change.mutate({ path: '/confirm', body: { ids } })} />
      <ErrorText error={change.error} />
      <ol className="strategy-list">{order.map((section) => {
        if (section === 'voice') return <Voice key={section} voice={data.voice} href={`${home}/profile?brand=${brandId}`} />;
        const row = data.sections.find((item) => item.section === section);
        return <Row key={section} section={section} confirmed={row?.confirmed ?? null} proposed={row?.proposed ?? null} edit={data.canEdit && section !== 'assumptions' ? () => edit(section) : undefined}>
          {section === 'tried' && <Learned learning={data.learning} cardHref={data.canEdit ? (cardId) => `${chat}&card=${cardId}` : undefined} />}
        </Row>;
      })}</ol>
      <ResearchSection brandId={brandId} chat={chat} />
    </div>}
  </Load>;
}

/** One line on where the strategy stands, and the one thing to do next. */
function Head({ data, chat, profile, pending, draft, confirm }: {
  data: BrandStrategy; chat: string; profile: string; pending: boolean; draft: () => void; confirm: (ids: string[]) => void;
}) {
  const waiting = data.sections.flatMap((row) => row.proposed?.id ?? []);
  const done = data.sections.some((row) => row.confirmed);
  if (waiting.length) return <div className="strategy-head">
    <p>{waiting.length} mục chờ bạn duyệt. {data.cardId && data.canEdit && <Link className="inline-link" href={`${chat}&card=${data.cardId}`}>Duyệt từng mục trong trò chuyện</Link>}</p>
    {data.canEdit && <Button variant="primary" pending={pending} onClick={() => confirm(waiting)}>Duyệt các mục chờ</Button>}
  </div>;
  if (data.drafting) return <div className="strategy-head"><p role="status">Đội đang soạn chiến lược. Xong đội sẽ báo ở đây và trong trò chuyện.</p></div>;
  if (data.missing > 0) return <div className="strategy-head">
    <p>Hồ sơ còn thiếu {data.missing} câu quan trọng. Đủ rồi đội mới soạn được chiến lược sát với bạn.</p>
    {data.canEdit && <LinkButton variant="primary" href={profile}>Điền tiếp hồ sơ</LinkButton>}
  </div>;
  if (data.canDraft) return <div className="strategy-head">
    <p>{done ? 'Còn mục trống. Đội có thể soạn thêm từ những gì bạn đã kể.' : 'Hồ sơ đã đủ. Đội có thể soạn bản đầu để bạn duyệt.'}</p>
    <Button variant={done ? 'secondary' : 'primary'} pending={pending} onClick={draft}>{done ? 'Soạn mục còn trống' : 'Soạn chiến lược'}</Button>
  </div>;
  return <div className="strategy-head"><p>{done ? 'Đội đang làm theo những mục đã duyệt dưới đây. Muốn đổi mục nào, bạn bấm Sửa.' : 'Chưa có chiến lược. Bạn bấm Sửa ở một mục rồi nói với đội trong trò chuyện.'}</p></div>;
}

function Row({ section, confirmed, proposed, edit, children }: { section: StrategySection; confirmed: StrategyVersion | null; proposed: StrategyVersion | null; edit?: () => void; children?: ReactNode }) {
  const tone = proposed ? 'waiting' : confirmed ? 'ok' : 'empty';
  return <li className="strategy-row">
    <header>
      <h2>{strategySectionLabels[section]}</h2>
      <span className="strategy-state" data-tone={tone}>{proposed ? 'Chờ bạn duyệt' : confirmed ? 'Đang dùng' : 'Chưa có'}</span>
      {edit && <Button variant="ghost" onClick={edit} aria-label={`Sửa ${strategySectionLabels[section]}`}><Pencil className="size-4" aria-hidden />Sửa</Button>}
    </header>
    {!confirmed && !proposed && <p className="text-muted">{strategySectionHints[section]}</p>}
    {proposed && <Version version={proposed} title={confirmed ? 'Đề xuất mới' : undefined} />}
    {confirmed && <Version version={confirmed} title={proposed ? 'Đang dùng' : undefined} old={Boolean(proposed)} />}
    {children}
  </li>;
}

/** What the posts so far have taught the team, each with the posts it rests on. */
function Learned({ learning: { posts, needed, lessons }, cardHref }: { learning: BrandStrategy['learning']; cardHref?: (cardId: string) => string }) {
  return <section className="strategy-learned" aria-label="Bài học">
    <h3>Bài học</h3>
    {lessons.length > 0 && <ul>{lessons.map((lesson) => <li key={lesson.id}>
      <p>{lesson.text}</p>
      <p className="strategy-meta">
        <span className="strategy-state" data-tone={lesson.status === 'confirmed' ? 'ok' : 'waiting'}>{lesson.status === 'confirmed' ? 'Đang dùng' : 'Chờ bạn xác nhận'}</span>
        {lesson.cardId && cardHref && <Link className="inline-link" href={cardHref(lesson.cardId)}>Trả lời trong trò chuyện</Link>}
      </p>
      {lesson.topics.length > 0 && <p className="text-sm text-muted">Từ {lesson.topics.length} bài: {lesson.topics.slice(0, 3).join('; ')}{lesson.topics.length > 3 ? `; và ${lesson.topics.length - 3} bài khác` : ''}</p>}
    </li>)}</ul>}
    {posts < needed ? <p className="text-sm text-muted">Mới có {posts}/{needed} bài có số liệu để so với nhau. Đủ {needed} bài đội mới rút bài học từ số liệu.</p>
      : <p className="text-sm text-muted">Bài học từ số liệu chỉ là gợi ý từ những gì hay đi cùng nhau, chưa phải nguyên nhân.</p>}
  </section>;
}

function Version({ version, title, old = false }: { version: StrategyVersion; title?: string; old?: boolean }) {
  return <div className="strategy-version" data-old={old || undefined}>
    {title && <h3>{title}</h3>}
    {version.pillars ? <Pillars rows={version.pillars} /> : <p className="whitespace-pre-line">{version.body.replace(/^- /gm, '• ')}</p>}
    {version.reason && <p className="text-sm text-muted">Vì sao: {version.reason}</p>}
    <p className="strategy-meta">
      {version.sources.map((source) => <span key={source} className="strategy-source">{strategySourceLabels[source]}</span>)}
      {version.isDemo && <span className="strategy-source">Dữ liệu mẫu</span>}
      <span>{version.byName ? `${version.byName} duyệt ` : ''}{dateTime(version.at)}</span>
    </p>
  </div>;
}

function Pillars({ rows }: { rows: NonNullable<StrategyVersion['pillars']> }) {
  return <ul className="strategy-pillars">{rows.map((row) => <li key={row.name}>
    <span className="strategy-pillar-name"><strong>{row.name}</strong><b>{row.percent}%</b></span>
    <span className="strategy-bar" aria-hidden><i style={{ width: `${row.percent}%` }} /></span>
    <span className="text-sm text-muted">{row.purpose}{row.angles.length ? ` · ${row.angles.join(', ')}` : ''}</span>
  </li>)}</ul>;
}

/** Read from the profile, where it is edited. */
function Voice({ voice, href }: { voice: BrandStrategy['voice']; href: string }) {
  const has = voice.text || voice.avoid;
  return <li className="strategy-row">
    <header>
      <h2>{strategySectionLabels.voice}</h2>
      <span className="strategy-state" data-tone={has ? 'ok' : 'empty'}>{has ? 'Đang dùng' : 'Chưa có'}</span>
      <Link className="inline-link" href={href}>Mở ở Hồ sơ</Link>
    </header>
    {voice.text && <p>{voice.text}</p>}
    {voice.avoid && <p className="whitespace-pre-line">Tránh: {voice.avoid}</p>}
    {!has && <p className="text-muted">Cách xưng hô, cách nói và những điều không đưa lên bài.</p>}
  </li>;
}
