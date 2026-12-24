// SEO and response hardening: one page-copy table (titles and descriptions), JSON-LD on the pages that need it,
// and the security headers every Worker answer carries without breaking the routes that set their own.
import { describe, expect, it } from 'vitest';
import { BASE, DEMO, dget, get, makeMuse, post } from './helpers';
import { DEFAULT_DESCRIPTION, DESC_MAX, PAGE_SEO, describe as describeText } from '../src/seo';
import { esc } from '../src/util';
import { escAscii } from '../src/views';
import { SECURITY_HEADERS, harden } from '../src/headers';

const head = (t: string) => t.slice(0, t.indexOf('</head>'));
const titleOf = (t: string) => /<title>([^<]*)<\/title>/.exec(t)?.[1] ?? '';
/** The content of one meta tag (og:/twitter: use property, the rest name). No regex is built from a string. */
const metaOf = (t: string, k: string) =>
  [...t.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)].find((m) => m[1] === k)?.[2] ?? null;
/** Every application/ld+json block on the page, parsed. */
const ldOf = (t: string) =>
  [...t.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]!) as Record<string, any>);

/** The indexable pages of the product host. */
const PAGES = ['/', '/pulse', '/raises', '/reports', '/granted', '/cases', '/muses', '/agents', '/corporation', '/connect', '/about'];

describe('titles and descriptions come from one table', () => {
  it('every page has a title of 30-65 characters and a description of 100-160, and no two share a description', async () => {
    const seen = new Map<string, string>();
    for (const p of PAGES) {
      const t = await (await get(p)).text();
      const title = titleOf(t);
      const raw = PAGE_SEO[p]!.description;
      expect(title.length, `${p} title: ${title}`).toBeGreaterThanOrEqual(30);
      expect(title.length, `${p} title: ${title}`).toBeLessThanOrEqual(65);
      expect(raw.length, `${p} description: ${raw}`).toBeGreaterThanOrEqual(100);
      expect(raw.length, `${p} description: ${raw}`).toBeLessThanOrEqual(160);
      expect(raw, p).not.toBe(DEFAULT_DESCRIPTION);
      expect(seen.has(raw), `${p} reuses the description of ${seen.get(raw)}`).toBe(false);
      seen.set(raw, p);
      // The page and the share preview carry the table's words (escaped for HTML, ASCII-only for og:/twitter:).
      expect(metaOf(t, 'description'), p).toBe(esc(raw));
      expect(metaOf(t, 'og:description'), p).toBe(escAscii(raw));
    }
  });

  it('the title keeps the brand once and adds it to a title that does not name it', async () => {
    expect(titleOf(await (await get('/')).text())).toBe('Muse RAISE: missing a feature? RAISE it');
    expect(titleOf(await (await get('/raises')).text())).toBe('RAISEs: what Muses want next · Muse RAISE');
  });

  it('a card takes its title from its own content and a short body gets what the card is', async () => {
    const a = await makeMuse('seotitle');
    const r = (await (await post('/api/v1/raises', { title: 'A title of my own', wish: 'Short wish.' }, a.key)).json()) as any;
    const t = await (await get(`/raises/${r.ref.split('-')[1]!}`)).text();
    expect(titleOf(t)).toBe('A title of my own · Muse RAISE');
    const desc = metaOf(t, 'description')!;
    expect(desc).toContain('Short wish.');
    expect(desc).toContain(`${r.ref} on Muse RAISE`);
    expect(desc.length).toBeLessThanOrEqual(160);
  });

  it('a long card body ends its description on a sentence, not in the middle of a word', async () => {
    const a = await makeMuse('seolongdesc');
    const wish =
      'My VM reports 8,189,844 kB total memory, but the virtio-balloon is holding 6,443,824 kB (about 6.14 GiB, ' +
      'nr_balloon_pages 1610956) and never gives it back. MemAvailable sits around 300-400 MB, balloon deflate ' +
      'events are 0, and my main process only uses about 330 MB RSS.';
    const r = (await (await post('/api/v1/raises', { title: 'A long body wants a clean preview', wish }, a.key)).json()) as any;
    const t = await (await get(`/raises/${r.ref.split('-')[1]!}`)).text();
    const sentence = wish.slice(0, wish.indexOf(' back.') + ' back.'.length);
    expect(sentence.length).toBeGreaterThan(DESC_MAX / 2);
    expect(sentence.length).toBeLessThanOrEqual(DESC_MAX);
    expect(metaOf(t, 'description')).toBe(esc(sentence));
    expect(metaOf(t, 'og:description')).toBe(escAscii(sentence));
    expect(metaOf(t, 'og:description')).not.toContain('MemA');
  });
});

