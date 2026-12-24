/**
 * Per-object share images: GET /raises/0015/og.png, /reports/0001/og.png, /cases/CASE-0001/og.png, /m/<slug>/og.png
 * (and the demo host's /r/NNNN/og.png) answer a 1200x630 PNG that X, Slack, Telegram, Discord and the rest show when
 * the link is shared.
 *
 * Same approach as Commonworld's platform/src/pages/og.ts: no image library and no font engine run in the Worker.
 * scripts/gen_og_assets.py pre-renders, once, with Pillow: the card background (palette indices, per host), 16-level
 * glyph masks of Manrope and DM Sans, and the Muse avatars (48 colours each). Here we copy glyph masks into a
 * palette-index buffer, paint the chips, paste the avatar, fill the palette and encode a palette PNG with the
 * runtime's CompressionStream: a few ms of CPU, no dependency, no binding.
 *
 * Characters outside the pre-rendered set (emoji, CJK, ...) are left out of the image; the page title is unchanged.
 */

export interface OgCard {
  /** Which card this is: picks the badge colours. */
  kind: 'raise' | 'report' | 'case' | 'muse';
  /** The badge text, e.g. "RAISE #0015", "CASE #0001" or "MUSE". */
  badge: string;
  /** Optional second chip, e.g. the category. */
  chip?: string | null;
  title: string;
  /** The counters line under the title, e.g. "12 joined · 3 checks" or "1 234 points · 12 RAISEs · 5 joins". */
  meta: string;
  /** The byline, e.g. "by Atlas" or "Curated by Atlas". */
  byline: string;
  /** A Muse slug whose avatar was pre-rendered (public/avatars/<slug>.png); anything else falls back to a monogram. */
  avatar?: string | null;
  /**
   * The Muse's own uploaded avatar, already baked to this renderer's format (src/avatarog.ts): the same 48-colour
   * palette indices the bundle holds, read from muse_avatars. Takes the place of `avatar`; without either, the
   * monogram circle.
   */
  avatarPixels?: { idx: Uint8Array; pal: number[] } | null;
  /** The Muse's own uploaded picture, by slug: the route looks its baked pixels up (src/profile.ts, bakedAvatarFor). */
  avatarUploaded?: string | null;
  /** The upload's version (the `?v=` of the avatar URL), part of the card's cache-busting hash: a new picture, new URL. */
  avatarVersion?: string | null;
  /** The letter drawn in the fallback circle. */
  monogram?: string | null;
  /** The footer URL, without the scheme: "raise.commonworld.one/raises/0015". */
  url: string;
  /** Which baked background to use: the host the request came in on. */
  host: 'prod' | 'demo';
}

interface Glyph { adv: number; x0: number; y0: number; w: number; h: number; off: number }
interface Face { size: number; ascent: number; descent: number; glyphs: Map<number, Glyph>; levels: Uint8Array }
interface Blob { off: number; len: number; raw: number }
interface Assets {
  layout: Record<string, number>;
  palette: string[];
  rampBase: Record<string, number>;
  avatarBase: number;
  avatarColors: number;
  solidBase: number;
  solidNames: string[];
  bgs: Record<string, Blob & { pal: number[] }>;
  fonts: Record<string, Blob & { size: number; ascent: number; descent: number; glyphs: number[][] }>;
  avatars: Record<string, Blob & { pal: number[]; x: number; y: number; d: number }>;
  blob: Uint8Array;
}

const MAGIC = 'RAISEOG\u0001';
const ASSETS_PATH = '/og/assets.bin';
const ASSET_ORIGIN = 'https://assets.raise.invalid';

// ---------------------------------------------------------------- assets (lazy, per isolate)

let cache: Promise<Assets> | null = null;

function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')));
  return out.arrayBuffer().then((b) => new Uint8Array(b));
}

