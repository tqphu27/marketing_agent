'use client';

import { mcpHoldMinutes, oauthClientInfoSchema, oauthRequestSchema } from '@campaign/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { PublicHeader } from '@/components/shell';
import { Button, ErrorText, Load, PageHeader } from '@/components/ui';
import { ApiFailure } from '@/lib/api';
import { useApi, useApiAction, useSession } from '@/lib/use-api';

/**
 * Consent for an outside app (ChatGPT, Claude app) asking over OAuth to work jobs through MCP (plan 9.9b). The app
 * sends staff here; approving sends them back to it with a one-time code.
 */
export function McpAuthorize({ query }: { query: Record<string, string> }) {
  const router = useRouter();
  const session = useSession();
  const request = oauthRequestSchema.safeParse(query);
  const signedOut = session.error instanceof ApiFailure && session.error.status === 401;
  // Signing in brings the person back here, with the app's request intact.
  useEffect(() => {
    if (signedOut) router.replace(`/login?next=${encodeURIComponent(`/mcp-authorize?${new URLSearchParams(query).toString()}`)}`);
  }, [signedOut, router, query]);
  const info = useApi(`/oauth/authorize?${new URLSearchParams(query).toString()}`, oauthClientInfoSchema, request.success && Boolean(session.data));
  const decide = useApiAction<{ redirect: string }>();
  const [choice, setChoice] = useState<boolean | null>(null);
  const go = (approve: boolean) => {
    if (!request.success) return;
    setChoice(approve);
    decide.mutate({ path: '/oauth/authorize', body: { ...request.data, approve } }, { onSuccess: (result) => window.location.assign(result.redirect) });
  };
  return <><PublicHeader /><main id="main" className="container-public mcp-authorize py-12">
    <PageHeader title="Cho app ngoài nhận việc" />
    {!request.success ? <p className="text-sm text-danger">Đường dẫn cấp quyền không hợp lệ. Bạn hãy bắt đầu lại từ app.</p>
      : <Load loading={session.isLoading || signedOut || info.isLoading} error={info.error} retry={() => void info.refetch()}>
        {info.data && <section className="brain-section grid gap-3">
          <p><span className="font-semibold">{info.data.clientName}</span> xin nhận việc viết nội dung thay bạn qua MCP.</p>
          <ul className="mcp-authorize-list text-sm">
            <li>Được: nhận việc đang chờ ở các bước đặt cho app ngoài, giữ tối đa {mcpHoldMinutes} phút, đọc brief của đúng thương hiệu đó và nộp bài.</li>
            <li>Không được: duyệt bài, đổi credit, đổi cài đặt hay xem thương hiệu khác.</li>
            <li>Bài nộp vẫn qua mọi kiểm tra như bài đội tự viết. Bạn thu hồi quyền ở tab Mô hình của trang Bộ não.</li>
          </ul>
          <p className="text-sm text-muted">Sau khi chọn, bạn quay về <span className="mono">{info.data.redirectHost}</span>.</p>
          <div className="trial-actions">
            <Button variant="primary" pending={decide.isPending && choice === true} disabled={decide.isPending} onClick={() => go(true)}>Cho phép</Button>
            <Button variant="ghost" pending={decide.isPending && choice === false} disabled={decide.isPending} onClick={() => go(false)}>Từ chối</Button>
          </div>
          <ErrorText error={decide.error} />
        </section>}
      </Load>}
  </main></>;
}
