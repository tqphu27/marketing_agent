'use client';

import {
  aiExecutorLabels, aiRouteTrialLatestSchema, aiRoutesSchema, judgeEvidence, mcpHoldMinutes, mcpOverviewSchema, mcpTasks, weekAppWaitHours, appTaskWaitDays,
  blockedDomainsInputSchema, maxBlockedDomains,
  type AiEffort, type AiExecutor, type AiProvider, type AiRoute, type AiRoutes, type AiRouteTrial, type AiRouteValue, type AiTaskStats,
} from '@campaign/shared';
import { useEffect, useState } from 'react';
import { Button, ErrorText, Field, Load, Modal } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi, useApiAction, useMeta, useSession } from '@/lib/use-api';
import { Cells, changedFrom, Sameness, Side } from './knowledge';

const providerLabels: Record<AiProvider, string> = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google Gemini' };
const effortLabels: Record<AiEffort, string> = { low: 'Thấp', medium: 'Vừa', high: 'Cao' };
const fallbackLabels = { template: 'Theo khung', fixed_reply: 'Câu trả lời cố định', skip: 'Tắt', chat_model: 'Theo Trả lời chủ thương hiệu' } as const;
const usd = (micro: number) => (micro === 0 ? '$0' : micro < 10_000 ? `$${(micro / 1_000_000).toFixed(4)}` : `$${(micro / 1_000_000).toFixed(2)}`);
const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—');
const routeText = (route: Pick<AiRouteValue, 'executor' | 'provider' | 'model' | 'effort' | 'enabled'>) =>
  !route.enabled ? 'Theo khung' : route.executor === 'mcp' ? aiExecutorLabels.mcp : `${route.model} · ${effortLabels[route.effort]}`;
/** Steps an outside app may work over MCP (plan 9.9). */
const appTasks = new Set<string>(mcpTasks);
const jobNames: Record<string, string> = { script_write: 'Kịch bản', caption_write: 'Caption', edit_spec_write: 'Brief quay dựng', idea_suggest: 'Chọn ý cho tuần', strategy_draft: 'Soạn chiến lược', strategy_refresh: 'Xem lại chiến lược', lesson_extract: 'Rút bài học', research: 'Tìm hiểu thị trường' };
type Brands = { id: string; name: string }[];

function TaskRow({ task, routes, stats, open }: { task: AiRoutes['tasks'][number]; routes: AiRoute[]; stats?: AiTaskStats; open: () => void }) {
  const all = routes.find((row) => row.brandId === null);
  const own = routes.filter((row) => row.brandId !== null).length;
  const current = !task.wired ? 'Chưa dùng mô hình' : all ? routeText(all) : task.defaultRoute ? `${task.defaultRoute.model} · ${effortLabels[task.defaultRoute.effort]} (mặc định)` : fallbackLabels[task.fallback];
  const body = <>
    <span className="models-name">{task.label}</span>
    <span className="models-route">{current}{own > 0 && <span className="text-muted"> · {own} thương hiệu riêng</span>}</span>
    <span className="mono">{stats?.calls ? usd(stats.costMicroUsd) : '—'}</span>
    <span className="mono">{stats?.attempts ? percent(stats.passed, stats.attempts) : '—'}</span>
  </>;
  return <li>{task.wired ? <button type="button" className="models-row" onClick={open}>{body}</button> : <div className="models-row" data-off>{body}</div>}</li>;
}

