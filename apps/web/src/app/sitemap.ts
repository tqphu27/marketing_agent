import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/seo';

export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', '/contact-sales', '/signup', '/terms', '/privacy'].map((path) => ({ url: `${siteUrl}${path}` }));
}
