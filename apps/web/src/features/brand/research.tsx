'use client';

import { brandResearchListSchema, hostOfUrl, maxResearchMaterial, researchInputSchema, researchKindLabels, sourceDayLabel, type BrandResearch, type BrandResearchList, type ResearchFinding } from '@campaign/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Button, ErrorText, Load, Modal } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useApi } from '@/lib/use-api';

export const useResearch = (brandId: string) => useApi(`/brands/${brandId}/research`, brandResearchListSchema);

/** Where something was read, and when the page says it was published. */
export function SourceLink({ url, publishedAt }: { url: string; publishedAt?: string }) {
  return <span className="research-source"><a className="inline-link" href={url} target="_blank" rel="noopener noreferrer nofollow">{hostOfUrl(url)}</a> · {sourceDayLabel(publishedAt)}</span>;
}

/** One claim with the words it rests on and the page they are on. */
export function Finding({ row }: { row: ResearchFinding }) {
  return <span className="research-finding">{row.claim}
    <q>{row.quote}</q>
    <SourceLink url={row.url} publishedAt={row.publishedAt} />
  </span>;
}

/** One press looks into every angle the brand has; pasting what viewers said is up to them. */
function ResearchForm({ brandId, list, primary, onDone }: { brandId: string; list: BrandResearchList; primary?: boolean; onDone: () => void }) {
  const [material, setMaterial] = useState('');
  const [invalid, setInvalid] = useState<string | null>(null);
  const ask = useResearchChange(brandId, () => { setMaterial(''); onDone(); });
  return <form className="research-ask" onSubmit={(event) => {
    event.preventDefault();
    const checked = researchInputSchema.safeParse({ material: material.trim() || undefined });
    if (!checked.success) { setInvalid(checked.error.issues[0].message); return; }
    setInvalid(null);
    ask.mutate(checked.data);
  }}>
    <p className="text-sm text-muted">Đội tìm: {list.kinds.map((kind) => researchKindLabels[kind].toLocaleLowerCase('vi-VN')).join(', ')}.</p>
    <details>
      <summary>Dán link video hoặc bình luận của khách (không bắt buộc)</summary>
      <textarea className="control" rows={4} maxLength={maxResearchMaterial} value={material} aria-label="Link video hoặc bình luận của khách" onChange={(event) => setMaterial(event.currentTarget.value)} />
      <p className="text-sm text-muted">Không cần tên hay số điện thoại của ai. Đội chỉ dùng để tìm, xong thì xoá.</p>
    </details>
    {invalid && <p className="ai-failed" role="alert">{invalid}</p>}
    <ErrorText error={ask.error} />
    <Button type="submit" variant={primary ? 'primary' : 'secondary'} pending={ask.isPending}>Nhờ đội tìm hiểu</Button>
  </form>;
}

const stateOf = (row: BrandResearch): [string, 'ok' | 'waiting' | 'empty'] => row.status === 'confirmed' ? (row.old ? ['Đã cũ, đội không dùng nữa', 'empty'] : ['Đang dùng', 'ok'])
  : row.status === 'running' ? ['Đang tìm hiểu', 'waiting'] : row.status === 'proposed' ? ['Chờ bạn xác nhận', 'waiting']
    : [row.status === 'failed' ? 'Không tìm được gì đủ chắc' : row.status === 'rejected' ? 'Bạn đã bỏ' : 'Đã đóng', 'empty'];

/** Start a look into the market, or drop an earlier one; every screen that shows either is refreshed. */
function useResearchChange(brandId: string, onDone: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { remove: string } | { material?: string }) => ('remove' in input
      ? api(`/research/${input.remove}`, { method: 'DELETE', schema: brandResearchListSchema })
      : api(`/brands/${brandId}/research`, { method: 'POST', body: input, schema: brandResearchListSchema })),
    onSuccess: (next) => {
      onDone();
      client.setQueryData<BrandResearchList>([`/brands/${brandId}/research`], next);
      for (const key of ['chat', 'todos', 'profile']) void client.invalidateQueries({ queryKey: [`/brands/${brandId}/${key}`] });
    },
  });
}

/** The same request from the chat, opened by /research. */
export function ResearchModal({ brandId, open, setOpen }: { brandId: string; open: boolean; setOpen: (open: boolean) => void }) {
  return <Modal open={open} setOpen={setOpen} title="Nhờ đội tìm hiểu" description="Đội tìm trên mạng, dùng luôn khi lên kế hoạch và gửi thẻ kèm nguồn trong trò chuyện để bạn bỏ điều sai.">
    {open && <ResearchAsk brandId={brandId} onDone={() => setOpen(false)} />}
  </Modal>;
}
function ResearchAsk({ brandId, onDone }: { brandId: string; onDone: () => void }) {
  const query = useResearch(brandId);
  const list = query.data;
  return <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
    {list && (list.canEdit && list.kinds.length ? <ResearchForm brandId={brandId} list={list} primary onDone={onDone} />
      : <p className="text-sm text-muted">Hiện đội chưa nhận tìm hiểu trên mạng cho thương hiệu này.</p>)}
  </Load>;
}

/** At the end of the strategy: ask for a look into the market, and what earlier looks found. */
export function ResearchSection({ brandId, chat }: { brandId: string; chat: string }) {
  const query = useResearch(brandId);
  const change = useResearchChange(brandId, () => {});
  const list = query.data;
  const canAsk = Boolean(list?.canEdit && list.kinds.length);
  if (query.error) return <ErrorText error={query.error} />;
  if (!list || (!canAsk && !list.data.length)) return null;
  return <section className="research" aria-labelledby="research-title">
    <h2 id="research-title">Tìm hiểu thêm trên mạng</h2>
    {canAsk && <>
      <p className="text-muted">Đội tìm, dùng luôn khi lên kế hoạch và gửi thẻ kèm nguồn trong trò chuyện để bạn bỏ điều sai.</p>
      <ResearchForm brandId={brandId} list={list} onDone={() => {}} />
    </>}
    <ErrorText error={change.error} />
    {list.data.length > 0 && <ul className="research-list">{list.data.map((row) => {
      const [text, tone] = stateOf(row);
      return <li key={row.id}>
        <header>
          <h3>{researchKindLabels[row.kind]}</h3>
          <span className="strategy-state" data-tone={tone}>{text}</span>
          {row.isDemo && <span className="strategy-source">Dữ liệu mẫu</span>}
          <small className="text-muted">{dateTime(row.at)}</small>
          {row.cardId && list.canEdit && <Link className="inline-link" href={`${chat}&card=${row.cardId}`}>Xem và bỏ điều sai</Link>}
          {list.canEdit && <Button variant="ghost" disabled={change.isPending} aria-label={`${row.status === 'running' ? 'Huỷ' : 'Xoá'} lần tìm hiểu: ${researchKindLabels[row.kind]}, ${dateTime(row.at)}`} onClick={() => change.mutate({ remove: row.id })}>{row.status === 'running' ? 'Huỷ' : 'Xoá'}</Button>}
        </header>
        {row.findings.length > 0 && <details><summary>{row.findings.length} điều tìm được</summary>
          <ul>{row.findings.map((item) => <li key={item.id}><Finding row={item} /></li>)}</ul>
        </details>}
      </li>;
    })}</ul>}
  </section>;
}
