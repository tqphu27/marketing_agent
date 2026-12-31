'use client';

import { billingOptionsSchema, brandAnswerLimit, cardActionDataSchemas, cardBodySchemas, brandFieldLabels, ideaAngleLabels, researchKindLabels, noteRequiredOnSecondary, percentsAddUp, publishPackSchema, strategySectionLabels, strategySourceLabels, type ActionCard, type CitedResearch } from '@campaign/shared';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Clapperboard, Download, Image as ImageIcon, Layers, Video } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, ErrorText, LinkButton } from '@/components/ui';
import { api } from '@/lib/api';
import { useApi } from '@/lib/use-api';
import { dateTime } from '@/lib/format';
import { Finding, SourceLink } from '@/features/brand/research';
import { DueChip } from './due';
import { CopyButton } from './copy-button';
import { ContentPeek, MediaThumb, MediaViewer } from './media';

const number = new Intl.NumberFormat('vi-VN');


type Found = { id: string; label: string; text: string };
type WeekPost = { postId: string; at: string; topic: string; about: string; angle: keyof typeof ideaAngleLabels | null; pillar?: string | null; occasion?: string | null; hasStory: boolean; credits: number; research?: CitedResearch[] };
const dayOf = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });

/** One post of a drafted week: its day, what it is about, and whether a true story is on file for it. */
function WeekPostText({ post }: { post: WeekPost }) {
  return <span><small>{dayOf.format(new Date(post.at))} · {number.format(post.credits)} credit</small>{post.topic}
    <small>{[post.occasion && `Dịp: ${post.occasion}`, post.pillar && `Trụ cột: ${post.pillar}`, post.about, post.angle && ideaAngleLabels[post.angle], post.hasStory ? 'có chuyện thật' : 'đội sẽ hỏi thêm chuyện'].filter(Boolean).join(' · ')}</small>
    {post.research?.map((row) => <small key={row.id}>Dựa trên điều tìm được: {row.claim} <SourceLink url={row.url} publishedAt={row.publishedAt} /></small>)}</span>;
}

type StrategyRow = NonNullable<ReturnType<typeof cardBodySchemas.strategy_review.safeParse>['data']>['sections'][number];
const strategyRows = (card: ActionCard): StrategyRow[] => cardBodySchemas.strategy_review.safeParse(card.body).data?.sections ?? [];

/** One section of a strategy: what the team proposes, what is in use now, and what it rests on. */
function StrategyText({ row }: { row: StrategyRow }) {
  return <span className="strategy-card-row"><small>{[strategySectionLabels[row.section], ...row.sources.map((source) => strategySourceLabels[source])].join(' · ')}</small>
    <p>{row.pillars ? row.pillars.map((pillar) => `${pillar.name}: ${pillar.purpose}`).join('\n') : row.body.replace(/^- /gm, '• ')}</p>
    {row.before && <p className="strategy-before">Đang dùng: {row.before}</p>}
    {row.reason && <p className="strategy-before">Vì sao: {row.reason}</p>}
  </span>;
}

const researchBody = (card: ActionCard) => cardBodySchemas.research_review.safeParse(card.body).data;
/** Everything on a research card, one row for each tick: what the web says, then what it would fill in the profile. */
const researchRows = (card: ActionCard) => {
  const body = researchBody(card);
  return [
    ...(body?.sections ?? []).flatMap((section) => section.findings.map((row) => ({ id: row.id, group: researchKindLabels[section.kind], folded: section.kind === 'local_area', text: <Finding row={row} /> }))),
    ...(body?.answers ?? []).map((row) => ({ id: row.id, group: 'Điền vào Hồ sơ', folded: false, text: <span><small>Điền vào Hồ sơ · {brandFieldLabels[row.field]}</small>{row.text}</span> })),
  ];
};

/** The rows of a research card under their angle; the area is folded away, it rarely changes a post. */
function ResearchGroups({ card, row }: { card: ActionCard; row: (item: ReturnType<typeof researchRows>[number]) => ReactNode }) {
  const rows = researchRows(card);
  return [...new Set(rows.map((item) => item.group))].map((group) => {
    const items = rows.filter((item) => item.group === group);
    return items[0].folded
      ? <details key={group} className="research-group"><summary>{group} ({items.length})</summary>{items.map(row)}</details>
      : <div key={group} className="research-group"><h4>{group}</h4>{items.map(row)}</div>;
  });
}

