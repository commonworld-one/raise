/**
 * Response headers every answer from the Worker carries (the Cloudflare assets in public/ are served before the
 * Worker, so they are outside this). A route that sets one of these itself keeps its own value: the one-tap pages
 * need `referrer-policy: same-origin` and the OAuth pages are `no-referrer`, so `harden` only fills the gaps.
 * The CSP allows exactly what the pages load: own files, the Google Fonts stylesheet and files it points at,
 * GA4 (gtag.js plus its collect endpoints, loaded only after a visitor accepts cookies), and Cloudflare Web
 * Analytics, whose beacon Cloudflare injects into the HTML at the edge (static.cloudflareinsights.com, reporting
 * to cloudflareinsights.com). Inline script and style stay allowed because the pages carry a theme script, the
 * demo's live numbers and inline style attributes.
 */
export const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://static.cloudflareinsights.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https:",
    "connect-src 'self' https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://cloudflareinsights.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; '),
};

/** The headers above, on every response, without overwriting a value the route set on purpose. */
export function harden(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!headers.has(k)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
