import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/seo';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/admin', '/brand', '/creator', '/mcp-authorize', '/dev', '/403'] },
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