function Body({ card, brandId }: { card: ActionCard; brandId: string }) {
  const parsed = cardBodySchemas[card.kind].safeParse(card.body);
  if (!parsed.success) return null;
  const data = parsed.data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- validated per kind above
  switch (card.kind) {
    case 'question': return <p>{data.question}</p>;
    case 'post_change': return <p className="whitespace-pre-line">{data.text}</p>;
    case 'post_stopped': return <><p><strong>{data.topic}</strong></p><p>{data.text}</p></>;
    case 'fact_review': return <><p className="whitespace-pre-line">{data.text}</p>{data.basis && <p className="ai-muted">{data.basis}</p>}</>;
    case 'link_input': return data.reading ? <p className="ai-muted" role="status">Đội đang đọc link…</p> : null;
    // A waiting card lists them with ticks instead.
    case 'link_review': return <ul className="ai-found">{(data.found as Found[]).map((row) => <li key={row.id}><span><small>{row.label}</small>{row.text}</span></li>)}</ul>;
    case 'strategy_review': return <ul className="ai-found">{strategyRows(card).map((row) => <li key={row.id}><StrategyText row={row} /></li>)}</ul>;
    case 'research_review': return <div className="ai-found"><ResearchGroups card={card} row={(item) => <p key={item.id}>{item.text}</p>} /></div>;
    case 'research_offer': return <div className="research-offer"><p>{data.reason}</p>
      <ul>{(data.kinds as (keyof typeof researchKindLabels)[]).map((kind) => <li key={kind}>{researchKindLabels[kind]}</li>)}</ul>
      <p className="ai-muted">{data.cost} Điều tìm được dùng từ lần soạn sau; muốn dùng ngay cho tuần này thì bấm &quot;Soạn lại&quot; trên thẻ kế hoạch.</p></div>;
    case 'week_review': return <ul className="ai-found">{(data.posts as WeekPost[]).map((post) => <li key={post.postId}><WeekPostText post={post} /></li>)}</ul>;
    case 'brand_review': return <dl className="ai-facts">
      <dt>Thương hiệu</dt><dd>{data.name}<span>{data.description}</span></dd>
      <dt>Chủ lực</dt><dd>{data.topItems.join(', ')}</dd>
      <dt>Giọng điệu</dt><dd>{data.tone}{data.unconfirmed.includes('Giọng điệu') && <em>Cần xác nhận</em>}</dd>
      <dt>Khách mục tiêu</dt><dd>{data.audience}{data.unconfirmed.includes('Khách mục tiêu') && <em>Cần xác nhận</em>}</dd>
      <dt>Điều cấm</dt><dd>{data.banned.join(', ') || 'Chưa có'}</dd>
    </dl>;
    case 'plan_review': {
      const days = data.days as { day: string; items: { type: string; channel: string; time: string; topic: string }[] }[];
      const count = days.reduce((sum, day) => sum + day.items.length, 0);
      return <div className="ai-plan">
        <ol className="ai-plan-days">{days.map((day) => <li key={day.day}>
          <h4>{day.day}</h4>
          <ul>{day.items.map((item) => <li key={`${item.time}${item.topic}`} className="ai-plan-item">
            <span className="ai-plan-type" aria-hidden>{typeIcon(item.type)}</span>
            <span><strong>{item.topic}</strong><small>{item.time} · {item.type} · {item.channel}</small></span>
          </li>)}</ul>
        </li>)}</ol>
        <div className="ai-plan-sum">
          <span>{count} bài</span>
          <span>Ước tính <strong>{number.format(data.estimateCredits)} credit</strong></span>
          <span className="ai-meter" role="img" aria-label={`Dùng ${Math.round(Math.min(1, data.estimateCredits / Math.max(1, data.balance)) * 100)}% số dư`}>
            <i style={{ width: `${Math.min(100, (data.estimateCredits / Math.max(1, data.balance)) * 100)}%` }} />
          </span>
          <span>Số dư {number.format(data.balance)}</span>
        </div>
      </div>;
    }
    case 'asset_request': return <ol className="ai-scenes" aria-label="Cảnh cần quay">{data.scenes.map((scene: string, index: number) => <li key={scene}>
      <span className="ai-scene-frame" aria-hidden><Video className="size-4" /><b>{index + 1}</b></span>
      <span>{scene}</span>
    </li>)}</ol>;
    case 'asset_review': return <div className="ai-review" data-media={card.media?.length ? '' : undefined}>
      {card.media?.length ? <div className="ai-card-media"><MediaViewer media={card.media} title={card.title} /></div> : null}
      <div className="ai-review-text">
      <p className="ai-caption">{data.caption}</p>
      {typeof card.body.contentId === 'string' && <p><ContentPeek brandId={brandId} contentId={card.body.contentId} /></p>}
      <ul className="ai-checks">{data.checks.map((check: string) => <li key={check}><Check className="size-3.5" aria-hidden />{check}</li>)}</ul>
      <p className="ai-muted">{data.revisionsLeft > 0 ? `Còn ${data.revisionsLeft} lần sửa miễn phí` : `Đã hết lượt sửa miễn phí. Lần sửa thêm tốn ${number.format(data.revisionCredits)} credit.`}</p>
      </div>
    </div>;
    case 'publish_pack': return <div className="ai-review" data-media={card.media?.length ? '' : undefined}>
      {card.media?.length ? <div className="ai-card-media"><MediaViewer media={card.media} title={card.title} /></div> : null}
      <div className="ai-review-text">
        <p className="ai-caption">{data.caption}</p>
        <p className="ai-muted">{data.hashtags.join(' ')}</p>
        <p className="ai-muted">Giờ gợi ý: {data.suggestedAt}</p>
        <div className="ai-pack-actions">
          <CopyButton text={`${data.caption}\n\n${data.hashtags.join(' ')}`} />
          {card.media?.map((item, index) => <a key={item.url} className="ui-button ui-secondary inline-flex min-h-9 items-center gap-2 rounded-md border px-3.5 text-sm font-medium"
            href={item.url} download target="_blank" rel="noreferrer"><Download className="size-4" aria-hidden />Tải {item.kind === 'video' ? 'video' : 'ảnh'}{card.media!.length > 1 ? ` ${index + 1}` : ''}</a>)}
        </div>
      </div>
    </div>;
    case 'admin_proposal': return <ul>{cardBodySchemas.admin_proposal.parse(card.body).details.map((row, index) => <li key={index}>{row}</li>)}</ul>;
    case 'budget_raise': return <p>Cần <strong>{number.format(data.need)} credit</strong>, còn <strong>{number.format(data.have)}</strong>.</p>;
    case 'weekly_report': return <div className="ai-report">
      <p className="ai-headline">{data.headline}</p>
      {data.series?.length ? <WeekBars series={data.series} /> : null}
      <dl><div><dt>Lượt xem</dt><dd>{number.format(data.views)}</dd></div><div><dt>Tương tác</dt><dd>{number.format(data.engagement)}</dd></div><div><dt>Credit</dt><dd>{number.format(data.credits)}</dd></div></dl>
      <p className="ai-muted">{data.suggestion}</p>
    </div>;
    default: return null;
  }
}

