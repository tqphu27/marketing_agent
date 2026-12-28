'use client';

import { brandResearchListSchema, hostOfUrl, researchFreshDays, researchKindLabels, sourceDayLabel, type BrandResearch, type BrandResearchList, type ResearchFinding, type ResearchKind } from '@campaign/shared';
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

/** What to look into. Never ticked beforehand: it starts only when a member asks. */
export function ResearchPicker({ list, picked, onPick }: { list: BrandResearchList; picked: ResearchKind[]; onPick: (kinds: ResearchKind[]) => void }) {
  return <fieldset className="research-kinds"><legend className="sr-only">Điều cần tìm hiểu</legend>
    {list.kinds.map((kind) => {
      const last = list.data.find((row) => row.kind === kind && ['running', 'proposed', 'confirmed'].includes(row.status));
      const state = !last ? null : last.status === 'running' ? 'Đang tìm hiểu' : last.status === 'proposed' ? 'Chờ bạn xác nhận' : last.old ? `Lần trước đã quá ${researchFreshDays[kind]} ngày, nên tìm lại` : `Đã có từ ${dateTime(last.at)}`;
      return <label key={kind}>
        <input type="checkbox" checked={picked.includes(kind)} onChange={(event) => onPick(event.currentTarget.checked ? [...picked, kind] : picked.filter((item) => item !== kind))} />
        <span>{researchKindLabels[kind]}{state && <small>{state}</small>}</span>
      </label>;
    })}
  </fieldset>;
}

const stateOf = (row: BrandResearch): [string, 'ok' | 'waiting' | 'empty'] => row.status === 'confirmed' ? (row.old ? ['Đã cũ, đội không dùng nữa', 'empty'] : ['Đang dùng', 'ok'])
  : row.status === 'running' ? ['Đang tìm hiểu', 'waiting'] : row.status === 'proposed' ? ['Chờ bạn xác nhận', 'waiting']
    : [row.status === 'failed' ? 'Không tìm được gì đủ chắc' : row.status === 'rejected' ? 'Bạn đã bỏ' : 'Đã đóng', 'empty'];

/** Start a look into the market, or drop an earlier one; every screen that shows either is refreshed. */
function useResearchChange(brandId: string, onDone: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { remove: string } | { kinds: ResearchKind[] }) => ('remove' in input
      ? api(`/research/${input.remove}`, { method: 'DELETE', schema: brandResearchListSchema })
      : api(`/brands/${brandId}/research`, { method: 'POST', body: { kinds: input.kinds }, schema: brandResearchListSchema })),
    onSuccess: (next) => {
      onDone();
      client.setQueryData<BrandResearchList>([`/brands/${brandId}/research`], next);
      for (const key of ['chat', 'todos', 'profile']) void client.invalidateQueries({ queryKey: [`/brands/${brandId}/${key}`] });
    },
  });
}

/** The same request from the chat, opened by /research. */
export function ResearchModal({ brandId, open, setOpen }: { brandId: string; open: boolean; setOpen: (open: boolean) => void }) {
  return <Modal open={open} setOpen={setOpen} title="Nhờ đội tìm hiểu" description="Đội tìm trên mạng và gửi thẻ kèm nguồn trong trò chuyện. Chỉ điều bạn xác nhận mới được dùng.">
    {open && <ResearchAsk brandId={brandId} onDone={() => setOpen(false)} />}
  </Modal>;
}
function ResearchAsk({ brandId, onDone }: { brandId: string; onDone: () => void }) {
  const query = useResearch(brandId);
  const [picked, setPicked] = useState<ResearchKind[]>([]);
  const ask = useResearchChange(brandId, onDone);
  const list = query.data;
  return <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
    {list && (list.canEdit && list.kinds.length ? <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); if (picked.length) ask.mutate({ kinds: picked }); }}>
      <ResearchPicker list={list} picked={picked} onPick={setPicked} />
      <ErrorText error={ask.error} />
      <Button type="submit" variant="primary" className="justify-self-end" pending={ask.isPending} disabled={!picked.length}>Nhờ đội tìm hiểu</Button>
    </form> : <p className="text-sm text-muted">Hiện đội chưa nhận tìm hiểu trên mạng cho thương hiệu này.</p>)}
  </Load>;
}

/** At the end of the strategy: ask for a look into the market, and what earlier looks found. */
export function ResearchSection({ brandId, chat }: { brandId: string; chat: string }) {
  const query = useResearch(brandId);
  const [picked, setPicked] = useState<ResearchKind[]>([]);
  const change = useResearchChange(brandId, () => setPicked([]));
  const list = query.data;
  const canAsk = Boolean(list?.canEdit && list.kinds.length);
  if (query.error) return <ErrorText error={query.error} />;
  if (!list || (!canAsk && !list.data.length)) return null;
  return <section className="research" aria-labelledby="research-title">
    <h2 id="research-title">Tìm hiểu thêm trên mạng</h2>
    {canAsk && <form onSubmit={(event) => { event.preventDefault(); if (picked.length) change.mutate({ kinds: picked }); }}>
      <p className="text-muted">Đội tìm và gửi thẻ kèm nguồn trong trò chuyện. Chỉ điều bạn xác nhận mới được dùng.</p>
      <ResearchPicker list={list} picked={picked} onPick={setPicked} />
      <Button type="submit" variant="secondary" pending={change.isPending && Boolean(change.variables && 'kinds' in change.variables)} disabled={!picked.length}>Nhờ đội tìm hiểu</Button>
    </form>}
    <ErrorText error={change.error} />
    {list.data.length > 0 && <ul className="research-list">{list.data.map((row) => {
      const [text, tone] = stateOf(row);
      return <li key={row.id}>
        <header>
          <h3>{researchKindLabels[row.kind]}</h3>
          <span className="strategy-state" data-tone={tone}>{text}</span>
          {row.isDemo && <span className="strategy-source">Dữ liệu mẫu</span>}
          <small className="text-muted">{dateTime(row.at)}</small>
          {row.cardId && list.canEdit && <Link className="inline-link" href={`${chat}&card=${row.cardId}`}>Trả lời trong trò chuyện</Link>}
          {list.canEdit && <Button variant="ghost" disabled={change.isPending} aria-label={`${row.status === 'running' ? 'Huỷ' : 'Xoá'} lần tìm hiểu: ${researchKindLabels[row.kind]}, ${dateTime(row.at)}`} onClick={() => change.mutate({ remove: row.id })}>{row.status === 'running' ? 'Huỷ' : 'Xoá'}</Button>}
        </header>
        {row.findings.length > 0 && <details><summary>{row.findings.length} điều tìm được</summary>
          <ul>{row.findings.map((item) => <li key={item.id}><Finding row={item} /></li>)}</ul>
        </details>}
      </li>;
    })}</ul>}
  </section>;
}
