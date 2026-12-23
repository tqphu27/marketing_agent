'use client';

import { brandSwitchSchema, type BrandSwitch } from '@campaign/shared';
import type { ReactNode } from 'react';
import { ErrorText, Load, Section } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi, useApiAction } from '@/lib/use-api';

/** "Tự duyệt kế hoạch" and "Tự soạn kế hoạch tuần" of one brand: the owner turns them on or off, other members see how they stand. */
export function AutoPlanSettings({ brandId }: { brandId: string }) {
  const approve = useApi(`/brands/${brandId}/auto-approve`, brandSwitchSchema);
  const plan = useApi(`/brands/${brandId}/auto-plan`, brandSwitchSchema);
  const states = [approve, plan];
  return <Section title="Kế hoạch">
    <Load loading={states.some((row) => row.isLoading)} error={approve.error ?? plan.error} retry={() => states.forEach((row) => void row.refetch())}>
      {approve.data && plan.data && <div className="auto-switches">
        <Switch path={`/brands/${brandId}/auto-approve`} state={approve.data} title="Tự duyệt kế hoạch">
          <span><b>Bật là trừ credit mà không hỏi lại.</b> Kế hoạch bài lẻ và kế hoạch tuần soạn sau khi bật được duyệt ngay, credit trừ khi giao từng bài.</span>
          <span>Không đủ credit thì kế hoạch vẫn chờ bạn duyệt. Nội dung bài luôn do bạn duyệt.</span>
        </Switch>
        <Switch path={`/brands/${brandId}/auto-plan`} state={plan.data} title="Tự soạn kế hoạch tuần">
          {approve.data.enabled && <b>Bạn đang bật Tự duyệt kế hoạch: bật cả hai thì credit bị trừ hằng tuần mà không hỏi lại.</b>}
          <span>Từ 8 giờ sáng thứ Bảy, đội soạn kế hoạch cho tuần sau. Tuần nào đã có bài hoặc đang soạn thì đội bỏ qua.</span>
          {!approve.data.enabled && <span>Kế hoạch soạn xong vẫn chờ bạn duyệt.</span>}
        </Switch>
        {!approve.data.canChange && <p className="text-sm text-muted">Chỉ chủ thương hiệu bật hoặc tắt được.</p>}
      </div>}
    </Load>
  </Section>;
}

function Switch({ path, state, title, children }: { path: string; state: BrandSwitch; title: string; children: ReactNode }) {
  const action = useApiAction();
  return <div>
    <label className="auto-approve">
      <input type="checkbox" role="switch" checked={state.enabled} disabled={!state.canChange || action.isPending}
        onChange={(event) => action.mutate({ path, method: 'PUT', body: { enabled: event.currentTarget.checked } })} />
      <span>
        <strong>{title}</strong>
        {children}
        {state.since && <span>Đang bật từ {dateTime(state.since)}.</span>}
      </span>
    </label>
    <ErrorText error={action.error} />
  </div>;
}
