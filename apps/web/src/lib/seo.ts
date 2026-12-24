import { APP_NAME } from '@campaign/shared';
import type { Metadata } from 'next';

/** The public address of the web app, for canonical links, the sitemap and the share image. */
export const siteUrl = (process.env.WEB_ORIGIN ?? 'http://localhost:3000').replace(/\/+$/, '');

export function pageMetadata(path: string, title: string, description: string): Metadata {
  return {
    title, description, alternates: { canonical: path },
    openGraph: { title: `${title} · ${APP_NAME}`, description, url: path, siteName: APP_NAME, locale: 'vi_VN', type: 'website', images: ['/opengraph-image'] },
    twitter: { card: 'summary_large_image' },
  };
}
