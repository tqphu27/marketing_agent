import type { Metadata } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { headers } from 'next/headers';
import { NextIntlClientProvider } from 'next-intl';
import { APP_NAME } from '@campaign/shared';
import { Providers } from '@/components/providers';
import messages from '@/messages/vi.json';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import '@fontsource-variable/inter/index.css';
import './globals.css';
import './workspace.css';

export const metadata: Metadata = {
  title: APP_NAME,
  description: 'Nền tảng kết nối thương hiệu F&B Việt Nam với người sáng tạo nội dung.',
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