const typeIcon = (type: string) => type === 'Video' ? <Clapperboard className="size-3.5" /> : type === 'Slide' ? <Layers className="size-3.5" /> : <ImageIcon className="size-3.5" />;

/** Views per day of the reported week: one series, so plain ink bars with the value on hover and the busiest day labelled. */
function WeekBars({ series }: { series: { label: string; views: number }[] }) {
  const max = Math.max(1, ...series.map((point) => point.views));
  const top = series.reduce((best, point) => (point.views > best.views ? point : best), series[0]);
  return <figure className="ai-bars">
    <figcaption>Lượt xem theo ngày đăng</figcaption>
    <ol>{series.map((point) => <li key={point.label} title={`${point.label}: ${number.format(point.views)} lượt xem`}>
      <span className="ai-bars-value">{point === top && point.views > 0 ? number.format(point.views) : ''}</span>
      <span className="ai-bars-track"><i style={{ height: `${(point.views / max) * 100}%` }} data-empty={point.views ? undefined : ''} /></span>
      <span className="ai-bars-label">{point.label}</span>
    </li>)}</ol>
  </figure>;
}

const metricFields = [['views', 'Lượt xem'], ['likes', 'Thích'], ['comments', 'Bình luận'], ['shares', 'Chia sẻ'], ['saves', 'Lưu']] as const;

