'use client';

import { APP_NAME, pageResponseSchema, taskResponseSchema, type Role } from '@campaign/shared';
import {
  ArrowUpRight, Bell, ChevronsUpDown, BriefcaseBusiness, CalendarDays, CalendarHeart, ChartNoAxesColumnIncreasing, ClipboardCheck, Coins, Compass, ContactRound, FolderOpen, History,
  Images, Inbox, LayoutDashboard, ListTodo, LogOut, Megaphone, Menu, MessagesSquare, Moon, PanelLeftClose, PanelLeftOpen,
  Settings, ShieldCheck, SlidersHorizontal, Store, Sun, UserRound, UsersRound, Wallet, Workflow, BrainCircuit, BookOpen, UtensilsCrossed, type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { chatUnreadSchema } from '@campaign/shared';
import { ApiFailure, api } from '@/lib/api';
import { useBrandChoice, useMyBrands } from '@/features/brand/brand-switch';
import { creatorMarket } from '@/lib/features';
import { roleHome } from '@/lib/format';
import { useApi, useApiAction, useSession } from '@/lib/use-api';
import { Button, ErrorText, Forbidden, LinkButton, Load, Modal } from './ui';
import { useMedia } from './page-actions';

type Area = 'brand' | 'creator' | 'admin';
type Item = { path: string; title: string; icon: LucideIcon; roles?: Role[]; hidden?: boolean; market?: boolean; assistant?: boolean };
type Group = { label?: string; items: Item[] };
const nav: Record<Area, Group[]> = {
  brand: [{ items: [
    { path: '/brand', title: 'dashboard', icon: LayoutDashboard, market: true },
    { path: '/brand', title: 'chat', icon: MessagesSquare, assistant: true },
    { path: '/brand/todos', title: 'todos', icon: ListTodo, assistant: true },
    { path: '/brand/plan', title: 'plan', icon: CalendarDays, assistant: true },
    { path: '/brand/content', title: 'content', icon: Images, assistant: true },
    { path: '/brand/library', title: 'library', icon: FolderOpen, assistant: true },
    { path: '/brand/results', title: 'results', icon: ChartNoAxesColumnIncreasing, assistant: true },
    { path: '/brand/billing', title: 'billing', icon: Coins, assistant: true },
    { path: '/brand/profile', title: 'brandProfile', icon: Store, assistant: true },
    { path: '/brand/strategy', title: 'strategy', icon: Compass, assistant: true },
  ] }, { label: 'Chiến dịch', items: [
    { path: '/brand/campaigns', title: 'campaigns', icon: Megaphone, market: true },
    { path: '/brand/reviews', title: 'reviews', icon: ClipboardCheck, market: true },
    { path: '/brand/messages', title: 'messages', icon: MessagesSquare, market: true },
    { path: '/brand/reports', title: 'reports', icon: ChartNoAxesColumnIncreasing, market: true },
  ] }, { label: 'Tài khoản', items: [
    { path: '/brand/settings', title: 'brandSettings', icon: Settings },
  ] }],
  creator: [{ items: [
    { path: '/creator', title: 'jobs', icon: BriefcaseBusiness },
    { path: '/creator/tasks', title: 'tasks', icon: ListTodo },
    { path: '/creator/messages', title: 'messages', icon: MessagesSquare, hidden: true },
    { path: '/creator/earnings', title: 'earnings', icon: Wallet },
    { path: '/creator/profile', title: 'profile', icon: UserRound },
  ] }],
  admin: [{ items: [
    { path: '/admin/my-brand', title: 'myBrand', icon: UtensilsCrossed, roles: ['ops', 'admin'] },
    { path: '/admin/my-brand/profile', title: 'brandProfile', icon: Store, roles: ['ops', 'admin'] },
    { path: '/admin/my-brand/strategy', title: 'strategy', icon: Compass, roles: ['ops', 'admin'] },
    { path: '/admin/my-brand/billing', title: 'billing', icon: Coins, roles: ['ops', 'admin'] },
  ] }, { label: 'Xử lý', items: [
    { path: '/admin', title: 'queue', icon: Inbox, roles: ['ops', 'admin'], market: true },
    { path: '/admin/verifications', title: 'verify', icon: ShieldCheck, roles: ['ops', 'admin'], market: true },
    { path: '/admin/campaigns', title: 'campaigns', icon: Megaphone, roles: ['ops', 'admin'], market: true },
    { path: '/admin/disputes', title: 'disputes', icon: MessagesSquare, roles: ['ops', 'admin'], market: true },
    { path: '/admin/payouts', title: 'payouts', icon: Wallet, roles: ['finance', 'admin'], market: true },
  ] }, { label: 'Làm nội dung', items: [
    { path: '/admin/brain', title: 'brain', icon: BrainCircuit, roles: ['ops', 'admin'] },
    { path: '/admin/knowledge', title: 'knowledge', icon: BookOpen, roles: ['ops', 'admin'] },
    { path: '/admin/runs', title: 'runs', icon: Workflow, roles: ['ops', 'admin'] },
    { path: '/admin/occasions', title: 'occasions', icon: CalendarHeart, roles: ['ops', 'admin'] },
  ] }, { label: 'Quản trị', items: [
    { path: '/admin/brands', title: 'brands', icon: Store, roles: ['ops', 'admin'] },
    { path: '/admin/users', title: 'users', icon: UsersRound, roles: ['ops', 'admin'] },
    { path: '/admin/settings', title: 'brandSettings', icon: SlidersHorizontal, roles: ['admin'] },
    { path: '/admin/audit', title: 'audit', icon: History },
    { path: '/admin/leads', title: 'leads', icon: ContactRound },
    { path: '/admin/security', title: 'security', icon: ShieldCheck },
    { path: '/admin/billing', title: 'payments', icon: Wallet, roles: ['finance', 'admin'] },
  ] }],
};
const areaLabel = { brand: 'Thương hiệu', creator: 'Người sáng tạo', admin: 'Vận hành' };
const allowed: Record<Area, Role[]> = {
  brand: ['brand_owner', 'brand_member'], creator: ['creator'], admin: ['ops', 'finance', 'admin'],
};

export function BrandMark() {
  return <Link href="/" className="brand-wordmark inline-flex min-h-11 items-center gap-2 whitespace-nowrap font-semibold tracking-tight">
    <span className="brand-mark grid size-6 shrink-0 place-items-center rounded-md text-brand"><ArrowUpRight className="size-4" aria-hidden /></span>
    <span>{APP_NAME}</span>
  </Link>;
}

function useDarkTheme() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.dataset.theme === 'dark'), []);
  const toggle = () => {
    const theme = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('campaign-theme', theme); } catch { /* Storage can be disabled. */ }
    setDark(!dark);
  };
  return [dark, toggle] as const;
}

