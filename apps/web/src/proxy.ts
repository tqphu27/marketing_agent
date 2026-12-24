import { NextResponse, type NextRequest } from 'next/server';

/** The bank-transfer QR is an image drawn by SePay. */
const imageOrigins = ['https://qr.sepay.vn'];

/**
 * The API's own address, which signed file links point to and uploads are sent to, and origins added by the server's
 * settings. Anything that is not a plain origin is dropped, so a typo cannot widen the policy.
 */
function extraOrigins() {
  return [process.env.API_ORIGIN ?? 'http://localhost:4000', ...(process.env.CSP_EXTRA_ORIGINS ?? '').split(',')].map((value) => value.trim()).filter((value) => {
    try { return new URL(value).origin === value && /^https?:/.test(value); } catch { return false; }
  });
}

/**
 * Sets the content policy of every page (Next.js guide "content-security-policy"). Scripts run only with this request's nonce,
 * which Next.js puts on its own ones. Styles stay open: charts and the calendar set sizes with the `style` attribute.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const development = process.env.NODE_ENV === 'development';
  const https = (process.env.WEB_ORIGIN ?? '').startsWith('https://');
  const extra = extraOrigins();
  const from = (...sources: string[]) => [...new Set(sources)].join(' ');
  const policy = [
    `default-src 'self'`,
    `script-src ${from("'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(development ? ["'unsafe-eval'"] : []))}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src ${from("'self'", 'data:', 'blob:', ...imageOrigins, ...extra)}`,
    `media-src ${from("'self'", 'blob:', ...extra)}`,
    `connect-src ${from("'self'", ...extra)}`,
    `font-src 'self' data:`,
    `object-src 'none'`,
    `frame-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    ...(https ? ['upgrade-insecure-requests'] : []),
  ].join('; ');

  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  if (https) response.headers.set('Strict-Transport-Security', 'max-age=31536000');
  return response;
}

export const config = {
  matcher: [{ source: '/((?!api/|_next/static|_next/image|\\.well-known/|favicon.ico).*)' }],
};
