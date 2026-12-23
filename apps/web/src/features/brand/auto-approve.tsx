'use client';

import { autoApproveSchema } from '@campaign/shared';
import { ErrorText, Load, Section } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi, useApiAction } from '@/lib/use-api';

/** "Tự duyệt kế hoạch" of one brand: the owner turns it on or off, other members see how it stands. */
export function AutoApprove({ brandId }: { brandId: string }) {
  const path = `/brands/${brandId}/auto-approve`;
  const state = useApi(path, autoApproveSchema);
  const action = useApiAction();
  return <Section title="Duyệt kế hoạch">
    <Load loading={state.isLoading} error={state.error} retry={() => void state.refetch()}>
      {state.data && <label className="auto-approve">
        <input type="checkbox" role="switch" checked={state.data.enabled} disabled={!state.data.canChange || action.isPending}
          onChange={(event) => action.mutate({ path, method: 'PUT', body: { enabled: event.currentTarget.checked } })} />
        <span>
          <strong>Tự duyệt kế hoạch</strong>
          <span><b>Bật là trừ credit mà không hỏi lại.</b> Kế hoạch bài lẻ và kế hoạch tuần soạn sau khi bật được duyệt ngay, credit trừ khi giao từng bài.</span>
          <span>Không đủ credit thì kế hoạch vẫn chờ bạn duyệt. Nội dung bài luôn do bạn duyệt.</span>
          {state.data.since && <span>Đang bật từ {dateTime(state.data.since)}.</span>}
          {!state.data.canChange && <span>Chỉ chủ thương hiệu bật hoặc tắt được.</span>}
        </span>
      </label>}
    </Load>
    <ErrorText error={action.error} />
  </Section>;
}
