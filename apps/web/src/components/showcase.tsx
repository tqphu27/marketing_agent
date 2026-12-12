'use client';

import { Megaphone } from 'lucide-react';
import { showcaseSchema } from '@campaign/shared';
import { DeadlineChip, StatusBadge } from '@/components/ui';
import { useApi } from '@/lib/use-api';

export function LandingShowcase() {
  const { data } = useApi('/showcase', showcaseSchema);
  if (!data) return null;
  const { campaign, reviews } = data;

  return <div className="hero-ui showcase-frame">
    <div className="showcase-window panel overflow-hidden">
      <div className="showcase-titlebar">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <Megaphone aria-hidden className="size-4 shrink-0 text-muted" />
          <span className="hidden text-sm text-muted sm:inline">Chiến dịch</span>
          <span aria-hidden className="hidden text-muted sm:inline">/</span>
          <h2 className="min-w-0 text-sm! leading-5!">{campaign.name}</h2>
        </div>
        <span className="text-xs text-muted">Dữ liệu minh hoạ</span>
      </div>
      <div className={reviews.length ? 'grid md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]' : 'grid'}>
        <div className="grid content-start gap-4 p-4 sm:p-7 md:border-r md:border-line">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-medium">Suất đã nhận</p><StatusBadge status={campaign.status} /></div>
            <p className="showcase-value flex flex-wrap items-baseline gap-2 font-semibold tabular-nums">
              {campaign.assigned}<span className="text-base font-medium tracking-normal text-muted">/ {campaign.slots}</span>
            </p>
          </div>
          <progress aria-label="Tiến độ nhận suất" className="h-1 w-full accent-primary" value={campaign.assigned} max={Math.max(1, campaign.slots)} />
          {campaign.deadline && <DeadlineChip at={campaign.deadline} label="Hạn gần nhất" />}
        </div>
        {!!reviews.length && <div className="min-w-0 border-t border-line p-4 sm:p-7 md:border-t-0">
          <div className="mb-1 flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Bài chờ duyệt</h3>
            <span className="mono tabular-nums text-muted">{reviews.length}</span>
          </div>
          <ul className="divide-y divide-line">
            {reviews.map((review) => <li key={review.id} className="flex items-center gap-3 py-2.5 last:pb-0">
              {review.thumbnail && <img src={review.thumbnail} alt="" width={56} height={42} loading="lazy" className="aspect-4/3 w-14 shrink-0 rounded-md object-cover" />}
              <div className="min-w-0"><p className="wrap-break-word text-sm font-medium leading-5">{review.name}</p>
                <small className="text-muted">{review.creator}</small></div>
            </li>)}
          </ul>
        </div>}
      </div>
    </div>
  </div>;
}
