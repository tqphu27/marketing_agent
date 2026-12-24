'use client';

import { SidebarThreads } from '@/components/page-actions';
import {
  chatAttachmentLimit, itemKindLabels, journeyStages, nextQuestionSchema, teamWorkLabels, type AssistantMessage, type ChatMessageAction, type ChatSubjectView, type MyBrand, type AssistantThread, type ItemKind, type JourneyStage,
} from '@campaign/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, FileText, Image as ImageIcon, ListChecks, Megaphone, PanelRightClose, Paperclip, Square, Store, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useMedia } from '@/components/page-actions';
import { Button, ErrorText, LinkButton, Load, Modal } from '@/components/ui';
import { api, uploadFile } from '@/lib/api';
import { ActionCardView, type CardCredit } from './cards';
import { DueChip, groupByDue, useMinute } from './due';
import { WeekSummary } from './insights';
import { streamChat } from './stream';
import { applyMention, commandIn, ComposerMenu, optionsFor, type ChatCommand, type ComposerOption } from './composer-menu';
import { NewPostButton, NewPostModal, type NewPostStart } from './new-post';
import { ProfileModal, type ProfileView } from './profile';
import { currentSubject, SubjectChip, useSubjects } from './subject';
import { loadOlder, syncThread } from './thread-sync';
import { brandInitials, brandKind, useMyBrands } from '@/features/brand/brand-switch';
import { ResearchModal } from '@/features/brand/research';
import { NewBrandButton } from '@/features/brand/survey';
import { useSession } from '@/lib/use-api';
import { useTodoPreview } from './use-todos';

const stageLabels: Record<JourneyStage, string> = { profile: 'Hồ sơ', plan: 'Kế hoạch', content: 'Nội dung', publish: 'Đăng', results: 'Kết quả' };
/** Opens the profile at its dishes; the other suggestions are sent as messages. */
const ADD_DISH = 'Thêm vào hồ sơ';
/** `kind`: what the brand mostly sells or talks about. A personal channel (`topic`) has no opening hours. */
const chipsFor = (stage: JourneyStage, kind: ItemKind): string[] => {
  const personal = kind === 'topic';
  const fresh = `${personal ? 'Thử' : 'Ra'} ${itemKindLabels[kind].toLowerCase()} mới tuần sau`;
  return {
    profile: [ADD_DISH, personal ? 'Kể một chuyện của mình' : 'Cập nhật giờ mở cửa'],
    plan: ['Lập kế hoạch tuần sau', fresh],
    content: ['Lập kế hoạch tuần sau', 'Xem kết quả'],
    publish: ['Xem kết quả', ADD_DISH],
    results: ['Lập kế hoạch tuần sau', 'Xem kết quả', ADD_DISH],
  }[stage];
};
const credits = new Intl.NumberFormat('vi-VN');
const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Ho_Chi_Minh' });
const dayLabel = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
const dayKey = (value: string) => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Spec 1 progress, folded into one chip in the chat header; the five steps open on click. */
function StageChip({ stage }: { stage: JourneyStage }) {
  const current = journeyStages.indexOf(stage);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  return <div className="ai-stage" ref={box}>
    <button type="button" className="ai-stage-chip" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="ai-stage-ring" aria-hidden style={{ '--p': `${((current + 1) / journeyStages.length) * 100}%` } as React.CSSProperties} />
      <span className="ai-stage-word">Bước </span>{current + 1}/5 · {stageLabels[stage]}<ChevronDown className="size-3.5" aria-hidden />
    </button>
    {open && <ol className="ai-stage-list" aria-label="Các bước">
      {journeyStages.map((item, index) => <li key={item} aria-current={index === current ? 'step' : undefined} data-done={index < current ? '' : undefined}>
        <span className="ai-step" aria-hidden>{index < current ? <Check className="size-3" /> : index + 1}</span>
        <span><strong>{stageLabels[item]}</strong><small>{stageHints[item]}</small></span>
      </li>)}
    </ol>}
  </div>;
}

const stageHints: Record<JourneyStage, string> = {
  profile: 'Đọc trang của bạn và xác nhận hồ sơ',
  plan: 'Lập và duyệt kế hoạch tuần',
  content: 'Làm video, ảnh, caption để bạn duyệt',
  publish: 'Bạn đăng bài theo giờ gợi ý',
  results: 'Nhập số liệu, xem báo cáo tuần',
};

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(-2).map((word) => word[0]).join('').toUpperCase();

/**
 * Where a todo opens: the brand's own chat, or (for staff) the same brand page in the admin area.
 * `pages`: whether the brand screens under /brand are open to this viewer (defaults to !staff); staff using a brand of
 * their own stay in the admin area, so links to those screens are hidden.
 */
export type TodoLinks = { card: (cardId: string) => string; all: string | null; staff: boolean; pages?: boolean; brand?: (brandId: string) => string; profile?: string; strategy?: string };
const brandHref = (id: string) => `/brand?brand=${id}`;
const brandLinks: TodoLinks = { brand: brandHref, card: (cardId) => `/brand?card=${cardId}`, all: '/brand/todos', staff: false };

