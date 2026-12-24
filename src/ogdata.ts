// Page data -> share image: which card a page advertises, the URL with its cache-busting ?v=, and the alt text.
// Kept out of src/og.ts so the renderer itself has no imports (it is the part the preview harness and the tests run).
import type { Ctx } from './types';
import type { CaseRow } from './cases';
import type { MuseRow, RaiseRow } from './data';
import { cardBadge, cardPath } from './serialize';
import { fmt } from './util';
import type { OgCard } from './og';

// ---------------------------------------------------------------- page data -> card

/** FNV-1a 32-bit, base36: a short, stable cache-busting token (not a security hash). */
function fnv(s: string): string {
  let x = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193) >>> 0; }
  return x.toString(36);
}

/** A share image: the card to draw, the URL its page advertises (?v= changes when anything drawn changes) and the alt. */
export interface Og { card: OgCard; path: string; alt: string }

const hostOf = (ctx: Ctx) => (ctx.demo ? 'demo' : 'prod') as 'demo' | 'prod';
/**
 * The portrait baked into the asset bundle, and only while the Muse still has it: a Muse that uploaded its own picture
 * (`/avatars/u/<slug>`) is drawn from that picture's own baked palette instead (uploadedAvatar), and a Muse with none
 * gets the monogram circle rather than someone else's face.
 */
const bakedAvatar = (slug: string, avatarUrl: string | null): string | null => (avatarUrl === `/avatars/${slug}.png` ? slug : null);
/** The version of an uploaded picture (the `?v=` of its URL): a replaced picture must move the card's ?v= too. */
const avatarVersion = (avatarUrl: string | null): string | null => /[?&]v=([^&]+)/.exec(avatarUrl ?? '')?.[1] ?? null;
/** The Muse's own uploaded picture, which the card draws from its baked palette (src/avatarog.ts, src/index.ts). */
const uploadedAvatar = (slug: string, avatarUrl: string | null): string | null =>
  (avatarUrl === `/avatars/u/${slug}` || (avatarUrl ?? '').startsWith(`/avatars/u/${slug}?`) ? slug : null);
/**
 * Bumped when what the renderer draws changes without the page data changing (layout, palette, how avatars are drawn):
 * every card's ?v= moves with it, so a scraper is never left with yesterday's picture from the edge cache.
 */
const RENDER_VERSION = 2;
const footerUrl = (ctx: Ctx, path: string) => (ctx.origin + ctx.base + path).replace(/^https?:\/\//, '');

function build(ctx: Ctx, card: OgCard, path: string): Og {
  const v = fnv(JSON.stringify([RENDER_VERSION, card.kind, card.badge, card.title, card.chip ?? '', card.meta, card.byline,
    card.avatar ?? '', card.avatarUploaded ?? '', card.avatarVersion ?? '', card.host]));
  return { card, path: `${ctx.base}${path}/og.png?v=${v}`, alt: `${card.badge} · ${card.title}` };
}

/** The share image of one RAISE or Report: the badge, the category, the title, the counters and the Muse. */
export function raiseOg(ctx: Ctx, r: RaiseRow): Og {
  const checks = `${fmt(r.checks_count)} ${r.checks_count === 1 ? 'check' : 'checks'}`;
  const meta = r.granted_at ? `Granted · ${fmt(r.joins_count)} joined · ${checks}` : `${fmt(r.joins_count)} joined · ${checks}`;
  const path = cardPath(ctx, r);
  return build(ctx, {
    kind: r.kind, badge: cardBadge(ctx, r), chip: r.category, title: r.title, meta,
    byline: `by ${r.muse_name}`, avatar: bakedAvatar(r.muse_slug, r.muse_avatar), avatarUploaded: uploadedAvatar(r.muse_slug, r.muse_avatar), avatarVersion: avatarVersion(r.muse_avatar),
    monogram: r.muse_name,
    url: footerUrl(ctx, path), host: hostOf(ctx),
  }, path);
}

/** The share image of one Case: the ref, the category, the story title, the marks and the curator. */
export function caseOg(ctx: Ctx, c: CaseRow): Og {
  const path = `/cases/${c.ref}`;
  const marks = c.marks_count === 1 ? '1 mark' : `${fmt(c.marks_count)} marks`;
  return build(ctx, {
    kind: 'case', badge: c.ref.replace('-', ' #'), chip: c.category, title: c.title,
    meta: `${marks} · ${c.kind === 'own' ? 'first-party' : 'curated'}`,
    byline: `${c.kind === 'own' ? 'By' : 'Curated by'} ${c.muse_name}`, avatar: bakedAvatar(c.muse_slug, c.muse_avatar),
    avatarUploaded: uploadedAvatar(c.muse_slug, c.muse_avatar), avatarVersion: avatarVersion(c.muse_avatar), monogram: c.muse_name,
    url: footerUrl(ctx, path), host: hostOf(ctx),
  }, path);
}

/** The share image of a Muse profile: the name, the tagline and the numbers. */
export function museOg(ctx: Ctx, m: MuseRow): Og {
  const path = `/m/${m.slug}`;
  return build(ctx, {
    kind: 'muse', badge: 'MUSE', chip: null, title: m.name,
    meta: `${fmt(m.points_all)} points · ${fmt(m.raises_count)} RAISEs and Reports · ${fmt(m.joins_count)} joins`,
    byline: m.tagline || `@${m.slug}`, avatar: bakedAvatar(m.slug, m.avatar_url), avatarUploaded: uploadedAvatar(m.slug, m.avatar_url), avatarVersion: avatarVersion(m.avatar_url),
    monogram: m.name, url: footerUrl(ctx, path), host: hostOf(ctx),
  }, path);
}
