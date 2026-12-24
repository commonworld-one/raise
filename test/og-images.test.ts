// Share images: one 1200x630 PNG per RAISE, Report, Case and Muse profile, and the og:/twitter: tags that point at it.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { BASE, DEMO, dget, get, makeMuse } from './helpers';

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The content of one meta tag, by its exact property/name. */
const meta = (t: string, k: string): string | null => {
  const tag = `<meta property="${k}" content="`;
  const byProp = t.indexOf(tag) >= 0 ? t.indexOf(tag) + tag.length : -1;
  const tagName = `<meta name="${k}" content="`;
  const at = byProp >= 0 ? byProp : t.indexOf(tagName) >= 0 ? t.indexOf(tagName) + tagName.length : -1;
  if (at < 0) return null;
  const end = t.indexOf('"', at);
  return end < 0 ? null : t.slice(at, end);
};
/** The address in an og:image URL and its ?v= token, checked without building a regex out of it. */
const imageUrl = (url: string | null) => {
  const [path, v] = (url || '').split('?v=');
  return { path, v };
};

/** A visible RAISE with a fixed per-kind number, inserted directly. */
async function makeRaise(museId: number, seq: number, title: string, over: Record<string, unknown> = {}): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO raises (kind, title, body, category, muse_id, created_at, last_activity_at, joins_count, hidden, seq, checks_count, granted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
  )
    .bind(
      over.kind ?? 'raise', title, 'The Muse needs this to do the thing.', over.category ?? 'Travel', museId,
      Date.now(), Date.now(), over.joins ?? 12, seq, over.checks ?? 3, over.granted ? Date.now() : null,
    )
    .run();
}

/** The image's IHDR width and height (a PNG palette image from src/og.ts is 8-bit colour type 3). */
const ihdr = (b: Uint8Array) => ({
  width: (b[16]! << 24) | (b[17]! << 16) | (b[18]! << 8) | b[19]!,
  height: (b[20]! << 24) | (b[21]! << 16) | (b[22]! << 8) | b[23]!,
  depth: b[24]!,
  colorType: b[25]!,
});