/** Plain-language summary of what a settled card recorded, shown without opening it. */
function resultSummary(card: ActionCard): string | null {
  const data = card.result?.data as Record<string, unknown> | null | undefined;
  // Names the part of the profile, so an answer still makes sense once the question is folded away.
  if (card.kind === 'question' && (card.body.field || card.body.section || card.body.reactionTo)) return data ? `${card.title}: ${String(data.answer)}` : card.title;
  if (card.kind === 'fact_review' || card.kind === 'post_change') return String(card.body.text);
  if (card.kind === 'post_stopped') return String(card.body.topic);
  if (!data) return card.result?.note ?? null;
  switch (card.kind) {
    case 'week_review': {
      const kept = ((card.body.posts ?? []) as WeekPost[]).filter((post) => !(data.drop as string[]).includes(post.postId));
      return `Đã duyệt ${kept.length} bài:\n${kept.map((post) => post.topic).join('\n')}`;
    }
    case 'link_input': return (data.links as string[]).join('\n');
    case 'link_review': {
      const kept = ((card.body.found ?? []) as Found[]).filter((row) => (data.keep as string[]).includes(row.id));
      return `Đã chọn: ${kept.map((row) => row.text).join('; ')}`;
    }
    case 'strategy_review': {
      const kept = strategyRows(card).filter((row) => (data.keep as string[]).includes(row.id));
      return kept.length ? `Đã duyệt: ${kept.map((row) => strategySectionLabels[row.section]).join(', ')}` : null;
    }
    case 'research_review': {
      const body = researchBody(card);
      const kept = [...(body?.sections ?? []).flatMap((section) => section.findings.map((row) => ({ id: row.id, text: row.claim }))), ...(body?.answers ?? [])].filter((row) => (data.keep as string[]).includes(row.id));
      return `Đã xác nhận:\n${kept.map((row) => row.text).join('\n')}`;
    }
    case 'question': return String(data.answer);
    case 'metrics_request': return `${metricFields.map(([key, label]) => `${number.format(Number(data[key] ?? 0))} ${label.toLowerCase()}`).join(' · ')} · Khách nhập`;
    case 'publish_pack': return data.postUrl ? String(data.postUrl) : 'Chưa có link bài';
    // Only the pretend top-up is pressed by someone; real money and staff settle the card themselves.
    case 'budget_raise': return card.result?.actedBy ? `Nạp ${number.format(Number(data.credits))} credit (giả lập)` : `Đã cộng ${number.format(Number(data.credits))} credit${data.orderCode ? ` · đơn ${String(data.orderCode)}` : ''}`;
    default: return card.result?.note ?? null;
  }
}

type Fields = Record<string, string>;

/** Turns the card's form fields into the payload its primary button must carry. */
function primaryData(card: ActionCard, fields: Fields) {
  switch (card.kind) {
    case 'link_input': return { links: (fields.links ?? '').split(/\s+/).map((link) => link.trim()).filter(Boolean) };
    case 'link_review': return { keep: ((card.body.found ?? []) as Found[]).filter((row) => !fields[`drop:${row.id}`]).map((row) => row.id) };
    case 'research_review': return { keep: researchRows(card).filter((row) => !fields[`drop:${row.id}`]).map((row) => row.id) };
    case 'strategy_review': {
      const rows = strategyRows(card).filter((row) => !fields[`drop:${row.id}`]);
      const pillars = rows.find((row) => row.pillars)?.pillars;
      return { keep: rows.map((row) => row.id), ...(pillars ? { percents: pillars.map((pillar, index) => fields[`share:${index}`] ?? pillar.percent) } : {}) };
    }
    case 'week_review': return { drop: ((card.body.posts ?? []) as WeekPost[]).filter((post) => fields[`drop:${post.postId}`]).map((post) => post.postId) };
    case 'question': return { answer: fields.answer ?? '' };
    case 'metrics_request': return Object.fromEntries(metricFields.map(([key]) => [key, fields[key] === undefined || fields[key] === '' ? (key === 'views' ? '' : 0) : fields[key]]));
    case 'publish_pack': return { postUrl: fields.postUrl?.trim() || null };
    case 'budget_raise': return { credits: fields.credits ?? '' };
    default: return undefined;
  }
}