/** The account card at the foot of the sidebar; a click opens notifications, theme, settings and sign-out. */
function AccountMenu({ name, detail, folded, settingsHref, onNotices, onSignOut, signingOut, extra }: {
  name: string; detail: string; folded: boolean; settingsHref?: string; onNotices: () => void; onSignOut: () => void; signingOut: boolean; extra?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [dark, toggleDark] = useDarkTheme();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => { if (event instanceof KeyboardEvent ? event.key === 'Escape' : !ref.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  const initials = name.trim().split(/\s+/).slice(-2).map((part) => part[0]).join('');
  return <div className="account-menu" ref={ref}>
    {open && <div className="account-popover" role="menu" aria-label="Tài khoản">
      <div className="account-popover-head"><span className="truncate font-medium">{name}</span><span className="truncate text-xs text-muted">{detail}</span></div>
      <button type="button" role="menuitem" onClick={() => { setOpen(false); onNotices(); }}><Bell className="size-4" aria-hidden />Thông báo</button>
      {extra}
      <button type="button" role="menuitem" onClick={toggleDark}>{dark ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}{dark ? 'Giao diện sáng' : 'Giao diện tối'}</button>
      {settingsHref && <Link role="menuitem" href={settingsHref} onClick={() => setOpen(false)}><Settings className="size-4" aria-hidden />Cài đặt</Link>}
      <button type="button" role="menuitem" className="account-signout" disabled={signingOut} onClick={onSignOut}><LogOut className="size-4" aria-hidden />Đăng xuất</button>
    </div>}
    <button type="button" className="account-card" aria-haspopup="menu" aria-expanded={open} title={folded ? name : undefined} onClick={() => setOpen(!open)}>
      <span aria-hidden className="workspace-avatar">{initials}</span>
      {!folded && <span className="sidebar-user-text"><span className="truncate text-sm font-medium">{name}</span><span className="truncate text-xs text-muted">{detail}</span></span>}
      {!folded && <ChevronsUpDown className="size-4 text-muted" aria-hidden />}
    </button>
  </div>;
}

export function ThemeToggle() {
  const t = useTranslations('common');
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.dataset.theme === 'dark'), []);
  const label = t(dark ? 'light' : 'dark');
  return <Button aria-label={label} title={label} variant="ghost" className="header-icon" onClick={() => {
    const theme = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('campaign-theme', theme);
    setDark(!dark);
  }}>{dark ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}</Button>;
}

export function PublicHeader() {
  const t = useTranslations('nav');
  const session = useSession();
  const [open, setOpen] = useState(false);
  const links = [
    ...(creatorMarket ? [{ href: '/#thuong-hieu', label: t('brand') }, { href: '/#nguoi-sang-tao', label: t('creator') }]
      : [{ href: '/#cach-hoat-dong', label: t('howItWorks') }, { href: '/#vi-du', label: t('examples') }, { href: '/#gia', label: t('pricing') }]),
    { href: '/contact-sales', label: t('leads') },
  ];
  return <>
    <header className="sticky top-0 z-20 border-b border-line bg-background">
      <div className="landing-frame public-header-inner flex h-16 items-center justify-between gap-2 px-1 sm:px-6">
        <BrandMark />
        <nav className="public-links hidden items-center gap-7 md:flex" aria-label="Điều hướng chính">
          {links.map((link) => <Link key={link.href} href={link.href} className="text-sm underline-offset-4 hover:underline">{link.label}</Link>)}
        </nav>
        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          <ThemeToggle />
          <LinkButton href={session.data ? roleHome(session.data.user.role) : '/login'} className="whitespace-nowrap px-2 text-[13px] sm:px-3.5 sm:text-sm">
            {session.data ? 'Vào ứng dụng' : 'Đăng nhập'}
          </LinkButton>
          <Modal open={open} setOpen={setOpen} title="Điều hướng" trigger={
            <Button variant="ghost" aria-label="Mở menu" className="header-icon md:hidden"><Menu className="size-4" aria-hidden /></Button>
          }>
            <nav aria-label="Điều hướng chính" className="divide-y divide-line">
              {links.map((link) => <Link key={link.href} href={link.href} onClick={() => setOpen(false)}
                className="flex min-h-11 items-center text-sm underline-offset-4 hover:underline">{link.label}</Link>)}
            </nav>
          </Modal>
        </div>
      </div>
    </header>
  </>;
}

function useChatUnread(enabled: boolean) {
  const query = useQuery({
    queryKey: ['/chat/unread'], enabled, refetchInterval: 15000,
    queryFn: ({ signal }) => api('/chat/unread', { schema: chatUnreadSchema, signal }),
  });
  return enabled ? query.data?.count ?? 0 : 0;
}

function Count({ value, label }: { value: number; label: string }) {
  return value > 0 ? <span className="unread-count"><span aria-hidden>{value > 99 ? '99+' : value}</span><span className="sr-only">{value} {label}</span></span> : null;
}

/** Cards waiting for the owner across every brand they belong to. */
function usePendingTotal(enabled: boolean) {
  return useMyBrands(enabled).data?.data.reduce((sum, brand) => sum + brand.pendingCount, 0) ?? 0;
}

function Navigation({ groups, pathname, collapsed = false, onClick }: {
  groups: Group[]; pathname: string; collapsed?: boolean; onClick?: () => void;
}) {
  const t = useTranslations('nav');
  const unread = useChatUnread(creatorMarket && groups.some((group) => group.items.some((item) => item.path.endsWith('/messages'))));
  const todos = usePendingTotal(!creatorMarket && groups.some((group) => group.items.some((item) => item.path === '/brand/todos')));
  return groups.map(({ label: groupLabel, items }) => <ul className="nav-group" key={items[0].path}>
    {groupLabel && !collapsed && <li className="nav-group-label" aria-hidden>{groupLabel}</li>}
    {items.map(({ path, title, icon: Icon }) => {
      const active = pathname === path || (path === '/creator' && pathname.startsWith('/creator/jobs/')) ||
        (path.split('/').length > 2 && pathname.startsWith(`${path}/`));
      const label = t(title);
      return <li key={path}>
        <Link onClick={onClick} href={path} title={collapsed ? label : undefined} aria-current={active ? 'page' : undefined} className="nav-link">
          <span aria-hidden className="nav-icon"><Icon className="size-4" /></span>
          <span className={collapsed ? 'sr-only' : 'nav-label'}>{label}</span>
          {path.endsWith('/messages') && !collapsed && <Count value={unread} label="tin chưa đọc" />}
          {path === '/brand/todos' && <Count value={todos} label="việc đang chờ" />}
        </Link>
      </li>;
    })}
  </ul>);
}


/** Spec 2.1, phones: Chat, Việc (with count), Nội dung, Kết quả, and Khác for the rest of the menu. */
function BrandTabBar({ pathname, onMore }: { pathname: string; onMore: () => void }) {
  const todos = usePendingTotal(!creatorMarket);
  const tabs = [
    { path: '/brand', label: 'Trò chuyện', icon: MessagesSquare },
    { path: '/brand/todos', label: 'Việc', icon: ListTodo, count: todos },
    { path: '/brand/content', label: 'Nội dung', icon: Images },
    { path: '/brand/results', label: 'Kết quả', icon: ChartNoAxesColumnIncreasing },
  ];
  const primary = tabs.some((tab) => tab.path === pathname);
  return <nav className="brand-tabbar" aria-label="Điều hướng chính">
    {tabs.map(({ path, label, icon: Icon, count }) => <Link key={path} href={path} className="brand-tab" aria-current={pathname === path ? 'page' : undefined}>
      <span className="brand-tab-icon" aria-hidden><Icon className="size-5" />{count ? <span className="brand-tab-count">{count > 99 ? '99+' : count}</span> : null}</span>
      <span>{label}</span>{count ? <span className="sr-only">, {count} việc đang chờ</span> : null}
    </Link>)}
    <button type="button" className="brand-tab" aria-current={!primary ? 'page' : undefined} onClick={onMore}>
      <span className="brand-tab-icon" aria-hidden><Menu className="size-5" /></span><span>Khác</span>
    </button>
  </nav>;
}

export function AppShell({ area, children }: { area: Area; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations('common');
  const cache = useQueryClient();
  const session = useSession();
  useApi('/creator/invitations', pageResponseSchema(taskResponseSchema), area === 'creator' && pathname === '/creator');
  const logout = useApiAction();
  const [drawer, setDrawer] = useState(false);
  const [notices, setNotices] = useState(false);
  const [sideNotices, setSideNotices] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  // Brand area on tablets (spec 2.1): the sidebar stays, folded to icons.
  const rail = useMedia('(min-width: 640px) and (max-width: 1023px)') && area === 'brand';
  const tabbar = area === 'brand' && !creatorMarket;
  const sidebarPreference = `campaign-sidebar-${area}`;
  const notice = useApi<{ data: { id: string; readAt: string | null; type: string }[] }>('/notifications?pageSize=15', undefined, notices || sideNotices);
  const user = session.data?.user;
  const authMissing = session.error instanceof ApiFailure && session.error.status === 401;
  useEffect(() => {
    if (authMissing) router.replace('/login');
  }, [authMissing, router]);
  useEffect(() => {
    try { setCollapsed(localStorage.getItem(sidebarPreference) === 'collapsed'); } catch { /* Storage can be disabled. */ }
  }, [area, sidebarPreference]);

  const creatorUnread = useChatUnread(area === 'creator' && Boolean(user));
  const brandMember = area === 'brand' && Boolean(user?.role.startsWith('brand_'));
  const brandChoice = useBrandChoice(brandMember);
  const brandCount = brandChoice.brands.length;
  // Two modes, like a chat app: Chat is the conversation screen alone; Work is the other screens with the menu, without the chat.
  // Admin has the same two modes: chat is "Thương hiệu của tôi" (staff's own brands), work is the rest.
  const chatHome = area === 'brand' && !creatorMarket ? '/brand' : area === 'admin' && (user?.role === 'ops' || user?.role === 'admin') ? '/admin/my-brand' : null;
  const workHome = area === 'brand' ? '/brand/todos' : '/admin/brain';
  const chatMode = chatHome !== null && pathname === chatHome;
  const setMode = (mode: 'chat' | 'work') => {
    if (mode === 'chat' && chatHome && !chatMode) router.push(chatHome);
    if (mode === 'work' && chatMode) router.push(workHome);
  };
  const brandName = brandCount > 1 ? `${brandCount} thương hiệu` : brandChoice.brands[0]?.name;
  if (!user) return <main id="main" className="container-public py-12"><Load loading={session.isLoading || authMissing} error={session.error} retry={() => void session.refetch()}>{null}</Load></main>;
  if (!allowed[area].includes(user.role)) return <main id="main" className="container-public py-12"><Forbidden /></main>;
  const groups = nav[area].map((group) => ({ ...group, items: group.items.filter((entry) => (!entry.roles || entry.roles.includes(user.role)) && (creatorMarket || !entry.market) && (!creatorMarket || !entry.assistant)) })).filter((group) => group.items.length);
  const menu = groups.map((group) => ({ ...group, items: group.items.filter((entry) => !entry.hidden && entry.path !== chatHome) })).filter((group) => group.items.length);
  const folded = collapsed || rail;
  const toggleLabel = collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên';
  const sidebarToggle = <Button className="header-icon sidebar-toggle"
    aria-label={toggleLabel} title={toggleLabel} variant="ghost" aria-expanded={!collapsed} aria-controls="workspace-sidebar-nav"
    onClick={() => {
      setCollapsed(!collapsed);
      try { localStorage.setItem(sidebarPreference, collapsed ? 'expanded' : 'collapsed'); } catch { /* Storage can be disabled. */ }
    }}>
    {collapsed
      ? <><span className="sidebar-toggle-mark" aria-hidden><ArrowUpRight className="size-4" /></span><PanelLeftOpen className="sidebar-toggle-icon size-[18px]" strokeWidth={1.75} aria-hidden /></>
      : <PanelLeftClose className="size-[18px]" strokeWidth={1.75} aria-hidden />}
  </Button>;
  const logoutNow = () => logout.mutate({ path: '/auth/logout' }, { onSuccess: () => {
    cache.clear();
    router.replace('/login');
  } });

  const settingsHref = area === 'brand' ? '/brand/settings' : area === 'creator' ? '/creator/profile' : user.role === 'admin' ? '/admin/settings' : undefined;
  const renderNotifications = (open: boolean, setOpen: (value: boolean) => void, withTrigger = true) => (
          <Modal open={open} setOpen={setOpen} title="Thông báo" trigger={withTrigger ?
            <Button variant="ghost" className="header-icon" aria-label="Thông báo" title="Thông báo"><Bell className="size-4" aria-hidden /></Button> : undefined
          }>
            <Load loading={notice.isLoading} error={notice.error} retry={() => void notice.refetch()}>
              <div className="grid gap-2 text-sm text-muted">
                {!notice.data?.data.length && <p>Bạn chưa có thông báo mới.</p>}
                {notice.data?.data.map((entry) => <div className="border-b border-line py-2" key={entry.id}>
                  {!entry.readAt && <span className="mr-2 inline-block size-2 rounded-full bg-(--accent)" />}
                  {noticeLabels[entry.type] ?? (entry.type.startsWith('metric.checkpoint') ? 'Đã tới mốc nộp số liệu.' : 'Công việc của bạn có cập nhật.')}
                </div>)}
              </div>
            </Load>
          </Modal>
  );
  const messagesLink = area === 'creator' && <LinkButton href="/creator/messages" variant="ghost" className="header-icon"><MessagesSquare className="size-4" aria-hidden /><span className="sr-only">Tin nhắn</span>{creatorUnread > 0 && <span className="unread-dot" aria-hidden />}</LinkButton>;
  const signOut = <Button variant="ghost" aria-label={t('signOut')} title={t('signOut')} className="header-icon" pending={logout.isPending} onClick={logoutNow}><LogOut className="size-4" aria-hidden /></Button>;

  return <div className={`${area}-shell`} data-tabbar={tabbar || undefined} data-mode={chatMode ? 'chat' : undefined}>
    <header className="workspace-header border-b border-line bg-background lg:hidden">
      <div className="mx-auto flex min-h-16 w-full items-center justify-between gap-2 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-1 sm:gap-3">
          {area !== 'creator' && <Modal open={drawer} setOpen={setDrawer} title={areaLabel[area]} start trigger={area === 'brand' ? undefined :
            <Button className="header-icon -ml-2 lg:hidden" aria-label="Mở điều hướng" variant="ghost"><Menu className="size-4" aria-hidden /></Button>
          }>
            <nav className="sidebar-links" aria-label={areaLabel[area]}><Navigation groups={menu} pathname={pathname} onClick={() => setDrawer(false)} /></nav>
          </Modal>}
          <BrandMark />
          {area !== 'brand' && <>
            <span aria-hidden className={`workspace-divider hidden ${area === 'creator' ? 'xl:inline-block' : 'sm:inline-block'}`} />
            <span className={`workspace-area hidden text-sm font-medium ${area === 'creator' ? 'xl:inline' : 'sm:inline'}`}>{areaLabel[area]}</span>
          </>}
        </div>
        {area === 'creator' && <nav className="creator-tabs hidden md:block" aria-label="Khu vực người sáng tạo"><Navigation groups={menu} pathname={pathname} /></nav>}
        <div className="flex shrink-0 items-center gap-0.5">
          <div className="mr-2 hidden items-center gap-2 border-r border-line pr-3 xl:hidden">
            <span aria-hidden className="workspace-avatar">{user.name.trim().split(/\s+/).slice(-2).map((part) => part[0]).join('')}</span>
            <span className="max-w-[18ch] truncate text-sm font-medium" title={user.name}>{user.name}</span>
          </div>
          <div className="flex items-center gap-0.5"><span data-page-actions className="page-actions" />{messagesLink}{renderNotifications(notices, setNotices)}<ThemeToggle />{signOut}</div>
        </div>
      </div>
    </header>

    <div className="workspace-window">
      <aside id="workspace-sidebar" className={`workspace-sidebar hidden shrink-0 ${area === 'brand' ? 'sm:flex' : 'lg:flex'}`} data-collapsed={folded || undefined}>
        <div className="sidebar-head">
          {!folded && <span className="sidebar-project"><BrandMark /></span>}
          <span className="hidden lg:inline-flex">{sidebarToggle}</span>
        </div>
        {chatHome && <div className="sidebar-mode" role="group" aria-label="Chế độ">
          <button type="button" aria-pressed={chatMode} title={folded ? 'Trò chuyện' : undefined} onClick={() => setMode('chat')}>
            <MessagesSquare className="size-4" aria-hidden /><span className={folded ? 'sr-only' : undefined}>Trò chuyện</span>
          </button>
          <button type="button" aria-pressed={!chatMode} title={folded ? 'Làm việc' : undefined} onClick={() => setMode('work')}>
            <LayoutDashboard className="size-4" aria-hidden /><span className={folded ? 'sr-only' : undefined}>Làm việc</span>
          </button>
        </div>}
        {chatMode
          ? <div className="workspace-sidebar-nav sidebar-threads" data-sidebar-threads />
          : <nav id="workspace-sidebar-nav" aria-label={areaLabel[area]} className="workspace-sidebar-nav sidebar-links"><Navigation groups={menu} pathname={pathname} collapsed={folded} /></nav>}
        <div className="sidebar-foot">
          {renderNotifications(sideNotices, setSideNotices, false)}
          <AccountMenu name={user.name} detail={area === 'brand' && brandName ? brandName : areaLabel[area]} folded={folded}
            settingsHref={settingsHref} onNotices={() => setSideNotices(true)} onSignOut={logoutNow} signingOut={logout.isPending}
            extra={area === 'creator' ? <Link role="menuitem" href="/creator/messages"><MessagesSquare className="size-4" aria-hidden />Tin nhắn{creatorUnread > 0 && <span className="unread-dot" aria-hidden />}</Link> : undefined} />
        </div>
      </aside>
      <main id="main" className={`app-main flex-1 ${area === 'creator' ? 'creator-main' : ''}`}>
        <div key={pathname} className={`page-enter ${area === 'brand' ? 'brand-content' : ''}`}>
          <ErrorText error={logout.error} />
          {brandChoice.ready ? children : <Load loading={brandChoice.list.isLoading} error={brandChoice.list.error} retry={() => void brandChoice.list.refetch()}>{null}</Load>}
        </div>
      </main>
    </div>

    {tabbar && <BrandTabBar pathname={pathname} onMore={() => setDrawer(true)} />}
    {area === 'creator' && <nav className="creator-tabbar fixed inset-x-0 bottom-0 z-30 border-t border-line bg-background px-2 pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Khu vực người sáng tạo">
      <Navigation groups={menu} pathname={pathname} />
    </nav>}
  </div>;
}


const noticeLabels: Record<string, string> = {
  'post.due': 'Có bài đã tới giờ đăng. Bạn mở Cần bạn làm để lấy gói đăng.', 'post.review_due': 'Có bài sắp tới giờ đăng mà chưa duyệt. Bạn mở Cần bạn làm để duyệt.',
  'task.invited': 'Bạn có lời mời nhận việc mới.', 'task.accepted': 'Bạn đã nhận công việc.',
  'task.waitlisted': 'Bạn đang trong danh sách dự bị.', 'task.remind': 'Công việc sắp đến hạn.',
  'submission.created': 'Có bài nộp mới cần duyệt.', 'submission.ready_to_post': 'Bản nháp đã được duyệt.',
  'submission.changes_requested': 'Thương hiệu yêu cầu sửa bản nháp.', 'payout.paid': 'Khoản chi đã được xác nhận.',
  'campaign.paid': 'Thanh toán giả lập thành công.', 'dispute.resolved': 'Vận hành đã xử lý tranh chấp.',
};
