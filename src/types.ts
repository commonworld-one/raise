/** Minimal shape of a Workers Rate Limiting binding (optional, see README). */
export interface RateLimiter {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  DEMO_DB: D1Database;
  ASSETS: Fetcher;
  SITE_URL: string;
  /** Hackathon demo host. Requests to this hostname use DEMO_DB; every other hostname uses DB. */
  DEMO_SITE_URL: string;
  REPO_URL: string;
  /** Secret (wrangler secret put RAISE_TOKEN_PEPPER), 32+ characters: the HMAC pepper for stored secrets (src/secrets.ts). */
  RAISE_TOKEN_PEPPER?: string;
  /** Optional: coarse per-IP read limit. Not configured by default. */
  READ_LIMITER?: RateLimiter;
  /** Test seam (vitest.config.ts): base64 of public/og/assets.bin, for a run with no asset server behind ASSETS. */
  OG_ASSETS?: string;
}

/** Per-request context: which database, which host. */
export interface Ctx {
  env: Env;
  db: D1Database;
  demo: boolean;
  /** URL prefix for site links. Always '' now: the demo has its own host (raise-demo.commonworld.one), no /demo prefix. */
  base: string;
  origin: string;
  /** Request path and query as seen on this host (for the demo bar's "live product" link and the demo canonical). */
  path: string;
  search: string;
  /** Wall-clock instant of the request: counters, seasons, writes. */
  now: number;
  /** Age reads (activity windows, Active/Quiet, "ago" labels). The demo host pins this to DEMO_REFERENCE_MS so the recorded demo never ages out; on the product it equals now. */
  ageNow: number;
  ip: string;
  /** Demo host only: every visible card (id, stored count, granted), for the card-derived headline counters. */
  cards?: { id: number; joins_count: number; granted: boolean; muse_id?: number }[];
}

export type Kind = 'raise' | 'report';
export type Sort = 'hot' | 'rising' | 'top' | 'new';
export type Active = '24h' | '7d' | '30d' | 'all';
