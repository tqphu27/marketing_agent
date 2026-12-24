import Link from 'next/link';
import { BrandMark } from '@/components/shell';

export function SiteFooter() {
  return <footer className="landing-frame flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-6 sm:px-6">
    <BrandMark />
    <nav aria-label="Liên kết cuối trang" className="flex flex-wrap gap-x-5 text-sm">
      {[['/contact-sales', 'Liên hệ tư vấn'], ['/terms', 'Điều khoản'], ['/privacy', 'Chính sách bảo mật']].map(([href, label]) =>
        <Link key={href} href={href} className="inline-link inline-flex min-h-11 items-center">{label}</Link>)}
    </nav>
  </footer>;
}
