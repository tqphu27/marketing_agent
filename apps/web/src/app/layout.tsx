import type { Metadata } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { headers } from 'next/headers';
import { NextIntlClientProvider } from 'next-intl';
import { APP_NAME } from '@campaign/shared';
import { Providers } from '@/components/providers';
import { creatorMarket } from '@/lib/features';
import { siteUrl } from '@/lib/seo';
import messages from '@/messages/vi.json';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import '@fontsource-variable/inter/index.css';
import './globals.css';
import './workspace.css';

const title = creatorMarket ? `${APP_NAME} · Kết nối thương hiệu với người sáng tạo` : `${APP_NAME} · Đội marketing AI cho thương hiệu và kênh của bạn`;
const description = creatorMarket ? 'Nền tảng kết nối thương hiệu F&B Việt Nam với người sáng tạo nội dung.'
  : 'Đội marketing AI cho mọi ngành và kênh cá nhân: kế hoạch video ngắn hằng tuần, kịch bản, caption và brief quay để bạn duyệt.';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: title, template: `%s · ${APP_NAME}` },
  description,
  openGraph: { title, description, siteName: APP_NAME, locale: 'vi_VN', type: 'website' },
  twitter: { card: 'summary_large_image' },
};

const themeScript = "try{document.documentElement.dataset.theme=localStorage.getItem('campaign-theme')||'light'}catch{}";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading the header also makes every page render per request, which the nonce needs.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="vi" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <head><script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>
        <a className="skip-link" href="#main">Đến nội dung chính</a>
        <NextIntlClientProvider locale="vi" timeZone="Asia/Ho_Chi_Minh" messages={messages}>
          <Providers>{children}</Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