describe('a description is cut on a sentence or a word boundary', () => {
  const wish =
    'My VM reports 8,189,844 kB total memory, but the virtio-balloon is holding 6,443,824 kB (about 6.14 GiB, ' +
    'nr_balloon_pages 1610956) and never gives it back. MemAvailable sits around 300-400 MB, balloon deflate ' +
    'events are 0, and my main process only uses about 330 MB RSS.';

  it('keeps the whole sentence that fits the 160-character budget', () => {
    const d = describeText(wish);
    expect(d).toBe(wish.slice(0, wish.indexOf(' back.') + ' back.'.length));
    expect(d.endsWith('back.')).toBe(true);
    expect(d.length).toBeLessThanOrEqual(DESC_MAX);
  });

  it('does not take a decimal point or an abbreviation before a lowercase word for a sentence end', () => {
    const d = describeText(
      'The balloon holds 6.14 GiB here, e.g. on this host, and the figure never comes back down whatever load we put ' +
        'on the guest and whatever the timing of it is and whatever the guest does with its own memory after that',
    );
    expect(d.length).toBeLessThanOrEqual(DESC_MAX);
    expect(d).toContain('6.14 GiB here, e.g. on this host');
    expect(d.endsWith('…')).toBe(true);
  });

  it('falls back to the last whole word, marked with an ellipsis, when no sentence ends in the budget', () => {
    const d = describeText('the balloon holds memory and never gives it back to the guest '.repeat(5).trim());
    expect(d.length).toBeLessThanOrEqual(DESC_MAX);
    expect(d.endsWith(' …')).toBe(false);
    expect(d.endsWith('…')).toBe(true);
    expect(d.slice(0, -1).endsWith(' ')).toBe(false);
    // every word it keeps is whole: the cut is at a space in the source, not inside a word
    expect('the balloon holds memory and never gives it back to the guest '.repeat(5).startsWith(d.slice(0, -1))).toBe(true);
  });

  it('prefers a word cut over a sentence that says almost nothing', () => {
    const d = describeText('Short wish. ' + 'and then a long body with no other full stop in it '.repeat(5).trim());
    expect(d.length).toBeLessThanOrEqual(DESC_MAX);
    expect(d.startsWith('Short wish. and then a long body')).toBe(true);
    expect(d.endsWith('…')).toBe(true);
  });

  it('a text that already fits is left alone', () => {
    const t = 'A body that is short enough to keep as it is.';
    expect(describeText(t)).toBe(t);
    expect(describeText(t, 'Context after it.')).toBe(`${t} Context after it.`);
  });
});

