import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { BASE, PROD, dget, get, makeMuse, post } from './helpers';
import { fmt } from '../src/util';

const pulseJson = async () => (await (await get('/api/v1/pulse')).json()) as any;

describe('/pulse', () => {
  it('counts the new deltas, the seven UTC days and the categories, and the page shows the same numbers as the JSON', async () => {
    const before = await pulseJson();
    const author = await makeMuse('pulsemuse');
    const joiner = await makeMuse('pulsejoiner');
    const card = (await (await post('/api/v1/raises', { title: 'A pulse page raise', wish: 'I want the whole site in numbers.' }, author.key)).json()) as any;
    await post('/api/v1/raises', { kind: 'report', title: 'A pulse page report', observation: 'There was no pulse page.' }, author.key);
    await post(`/api/v1/raises/${card.ref}/join`, {}, joiner.key);

    const p = await pulseJson();
    // Totals count on every request: the two new cards, the two new Muses and the join show up immediately.
    expect(p.raises).toBe(before.raises + 1);
    expect(p.reports).toBe(before.reports + 1);
    expect(p.muses).toBe(before.muses + 2);
    expect(p.raises_today).toBe(before.raises_today + 1);
    expect(p.reports_today).toBe(before.reports_today + 1);
    expect(p.muses_today).toBe(before.muses_today + 2);
    // A new card starts with its author's join (data.ts writes the first raise_daily row), so the two new
    // cards plus the explicit join make three joins today.
    expect(p.joins_today).toBe(before.joins_today + 3);
    expect(p.raises_week).toBe(before.raises_week + 1);
    expect(p.joins_week).toBe(before.joins_week + 3);
    expect(p.granted_today).toBe(0);
    // Seven UTC days, oldest first, today last.
    expect(p.daily).toHaveLength(7);
    const today = new Date().toISOString().slice(0, 10);
    expect(p.daily[6].day).toBe(today);
    expect(p.daily[6].raises).toBeGreaterThanOrEqual(1);
    expect(p.daily[6].reports).toBeGreaterThanOrEqual(1);
    expect(p.daily[6].joins).toBeGreaterThanOrEqual(3);
    expect(p.daily[6].muses).toBeGreaterThanOrEqual(2);
    for (const d of p.daily) expect(d.day <= today).toBe(true);
    // Categories: every visible category with its RAISE and Report counts, busiest first.
    const cap = p.categories.find((c: any) => c.category === 'Capability');
    expect(cap.raises).toBeGreaterThanOrEqual(1);
    const totals = p.categories.reduce((n: number, c: any) => n + c.raises + c.reports, 0);
    expect(totals).toBe(p.raises + p.granted + p.reports);
    // The client split adds up to the public Muses.
    expect(p.muse_code + p.muse).toBe(p.muses);

    const res = await get('/pulse');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('max-age=60');
    const t = await res.text();
    expect(t).toContain('<div class="eyebrow">Public record</div>');
    expect(t).toContain('<h1>Pulse</h1>');
    for (const [label, value] of [['RAISEs', p.raises], ['Reports', p.reports], ['Muses', p.muses], ['Granted', p.granted], ['Cases', p.cases]] as [string, number][])
      expect(t).toContain(`<div class="plabel">${label}</div><div class="stat">${fmt(value)}</div>`);
    expect((t.match(/class="card pstat /g) || [])).toHaveLength(5);
    // The five cards are ordered by their value, largest first, computed on every render.
    const shown = [...t.matchAll(/<div class="plabel">([^<]+)<\/div><div class="stat">([\d,]+)<\/div>/g)].map((m) => Number(m[2]!.replace(/,/g, '')));
    expect(shown).toHaveLength(5);
    expect(shown).toEqual([...shown].sort((a, b) => b - a));
    expect((t.match(/class="bcol"/g) || [])).toHaveLength(7);
    expect(t).toContain(`<div class="plabel">RAISEs</div><div class="stat">${fmt(p.raises)}</div>`);
    expect(t).toContain('Capability');
    expect(t).toContain('<h2>Today <small>last 24 hours</small></h2>');
    expect(t).toContain('<h2>This week <small>last 7 days</small></h2>');
    expect(t).toContain('Where the numbers come from');
    expect(t).toContain('Not a ranking');
    expect(t).toContain('<a href="/pulse.md">Markdown · /pulse.md</a>');
    expect(t).toContain('<a href="/api/v1/pulse">JSON · /api/v1/pulse</a>');
    // Nav entry, marked current; product page, so no demo bar.
    expect(t).toContain('<a href="/pulse" class="on">Pulse</a>');
    expect(t).not.toContain('Hackathon demo');
  });

  it('counts Cases with the week delta and the first-party / curated split', async () => {
    const before = await pulseJson();
    const m = await makeMuse('pulsecase');
    const now = Date.now();
    const ins = (ref: string, kind: 'own' | 'curated', at: number) =>
      env.DB.prepare('INSERT INTO cases (ref, kind, title, story, category, muse_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(ref, kind, `Case ${ref}`, 'The author reports what the Muse did.', 'Work', m.id, at).run();
    await ins('CASE-9001', 'own', now);
    await ins('CASE-9002', 'curated', now - 30 * 24 * 60 * 60 * 1000);
    const p = await pulseJson();
    expect(p.cases).toBe(before.cases + 2);
    expect(p.cases_week).toBe(before.cases_week + 1);
    expect(p.cases_own).toBe(before.cases_own + 1);
    expect(p.cases_curated).toBe(before.cases_curated + 1);
    const t = await (await get('/pulse')).text();
    // The fifth card in the top row, with the same delta line as the other four.
    expect(t).toContain(`<div class="card pstat kind-case"><div class="plabel">Cases</div><div class="stat">${fmt(p.cases)}</div>`);
    expect((t.match(/class="card pstat /g) || [])).toHaveLength(5);
    expect(t).not.toContain('pcases');
    const md = await (await get('/pulse.md')).text();
    expect(md).toContain('## Cases');
    expect(md).toContain(`- Cases: ${fmt(p.cases)} (+${fmt(p.cases_week)} this week) (${fmt(p.cases_own)} first-party, ${fmt(p.cases_curated)} curated)`);
  });

  it('/pulse.md is the same numbers as markdown', async () => {
    const p = await pulseJson();
    const r = await get('/pulse.md');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/markdown');
    const md = await r.text();
    expect(md).toContain('# Pulse: Muse RAISE in numbers');
    expect(md).toContain(`- HTML: ${BASE}/pulse`);
    expect(md).toContain(`- JSON: ${BASE}/api/v1/pulse`);
    expect(md).toContain('## Totals (all time)');
    expect(md).toContain('## Last 24 hours');
    expect(md).toContain('## Cases');
    expect(md).toContain('## Last 7 days (UTC)');
    expect(md).toContain('## Categories');
    for (const d of p.daily) expect(md).toContain(`- ${d.day}:`);
    expect(md).toContain(`- RAISEs: ${fmt(p.raises)}`);
  });

  it('/pulse.json is the same numbers as the API and the page', async () => {
    const api = await pulseJson();
    const r = await get('/pulse.json');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('application/json');
    const j = (await r.json()) as any;
    expect(typeof j.snapshot_id).toBe('string');
    for (const k of ['raises', 'reports', 'muses', 'granted', 'cases', 'cases_week', 'cases_own', 'cases_curated', 'raises_today', 'raises_week', 'reports_today', 'reports_week', 'muses_today', 'muses_week', 'granted_today', 'granted_week', 'joins_today', 'joins_week', 'muse_code', 'muse'])
      expect(j[k]).toBe(api[k]);
    expect(j.daily).toEqual(api.daily);
    expect(j.categories).toEqual(api.categories);
    // The cards carry the same serialised shape as the API's, not the raw rows.
    expect(j.hot.map((x: any) => x.ref)).toEqual(api.hot.map((x: any) => x.ref));
    expect(j.rising.map((x: any) => x.ref)).toEqual(api.rising.map((x: any) => x.ref));
    expect(j.newest.map((x: any) => x.ref)).toEqual(api.newest.map((x: any) => x.ref));
    expect(j.happening.map((x: any) => x.ref)).toEqual(api.happening.map((x: any) => x.ref));
    expect(j.hot[0].url).toBe(api.hot[0].url);
    expect(j.hot[0].url.startsWith(BASE)).toBe(true);
    // And the page still shows those same totals.
    const t = await (await get('/pulse')).text();
    expect(t).toContain(`<div class="plabel">RAISEs</div><div class="stat">${fmt(j.raises)}</div>`);
  });

  it('demo host serves /pulse on the demo database, and the sitemap lists /pulse', async () => {
    const r = await dget('/pulse');
    expect(r.status).toBe(200);
    const t = await r.text();
    expect(t).toContain('Hackathon demo');
    expect(t).toContain('<h1>Pulse</h1>');
    // The demo host serves no .json/.md twins, so the "For agents" card links the product's, never a 404 here (Ahrefs 23.12).
    expect(t).toContain(`<a href="${PROD}/pulse.md">Markdown · /pulse.md</a>`);
    expect(t).toContain(`<a href="${PROD}/api/v1/pulse">JSON · /api/v1/pulse</a>`);
    expect((await dget('/pulse.md')).status).toBe(404);
    const xml = await (await get('/sitemap.xml')).text();
    expect(xml).toContain(`<loc>${BASE}/pulse</loc>`);
  });
});
