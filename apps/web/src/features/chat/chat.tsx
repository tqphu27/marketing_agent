'use client';

import { chatMessageSchema, chatThreadSchema, type ChatThread } from '@campaign/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Send } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { Empty, ErrorText, Load, PageHeader, StatusBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { useApiAction } from '@/lib/use-api';

const POLL_MS = 8000;
const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Ho_Chi_Minh' });
const day = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
const dayKey = (value: string) => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
const initials = (name: string) => name.trim().split(/\s+/).slice(-2).map((part) => part[0]).join('').toUpperCase();

export function ChatPage({ initialTask }: { initialTask?: string }) {
  const [selected, setSelected] = useState<string | undefined>(initialTask);
  const [filter, setFilter] = useState('');
  const threads = useQuery({
    queryKey: ['/chat/threads'], queryFn: ({ signal }) => api('/chat/threads', { schema: z.array(chatThreadSchema), signal }), refetchInterval: POLL_MS,
  });
  const visible = useMemo(() => {
    const term = filter.trim().toLowerCase();
    return (threads.data ?? []).filter((item) => !term || `${item.counterpart} ${item.campaignName}`.toLowerCase().includes(term));
  }, [threads.data, filter]);
  const current = threads.data?.find((item) => item.taskId === selected);

  return <>
    <PageHeader title="Tin nhắn" description="Trao đổi trực tiếp về từng công việc đã nhận." />
    <Load loading={threads.isLoading} error={threads.error} retry={() => void threads.refetch()}>
      {threads.data?.length ? <div className="chat-layout" data-open={current ? '' : undefined}>
        <aside className="chat-list" aria-label="Danh sách trao đổi">
          <input className="control" type="search" placeholder="Tìm người hoặc chiến dịch" aria-label="Tìm trao đổi" value={filter} onChange={(e) => setFilter(e.currentTarget.value)} />
          <ul>{visible.map((item) => <li key={item.taskId}>
            <button type="button" className="chat-thread" aria-current={item.taskId === selected ? 'true' : undefined} onClick={() => setSelected(item.taskId)}>
              <span aria-hidden className="chat-avatar">{initials(item.counterpart)}</span>
              <span className="chat-thread-text">
                <span className="chat-thread-name">{item.counterpart}</span>
                <span className="chat-thread-campaign">{item.campaignName}</span>
                <span className="chat-thread-last" data-unread={item.unread ? '' : undefined}>{item.lastMessage ? `${item.lastMessage.mine ? 'Bạn: ' : ''}${item.lastMessage.body}` : 'Chưa có tin nhắn'}</span>
              </span>
              {item.unread > 0 && <span className="unread-count"><span aria-hidden>{item.unread > 99 ? '99+' : item.unread}</span><span className="sr-only">{item.unread} tin chưa đọc</span></span>}
            </button>
          </li>)}</ul>
          {!visible.length && <p className="chat-none">Không tìm thấy trao đổi nào.</p>}
        </aside>
        {current ? <Conversation thread={current} onBack={() => setSelected(undefined)} key={current.taskId} />
          : <section className="chat-pane chat-empty" aria-label="Cuộc trò chuyện"><p>Chọn một cuộc trò chuyện ở bên trái.</p></section>}
      </div> : <Empty text="Chưa có công việc nào để trao đổi. Cuộc trò chuyện mở ra khi người sáng tạo nhận việc." />}
    </Load>
  </>;
}

function Conversation({ thread, onBack }: { thread: ChatThread; onBack: () => void }) {
  const path = `/chat/tasks/${thread.taskId}/messages`;
  const messages = useQuery({ queryKey: [path], queryFn: ({ signal }) => api(path, { schema: z.array(chatMessageSchema), signal }), refetchInterval: POLL_MS });
  const [text, setText] = useState('');
  const send = useApiAction();
  const end = useRef<HTMLDivElement>(null);
  const count = messages.data?.length ?? 0;
  const cache = useQueryClient();
  useEffect(() => {
    if (!messages.dataUpdatedAt) return;
    void cache.invalidateQueries({ queryKey: ['/chat/threads'] });
    void cache.invalidateQueries({ queryKey: ['/chat/unread'] });
  }, [messages.dataUpdatedAt, cache]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [count]);

  function submit() {
    const body = text.trim();
    if (!body || send.isPending) return;
    send.mutate({ path, body: { body } }, { onSuccess: () => setText('') });
  }

  return <section className="chat-pane" aria-label={`Trao đổi với ${thread.counterpart}`}>
    <header className="chat-head">
      <button type="button" className="chat-back ui-button ui-ghost" onClick={onBack} aria-label="Quay lại danh sách"><ArrowLeft className="size-4" aria-hidden /></button>
      <div className="min-w-0"><h2>{thread.counterpart}</h2><p>{thread.campaignName}</p></div>
      <StatusBadge status={thread.status} />
    </header>
    <div className="chat-scroll" role="log" aria-live="polite" aria-label="Tin nhắn">
      <Load loading={messages.isLoading} error={messages.error} retry={() => void messages.refetch()}>
        {messages.data?.length ? messages.data.map((item, index, all) => <div key={item.id}>
          {(index === 0 || dayKey(all[index - 1].createdAt) !== dayKey(item.createdAt)) && <p className="chat-day">{day.format(new Date(item.createdAt))}</p>}
          <div className="chat-row" data-mine={item.mine ? '' : undefined}>
            <p className="chat-bubble">{item.body}</p>
            <time dateTime={item.createdAt}>{item.mine ? '' : `${item.author} · `}{clock.format(new Date(item.createdAt))}</time>
          </div>
        </div>) : <p className="chat-none">Chưa có tin nhắn. Hãy gửi lời chào đầu tiên.</p>}
      </Load>
      <div ref={end} />
    </div>
    {thread.canSend ? <form className="chat-compose" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <ErrorText error={send.error} />
      <div>
        <textarea className="control" rows={1} maxLength={2000} placeholder={`Nhắn cho ${thread.counterpart}`} aria-label="Nội dung tin nhắn" value={text}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
        <button type="submit" className="ui-button ui-primary" disabled={!text.trim() || send.isPending}><Send className="size-4" aria-hidden />Gửi</button>
      </div>
      <p className="chat-hint">Enter để gửi, Shift + Enter để xuống dòng.</p>
    </form> : <p className="chat-closed">Công việc này đã đóng trao đổi.</p>}
  </section>;
}