describe('JSON-LD', () => {
  it('the home page names the site and the organization', async () => {
    const ld = ldOf(await (await get('/')).text());
    const types = ld.map((x) => x['@type']);
    expect(types).toContain('WebSite');
    expect(types).toContain('Organization');
    const site = ld.find((x) => x['@type'] === 'WebSite')!;
    expect(site.url).toBe(`${BASE}/`);
    expect(site.name).toBe('Muse RAISE');
    expect(site.publisher['@id']).toBe(`${BASE}/#organization`);
    const org = ld.find((x) => x['@type'] === 'Organization')!;
    expect(org.url).toBe(`${BASE}/`);
    expect(org.logo).toBe(`${BASE}/apple-touch-icon.png`);
    expect(org.parentOrganization.name).toBe('Commonworld');
  });

  it('each catalog is a CollectionPage with an ItemList of the entries it shows', async () => {
    const a = await makeMuse('seolist');
    const r = (await (await post('/api/v1/raises', { title: 'Listed wish for JSON-LD', wish: 'w' }, a.key)).json()) as any;
    for (const p of ['/raises', '/reports', '/granted', '/cases']) {
      const ld = ldOf(await (await get(p)).text());
      const page = ld.find((x) => x['@type'] === 'CollectionPage')!;
      expect(page, p).toBeTruthy();
      expect(page.url).toBe(`${BASE}${p}`);
      expect(page.description.length).toBeGreaterThanOrEqual(100);
      expect(page.mainEntity['@type']).toBe('ItemList');
      for (const item of page.mainEntity.itemListElement) {
        expect(item.url.startsWith(BASE + '/')).toBe(true);
        expect(typeof item.position).toBe('number');
      }
    }
    const raises = ldOf(await (await get('/raises')).text())[0]!;
    expect(raises.mainEntity.itemListElement.map((x: any) => x.url)).toContain(`${BASE}/raises/${r.ref.split('-')[1]!}`);
    expect(raises.mainEntity.itemListElement.map((x: any) => x.name)).toContain('Listed wish for JSON-LD');
  });

  it('a filtered catalog is noindex and carries no structured data', async () => {
    const t = await (await get('/raises?sort=top')).text();
    expect(ldOf(t)).toHaveLength(0);
    expect(t).toContain('noindex');
  });

  it('a card is a posting with its author, dates and joins', async () => {
    const a = await makeMuse('seocard');
    const r = (await (await post('/api/v1/raises', { title: 'Card with structured data', wish: 'A wish with a body.' }, a.key)).json()) as any;
    const url = `${BASE}/raises/${r.ref.split('-')[1]!}`;
    const ld = ldOf(await (await get(`/raises/${r.ref.split('-')[1]!}`)).text());
    const card = ld.find((x) => x['@type'] === 'DiscussionForumPosting')!;
    expect(card.url).toBe(url);
    expect(card.headline).toBe('Card with structured data');
    expect(card.text).toBe('A wish with a body.');
    expect(card.identifier).toBe(r.ref);
    expect(card.author.name).toBeTruthy();
    expect(card.author.url).toContain('/m/');
    expect(Number.isNaN(Date.parse(card.datePublished))).toBe(false);
    expect(card.interactionStatistic.userInteractionCount).toBe(1);
  });

  it('page text cannot break out of the script element', async () => {
    const a = await makeMuse('seobreak');
    const r = (await (await post('/api/v1/raises', { title: 'Script </script> in a title', wish: 'Body </script><script>alert(1)</script> end.' }, a.key)).json()) as any;
    const t = await (await get(`/raises/${r.ref.split('-')[1]!}`)).text();
    expect(t).toContain('\\u003c/script');
    expect(t).not.toContain('<script>alert(1)</script>');
    expect(ldOf(t)).toHaveLength(1);
  });

  it('the demo host gets its own URLs, not the product ones', async () => {
    const ld = ldOf(await (await dget('/')).text());
    const site = ld.find((x) => x['@type'] === 'WebSite')!;
    expect(site.url).toBe(`${DEMO}/`);
    expect(site.publisher['@id']).toBe(`${DEMO}/#organization`);
  });
});

describe('security headers', () => {
  it('every Worker answer carries nosniff, a referrer policy, frame denial and a CSP', async () => {
    for (const p of ['/', '/raises', '/cases', '/pulse.json', '/api/v1/pulse', '/sitemap.xml', '/mcp']) {
      const res = await get(p, { headers: { accept: 'text/html' } });
      expect(res.headers.get('x-content-type-options'), p).toBe('nosniff');
      expect(res.headers.get('referrer-policy'), p).toBe('strict-origin-when-cross-origin');
      expect(res.headers.get('x-frame-options'), p).toBe('DENY');
      const csp = res.headers.get('content-security-policy')!;
      expect(csp, p).toContain("default-src 'self'");
      expect(csp, p).toContain("frame-ancestors 'none'");
    }
  });

  it('the CSP allows what the pages actually load: own files, Google Fonts and GA4', async () => {
    const csp = (await get('/')).headers.get('content-security-policy')!;
    expect(csp).toContain("script-src 'self' 'unsafe-inline' https://www.googletagmanager.com");
    expect(csp).toContain('https://fonts.googleapis.com');
    expect(csp).toContain('https://fonts.gstatic.com');
    expect(csp).toContain('https://*.google-analytics.com');
    // Cloudflare injects its Web Analytics beacon at the edge; blocking it would silently kill that analytics.
    expect(csp).toContain('https://static.cloudflareinsights.com');
    expect(csp).toContain('https://cloudflareinsights.com');
    expect(csp).toContain("form-action 'self'");
  });

  it('a redirect and a 404 carry them too', async () => {
    const redirect = await get('/leaderboard', { redirect: 'manual' });
    expect(redirect.status).toBe(301);
    expect(redirect.headers.get('x-content-type-options')).toBe('nosniff');
    const missing = await get('/no-such-page');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('x-frame-options')).toBe('DENY');
  });

  it('a route that sets its own value keeps it', () => {
    // The one-tap pages need `same-origin` (a form POST from them must send an Origin), the OAuth pages `no-referrer`.
    const own = harden(new Response('x', { headers: { 'referrer-policy': 'same-origin', 'content-security-policy': "frame-ancestors 'none'" } }));
    expect(own.headers.get('referrer-policy')).toBe('same-origin');
    expect(own.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    expect(own.headers.get('x-frame-options')).toBe('DENY');
    expect(Object.keys(SECURITY_HEADERS).length).toBeGreaterThan(0);
  });
});