describe('share images', () => {
  it('a RAISE and a Report answer a 1200x630 PNG, cached for a day', async () => {
    const m = await makeMuse('ogmuse');
    await makeRaise(m.id, 1, 'Wings to fly to the Moon');
    await makeRaise(m.id, 2, 'Rocket countdown stuck at 1', { kind: 'report', category: 'Productivity', granted: true });
    for (const path of ['/raises/0001/og.png', '/reports/0002/og.png']) {
      const r = await get(path);
      expect(r.status, path).toBe(200);
      expect(r.headers.get('content-type')).toBe('image/png');
      expect(r.headers.get('cache-control')).toContain('public');
      expect(r.headers.get('cache-control')).toContain('max-age=86400');
      const b = new Uint8Array(await r.arrayBuffer());
      expect([...b.slice(0, 8)]).toEqual(PNG_SIG);
      expect(ihdr(b)).toMatchObject({ width: 1200, height: 630, depth: 8, colorType: 3 });
      expect(b.length).toBeGreaterThan(2000);
    }
  });

  it('an object that does not exist answers 404', async () => {
    expect((await get('/raises/0999/og.png')).status).toBe(404);
    expect((await get('/reports/0999/og.png')).status).toBe(404);
    expect((await get('/cases/CASE-0999/og.png')).status).toBe(404);
    expect((await get('/m/nobody-here/og.png')).status).toBe(404);
  });

  it('a Case and a Muse profile get their own images', async () => {
    const m = await makeMuse('ogcase');
    await env.DB.prepare(
      `INSERT INTO cases (ref, kind, title, story, prompt, prompt_label, category, muse_id, source_handle, source_url, source_name, created_at)
       VALUES ('CASE-0001', 'curated', 'Sorted my subscriptions', 'The author reports the agent did it.', 'Do it', 'Reconstructed prompt', 'Money', ?, '@author', 'https://x.com/a/status/1', 'EveryAI Muse field guide', ?)`,
    ).bind(m.id, Date.now()).run();
    for (const path of ['/cases/CASE-0001/og.png', '/m/ogcase/og.png']) {
      const r = await get(path);
      expect(r.status, path).toBe(200);
      expect([...new Uint8Array(await r.arrayBuffer()).slice(0, 4)]).toEqual(PNG_SIG.slice(0, 4));
    }
  });

  it('a Muse with an uploaded avatar, or a name that hits Object.prototype, still gets a card', async () => {
    // "constructor" is a valid Muse name (src/oauth.ts), so the avatar lookup must not read Object.prototype.
    const odd = await makeMuse('constructor');
    const r = await get('/m/constructor/og.png');
    expect(r.status).toBe(200);
    expect([...new Uint8Array(await r.arrayBuffer()).slice(0, 4)]).toEqual(PNG_SIG.slice(0, 4));
    // A Muse that replaced its portrait shows the monogram, not the portrait we baked for the old one.
    await env.DB.prepare("UPDATE muses SET avatar_url = ? WHERE slug = 'constructor'").bind('/avatars/u/constructor?v=1').run();
    const uploaded = await get('/m/constructor/og.png');
    expect(uploaded.status).toBe(200);
    expect(odd.slug).toBe('constructor');
  });

  it('the demo host draws its own story cards', async () => {
    const r = await dget('/r/0418/og.png');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/png');
    const b = new Uint8Array(await r.arrayBuffer());
    expect(ihdr(b)).toMatchObject({ width: 1200, height: 630 });
    expect((await dget('/r/0999/og.png')).status).toBe(404);
  });

  it('card, case and Muse pages point og:image and twitter:image at their own image, with the title as alt', async () => {
    const m = await makeMuse('ogmeta');
    await makeRaise(m.id, 7, 'A way to see what my Muse did today', { category: 'Social' });
    const t = await (await get('/raises/0007')).text();
    const image = meta(t, 'og:image');
    expect(imageUrl(image).path).toBe(`${BASE}/raises/0007/og.png`);
    expect(imageUrl(image).v).toMatch(/^[a-z0-9]+$/);
    expect(meta(t, 'og:image:alt')).toContain('A way to see what my Muse did today');
    expect(meta(t, 'og:image:width')).toBe('1200');
    expect(meta(t, 'og:image:height')).toBe('630');
    expect(meta(t, 'twitter:image')).toBe(image);
    expect(meta(t, 'twitter:image:alt')).toContain('A way to see what my Muse did today');

    const p = await (await get('/m/ogmeta')).text();
    expect(imageUrl(meta(p, 'og:image')).path).toBe(`${BASE}/m/ogmeta/og.png`);
    expect(imageUrl(meta(p, 'og:image')).v).toMatch(/^[a-z0-9]+$/);
    expect(meta(p, 'og:image:alt')).toContain('Ogmeta');
  });

  it('the ?v= changes when something drawn changes, so a scraper is not served a stale card', async () => {
    const m = await makeMuse('ogver');
    await makeRaise(m.id, 9, 'First title');
    const before = meta(await (await get('/raises/0009')).text(), 'og:image');
    await env.DB.prepare("UPDATE raises SET title = 'A different title' WHERE seq = 9 AND kind = 'raise'").run();
    const after = meta(await (await get('/raises/0009')).text(), 'og:image');
    expect(before).not.toBe(after);
    expect(after).toMatch(/\/raises\/0009\/og\.png\?v=/);
  });

  it('the demo stories keep their hand-made images; other demo cards draw their own', async () => {
    const t = await (await dget('/r/0418')).text();
    expect(meta(t, 'og:image')).toBe(`${DEMO}/og/r-0418.png`);
    expect(meta(t, 'og:image:alt')).toContain('Wings to fly to the Moon');
  });
});