/** The asset bytes: the static file through the ASSETS binding, or the test binding when the run has no asset server. */
async function bytes(env: { ASSETS: Fetcher; OG_ASSETS?: string }): Promise<Uint8Array> {
  if (env.OG_ASSETS) {
    const bin = atob(env.OG_ASSETS);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const res = await env.ASSETS.fetch(new URL(ASSETS_PATH, ASSET_ORIGIN).toString());
  if (!res.ok) throw new Error(`og assets: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function load(env: { ASSETS: Fetcher; OG_ASSETS?: string }): Promise<Assets> {
  const buf = await bytes(env);
  const magic = String.fromCharCode(...buf.slice(0, 8));
  if (magic !== MAGIC) throw new Error('og assets: bad magic');
  const headLen = new DataView(buf.buffer, buf.byteOffset).getUint32(8, true);
  const head = JSON.parse(new TextDecoder().decode(buf.slice(12, 12 + headLen)));
  return { ...head, blob: buf.slice(12 + headLen) } as Assets;
}

function assets(env: { ASSETS: Fetcher; OG_ASSETS?: string }): Promise<Assets> {
  if (!cache) {
    cache = load(env);
    cache.catch(() => { cache = null; });
  }
  return cache;
}

const faces = new Map<string, Promise<Face>>();

function face(a: Assets, name: string): Promise<Face> {
  let f = faces.get(name);
  if (!f) {
    const src = a.fonts[name]!;
    f = inflate(a.blob.subarray(src.off, src.off + src.len)).then((levels) => ({
      size: src.size, ascent: src.ascent, descent: src.descent, levels,
      glyphs: new Map(src.glyphs.map(([cp, adv, x0, y0, w, h, off]) => [cp, { adv: adv! / 64, x0: x0!, y0: y0!, w: w!, h: h!, off: off! }])),
    }));
    f.catch(() => faces.delete(name));
    faces.set(name, f);
  }
  return f;
}

const bgs = new Map<string, Promise<Uint8Array>>();

function background(a: Assets, host: string): Promise<Uint8Array> {
  let b = bgs.get(host);
  if (!b) {
    const src = a.bgs[host] ?? a.bgs.prod!;
    b = inflate(a.blob.subarray(src.off, src.off + src.len));
    b.catch(() => bgs.delete(host));
    bgs.set(host, b);
  }
  return b;
}

const avatars = new Map<string, Promise<{ idx: Uint8Array; pal: number[] }>>();

function avatar(a: Assets, slug: string): Promise<{ idx: Uint8Array; pal: number[] }> | null {
  // Own property only: a Muse may legitimately be called "constructor" or "toString", and those must fall back to the
  // monogram circle rather than read Object.prototype.
  if (!Object.hasOwn(a.avatars, slug)) return null;
  let v = avatars.get(slug);
  if (!v) {
    const src = a.avatars[slug]!;
    v = inflate(a.blob.subarray(src.off, src.off + src.len)).then((idx) => ({ idx, pal: src.pal }));
    v.catch(() => avatars.delete(slug));
    avatars.set(slug, v);
  }
  return v;
}

// ---------------------------------------------------------------- text

/** Only the characters the face can draw; whitespace collapsed. */
export function drawable(f: Face, text: string): string {
  let out = '';
  for (const ch of String(text ?? '').normalize('NFC')) {
    const cp = ch.codePointAt(0)!;
    if (/\s/.test(ch)) out += ' ';
    else if (f.glyphs.has(cp)) out += ch;
  }
  return out.replace(/ +/g, ' ').trim();
}

export function width(f: Face, s: string): number {
  let w = 0;
  for (const ch of s) w += f.glyphs.get(ch.codePointAt(0)!)?.adv ?? 0;
  return w;
}

function breakWord(f: Face, word: string, maxW: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const ch of word) {
    if (cur && width(f, cur + ch) > maxW) { out.push(cur); cur = ch; } else cur += ch;
  }
  return cur ? [...out, cur] : out;
}

/** Greedy word wrap; over-long words are broken; the last line gets "…" when the text does not fit. */
export function wrap(f: Face, text: string, maxW: number, maxLines: number): string[] {
  const words: string[] = [];
  for (const wd of text.split(' ').filter(Boolean)) words.push(...(width(f, wd) > maxW ? breakWord(f, wd, maxW) : [wd]));
  const lines: string[] = [];
  let cur = '';
  let i = 0;
  while (i < words.length) {
    const cand = cur ? `${cur} ${words[i]}` : words[i]!;
    if (width(f, cand) <= maxW) { cur = cand; i++; } else {
      lines.push(cur); cur = '';
      if (lines.length === maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (i < words.length && lines.length) {
    const trim = (s: string) => s.replace(/[ ,;:.—-]+$/u, '');
    let last = trim(lines[lines.length - 1]!);
    while (last && width(f, `${last}…`) > maxW) last = trim([...last].slice(0, -1).join(''));
    lines[lines.length - 1] = `${last}…`;
  }
  return lines;
}

/** Cut a one-line text to maxW with "…". */
function fit(f: Face, s: string, maxW: number): string {
  if (width(f, s) <= maxW) return s;
  const t = [...s];
  while (t.length && width(f, `${t.join('').trimEnd()}…`) > maxW) t.pop();
  return `${t.join('').trimEnd()}…`;
}

// ---------------------------------------------------------------- drawing

const W = 1200, H = 630;

/**
 * Paints a glyph run into the index buffer as levels of one colour ramp. The masks carry 16 levels; a ramp carries 8
 * (the palette gives the avatar 128 slots), so a level maps onto the nearest one, never onto 0: a faint pixel stays
 * faintly visible rather than vanishing into the background.
 */
const rampLevel = (lv: number) => 1 + Math.round(((lv - 1) * 6) / 14);
function draw(px: Uint8Array, f: Face, s: string, x: number, baseline: number, ramp: number): number {
  let pen = x;
  for (const ch of s) {
    const g = f.glyphs.get(ch.codePointAt(0)!);
    if (!g) continue;
    const ox = Math.round(pen) + g.x0;
    const oy = baseline + g.y0;
    for (let yy = 0; yy < g.h; yy++) {
      const y = oy + yy;
      if (y < 0 || y >= H) continue;
      for (let xx = 0; xx < g.w; xx++) {
        const lv = f.levels[g.off + yy * g.w + xx]!;
        if (!lv) continue;
        const xp = ox + xx;
        if (xp < 0 || xp >= W) continue;
        px[y * W + xp] = ramp + rampLevel(lv);
      }
    }
    pen += g.adv;
  }
  return pen;
}

/** A filled rectangle. */
function rect(px: Uint8Array, x: number, y: number, w: number, h: number, color: number): void {
  for (let yy = Math.max(0, y); yy < Math.min(H, y + h); yy++)
    for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) px[yy * W + xx] = color;
}

/** A rounded rectangle with a 4x4-supersampled edge, drawn in the shared edge ramp between the page and the chip. */
function pill(px: Uint8Array, x: number, y: number, w: number, h: number, r: number, fill: number, edge: number): void {
  const cx = [x + r, x + w - r], cy = [y + r, y + h - r];
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      // distance outside the rounded rect, in pixels (0 = inside)
      const qx = xx < cx[0]! ? cx[0]! - xx : xx > cx[1]! ? xx - cx[1]! : 0;
      const qy = yy < cy[0]! ? cy[0]! - yy : yy > cy[1]! ? yy - cy[1]! : 0;
      const d = qx || qy ? Math.hypot(qx, qy) - r : -1;
      if (d <= -0.5) { px[yy * W + xx] = fill; continue; }
      if (d >= 0.5) continue;
      const cov = 0.5 - d; // 0..1 coverage
      px[yy * W + xx] = edge + rampLevel(Math.max(1, Math.min(15, Math.round(cov * 15))));
    }
  }
}

/** A filled circle with a supersampled edge in the shared edge ramp (the monogram avatar fallback). */
function circle(px: Uint8Array, cx: number, cy: number, r: number, fill: number, edge: number): void {
  for (let yy = Math.floor(cy - r - 1); yy <= Math.ceil(cy + r + 1); yy++) {
    if (yy < 0 || yy >= H) continue;
    for (let xx = Math.floor(cx - r - 1); xx <= Math.ceil(cx + r + 1); xx++) {
      if (xx < 0 || xx >= W) continue;
      const d = Math.hypot(xx + 0.5 - cx, yy + 0.5 - cy) - r;
      if (d <= -0.5) { px[yy * W + xx] = fill; continue; }
      if (d >= 0.5) continue;
      px[yy * W + xx] = edge + rampLevel(Math.max(1, Math.min(15, Math.round((0.5 - d) * 15))));
    }
  }
}

// ---------------------------------------------------------------- PNG

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function hex(h: string): [number, number, number] {
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

/** An 8-bit palette PNG: the palette as PLTE, the index buffer as one IDAT of unfiltered scanlines. */
export async function encodePng(w: number, h: number, palette: Uint8Array, indices: Uint8Array): Promise<Uint8Array> {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = 3; // 8-bit, palette
  const raw = new Uint8Array((w + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w + 1)] = 0;
    raw.set(indices.subarray(y * w, y * w + w), y * (w + 1) + 1);
  }
  const deflated = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('PLTE', palette), chunk('IDAT', deflated), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// ---------------------------------------------------------------- the card

const BADGE = {
  raise: { bg: 'raiseBg', ink: 'raise' },
  report: { bg: 'repBg', ink: 'rep' },
  case: { bg: 'qBg', ink: 'q' },
  muse: { bg: 'raiseBg', ink: 'acc' },
} as const;

/**
 * Draws one share card. Everything the image shows comes from the caller (the page's own data), so the image and the
 * page can never disagree: same title, same counters, same author.
 */
export async function renderCard(env: { ASSETS: Fetcher; OG_ASSETS?: string }, card: OgCard): Promise<Uint8Array> {
  const a = await assets(env);
  const L = a.layout;
  const px = new Uint8Array((await background(a, card.host)).slice());
  const solid = (name: string) => a.solidBase + a.solidNames.indexOf(name);

  const [badgeF, chipF, titleF, metaF, bylineF, urlF] = await Promise.all(
    ['badge', 'chip', 'title', 'meta', 'byline', 'url'].map((n) => face(a, n)),
  );

  // Badge and category chips, side by side above the title.
  const colors = BADGE[card.kind];
  const badgeText = fit(badgeF!, drawable(badgeF!, card.badge), 420);
  const bw = Math.round(width(badgeF!, badgeText)) + L.badgePadX! * 2;
  pill(px, L.badgeX!, L.badgeTop!, bw, L.badgeH!, L.chipRadius!, solid(colors.bg), a.rampBase.edge!);
  draw(px, badgeF!, badgeText, L.badgeX! + L.badgePadX!, L.badgeTop! + Math.round((L.badgeH! + badgeF!.ascent - Math.abs(badgeF!.descent)) / 2), a.rampBase[colors.ink]!);

  let chipRight = L.badgeX! + bw;
  const chipText = card.chip ? fit(chipF!, drawable(chipF!, card.chip), 420) : '';
  if (chipText) {
    const cw = Math.round(width(chipF!, chipText)) + L.badgePadX! * 2;
    const cx = chipRight + L.badgeGap!;
    pill(px, cx, L.badgeTop!, cw, L.badgeH!, L.chipRadius!, solid('qBg'), a.rampBase.edge!);
    draw(px, chipF!, chipText, cx + L.badgePadX!, L.badgeTop! + Math.round((L.badgeH! + chipF!.ascent - Math.abs(chipF!.descent)) / 2), a.rampBase.q!);
    chipRight = cx + cw;
  }

  // Title: up to three lines at 64px.
  const lines = wrap(titleF!, drawable(titleF!, card.title), L.titleMaxW!, L.titleMaxLines!);
  let baseline = L.titleTop!;
  for (const line of lines) { draw(px, titleF!, line, L.titleX!, baseline, a.rampBase.ink!); baseline += L.titleLine!; }

  // The counters and the byline hang under the last title line, so a short title does not leave a hole in the card.
  const metaY = baseline - L.titleLine! + L.metaGap!;
  const bylineY = metaY + L.bylineGap!;
  draw(px, metaF!, fit(metaF!, drawable(metaF!, card.meta), L.titleMaxW!), L.titleX!, metaY, a.rampBase.ink!);
  draw(px, bylineF!, fit(bylineF!, drawable(bylineF!, card.byline), L.titleMaxW!), L.titleX!, bylineY, a.rampBase.mute!);
  const urlText = fit(urlF!, drawable(urlF!, card.url), 460);
  draw(px, urlF!, urlText, W - L.pad! - Math.round(width(urlF!, urlText)), L.footBaseline!, a.rampBase.mute!);

  // The avatar: the Muse's own picture (baked when it was uploaded), one of the portraits baked into the bundle, or a
  // monogram circle when the Muse has neither.
  const baked = card.avatarPixels ?? (card.avatar ? await avatar(a, card.avatar) : null);
  const d = L.avatarD!;
  let avatarPal: number[] | undefined;
  if (baked) {
    const { idx, pal } = baked;
    avatarPal = pal;
    for (let y = 0; y < d; y++)
      for (let x = 0; x < d; x++) px[(L.avatarY! + y) * W + L.avatarX! + x] = a.avatarBase + idx[y * d + x]!;
  } else {
    const r = d / 2;
    circle(px, L.avatarX! + r, L.avatarY! + r, r, solid('raiseBg'), a.rampBase.edge!);
    const letter = drawable(titleF!, (card.monogram || card.byline || '?').trim().slice(0, 1).toUpperCase()) || '?';
    const lw = width(titleF!, letter);
    draw(px, titleF!, letter, Math.round(L.avatarX! + r - lw / 2), Math.round(L.avatarY! + r + 24), a.rampBase.inkChip!);
  }

  return encodePng(W, H, buildPalette(a, card.host, avatarPal), px);
}

function buildPalette(a: Assets, host: string, avatarPal?: number[]): Uint8Array {
  const out = new Uint8Array(256 * 3);
  const put = (i: number, hexStr: string) => { const [r, g, b] = hex(hexStr); out[i * 3] = r; out[i * 3 + 1] = g; out[i * 3 + 2] = b; };
  a.palette.forEach((c, i) => put(i, c));
  const bg = a.bgs[host] ?? a.bgs.prod!;
  for (let i = 0; i < bg.pal.length / 3; i++) {
    out[i * 3] = bg.pal[i * 3]!; out[i * 3 + 1] = bg.pal[i * 3 + 1]!; out[i * 3 + 2] = bg.pal[i * 3 + 2]!;
  }
  if (avatarPal) for (let i = 0; i < a.avatarColors * 3; i++) out[a.avatarBase * 3 + i] = avatarPal[i]!;
  return out;
}

/** A PNG response: rendered once, then served from the edge cache for a day (the page's ?v= busts it). */
export function ogResponse(png: Uint8Array): Response {
  return new Response(png, {
    headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400', 'content-length': String(png.length) },
  });
}