function Inputs({ card, fields, set, revealed }: { card: ActionCard; fields: Fields; set: (key: string, value: string) => void; revealed: boolean }) {
  const id = (key: string) => `${card.id}-${key}`;
  switch (card.kind) {
    case 'link_input': return <textarea className="control ai-note-input" rows={3} value={fields.links ?? ''} onChange={(e) => set('links', e.currentTarget.value)}
      aria-label="Link trang" placeholder="Dán tối đa 5 link (Facebook, Instagram, TikTok, Google Maps, website), mỗi link một dòng" />;
    case 'link_review': {
      const body = cardBodySchemas.link_review.safeParse(card.body).data;
      return <fieldset className="ai-found"><legend className="ai-muted">Đọc từ {body?.hosts.join(', ')}</legend>
        {body?.found.map((row) => <label key={row.id}>
          <input type="checkbox" checked={!fields[`drop:${row.id}`]} onChange={(e) => set(`drop:${row.id}`, e.currentTarget.checked ? '' : '1')} />
          <span><small>{row.label}</small>{row.text}</span>
        </label>)}
      </fieldset>;
    }
    case 'research_review': return <fieldset className="ai-found"><legend className="ai-muted">Tìm trên mạng, đội đang dùng những điều này. Bỏ tích điều bạn thấy sai.</legend>
      <ResearchGroups card={card} row={(row) => <label key={row.id}>
        <input type="checkbox" checked={!fields[`drop:${row.id}`]} onChange={(e) => set(`drop:${row.id}`, e.currentTarget.checked ? '' : '1')} />
        {row.text}
      </label>} />
    </fieldset>;
    case 'strategy_review': return <fieldset className="ai-found"><legend className="ai-muted">Bỏ tích mục bạn thấy chưa đúng.</legend>
      {strategyRows(card).map((row) => {
        const kept = !fields[`drop:${row.id}`];
        const shares = row.pillars?.map((pillar, index) => Number(fields[`share:${index}`] ?? pillar.percent)) ?? [];
        return <div key={row.id} className="strategy-card-row">
          <label>
            <input type="checkbox" checked={kept} onChange={(e) => set(`drop:${row.id}`, e.currentTarget.checked ? '' : '1')} />
            <StrategyText row={row} />
          </label>
          {row.pillars && kept && <ul className="strategy-shares">
            {row.pillars.map((pillar, index) => <li key={pillar.name}>
              <span aria-hidden>{pillar.name} (%)</span>
              <input aria-label={`Tỉ lệ ${pillar.name}, phần trăm`} className="control" inputMode="numeric" value={fields[`share:${index}`] ?? String(pillar.percent)}
                onChange={(e) => set(`share:${index}`, e.currentTarget.value.replace(/\D/g, '').slice(0, 3))} />
            </li>)}
            <li className="strategy-shares-sum" data-off={percentsAddUp(shares) ? undefined : ''} aria-live="polite">Tổng {shares.reduce((sum, value) => sum + value, 0)}%{percentsAddUp(shares) ? '' : ', cần đúng 100%'}</li>
          </ul>}
        </div>;
      })}
    </fieldset>;
    case 'week_review': {
      const body = cardBodySchemas.week_review.safeParse(card.body).data;
      if (!body) return null;
      const kept = body.posts.filter((post) => !fields[`drop:${post.postId}`]);
      const credits = kept.reduce((sum, post) => sum + post.credits, 0);
      return <fieldset className="ai-found"><legend className="ai-muted">{body.note ?? 'Bỏ chọn bài bạn chưa ưng.'}</legend>
        {body.posts.map((post) => <label key={post.postId}>
          <input type="checkbox" checked={!fields[`drop:${post.postId}`]} onChange={(e) => set(`drop:${post.postId}`, e.currentTarget.checked ? '' : '1')} />
          <WeekPostText post={post} />
        </label>)}
        <p className="ai-week-sum" aria-live="polite">{kept.length} bài · {number.format(credits)} credit, trừ dần khi giao từng bài · Số dư {number.format(body.balance)}</p>
      </fieldset>;
    }
    case 'question': {
      const body = cardBodySchemas.question.safeParse(card.body).data;
      const options = body?.options ?? [];
      if (body?.field || body?.section || body?.assumptionId || body?.reactionTo) return <div className="ai-inputs">
        <textarea className="control ai-note-input" rows={3} maxLength={brandAnswerLimit} value={fields.answer ?? ''} onChange={(e) => set('answer', e.currentTarget.value)}
          aria-label="Câu trả lời" placeholder="Trả lời ngắn gọn theo cách bạn hay nói" />
        {body.hint && <p className="ai-muted">{body.hint}</p>}
      </div>;
      if (body?.long) return <div className="ai-inputs">
        <textarea className="control ai-note-input" rows={5} maxLength={1000} value={fields.answer ?? ''} onChange={(e) => set('answer', e.currentTarget.value)}
          aria-label="Câu trả lời" placeholder="Kể ngắn gọn chuyện đã xảy ra, như đang kể cho khách nghe" />
        {body.hint && <p className="ai-muted">{body.hint}</p>}
      </div>;
      return <div className="ai-inputs">
        {options.length > 0 && <div className="ai-chips" role="radiogroup" aria-label="Chọn câu trả lời">{options.map((option) =>
          <button type="button" role="radio" aria-checked={fields.answer === option} key={option} className="ai-chip" data-selected={fields.answer === option ? '' : undefined} onClick={() => set('answer', option)}>{option}</button>)}</div>}
        <input className="control" value={fields.answer ?? ''} onChange={(e) => set('answer', e.currentTarget.value)} aria-label="Câu trả lời" placeholder={options.length ? 'Hoặc tự nhập câu trả lời' : 'Trả lời một dòng'} />
      </div>;
    }
    case 'metrics_request': return <div className="ai-inputs">
      {card.media?.length ? <div className="ai-metrics-post"><MediaThumb media={card.media} label={card.title} size="sm" /><span>Mở thống kê của bài này trên ứng dụng rồi nhập số vào đây.</span></div> : null}
      <div className="ai-metrics">{metricFields.map(([key, label]) => <label key={key} htmlFor={id(key)}>
        <span>{label}{key === 'views' && <em aria-hidden> *</em>}</span>
        <input id={id(key)} className="control" inputMode="numeric" pattern="[0-9]*" value={fields[key] ?? ''} required={key === 'views'}
          onChange={(e) => set(key, e.currentTarget.value.replace(/\D/g, ''))} />
      </label>)}</div>
      <p className="ai-muted">Số bạn nhập được gắn nhãn &ldquo;Khách nhập&rdquo;. Tải ảnh chụp thống kê sẽ có ở bản sau.</p>
    </div>;
    case 'publish_pack': return revealed ? <label className="ai-inputs" htmlFor={id('postUrl')}>
      {typeof card.body.postedAt === 'string' && <span className="ai-muted">Đăng lúc {dateTime(card.body.postedAt)}</span>}
      <span className="ai-muted">Link bài đã đăng (nên có để đo kết quả)</span>
      <input id={id('postUrl')} className="control" type="url" inputMode="url" value={fields.postUrl ?? ''} onChange={(e) => set('postUrl', e.currentTarget.value)} placeholder="https://www.tiktok.com/@quan/video/..." />
    </label> : null;
    case 'budget_raise': {
      const body = cardBodySchemas.budget_raise.safeParse(card.body).data;
      const missing = body ? Math.max(50, Math.ceil((body.need - body.have) / 50) * 50) : 100;
      const choices = [...new Set([missing, 100, 300, 500])].sort((a, b) => a - b);
      return <div className="ai-inputs">
        <div className="ai-chips" role="radiogroup" aria-label="Số credit muốn nạp">{choices.map((value) =>
          <button type="button" role="radio" aria-checked={fields.credits === String(value)} key={value} className="ai-chip" data-selected={fields.credits === String(value) ? '' : undefined}
            onClick={() => set('credits', String(value))}>{number.format(value)} credit{value === missing ? ' (vừa đủ)' : ''}</button>)}</div>
        <p className="ai-muted">Bản thử dùng thanh toán giả lập, không thu tiền thật.</p>
      </div>;
    }
    default: return null;
  }
}

