import type { Metadata } from 'next';
import { ContactForm } from '@/features/landing/contact-form';
import { pageMetadata } from '@/lib/seo';

export const metadata: Metadata = pageMetadata('/contact-sales', 'Liên hệ tư vấn', 'Hỏi giá và tư vấn về đội marketing AI cho thương hiệu hoặc kênh cá nhân của bạn.');

export default function Page() {
  return <ContactForm />;
}