export function TodoPanel({ brandId, links = brandLinks, balance, onClose, hidden, onNavigate }: { brandId: string; links?: TodoLinks; balance?: number; onClose?: () => void; hidden?: boolean; onNavigate?: () => void }) {
  const todos = useTodoPreview(brandId);
  const now = useMinute();
  const title = links.staff ? 'Thương hiệu đang cần làm' : 'Cần bạn làm';
  const pages = links.pages ?? !links.staff;
  return <aside id={onClose ? 'ai-side-panel' : undefined} className="ai-todos" aria-label="Tổng quan" aria-hidden={hidden || undefined} inert={hidden || undefined}>
    {onClose && <div className="ai-side-head">
      <strong>Tổng quan</strong>
      <Button variant="ghost" className="header-icon" aria-label="Ẩn bảng bên" title="Ẩn bảng bên" onClick={onClose}><PanelRightClose className="size-4" aria-hidden /></Button>
    </div>}
    <WeekSummary brandId={brandId} staff={!pages} />
    {balance !== undefined && <div className="ai-balance ai-side-block">
      <span>Số dư</span>
      <strong>{credits.format(balance)} credit</strong>
      {pages && <Link className="inline-link" href="/brand/billing">Chi phí</Link>}
    </div>}
    <section className="ai-side-block ai-side-todos" aria-label={title}>
    <h2>{title}{todos.data ? <span>{todos.data.total}</span> : null}</h2>
    <Load loading={todos.isLoading} error={todos.error} retry={() => void todos.refetch()}>
      {todos.data?.data.length ? groupByDue(todos.data.data, now).map(({ group, label, items }) => <section key={group} className="ai-todo-group" data-group={group}>
        <h3>{label}</h3>
        <ul>{items.map((todo) => <li key={todo.cardId}>
          <Link href={links.card(todo.cardId)} className="ai-todo" onClick={onNavigate}>
            <strong>{todo.title}</strong>
            {todo.context && <span className="ai-todo-context">{todo.context}</span>}
            <span className="ai-todo-foot">{todo.dueAt ? <DueChip at={todo.dueAt} /> : <span />}<span className="ai-todo-action">{todo.actionLabel}</span></span>
          </Link>
        </li>)}</ul>
      </section>) : <p className="ai-muted">{links.staff ? 'Thương hiệu không có việc nào đang chờ.' : 'Không có việc nào cần bạn. Hệ thống đang làm tiếp.'}</p>}
    </Load>
    {links.all && (todos.data?.total ?? 0) > 5 && <Link className="inline-link" href={links.all} onClick={onNavigate}>Xem tất cả {todos.data?.total} việc</Link>}
    </section>
  </aside>;
}

type Draft = { user: AssistantMessage | null; text: string; waiting: boolean; failed: string | null; sent: string; clientId: string; subject: ChatSubjectView | null; keepBrand: boolean; attachments: Attached[] };
/** A photo or PDF picked for the next message: uploaded as soon as it is picked, sent with the message. */
type FileKind = AssistantMessage['attachments'][number]['kind'];
type Attached = { key: string; name: string; kind: FileKind; state: 'uploading' | 'ready' | 'failed'; fileId?: string; error?: string };
const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const attachTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf', wordMime];
const attachMaxMb = 10;
const kindOfFile = (type: string): FileKind => type === 'application/pdf' ? 'pdf' : type === wordMime ? 'word' : 'image';

function AttachmentList({ files, onRemove }: {
  files: { name: string; kind: FileKind; previewUrl?: string | null; state?: Attached['state']; error?: string }[];
  onRemove?: (index: number) => void;
}) {
  if (!files.length) return null;
  return <ul className="ai-attach" aria-label="Tệp đính kèm">{files.map((file, index) => <li key={`${file.name}-${index}`} data-state={file.state}>
    {file.kind === 'image' ? <ImageIcon className="size-4" aria-hidden /> : <FileText className="size-4" aria-hidden />}
    {file.previewUrl
      ? <a className="inline-link truncate" href={file.previewUrl} target="_blank" rel="noreferrer">{file.name}</a>
      : <span className="truncate">{file.name}</span>}
    {file.state === 'uploading' && <small>Đang tải…</small>}
    {file.state === 'failed' && <small role="alert">{file.error ?? 'Không tải được'}</small>}
    {onRemove && <button type="button" className="ai-attach-remove" aria-label={`Bỏ tệp ${file.name}`} onClick={() => onRemove(index)}><X className="size-3.5" aria-hidden /></button>}
  </li>)}</ul>;
}

/**
 * The owner's chat: one conversation per brand. With several brands a list of conversations sits on the left, like a
 * messaging app; on phones the list and the open conversation take turns. The last one opened is remembered.
 */
