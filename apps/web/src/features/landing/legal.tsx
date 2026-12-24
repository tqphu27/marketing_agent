import type { ReactNode } from 'react';
import { PublicHeader } from '@/components/shell';
import { SiteFooter } from './site-footer';

/** A value only the company can give. Kept loud on the page so a draft cannot pass for the final text. */
export function Blank({ children }: { children: string }) {
  return <span className="lp-blank">[{children}: chưa điền]</span>;
}

export function LegalPage({ title, sections }: { title: string; sections: [string, ReactNode][] }) {
  return <><PublicHeader /><main id="main" className="landing-frame">
    <article className="lp-legal">
      <header className="grid gap-4">
        <h1>{title}</h1>
        <p className="lp-draft text-sm"><strong>Bản nháp, chưa được luật sư xem.</strong> Chưa có hiệu lực pháp lý cho tới khi điền đủ thông tin và được duyệt.</p>
        <p className="text-sm text-muted">Bản ngày 24/12/2026.</p>
      </header>
      {sections.map(([heading, body], index) => <section key={heading}>
        <h2>{index + 1}. {heading}</h2>{body}
      </section>)}
    </article>
  </main><SiteFooter /></>;
}
