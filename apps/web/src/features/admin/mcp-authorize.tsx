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
    <PageHeader title="Cho phép kết nối MCP" />
    {!request.success ? <p className="text-sm text-danger">Đường dẫn cấp quyền không hợp lệ. Bạn hãy bắt đầu lại từ app.</p>
      : <Load loading={session.isLoading || signedOut || info.isLoading} error={info.error} retry={() => void info.refetch()}>
        {info.data && <section className="brain-section grid gap-3">
          <p><span className="font-semibold">{info.data.clientName}</span> xin quyền {info.data.scope === 'admin' ? 'xem và đề xuất việc cho các thương hiệu' : 'nhận và nộp việc viết đã được giao'} qua MCP.</p>
          <ul className="mcp-authorize-list text-sm">
            {info.data.scope === 'admin' && <li>Ứng dụng được xem dữ liệu thương hiệu, brief và lời dặn viết, rồi tạo thẻ đề xuất để chủ thương hiệu xác nhận.</li>}
            <li>Ứng dụng giữ việc được giao tối đa {mcpHoldMinutes} phút. Bài nộp qua cùng quy trình kiểm tra của đội.</li>
            <li>Ứng dụng không xem chat nguyên văn, duyệt bài hay đổi credit. Bạn thu hồi quyền ở Bộ não, tab Mô hình.</li>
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