/** Thử, So, Lưu: a route is tried on every sample post beside what the scope uses now before it can be saved. */
function RouteEditor({ data, task, brands, isAdmin }: { data: AiRoutes; task: AiRoutes['tasks'][number]; brands: Brands; isAdmin: boolean }) {
  const [brandId, setBrandId] = useState<string | null>(null);
  const saved = data.data.find((row) => row.task === task.key && row.brandId === brandId);
  const start = (): AiRouteValue => saved ? { executor: saved.executor, provider: saved.provider, model: saved.model, effort: saved.effort, enabled: saved.enabled }
    : { executor: task.key === 'research' ? 'mcp' : 'api', ...task.suggested, enabled: false };
  const [route, setRoute] = useState<AiRouteValue>(start);
  const [reason, setReason] = useState('');
  const [forcing, setForcing] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [blockBelow, setBlockBelow] = useState<number | null>(saved?.blockBelow ?? null);
  // Another scope starts from what that scope has, or the suggestion.
  useEffect(() => { setRoute(start()); setBlockBelow(saved?.blockBelow ?? null); setForcing(false); setPicked(null); }, [brandId]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useApi(`/admin/ai-routes/trial?task=${task.key}${brandId ? `&brandId=${brandId}` : ''}`, aiRouteTrialLatestSchema);
  const tryIt = useApiAction<AiRouteTrial>();
  const save = useApiAction();
  const trial = latest.data?.data ?? null;
  const byApp = route.enabled && route.executor === 'mcp';
  const same = trial && trial.route.executor === route.executor && trial.route.provider === route.provider && trial.route.model === route.model && trial.route.effort === route.effort && trial.route.enabled === route.enabled;
  const fresh = Boolean(same && trial.fresh);
  const worse = Boolean(fresh && trial && trial.passed < trial.baselinePassed);
  const needsTrial = route.enabled && task.trial && !byApp;
  const ready = byApp || (data.providers.find((row) => row.provider === route.provider)?.ready ?? false);
  const models = data.models.filter((row) => row.provider === route.provider).map((row) => row.model);
  // Only the judge takes a threshold (plan 5e); raising it needs the shops' numbers to back it, or a reason.
  const judging = task.key === 'script_judge' && route.enabled;
  const threshold = judging ? blockBelow : null;
  const evidence = judgeEvidence(data.quality);
  const raising = threshold !== null && threshold > (saved?.blockBelow ?? 0);
  const unbacked = raising && !evidence.ok;
  const go = (force: boolean, value: AiRouteValue | null) => save.mutate({
    path: '/admin/ai-routes', body: { task: task.key, brandId, route: value, reason: reason.trim(), force, blockBelow: value ? threshold : null },
  }, { onSuccess: () => { setForcing(false); setReason(''); } });
  const before = new Map(trial?.baseline.map((row) => [row.caseId, row]) ?? []);
  const changed = new Set(trial?.results.filter((row) => changedFrom(before.get(row.caseId), row)).map((row) => row.caseId) ?? []);
  const shown = trial?.results.filter((row) => (picked ? row.caseId === picked : changed.has(row.caseId))) ?? [];
  const reasonOk = reason.trim().length >= 5;
  // An outside app cannot be tried on the samples, so turning it on always takes a reason (plan 9.9).
  const clean = (!needsTrial || (fresh && !worse)) && !unbacked && !byApp;
  return <div className="grid gap-5">
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">Đang dùng</h3>
      <ul className="models-current">
        {!data.data.some((row) => row.task === task.key && row.brandId === null) && <li><span>Mọi thương hiệu</span><span className="text-sm">{task.defaultRoute ? `${task.defaultRoute.model} · ${effortLabels[task.defaultRoute.effort]} (mặc định của máy chủ)` : fallbackLabels[task.fallback]}</span></li>}
        {data.data.filter((row) => row.task === task.key).map((row) => <li key={row.brandId ?? 'all'}>
          <span>{row.brandName ?? 'Mọi thương hiệu'}</span>
          <span className="text-sm">{routeText(row)}{!row.priced && row.enabled && <span className="text-warning"> · chưa có giá</span>}</span>
        </li>)}
      </ul>
    </section>

    <section className="grid gap-3">
      <h3 className="text-sm font-semibold">Đổi</h3>
      <div className="models-form">
        <Field label="Áp cho">{(props) => <select {...props} className="control" value={brandId ?? ''} onChange={(event) => setBrandId(event.currentTarget.value || null)}>
          <option value="">Mọi thương hiệu</option>
          {brands.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>}</Field>
        <label className="inline-flex min-h-9 items-center gap-2 self-end text-sm">
          <input type="checkbox" checked={route.enabled} onChange={(event) => setRoute({ ...route, enabled: event.currentTarget.checked })} />
          Dùng mô hình
        </label>
        {route.enabled && appTasks.has(task.key) && <Field label="Người làm">{(props) => <select {...props} className="control" value={route.executor}
          onChange={(event) => setRoute({ ...route, executor: event.currentTarget.value as AiExecutor })}>
          {(task.key === 'research' && !data.webSearch ? ['mcp'] as const : ['api', 'mcp'] as const).map((key) => <option key={key} value={key}>{aiExecutorLabels[key]}</option>)}
        </select>}</Field>}
        {route.enabled && !byApp && <>
          <Field label="Nhà cung cấp" error={ready ? undefined : 'Máy chủ chưa có khoá'}>{(props) => <select {...props} className="control" value={route.provider}
            onChange={(event) => {
              const provider = event.currentTarget.value as AiProvider;
              setRoute({ ...route, provider, model: data.models.find((row) => row.provider === provider)?.model ?? '' });
            }}>
            {data.providers.map((row) => <option key={row.provider} value={row.provider}>{providerLabels[row.provider]}{row.ready ? '' : ' (chưa có khoá)'}</option>)}
          </select>}</Field>
          <Field label="Mô hình">{(props) => <>
            <input {...props} className="control mono" list={`models-${task.key}`} value={route.model} onChange={(event) => setRoute({ ...route, model: event.currentTarget.value.trim() })} />
            <datalist id={`models-${task.key}`}>{models.map((model) => <option key={model} value={model} />)}</datalist>
          </>}</Field>
          <Field label="Mức suy nghĩ">{(props) => <select {...props} className="control" value={route.effort} onChange={(event) => setRoute({ ...route, effort: event.currentTarget.value as AiEffort })}>
            {(['low', 'medium', 'high'] as const).map((effort) => <option key={effort} value={effort}>{effortLabels[effort]}</option>)}
          </select>}</Field>
        </>}
      </div>
    </section>

    {route.enabled && !byApp && task.key === 'research' && <p className="text-sm text-muted">Máy chủ tìm web qua nhà cung cấp, tính tiền theo lượt tìm và trừ vào hạn mức của thương hiệu. Máy chủ vẫn tự mở từng trang để kiểm câu trích, rồi chờ thành viên thương hiệu xác nhận.</p>}
    {byApp && !task.trial && <p className="text-sm text-muted">Việc này chờ một app ngoài (Claude Code, Claude app…) nhận qua MCP, giữ tối đa {mcpHoldMinutes} phút rồi nộp. Câu trả lời qua mọi kiểm tra như của mô hình, rồi thành đề xuất chờ thành viên thương hiệu xác nhận. {task.key === 'idea_suggest'
      ? `Chỉ kế hoạch tuần chờ app, tối đa ${weekAppWaitHours} giờ; quá hạn thì đội soạn từ ý sẵn có. Nút «Lên bài giúp mình» không chờ mà chọn theo khung.`
      : `Quá ${appTaskWaitDays} ngày không ai nhận thì việc dừng.`}{task.key === 'research' && ' App phải có công cụ tìm web; máy chủ tự mở từng trang để kiểm câu trích.'} Kết nối ở mục App ngoài bên dưới danh sách việc.</p>}
    {byApp && task.trial && <p className="text-sm text-muted">Bài của thương hiệu ở bước này chờ một app ngoài (Claude Code, Claude app…) nhận qua MCP, giữ tối đa {mcpHoldMinutes} phút rồi nộp. Bài nộp vẫn qua mọi kiểm tra như bài do mô hình viết. App ngoài không thử được trên bộ bài mẫu nên lưu cần lý do. Kết nối ở mục App ngoài bên dưới danh sách việc.</p>}

    {needsTrial && <section className="grid gap-3">
      <h3 className="text-sm font-semibold">Thử trên bộ bài mẫu</h3>
      {same && trial ? <>
        {!trial.fresh && <p className="text-sm text-warning">Cài đặt đã đổi sau lần thử này; thử lại để lưu.</p>}
        <div className="trial-grid">
          <Cells label="Đang dùng" rows={trial.baseline} total={trial.total} passed={trial.baselinePassed} changed={changed} picked={picked} pick={setPicked} />
          <Cells label={route.model} rows={trial.results} total={trial.total} passed={trial.passed} strong changed={changed} picked={picked} pick={setPicked} />
        </div>
        <Sameness baseline={trial.baseline} results={trial.results} label={route.model} />
        <p className="text-sm font-medium">{picked ? 'Bài mẫu đang xem' : changed.size ? `${changed.size} bài mẫu đổi kết quả` : 'Không bài mẫu nào đổi kết quả'}
          {picked && <> · <button type="button" className="inline-link" onClick={() => setPicked(null)}>xem các bài đổi kết quả</button></>}</p>
        {shown.map((row) => <div key={row.caseId} className="trial-compare">
          <p className="font-medium">{row.name}</p>
          <Side title="Trước · đang dùng" row={before.get(row.caseId)} />
          <Side title={`Sau · ${route.model}`} row={row} />
        </div>)}
        <p className="text-sm text-muted">Chi phí lần thử {usd(trial.costMicroUsd)} · thử lúc {dateTime(trial.at)}{trial.byName ? ` bởi ${trial.byName}` : ''}</p>
      </> : <p className="text-sm text-muted">Chưa thử cài đặt này. Mỗi bài mẫu gọi mô hình một lần nên lần thử có tốn phí.</p>}
    </section>}

    {route.enabled && !task.trial && <p className="text-sm text-muted">Việc này không viết bài nên lưu không cần thử trên bộ bài mẫu.{task.key === 'script_judge' && ' Điểm hiện ở bước Kịch bản trên tab Đội agent.'}</p>}

    {judging && <section className="grid gap-2">
      <h3 className="text-sm font-semibold">Chặn bài điểm thấp</h3>
      <Field label="Ngưỡng chặn" hint="Kịch bản do mô hình viết có điểm dưới ngưỡng sẽ chờ nhân viên kiểm tra, chưa gửi chủ thương hiệu. Để trống: chỉ ghi điểm.">
        {(props) => <input {...props} className="control mono judge-floor" type="number" min={1} max={100} inputMode="numeric" value={blockBelow ?? ''}
          onChange={(event) => { const value = event.currentTarget.valueAsNumber; setBlockBelow(Number.isInteger(value) ? Math.min(100, Math.max(1, value)) : null); }} />}
      </Field>
      <p className="text-sm"><span className="brain-signal" data-tone={evidence.ok ? 'ok' : 'warning'}><span className="status-dot" aria-hidden />{evidence.ok ? 'Số liệu ủng hộ' : 'Chưa đủ số liệu'}</span> <span className="text-muted">· {evidence.reason}</span></p>
    </section>}

    {isAdmin && <Field label="Lý do đổi" hint="Ghi vào nhật ký.">{(props) => <input {...props} className="control" value={reason} maxLength={500}
      onChange={(event) => setReason(event.currentTarget.value)} />}</Field>}
    <div className="trial-actions">
      {needsTrial && <Button variant={clean ? 'secondary' : 'primary'} pending={tryIt.isPending} disabled={!ready || !route.model}
        onClick={() => { setPicked(null); tryIt.mutate({ path: '/admin/ai-routes/trial', body: { task: task.key, brandId, route } }); }}>
        {same ? 'Thử lại' : 'Thử trên bộ bài mẫu'}</Button>}
      <span className="flex-1" />
      {isAdmin && clean && <Button variant="primary" pending={save.isPending} disabled={!reasonOk} onClick={() => go(false, route)}>Lưu</Button>}
      {isAdmin && !clean && !forcing && <Button variant="ghost" onClick={() => setForcing(true)}>{unbacked ? 'Đặt ngưỡng dù chưa đủ số liệu…' : byApp ? 'Lưu với lý do…' : worse ? 'Vẫn lưu dù kém hơn…' : 'Lưu mà không thử…'}</Button>}
      {isAdmin && !clean && forcing && <Button variant="ghost" pending={save.isPending} disabled={!reasonOk} onClick={() => go(true, route)}>Vẫn lưu với lý do trên</Button>}
    </div>
    {isAdmin && brandId && saved && <p className="text-sm">
      <button type="button" className="inline-link" disabled={!reasonOk || save.isPending} onClick={() => go(false, null)}>Bỏ cài đặt riêng của thương hiệu này</button>
      <span className="text-muted"> · thương hiệu sẽ theo cài đặt cho mọi thương hiệu</span>
    </p>}
    {!isAdmin && <p className="text-sm text-muted">Quản trị viên sẽ lưu thay đổi.</p>}
    <ErrorText error={tryIt.error ?? save.error} />
  </div>;
}

/**
 * Outside apps over MCP (plan 9.9): personal tokens, the address to connect to, what apps hold now and their latest
 * tool calls. A token is shown once.
 */
function McpPanel() {
  const canCreate = useSession().data?.user.role === 'admin';
  const [scope, setScope] = useState<'admin' | 'writer'>('admin');
  const overview = useApi('/admin/mcp', mcpOverviewSchema);
  const create = useApiAction<{ id: string; token: string }>();
  const revoke = useApiAction();
  const [name, setName] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const data = overview.data;
  if (!data) return null;
  const live = data.tokens.filter((row) => !row.revokedAt);
  return <section className="brain-section mcp-panel">
    <h2>App ngoài qua MCP</h2>
    <p className="text-sm text-muted">Quản trị viên có thể nối app ngoài để đọc dữ liệu, đề xuất qua thẻ và nhận việc ở các bước đặt "{aiExecutorLabels.mcp}".
      {' '}{data.enabled ? <>Địa chỉ: <span className="mono">{data.url}</span></> : <span className="text-warning">Máy chủ đang tắt MCP (FEATURE_MCP).</span>}</p>
    {made && <div className="mcp-made">
      <p className="text-sm font-medium">Token mới, chỉ hiện một lần:</p>
      <p className="mono text-sm">{made}</p>
      <p className="text-sm text-muted">Thêm vào Claude Code:</p>
      <p className="mono text-sm">claude mcp add --transport http bo-nao {data.url} --header &quot;Authorization: Bearer {made}&quot;</p>
      <button type="button" className="inline-link text-sm" onClick={() => setMade(null)}>Đã lưu token</button>
    </div>}
    {live.length ? <ul className="lesson-list">{live.map((row) => <li key={row.id}>
      <p><span className="font-medium">{row.name}</span> <span className="mono text-sm text-muted">{row.prefix}…</span></p>
      <p className="text-sm text-muted">{row.userName}{row.lastUsedAt ? ` · dùng lần cuối ${dateTime(row.lastUsedAt)}` : ' · chưa dùng'}</p>
      <Button variant="ghost" pending={revoke.isPending} onClick={() => revoke.mutate({ path: `/admin/mcp-tokens/${row.id}/revoke` }, { onSuccess: () => void overview.refetch() })}>Thu hồi</Button>
    </li>)}</ul> : <p className="text-sm text-muted">Chưa có token nào.</p>}
    {canCreate && <form className="lesson-form-row mt-3" onSubmit={(event) => {
      event.preventDefault();
      create.mutate({ path: '/admin/mcp-tokens', body: { name: name.trim(), scope } }, { onSuccess: (result) => { setMade(result.token); setName(''); void overview.refetch(); } });
    }}>
      <Field label="Phạm vi token">{(props) => <select {...props} className="control" value={scope} onChange={(event) => setScope(event.currentTarget.value === 'writer' ? 'writer' : 'admin')}>
        <option value="admin">Quản trị · xem và đề xuất</option><option value="writer">Nhận và nộp việc viết</option>
      </select>}</Field>
      <Field label="Tên token" hint="Ví dụ: Claude Code máy Bảo.">{(props) => <input {...props} className="control mcp-name" maxLength={80} value={name} onChange={(event) => setName(event.currentTarget.value)} />}</Field>
      <Button type="submit" pending={create.isPending} disabled={name.trim().length < 2}>Tạo token</Button>
    </form>}
    <ErrorText error={create.error ?? revoke.error} />
    {data.holds.length > 0 && <>
      <h3 className="mt-4 text-sm font-semibold">Đang giữ</h3>
      <ul className="lesson-list">{data.holds.map((row) => <li key={row.jobRunId}>
        <p>{jobNames[row.kind] ?? row.kind} · {row.brandName}</p>
        <p className="text-sm text-muted">{row.app}{row.model ? ` (${row.model})` : ''} · {row.userName} · hết hạn {dateTime(row.expiresAt)}</p>
      </li>)}</ul>
    </>}
    {data.calls.length > 0 && <>
      <h3 className="mt-4 text-sm font-semibold">Lời gọi gần đây</h3>
      <ul className="mcp-calls">{data.calls.map((row, index) => <li key={`${row.at}-${index}`}>
        <span className="mono text-muted">{dateTime(row.at)}</span><span className="mono">{row.tool}</span><span>{row.detail}</span>
      </li>)}</ul>
    </>}
  </section>;
}

/** Which model does each task, what it costs and whether its writing passes; change a route only after a trial. */
/** Sites research never reads, one on each line. */
function BlockedSites() {
  const meta = useMeta();
  return <section className="brain-section" aria-labelledby="blocked-sites">
    <h2 id="blocked-sites">Trang bị chặn khi tìm hiểu</h2>
    <Load loading={meta.isLoading} error={meta.error} retry={() => void meta.refetch()}>
      {meta.data && <BlockedSitesForm key={meta.data.researchBlockedDomains.join()} saved={meta.data.researchBlockedDomains} />}
    </Load>
  </section>;
}

function BlockedSitesForm({ saved }: { saved: string[] }) {
  const [text, setText] = useState(saved.join('\n'));
  const [invalid, setInvalid] = useState<string | null>(null);
  const save = useApiAction();
  return <form className="blocked-sites" onSubmit={(event) => {
    event.preventDefault();
    const checked = blockedDomainsInputSchema.safeParse({ domains: text.split(/[\s,]+/).filter(Boolean) });
    if (!checked.success) { setInvalid(checked.error.issues[0].message); return; }
    setInvalid(null);
    save.mutate({ path: '/admin/settings/research-blocked-domains', method: 'PUT', body: checked.data });
  }}>
    <Field label="Tên trang, mỗi dòng một trang" hint={`Chặn cả trang con: vidu.vn chặn luôn blog.vidu.vn. Tối đa ${maxBlockedDomains} trang.`}>{(props) =>
      <textarea {...props} className="control mono" rows={5} spellCheck={false} value={text} placeholder="vidu.vn" onChange={(event) => { setInvalid(null); setText(event.currentTarget.value); }} />}</Field>
    {invalid && <p className="ai-failed" role="alert">{invalid}</p>}
    <ErrorText error={save.error} />
    <Button type="submit" variant="secondary" pending={save.isPending} disabled={text.trim() === saved.join('\n')}>Lưu danh sách</Button>
  </form>;
}

export function Models({ brands }: { brands: Brands }) {
  const routes = useApi('/admin/ai-routes', aiRoutesSchema);
  const session = useSession();
  const [open, setOpen] = useState<string | null>(null);
  const task = routes.data?.tasks.find((row) => row.key === open);
  return <Load loading={routes.isLoading} error={routes.error} retry={() => void routes.refetch()}>
    {routes.data && <>
      <section className="brain-section">
        <p className="text-sm text-muted">Việc nào dùng mô hình nào, tốn bao nhiêu và bài viết có qua kiểm tra không.</p>
        <ul className="models-providers">{routes.data.providers.map((row) => <li key={row.provider}>
          <span>{providerLabels[row.provider]}</span>
          <span className="brain-signal" data-tone={row.ready ? 'ok' : 'warning'}><span className="status-dot" aria-hidden />{row.ready ? 'Có khoá' : 'Chưa có khoá'}</span>
        </li>)}</ul>
      </section>
      <section className="brain-section">
        <ol className="models-list">
          <li aria-hidden className="models-row" data-head><span>Việc</span><span>Đang dùng</span><span>Chi phí 7 ngày</span><span>Qua kiểm tra</span></li>
          {routes.data.tasks.map((row) => <TaskRow key={row.key} task={row} routes={routes.data.data.filter((route) => route.task === row.key)}
            stats={routes.data.stats.find((stats) => stats.task === row.key)} open={() => setOpen(row.key)} />)}
        </ol>
      </section>
      {session.data?.user.role === 'admin' && <BlockedSites />}
      <McpPanel />
      <Modal side open={task !== undefined} setOpen={(value) => { if (!value) setOpen(null); }} title={task ? task.label : ''}>
        {task && <RouteEditor key={task.key} data={routes.data} task={task} brands={brands} isAdmin={session.data?.user.role === 'admin'} />}
      </Modal>
    </>}
  </Load>;
}