export function AssistantHome({ focusCard, brand }: { focusCard?: string; brand?: string }) {
  const brands = useMyBrands();
  const session = useSession();
  const router = useRouter();
  const list = brands.data?.data ?? [];
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => { try { setLast(localStorage.getItem(LAST_CHAT)); } catch { /* Storage can be disabled. */ } }, []);
  const open = list.find((item) => item.id === brand) ?? (brand ? undefined : list.find((item) => item.id === last) ?? list[0]);
  useEffect(() => { if (open) try { localStorage.setItem(LAST_CHAT, open.id); } catch { /* Storage can be disabled. */ } }, [open]);
  const many = list.length > 1;
  const add = session.data?.user.role === 'brand_owner' ? <NewBrandButton variant="ghost" onCreated={(id) => router.push(`/brand?brand=${id}`)} /> : undefined;
  return <Load loading={brands.isLoading} error={brands.error} retry={() => void brands.refetch()}>
    {open && <SidebarThreads><ChatThreads brands={list} current={open.id} href={(id) => `/brand?brand=${id}`} action={add} /></SidebarThreads>}
    {open && (many
      ? <div className="chat-inbox" data-open={brand ? '' : undefined}>
        <ChatThreads brands={list} current={open.id} href={(id) => `/brand?brand=${id}`} action={add} />
        <Conversation key={open.id} brandId={open.id} focusCard={focusCard} onBack={() => router.push('/brand?list=1')} />
      </div>
      : <div className="chat-inbox" data-single=""><Conversation brandId={open.id} focusCard={focusCard} /></div>)}
  </Load>;
}

const LAST_CHAT = 'campaign-last-chat';
/** Text carried to another brand's chat when the owner wrote it in the wrong one. Kept in the tab, never in the address. */
const carriedText = (brandId: string) => `campaign-chat-draft:${brandId}`;
/** Words to be waiting in a brand's chat box when it opens next. */
export function carryText(brandId: string, text: string) {
  try { sessionStorage.setItem(carriedText(brandId), text); } catch { /* Storage can be disabled: the chat still opens. */ }
}
const OVERVIEW_PREF = 'campaign-chat-overview';

/** The list of conversations, one per brand, beside the open one. `action` sits at the list's head (e.g. add a brand). */
export function ChatThreads({ brands, current, href, action }: { brands: MyBrand[]; current: string; href: (brandId: string) => string; action?: React.ReactNode }) {
  return <nav className="chat-threads" aria-label="Cuộc trò chuyện theo thương hiệu">
    <div className="chat-threads-head"><h2 className="chat-threads-title">Trò chuyện</h2>{action}</div>
    <ul>{brands.map((item) => <li key={item.id}>
      <Link href={href(item.id)} className="chat-thread" aria-current={item.id === current ? 'true' : undefined}>
        <span className="brand-mark-square" aria-hidden>{brandInitials(item.name)}</span>
        <span className="chat-thread-text"><span className="truncate">{item.name}</span><small>{brandKind(item)}</small></span>
        {item.pendingCount > 0 && <span className="chat-thread-count" title={`${item.pendingCount} việc đang chờ bạn`}>{item.pendingCount > 99 ? '99+' : item.pendingCount}<span className="sr-only"> việc đang chờ bạn</span></span>}
      </Link>
    </li>)}</ul>
  </nav>;
}

function messagesWithCards(messages: AssistantMessage[], pendingReply?: string) {
  const replies = new Set(messages.flatMap((message) => !message.card && message.replyToId ? [message.replyToId] : []));
  const attached = new Map<string, AssistantMessage[]>();
  for (const message of messages) {
    const parent = message.card && message.replyToId;
    if (parent && replies.has(parent)) attached.set(parent, [...(attached.get(parent) ?? []), message]);
  }
  return messages.flatMap((message) => {
    const parent = message.replyToId;
    if (message.card && parent && (attached.has(parent) || parent === pendingReply)) return [];
    if (message.id === pendingReply && !replies.has(message.id)) return [];
    return [message, ...(!message.card && parent ? attached.get(parent) ?? [] : [])];
  });
}