/** The brand's credit now: all of it, and what is left once posts already approved are paid for. `href` is null where its page cannot be opened. */
export type CardCredit = { balance: number; free: number; href: string | null };
const planKinds: readonly string[] = ['plan_review', 'week_review'];

/** Said before the plan is approved: how much it needs, how much there is, and what happens if they approve anyway. */
function CreditShort({ card, fields, credit }: { card: ActionCard; fields: Fields; credit: CardCredit }) {
  const need = card.kind === 'plan_review' ? Number(card.body.estimateCredits)
    : ((card.body.posts ?? []) as WeekPost[]).filter((post) => !fields[`drop:${post.postId}`]).reduce((sum, post) => sum + post.credits, 0);
  if (need <= credit.free) return null;
  return <p className="ai-credit-short" role="status">
    <strong>Chưa đủ credit.</strong> Kế hoạch này cần {number.format(need)} credit, bạn còn {number.format(credit.free)} credit{credit.free < credit.balance ? ' sau khi trừ các bài đã duyệt' : ''}. Bạn vẫn duyệt được, nhưng đội chỉ giao bài khi đủ credit.
    {credit.href && <> <Link className="inline-link" href={credit.href}>Xem Chi phí</Link></>}
  </p>;
}

/** One action card. The primary button sends a fresh Idempotency-Key per card and disables itself at once. */
/**
 * `readOnly`: staff watching a brand see what is asked of the brand, without the controls. `asked`: the change typed after
 * /edit in the chat box, a new object each time; it is written into the card and the member sends it from there.
 */
