'use client';

import { reviewQueueItemSchema } from '@campaign/shared';
import { ChevronRight, ListChecks } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { z } from 'zod';
import { Button, DeadlineChip, Empty, ErrorText, Field, Load, Modal, PageHeader, StatusBadge } from '@/components/ui';
import { useApi, useApiAction } from '@/lib/use-api';

type Review = z.infer<typeof reviewQueueItemSchema>;

export function ReviewPage({ ops = false, initialReview }: { ops?: boolean; initialReview?: string }) {
  const query = useApi(ops ? '/admin/reviews' : '/brand/reviews', z.array(reviewQueueItemSchema));
  return <div className="review-page">
    <PageHeader title={ops ? 'Bài quá hạn duyệt' : 'Cần duyệt'} description="Xem bản nháp và đánh dấu những mục cần chỉnh sửa." />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data && <ReviewList rows={query.data} ops={ops} initialReview={initialReview} />}
    </Load>
  </div>;
}

export function ReviewList({ rows, ops = false, initialReview }: { rows: Review[]; ops?: boolean; initialReview?: string }) {
  const [selected, setSelected] = useState(initialReview);
  const active = rows.find((row) => row.id === selected) ?? rows[0];
  if (!active) return <Empty text="Chưa có bản nháp chờ duyệt." />;
  if (ops) return <ReviewCard key={active.id} row={active} ops />;
  return <div className="review-workspace">
    <nav className="review-queue" aria-label="Bài chờ duyệt">
      <header className="review-queue-heading">
        <h2>Bản nháp</h2>
        <span className="mono text-muted">{rows.length} bài</span>
      </header>
      <ul className="review-queue-list">
        {rows.map((row) => <li key={row.id}>
          <button type="button" onClick={() => setSelected(row.id)} aria-pressed={active.id === row.id} className="review-queue-item">
            <span className="min-w-0 wrap-break-word">
              <span className="block font-medium">{row.creatorName}</span>
              <span className="review-queue-campaign block">{row.campaignName}</span>
            </span>
            {active.id === row.id && <ChevronRight className="size-4 shrink-0" aria-hidden />}
          </button>
        </li>)}
      </ul>
    </nav>
    <ReviewCard key={active.id} row={active} ops={false} />
  </div>;
}

function ReviewCard({ row, ops }: { row: Review; ops: boolean }) {
  const headingId = useId();
  const [reason, setReason] = useState('');
  const [failed, setFailed] = useState<string[]>([]);
  const [changes, setChanges] = useState(false);
  const media = useApi<{ url: string; mime: string }>(`/submissions/${row.id}/file`, undefined, !!row.fileId);
  const mutation = useApiAction();
  const prefix = ops ? '/admin' : '/brand';
  const canApprove = row.allowedActions.includes('approve_draft');
  const canEdit = row.allowedActions.includes('request_changes');
  function approve() {
    if (canApprove && !mutation.isPending) mutation.mutate({
      path: `${prefix}/submissions/${row.id}/approve`, body: { version: row.version },
    });
  }
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (ops || changes || event.repeat || event.ctrlKey || event.metaKey || event.altKey ||
          !(event.target instanceof HTMLElement) || event.target.closest('input, textarea, select, [contenteditable], [role=dialog]')) return;
      const key = event.key.toLowerCase();
      if (key === 'a' && canApprove && !mutation.isPending) mutation.mutate({
        path: `${prefix}/submissions/${row.id}/approve`, body: { version: row.version },
      });
      if (key === 'e' && canEdit) setChanges(true);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ops, changes, canApprove, canEdit, mutation, prefix, row.id, row.version]);
  return <section className="review-card" aria-labelledby={headingId}>
    <header className="review-card-header">
      <div className="min-w-0">
        <h2 id={headingId} className="wrap-break-word">{row.campaignName}</h2>
        <p className="mt-1 wrap-break-word text-muted">{row.creatorName} · Nháp lần {row.round}</p>
      </div>
      <div className="review-card-status">
        <StatusBadge status="in_review" />
        <div className="review-deadline"><DeadlineChip at={row.reviewDueAt} label="Hạn duyệt" /></div>
      </div>
    </header>
    <div className="review-card-body" data-media={row.fileId ? true : undefined} data-checklist={row.checklist.length ? true : undefined}>
      {row.fileId && <div className="review-media min-w-0">
        <Load loading={media.isLoading} error={media.error} retry={() => void media.refetch()}>
          {media.data && (media.data.mime.startsWith('video/') ?
            <video src={media.data.url} controls playsInline preload="metadata" aria-label="Video bản nháp" /> :
            <img src={media.data.url} alt="Ảnh bản nháp" />)}
        </Load>
      </div>}
      <div className="review-copy">
        <div className="review-caption min-w-0">
          <h3 className="review-detail-label">Nội dung bài viết</h3>
          <p className="whitespace-pre-wrap wrap-break-word">{row.caption || 'Bản nháp chưa có nội dung chữ.'}</p>
        </div>
        {!!row.checklist.length && <div className="review-checklist">
          <h3 className="review-detail-label"><ListChecks className="size-4 shrink-0" aria-hidden />Tiêu chí duyệt</h3>
          <ul className="list-disc space-y-2 pl-5 text-muted">{row.checklist.map((item, i) => <li className="wrap-break-word" key={i}>{item}</li>)}</ul>
        </div>}
      </div>
    </div>
    {(canApprove || canEdit) && <footer className="review-card-footer">
      <ErrorText error={changes ? undefined : mutation.error} />
      <div className="review-actions">
        {!ops && <div className="review-shortcuts">
          {canApprove && <span><kbd className="shortcut">A</kbd> Duyệt</span>}
          {canEdit && <span><kbd className="shortcut">E</kbd> Yêu cầu sửa</span>}
        </div>}
        <div className="review-buttons">
          {canApprove && <Button variant={changes ? 'secondary' : 'primary'} pending={mutation.isPending && !changes} onClick={approve}>Duyệt</Button>}
          {canEdit && <Button onClick={() => setChanges(true)}>Yêu cầu sửa</Button>}
        </div>
      </div>
    </footer>}
    <Modal open={changes} setOpen={setChanges} title="Yêu cầu sửa bản nháp" description="Chọn mục chưa đạt và mô tả phần cần sửa.">
      {row.checklist.map((text) => <label key={text} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={failed.includes(text)}
        onChange={(event) => setFailed(event.currentTarget.checked ? [...failed, text] : failed.filter((item) => item !== text))} />{text}</label>)}
      <Field label="Lý do">{(props) => <textarea {...props} className="control" value={reason} onChange={(e) => setReason(e.currentTarget.value)} />}</Field>
      <ErrorText error={mutation.error} />
      <Button variant="primary" disabled={!reason.trim() || !failed.length} pending={mutation.isPending} onClick={() =>
        mutation.mutate({ path: `${prefix}/submissions/${row.id}/request-changes`, body: { version: row.version, reason, failedItems: failed } },
          { onSuccess: () => setChanges(false) })}>Gửi yêu cầu sửa</Button>
    </Modal>
  </section>;
}