export function Conversation({ brandId, focusCard, links, onBack }: { brandId: string; focusCard?: string; links?: TodoLinks; onBack?: () => void }) {
  const disclosureId = useId();
  const client = useQueryClient();
  const path = `/brands/${brandId}/chat`;
  const thread = useQuery<AssistantThread>({
    queryKey: [path], refetchInterval: ({ state }) => (state.data?.working ? 3000 : 15000),
    queryFn: ({ signal }) => syncThread(path, client.getQueryData<AssistantThread>([path]), signal),
  });
  const [older, setOlder] = useState<{ loading: boolean; error: unknown }>({ loading: false, error: null });
  const anchor = useRef<number | null>(null);
  const fetchOlder = useCallback(async () => {
    const current = client.getQueryData<AssistantThread>([path]);
    if (!current?.hasOlder) return false;
    setOlder({ loading: true, error: null });
    try {
      anchor.current = scroller.current ? scroller.current.scrollHeight - scroller.current.scrollTop : null;
      client.setQueryData([path], await loadOlder(path, current));
      setOlder({ loading: false, error: null });
      return true;
    } catch (error) {
      setOlder({ loading: false, error });
      return false;
    }
  }, [client, path]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [profile, setProfile] = useState<ProfileView | null>(null);
  const [text, setText] = useState('');
  const [attached, setAttached] = useState<Attached[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  // undefined: follow the conversation; null: the owner took the chip off for the next message.
  const [picked, setPicked] = useState<ChatSubjectView | null | undefined>(undefined);
  const router = useRouter();
  useEffect(() => {
    try {
      const carried = sessionStorage.getItem(carriedText(brandId));
      if (!carried) return;
      sessionStorage.removeItem(carriedText(brandId));
      setText(carried);
      box.current?.focus();
    } catch { /* Storage can be disabled. */ }
  }, [brandId]);
  const [away, setAway] = useState(false);
  // Overview (week, credit, cards waiting) opens under the header from one button, like an app's info menu; no docked side panel.
  // Wide screens: the overview is a column beside the chat, shown unless the owner hid it (remembered).
  // Narrow screens: it would cover the chat, so it opens as a popover that closes on any click outside it.
  const wide = useMedia('(min-width: 1280px)');
  const [docked, setDockedState] = useState(true);
  const [pop, setPop] = useState(false);
  const overviewRef = useRef<HTMLDivElement>(null);
  useEffect(() => { try { setDockedState(localStorage.getItem(OVERVIEW_PREF) !== 'closed'); } catch { /* Storage can be disabled. */ } }, []);
  useEffect(() => { if (wide) setPop(false); }, [wide]);
  useEffect(() => {
    if (wide || !pop) return;
    const close = (event: Event) => { if (event instanceof KeyboardEvent ? event.key === 'Escape' : !overviewRef.current?.contains(event.target as Node)) setPop(false); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, [wide, pop]);
  const overview = wide ? docked : pop;
  const setOverview = (next: boolean) => {
    if (!wide) { setPop(next); return; }
    setDockedState(next);
    try { localStorage.setItem(OVERVIEW_PREF, next ? 'open' : 'closed'); } catch { /* Storage can be disabled. */ }
  };
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const controller = useRef<AbortController | null>(null);
  const messages = messagesWithCards(thread.data?.messages ?? [], draft?.waiting ? draft.user?.id : undefined);
  const stage = thread.data?.stage ?? 'profile';
  const usualKind = thread.data?.usualKind ?? 'product';
  const itemWord = itemKindLabels[usualKind].toLowerCase();
  const working = draft ? null : thread.data?.working ?? null;
  const streaming = Boolean(draft?.waiting);
  const planExhausted = thread.data?.planExhausted ?? false;
  const billingHref = links && !(links.pages ?? !links.staff) ? null : `/brand/billing?brand=${brandId}`;
  const plansHref = billingHref?.replace('/billing', '/billing/plans');
  const credit = thread.data?.creditFree === undefined ? undefined : { balance: thread.data.balance, free: thread.data.creditFree, href: billingHref };
  const subject = picked === undefined ? currentSubject(messages) : picked;

  const toBottom = useCallback((smooth = false) => {
    const node = scroller.current;
    if (node) node.scrollTo({ top: node.scrollHeight, behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' });
  }, []);
  useLayoutEffect(() => {
    const node = scroller.current;
    if (anchor.current !== null && node) {
      node.scrollTop = node.scrollHeight - anchor.current;
      anchor.current = null;
      return;
    }
    if (!away) toBottom();
  }, [messages.length, draft?.text, draft?.user, working, away, toBottom]);
  const showCard = async (cardId: string, cancelled: () => boolean = () => false) => {
    // The card may sit further back than the newest page: load older pages until it shows (bounded).
    for (let page = 0; page < 10 && !cancelled() && !document.getElementById(`card-${cardId}`); page += 1) {
      if (!await fetchOlder()) break;
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    if (cancelled()) return;
    setAway(true);
    document.getElementById(`card-${cardId}`)?.scrollIntoView({ block: 'center' });
  };
  useEffect(() => {
    if (!focusCard || !thread.data) return;
    let cancelled = false;
    void showCard(focusCard, () => cancelled);
    return () => { cancelled = true; };
  }, [focusCard, Boolean(thread.data)]); // eslint-disable-line react-hooks/exhaustive-deps -- run once per focus target, not on every poll
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, 6 * 24 + 16)}px`;
  }, [text]);

  /** A retry passes the failed draft's clientId so the server reuses the stored message instead of storing it twice. */
  async function pick(list: FileList | null) {
    const room = chatAttachmentLimit - attached.length;
    const files = Array.from(list ?? []);
    if (picker.current) picker.current.value = '';
    const entries = files.slice(0, Math.max(0, room)).map((picked): [File, Attached] => {
      const key = crypto.randomUUID();
      const extension = picked.name.toLowerCase().split('.').at(-1);
      const known = extension === 'heic' || extension === 'heif' ? `image/${extension}` : extension === 'docx' ? wordMime : picked.type;
      const file = picked.type === known ? picked : new File([picked], picked.name, { type: known, lastModified: picked.lastModified });
      const bad = !attachTypes.includes(file.type) ? 'Chỉ gửi được ảnh JPG, PNG, WebP, HEIC, HEIF, PDF hoặc Word (.docx).' : file.size > attachMaxMb * 1024 * 1024 ? `Tệp tối đa ${attachMaxMb} MB.` : undefined;
      return [file, { key, name: file.name.slice(0, 80), kind: kindOfFile(file.type), state: bad ? 'failed' : 'uploading', ...(bad && { error: bad }) }];
    });
    setAttached((current) => [...current, ...entries.map(([, item]) => item)]);
    await Promise.all(entries.filter(([, item]) => item.state === 'uploading').map(async ([file, item]) => {
      try {
        const fileId = await uploadFile(file, 'chat', () => undefined);
        setAttached((current) => current.map((row) => (row.key === item.key ? { ...row, state: 'ready', fileId } : row)));
      } catch (error) {
        setAttached((current) => current.map((row) => (row.key === item.key ? { ...row, state: 'failed', error: error instanceof Error ? error.message : 'Không tải được' } : row)));
      }
    }));
  }
  const ready = attached.filter((item) => item.state === 'ready');
  const uploading = attached.some((item) => item.state === 'uploading');

  async function send(body: string, retryOf?: Draft, keepBrand = retryOf?.keepBrand ?? false) {
    const value = body.trim();
    const files = retryOf ? retryOf.attachments : ready;
    if ((!value && !files.length) || streaming || planExhausted || (!retryOf && uploading)) return;
    const clientId = retryOf?.clientId ?? crypto.randomUUID();
    const about = retryOf ? retryOf.subject : subject;
    controller.current = new AbortController();
    setText('');
    if (!retryOf) setAttached(attached.filter((item) => item.state === 'uploading'));
    setAway(false);
    setDraft({ user: null, text: '', waiting: true, failed: null, sent: value, clientId, subject: about, keepBrand, attachments: files });
    const buffered = reducedMotion();
    let reply = '';
    try {
      await streamChat(brandId, { text: value, clientId, attachments: files.flatMap((item) => (item.fileId ? [{ fileId: item.fileId, name: item.name }] : [])), subject: about && { type: about.type, id: about.id }, ...(keepBrand ? { keepBrand } : {}) }, {
        onUser: (message) => setDraft((current) => current && { ...current, user: message }),
        onText: (delta) => { reply += delta; if (!buffered) setDraft((current) => current && { ...current, text: reply }); },
        onReset: () => { reply = ''; if (!buffered) setDraft((current) => current && { ...current, text: '' }); },
        onDone: () => { if (buffered) setDraft((current) => current && { ...current, text: reply }); },
      }, controller.current.signal);
      await Promise.all([path, `${path}/subjects`, `/brands/${brandId}/todos`].map((key) => client.invalidateQueries({ queryKey: [key] })));
      setDraft(null);
      setPicked(undefined);
    } catch (error) {
      if (controller.current?.signal.aborted) { await client.invalidateQueries({ queryKey: [path] }); setDraft(null); return; }
      setDraft((current) => current && { ...current, waiting: false, failed: error instanceof Error ? error.message : 'Không gửi được. Thử lại.' });
    }
  }

  // "@" points at a post, a plan or something in the profile; "/" hands over a job. Both only press what already has a
  // button, so they work with the chat's model off and with no chat turns left.
  const listId = useId();
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [menuClosed, setMenuClosed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [newPost, setNewPost] = useState<NewPostStart | null>(null);
  const [researching, setResearching] = useState(false);
  // /edit with several posts waiting: the note is kept while the owner picks which one.
  const [revising, setRevising] = useState<{ note: string } | null>(null);
  const [asked, setAsked] = useState<{ cardId: string; note: string } | null>(null);
  const typing = /[@/]/.test(text) || revising !== null;
  const subjects = useSubjects(brandId, typing && (thread.data?.canWrite ?? false));
  const waiting = (subjects.data?.data ?? []).filter((item) => item.reviewCardId);
  const options: ComposerOption[] = menuClosed ? [] : revising ? waiting.map((item) => ({ type: 'subject', item })) : optionsFor(text, caret, subjects.data?.data ?? []);
  const at = Math.min(active, options.length - 1);
  const clearBox = () => { setText(''); setCaret(0); setActive(0); };
  const revise = (cardId: string, note: string) => {
    setRevising(null);
    clearBox();
    setAsked({ cardId, note });
    void showCard(cardId);
  };
  async function runCommand(command: ChatCommand, rest: string) {
    setNotice(null);
    if (command === 'post') {
      clearBox();
      setNewPost({ ...(subject?.type === 'item' ? { itemId: subject.id } : {}), ...(rest ? { about: rest } : {}) });
      return;
    }
    if (command === 'research') { clearBox(); setResearching(true); return; }
    // The list may be older than the last card: ask again before saying there is nothing to change.
    const { data, error } = await subjects.refetch();
    if (!data) { setNotice(error instanceof Error ? error.message : 'Không tải được danh sách bài. Thử lại.'); return; }
    const open = data.data.filter((item) => item.reviewCardId);
    const chosen = subject?.type === 'post' ? open.find((item) => item.id === subject.id) : open.length === 1 ? open[0] : undefined;
    if (chosen?.reviewCardId) { revise(chosen.reviewCardId, rest); return; }
    if (!open.length) { setNotice('Chưa có bài nào đang chờ bạn duyệt để sửa.'); return; }
    setNotice(subject?.type === 'post' ? `Bài «${subject.label}» không ở bước chờ duyệt nên chưa sửa được. Chọn một bài khác:` : 'Bạn muốn sửa bài nào?');
    setActive(0);
    setMenuClosed(false);
    setRevising({ note: rest });
  }
  const choose = (option: ComposerOption) => {
    box.current?.focus();
    if (option.type === 'command') { void runCommand(option.command.id, ''); return; }
    if (revising) { setNotice(null); if (option.item.reviewCardId) revise(option.item.reviewCardId, revising.note); return; }
    const { type, id, label, itemKind } = option.item;
    setPicked({ type, id, label, ...(itemKind ? { itemKind } : {}) });
    const next = applyMention(text, caret);
    setText(next.text);
    setCaret(next.caret);
    requestAnimationFrame(() => box.current?.setSelectionRange(next.caret, next.caret));
  };
  const submit = () => {
    const command = commandIn(text);
    if (command) { void runCommand(command.id, command.rest); return; }
    if (planExhausted) { if (text.trim()) setNotice('Tin này chưa gửi được. Bạn vẫn gõ / để giao việc.'); return; }
    if (!text.trim() && !ready.length) { box.current?.focus(); return; }
    void send(text);
  };

  const onScroll = () => {
    const node = scroller.current;
    if (!node) return;
    setAway(node.scrollHeight - node.scrollTop - node.clientHeight > 80);
    if (node.scrollTop < 40 && !older.loading && thread.data?.hasOlder) void fetchOlder();
  };
  const canWrite = thread.data?.canWrite ?? false;
  const askNext = useMutation({
    mutationFn: async () => nextQuestionSchema.parse(await api(`${path}/next-question`, { method: 'POST' })),
    onSuccess: async ({ cardId }) => {
      await Promise.all([path, `/brands/${brandId}/todos`].map((key) => client.invalidateQueries({ queryKey: [key] })));
      if (cardId) await showCard(cardId);
    },
  });
  const onAction = (action: ChatMessageAction, choice: 'open' | 'keep') => {
    if (action.type === 'open_card') { void showCard(action.cardId); return; }
    if (action.type === 'ask_next') { askNext.mutate(); return; }
    if (action.type === 'open_strategy' || action.type === 'open_billing') return;
    if (choice === 'keep') { void send(action.text, undefined, true); return; }
    carryText(action.brandId, action.text);
    router.push((links?.brand ?? brandHref)(action.brandId));
  };

  return <div className="ai-home" data-panel="closed" data-docked={wide && docked ? '' : undefined}>
    <section className="ai-chat" aria-label="Trò chuyện">
      <header className="ai-head">
        {onBack && <button type="button" className="chat-back header-icon" aria-label="Về danh sách đoạn chat" onClick={onBack}><ChevronLeft className="size-5" aria-hidden /></button>}
        <span className="ai-avatar" aria-hidden>{thread.data ? brandInitials(thread.data.brandName) : ''}</span>
        <div className="ai-head-title">
          <strong title={thread.data?.brandName}>{thread.data?.brandName ?? 'Trò chuyện'}</strong>
          <span>Đội marketing của bạn</span>
        </div>
        <StageChip stage={stage} />
        {thread.data && (links && !(links.pages ?? !links.staff)
          ? <span className="ai-head-credit" title="Số dư credit hiện có">{credits.format(thread.data.balance)} credit</span>
          : <Link className="ai-head-credit" href="/brand/billing" title="Số dư credit hiện có, xem chi phí">{credits.format(thread.data.balance)} credit</Link>)}
        {thread.data?.canWrite && <Button variant="ghost" className="header-icon" aria-label="Hồ sơ" title={`Hồ sơ: ${itemWord}, ${usualKind === 'topic' ? '' : 'địa chỉ, '}chuyện thật`} aria-haspopup="dialog"
          onClick={() => setProfile('overview')}><Store className="size-4" aria-hidden /></Button>}
        <div className="ai-overview" ref={overviewRef}>
          <Button variant="ghost" className="header-icon ai-panel-toggle" aria-label="Tổng quan" title="Tổng quan" aria-expanded={overview} aria-haspopup="dialog"
            data-active={overview || undefined} onClick={() => setOverview(!overview)}><ListChecks className="size-4" aria-hidden /></Button>
          {!wide && pop && <div className="ai-overview-pop" role="dialog" aria-label="Tổng quan">
            <TodoPanel brandId={brandId} links={links} balance={thread.data?.balance} onNavigate={() => setPop(false)} />
          </div>}
        </div>
      </header>
      <p id={disclosureId} className="ai-disclosure">Bạn đang trò chuyện với trợ lý AI.</p>
      <div className="ai-scroll" ref={scroller} onScroll={onScroll} role="log" aria-live="polite" aria-label="Tin nhắn">
        <div className="ai-thread">
        <Load loading={thread.isLoading} error={thread.error} retry={() => void thread.refetch()}>
          {thread.data?.hasOlder && <div className="ai-older">
            <Button variant="ghost" pending={older.loading} onClick={() => void fetchOlder()}>Xem tin cũ hơn</Button>
            <ErrorText error={older.error} />
          </div>}
          {messages.map((message, index) => {
            const previous = messages[index - 1];
            const newDay = !previous || dayKey(previous.createdAt) !== dayKey(message.createdAt);
            const follows = !newDay && sameRun(previous, message);
            return <div key={message.id} className="ai-row" data-role={message.role} data-follows={follows ? '' : undefined}>
              {newDay && <p className="ai-day"><span>{dayLabel.format(new Date(message.createdAt))}</span></p>}
              <Bubble message={message} brandId={brandId} readOnly={!canWrite} showTime={!sameRun(message, messages[index + 1])} first={!follows} credit={credit} asked={asked && message.card?.id === asked.cardId ? asked : undefined} />
              {message.action && canWrite && <MessageAction action={message.action} billing={billingHref} brandName={thread.data?.brandName ?? ''} strategy={links?.strategy ?? `/brand/strategy?brand=${brandId}`} latest={index === messages.length - 1 && !draft} pending={askNext.isPending} onAction={onAction} />}
              {message.action?.type === 'ask_next' && index === messages.length - 1 && <ErrorText error={askNext.error} />}
            </div>;
          })}
          {working && <p className="ai-progress ai-working">{teamWorkLabels[working]}<span className="ai-bar" aria-hidden /></p>}
          {draft && <>
            {!draft.user && <div className="ai-msg" data-role="user">{draft.sent && <p>{draft.sent}</p>}<AttachmentList files={draft.attachments} /></div>}
            {draft.user && <Bubble message={draft.user} brandId={brandId} readOnly={!canWrite} showTime />}
            {draft.waiting && <div className="ai-msg" data-role="assistant">
              {draft.text ? <p>{draft.text}</p> : <p className="ai-progress">Đang soạn câu trả lời<span className="ai-bar" aria-hidden /></p>}
            </div>}
            {draft.failed && <p className="ai-failed" role="alert">{draft.failed} <button type="button" className="inline-link" onClick={() => void send(draft.sent, draft)}>Thử lại</button></p>}
          </>}
        </Load>
        </div>
      </div>
      {away && <button type="button" className="ai-jump ui-button ui-secondary" onClick={() => { setAway(false); toBottom(true); }}><ArrowDown className="size-4" aria-hidden />Xuống mới nhất</button>}
      {canWrite ? <div className="ai-compose"><div className="ai-thread">
        <ul className="ai-chips" aria-label="Gợi ý nhanh"><li className="ai-subject-item"><SubjectChip brandId={brandId} value={subject} onChange={setPicked} disabled={streaming} /></li><li><NewPostButton brandId={brandId} disabled={streaming} /></li>{chipsFor(stage, usualKind).slice(0, 3).map((chip) => <li key={chip}>
          <button type="button" className="ai-chip" disabled={streaming || (planExhausted && chip !== ADD_DISH)} onClick={() => chip === ADD_DISH ? setProfile('dishes') : void send(chip)}>{chip}</button>
        </li>)}</ul>
        <AttachmentList files={attached} onRemove={(index) => setAttached((current) => current.filter((_, at) => at !== index))} />
        {planExhausted && <p className="text-sm text-muted" role="status">Phần dùng của gói đã hết nên đội tạm dừng trò chuyện, bài mới có thể phải chờ. Bạn vẫn xử lý được <Link className="inline-link" href={links?.all ?? '/brand/todos'}>việc đang chờ</Link>, sửa hồ sơ và ghi số liệu.</p>}
        {planExhausted && plansHref && <LinkButton href={plansHref} variant="primary" className="self-start justify-self-start">Chọn gói để dùng tiếp</LinkButton>}
        {!planExhausted && thread.data?.planLow && <p className="text-sm text-muted" role="status">Phần dùng của gói sắp hết. Khi hết, đội sẽ tạm dừng trò chuyện.{plansHref && <> <Link className="inline-link" href={plansHref}>Xem các gói</Link></>}</p>}
        {notice && <p className="text-sm text-muted" role="status">{notice}</p>}
        <form className="ai-composer" onSubmit={(event) => { event.preventDefault(); submit(); }}>
          {options.length > 0 && <ComposerMenu id={listId} options={options} active={at} onPick={choose} label={revising ? 'Chọn bài cần sửa' : options[0].type === 'command' ? 'Giao việc nhanh' : 'Chọn mục để nói về'} />}
          <input ref={picker} type="file" hidden multiple accept={[...attachTypes, '.heic', '.heif', '.docx'].join(',')} onChange={(event) => void pick(event.currentTarget.files)} />
          <button type="button" className="ai-attach-button" aria-label="Đính kèm ảnh hoặc tài liệu" title="Đính kèm ảnh hoặc tài liệu" disabled={streaming || planExhausted || attached.length >= chatAttachmentLimit} onClick={() => picker.current?.click()}><Paperclip className="size-4" aria-hidden /></button>
          <textarea ref={box} className="ai-composer-input" rows={1} value={text} aria-label="Nội dung tin nhắn" aria-describedby={disclosureId} placeholder={planExhausted ? 'Gõ / để giao việc' : thread.data ? `Nhắn cho đội của ${thread.data.brandName}` : 'Nhắn cho đội'}
            aria-autocomplete="list" aria-controls={options.length ? listId : undefined} aria-activedescendant={options.length ? `${listId}-${at}` : undefined}
            title={`Gõ @ để chọn bài, ${itemWord} hay kế hoạch; gõ / để giao việc`}
            onChange={(e) => { setText(e.currentTarget.value); setCaret(e.currentTarget.selectionStart); setActive(0); setMenuClosed(false); setNotice(null); setRevising(null); }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (options.length) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive((at + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length); return; }
                if (e.key === 'Escape') { e.preventDefault(); setMenuClosed(true); setRevising(null); setNotice(null); return; }
                if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); choose(options[at]); return; }
              }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
            }} />
          {streaming
            ? <Button type="button" className="ai-send" onClick={() => controller.current?.abort()}><Square className="size-3.5" aria-hidden />Dừng</Button>
            : <Button type="submit" variant="primary" className="ai-send" data-empty={text.trim() || ready.length ? undefined : ''} disabled={!commandIn(text) && (uploading || planExhausted)} aria-label="Gửi"><ArrowUp className="size-4" aria-hidden /></Button>}
        </form>
        <ErrorText error={thread.error} />
        <NewPostModal brandId={brandId} open={newPost !== null} setOpen={(open) => { if (!open) setNewPost(null); }} start={newPost ?? undefined} />
        <ResearchModal brandId={brandId} open={researching} setOpen={setResearching} />
      </div></div> : thread.data && <p className="ai-muted ai-readonly">Chế độ chỉ đọc: bạn xem được cuộc trò chuyện nhưng không gửi tin hay xử lý thẻ thay họ.</p>}
    </section>
    {wide && docked && <TodoPanel brandId={brandId} links={links} />}
    <ProfileModal pageHref={links?.profile ?? `/brand/profile?brand=${brandId}`} brandId={brandId} view={profile} setView={setProfile} />
  </div>;
}


/** Messages from the same side and person within five minutes read as one run: the time shows once, at its end. */
const RUN_MS = 5 * 60_000;
function sameRun(a: AssistantMessage | undefined, b: AssistantMessage | undefined) {
  if (!a || !b || a.role !== b.role || a.author !== b.author || dayKey(a.createdAt) !== dayKey(b.createdAt)) return false;
  return Math.abs(new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()) <= RUN_MS;
}

/** The buttons under a message: go to the brand the owner probably meant (or stay), or jump to the card or the strategy it talks about. */
function MessageAction({ action, brandName, strategy, billing, latest, pending, onAction }: { action: ChatMessageAction; brandName: string; strategy: string; billing: string | null; latest: boolean; pending: boolean; onAction: (action: ChatMessageAction, choice: 'open' | 'keep') => void }) {
  if (action.type === 'open_card') return <div className="ai-msg-actions"><Button variant="secondary" onClick={() => onAction(action, 'open')}>{action.label}</Button></div>;
  if (action.type === 'open_strategy') return <div className="ai-msg-actions"><Link className="inline-link ai-msg-link" href={strategy}>Xem chiến lược</Link></div>;
  if (action.type === 'open_billing') return billing && <div className="ai-msg-actions"><Link className="inline-link ai-msg-link" href={billing}>Xem Chi phí</Link></div>;
  // Only the newest question is still open; an older one has been settled by what came after it.
  if (!latest) return null;
  if (action.type === 'ask_next') return <div className="ai-msg-actions"><Button variant="secondary" pending={pending} onClick={() => onAction(action, 'open')}>Trả lời tiếp</Button></div>;
  return <div className="ai-msg-actions">
    <Button variant="secondary" onClick={() => onAction(action, 'open')}>Mở {action.brandName}</Button>
    <Button variant="ghost" onClick={() => onAction(action, 'keep')}>Không, nhắn cho {brandName}</Button>
  </div>;
}

function Bubble({ message, brandId, readOnly, showTime, first = true, asked, credit }: { message: AssistantMessage; brandId: string; readOnly: boolean; showTime: boolean; first?: boolean; asked?: { note: string }; credit?: CardCredit }) {
  const who = message.role === 'user' ? (message.mine ? null : message.author) : null;
  return <div className="ai-msg" data-role={message.role} id={message.card ? `card-${message.card.id}` : undefined}>
    {message.role === 'assistant' && first && <div className="ai-msg-head"><span className="ai-avatar" data-team aria-hidden><Megaphone className="size-3.5" /></span><strong>Đội marketing</strong></div>}
    {message.text && <p>{message.text}</p>}
    <AttachmentList files={message.attachments} />
    {message.card && <ActionCardView card={message.card} brandId={brandId} readOnly={readOnly} asked={asked} credit={credit} />}
    {showTime && <time className="ai-time" dateTime={message.createdAt}>{who ? `${who} · ` : ''}{clock.format(new Date(message.createdAt))}</time>}
  </div>;
}