export function ActionCardView({ card: given, brandId, readOnly = false, asked, credit }: { card: ActionCard; brandId: string; readOnly?: boolean; asked?: { note: string }; credit?: CardCredit }) {
  // A plan card keeps the balance of the day it was made; while it waits, the owner decides on today's.
  const card = credit && given.state === 'pending' && planKinds.includes(given.kind) ? { ...given, body: { ...given.body, balance: Math.max(0, credit.balance) } } : given;
  const client = useQueryClient();
  const key = useRef(crypto.randomUUID());
  const [note, setNote] = useState('');
  const [fields, setFields] = useState<Fields>({});
  const [asking, setAsking] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [open, setOpen] = useState(false);
  const [invalid, setInvalid] = useState<string | null>(null);
  // What the owner asked to change in the chat is already written in; they read it over and send it from here.
  const draftNote = typeof card.body.draftNote === 'string' ? card.body.draftNote : null;
  useEffect(() => { if (draftNote) { setNote(draftNote); setAsking(true); } }, [draftNote]);
  useEffect(() => { if (asked) { if (asked.note) setNote(asked.note); setAsking(true); } }, [asked]);
  // A link or numbers told in the chat are filled in the same way. Read as text, so a refresh with the same words keeps what they typed since.
  const told = JSON.stringify(card.kind === 'metrics_request' ? cardBodySchemas.metrics_request.safeParse(card.body).data?.draft ?? null
    : card.kind === 'publish_pack' && card.body.reported ? { postUrl: String(card.body.draftUrl ?? '') } : null);
  useEffect(() => {
    const values = JSON.parse(told) as Record<string, string | number> | null;
    if (!values) return;
    setFields((current) => ({ ...current, ...Object.fromEntries(Object.entries(values).map(([name, value]) => [name, String(value)])) }));
    setRevealed(true);
  }, [told]);
  // Not enough credit: paying happens on the billing screen, unless this server lets people pretend.
  const buying = card.kind === 'budget_raise' && card.state === 'pending' && !readOnly;
  const billing = useApi(`/brands/${brandId}/billing/options`, billingOptionsSchema, buying);
  const toBilling = buying && !billing.data?.simulated;
  const billingPath = usePathname().startsWith('/admin') ? '/admin/my-brand/billing/plans' : '/brand/billing/plans';
  const act = useMutation({
    mutationFn: (input: { action: 'primary' | 'secondary'; data?: unknown }) => api(`/cards/${card.id}/act`, {
      method: 'POST', key: key.current, body: { action: input.action, note: note.trim() || undefined, data: input.data },
    }),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: [`/brands/${brandId}/chat`] }),
      client.invalidateQueries({ queryKey: [`/brands/${brandId}/todos`] }),
      client.invalidateQueries({ queryKey: [`/brands/${brandId}/strategy`] }),
      client.invalidateQueries({ queryKey: [`/brands/${brandId}/research`] }),
    ]),
  });
  const set = (name: string, value: string) => { setInvalid(null); setFields((current) => ({ ...current, [name]: value })); };

  if (card.state === 'confirmed' && card.result) {
    const summary = resultSummary(card);
    return <div className="ai-card" data-state="confirmed">
      <button type="button" className="ai-card-done" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Check className="size-4" aria-hidden /><span>{card.result.label}{card.result.actedBy ? ` · ${card.result.actedBy}` : ''}</span>
        {card.confirmedAt && <time dateTime={card.confirmedAt}>{dateTime(card.confirmedAt)}</time>}
      </button>
      {summary && <p className="ai-card-summary">{summary}</p>}
      {card.kind === 'link_input' && !open && <Body card={card} brandId={brandId} />}
      {card.result.note && card.result.data && <p className="ai-card-summary">Ghi chú: {card.result.note}</p>}
      {open && <div className="ai-card-body"><h3>{card.title}</h3><Body card={card} brandId={brandId} /></div>}
    </div>;
  }
  // The server expires cards from a job once a minute; between runs the deadline itself decides.
  if (card.state === 'expired' || (card.state === 'pending' && new Date(card.expiresAt).getTime() <= Date.now())) {
    return <div className="ai-card" data-state="expired">
      <header><h3>{card.title}</h3></header>
      <div className="ai-card-body"><Body card={card} brandId={brandId} /></div>
      <p className="ai-muted">{card.kind === 'question' && card.body.field ? 'Câu này đã đóng. Bạn xem hoặc trả lời ở Hồ sơ.'
        : card.kind === 'link_review' ? 'Thẻ đã đóng. Những điều chờ xác nhận vẫn còn ở Hồ sơ.' : card.kind === 'strategy_review' ? 'Thẻ đã đóng. Bạn xem ở mục Chiến lược.' : card.kind === 'research_review' ? 'Thẻ đã đóng, đội không dùng những điều này. Bạn nhờ tìm lại ở mục Chiến lược.' : card.kind === 'research_offer' ? 'Thẻ đã đóng. Khi cần, bạn nhờ đội tìm hiểu ở cuối màn Chiến lược.' : card.kind === 'publish_pack' && card.body.contentId ? 'Thẻ đã hết hạn.' : 'Hết hạn, hỏi lại trong chat.'}</p>
      {!readOnly && card.kind === 'publish_pack' && typeof card.body.contentId === 'string' && <ReopenPack brandId={brandId} contentId={card.body.contentId} />}
    </div>;
  }
  if (readOnly) {
    return <div className="ai-card" data-state="pending">
      <header><h3>{card.title}</h3>{card.dueAt && <DueChip at={card.dueAt} />}</header>
      {card.context && <p className="ai-muted">{card.context}</p>}
      <div className="ai-card-body"><Body card={card} brandId={brandId} /></div>
      <p className="ai-muted">Đang chờ thương hiệu xử lý · {card.primaryLabel}{card.secondaryLabel ? ` hoặc ${card.secondaryLabel.toLowerCase()}` : ''}</p>
    </div>;
  }
  const uploadPending = card.kind === 'asset_request';
  const send = (action: 'primary' | 'secondary') => {
    setInvalid(null);
    if (action === 'secondary') {
      if (noteRequiredOnSecondary.includes(card.kind) && !asking) { setAsking(true); return; }
      if (noteRequiredOnSecondary.includes(card.kind) && note.trim().length < 3) { setInvalid('Ghi rõ bạn muốn sửa gì.'); return; }
      act.mutate({ action });
      return;
    }
    if (card.kind === 'week_review' && ((card.body.posts ?? []) as WeekPost[]).every((post) => fields[`drop:${post.postId}`])) { setInvalid('Bạn giữ lại ít nhất một bài, hoặc bấm "Soạn lại".'); return; }
    if (card.kind === 'publish_pack' && !revealed) { setRevealed(true); return; }
    const data = primaryData(card, fields);
    const schema = (cardActionDataSchemas as Record<string, { safeParse: (value: unknown) => { success: boolean; error?: { issues: { message: string }[] } } }>)[card.kind];
    const checked = schema?.safeParse(data);
    if (checked && !checked.success) { setInvalid(checked.error?.issues[0]?.message ?? 'Kiểm tra lại thông tin.'); return; }
    act.mutate({ action, data });
  };
  const primaryText = act.isPending && act.variables?.action === 'primary' ? 'Đang xử lý'
    : card.kind === 'publish_pack' && revealed ? 'Lưu bài đã đăng' : card.primaryLabel;
  return <div className="ai-card" data-state="pending">
    <header><h3>{card.title}</h3>{card.dueAt && <DueChip at={card.dueAt} />}</header>
    {card.context && <p className="ai-muted">{card.context}</p>}
    <div className="ai-card-body">{card.kind !== 'link_review' && card.kind !== 'week_review' && card.kind !== 'strategy_review' && card.kind !== 'research_review' && <Body card={card} brandId={brandId} />}
      {toBilling ? <p className="ai-muted">Bạn chọn gói và thanh toán ở màn Chi phí. Trả xong, bài đang chờ được làm tiếp ngay.</p> : <Inputs card={card} fields={fields} set={set} revealed={revealed} />}
      {asking && <textarea className="control ai-note-input" rows={2} value={note} onChange={(e) => { setInvalid(null); setNote(e.currentTarget.value); }}
        aria-label="Bạn muốn sửa gì" placeholder="Bạn muốn sửa gì?" autoFocus={!draftNote} />}
      {credit && planKinds.includes(card.kind) && <CreditShort card={card} fields={fields} credit={credit} />}
    </div>
    {invalid && <p className="ai-failed" role="alert">{invalid}</p>}
    <ErrorText error={act.error} />
    <footer>
      {toBilling ? <LinkButton href={`${billingPath}?brand=${brandId}`} variant="primary">{card.primaryLabel}</LinkButton> : <Button variant={card.kind === 'research_offer' ? 'secondary' : 'primary'} pending={act.isPending && act.variables?.action === 'primary'} disabled={act.isPending || uploadPending} onClick={() => send('primary')}>
        {primaryText}
      </Button>}
      {card.secondaryLabel && <Button variant="ghost" disabled={act.isPending} onClick={() => send('secondary')}>{asking ? 'Gửi yêu cầu' : card.secondaryLabel}</Button>}
    </footer>
    {uploadPending && <p className="ai-muted">Tải clip sẽ mở khi có Thư viện. Trong lúc này bạn có thể chọn dùng ảnh có sẵn.</p>}
  </div>;
}

/** A publishing card that ran out: the same pack comes back on a new card at the end of the chat. */
function ReopenPack({ brandId, contentId }: { brandId: string; contentId: string }) {
  const client = useQueryClient();
  const reopen = useMutation({
    mutationFn: () => api(`/brands/${brandId}/contents/${contentId}/publish-pack`, { method: 'POST', schema: publishPackSchema }),
    onSuccess: () => Promise.all(['chat', 'todos'].map((name) => client.invalidateQueries({ queryKey: [`/brands/${brandId}/${name}`] }))),
  });
  return <footer>
    <Button variant="secondary" pending={reopen.isPending} onClick={() => reopen.mutate()}>Mở lại gói đăng</Button>
    {reopen.isSuccess && <span className="ai-muted" role="status">Gói đăng nằm ở thẻ mới nhất của bài này trong chat và ở Cần bạn làm.</span>}
    <ErrorText error={reopen.error} />
  </footer>;
}
