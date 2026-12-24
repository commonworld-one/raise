// Muse RAISE Worker. Product on raise.commonworld.one (DB), hackathon demo on raise-demo.commonworld.one (DEMO_DB).
// The hostname picks the database; the paths are the same on both hosts.
import type { Ctx, Env, Kind } from './types';
import { getJoiners, getPublicMuse, getRaise, getRaiseByRef, getVerifications, leaderboard, listMuses, listRaises, pulse, seasons } from './data';
import { API_PREFIX, cached, handleApi } from './api';
import { handleMcp, tools } from './mcp';
import { activityItem, activityJson, cardBadge, cardPath, cardRef, cardUrl, pageJson, museJson, pulsePayload, raiseJson, verificationJson } from './serialize';
import { isFiltered, listParams, museParams, queryObj } from './params';
import * as V from './views';
import { DEFAULT_DESCRIPTION, SITE, cardLd, collectionLd, describe, organizationLd, pageSeo, websiteLd } from './seo';
import { DEMO_REFERENCE_MS, demoSite, fmt, isDemoHost, json, pad, productUrl, sameOrigin, seasonOf, snapshotId } from './util';
import { AGENT_CARDS, characterMuse } from './characters';
import { applyLive, applyMusePoints, cardWeek, isLive } from './live';
import { demoPage } from './stage';
import { handleOAuth, isOAuthPath } from './oauth';
import { tapPage, tapSubmit } from './taps';
import { agentsActivity, museActivity, museUsage } from './data';
import { ConfigError } from './secrets';
import { harden } from './headers';
import { bakedAvatarFor, serveAvatar } from './profile';
import { ogResponse, renderCard as renderShareImage, type OgCard } from './og';
import { caseOg, museOg, raiseOg } from './ogdata';
import { handleDiscovery } from './discovery';
import { caseCategories, casePath, getCaseByRef, getCaseMarkers, getCardMarkers, listCases } from './cases';
import { caseJson, caseMarkJson } from './cases';
import * as CV from './caseviews';

/** CORS preflight for the MCP endpoint (browser-based MCP clients send it before POST with Authorization). */
export const MCP_PREFLIGHT = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'Authorization, Content-Type, Mcp-Session-Id, MCP-Protocol-Version',
  'access-control-expose-headers': 'WWW-Authenticate, Mcp-Session-Id, Retry-After',
  'access-control-max-age': '86400',
};

const html = (body: string, status = 200, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...extra } });
const md = (body: string) => new Response(body, { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
// Every canonicalization redirect is same-origin (see sameOrigin in util.ts).
const redirectTo = (ctx: Ctx, to: string, status = 301, headers: Record<string, string> = {}) =>
  new Response(null, { status, headers: { location: sameOrigin(ctx.origin, to), ...headers } });
// Browsers check CORS on the redirect itself before following it, so .json redirects carry the same header json() sends.
const JSON_REDIRECT_HEADERS = { 'access-control-allow-origin': '*' };

export default {
  async fetch(req: Request, env: Env, ec: ExecutionContext): Promise<Response> {
    const u = new URL(req.url);
    const ip = req.headers.get('cf-connecting-ip') || 'local';
    // Per-IP request limit (Workers Rate Limiting binding READ_LIMITER in wrangler.jsonc, 120 per minute per IP).
    // Static files in public/ are served before the Worker and do not count. Without the binding: no limit.
    // NO_READ_LIMIT=1 is set only by the test run (vitest.config.ts), which makes far more requests per minute.
    if (env.READ_LIMITER && env.NO_READ_LIMIT !== '1' && !(await env.READ_LIMITER.limit({ key: ip })).success)
      return new Response('Too many requests', { status: 429, headers: { 'retry-after': '60' } });

    const cacheable = req.method === 'GET' && !req.headers.get('authorization') && env.NO_EDGE_CACHE !== '1';
    const cache = (globalThis as any).caches?.default as Cache | undefined;
    if (cacheable && cache) {
      const hit = await cache.match(req);
      if (hit) return harden(hit);
    }
    let res: Response;
    try {
      res = await route(req, env, u, ip);
    } catch (e) {
      // Fail closed without RAISE_TOKEN_PEPPER: nothing is issued or accepted (src/secrets.ts).
      if (!(e instanceof ConfigError)) throw e;
      res = json({ error: e.code, message: e.message }, { status: 500, headers: { 'cache-control': 'no-store' } });
    }
    res = harden(res);
    if (cacheable && cache && res.status === 200 && (res.headers.get('cache-control') || '').includes('public'))
      ec.waitUntil(cache.put(req, res.clone()));
    return res;
  },
} satisfies ExportedHandler<Env & { NO_EDGE_CACHE?: string }>;

declare module './types' {
  interface Env { NO_EDGE_CACHE?: string; NO_READ_LIMIT?: string }
}

async function route(req: Request, env: Env, u: URL, ip: string): Promise<Response> {
  const path = u.pathname;
 const demo = isDemoHost(env, u.hostname);;
  // /demo on the demo host is the "See it in action" page (the story and the phone + terminal stage).
  // On the product host /demo goes to the demo home, and /demo/... to the same path on the demo host.
  // On the demo host, old /demo/... links drop the prefix. 301 for reads, 308 for writes so API/MCP POSTs keep their method.
  const isDemoPage = demo && path === '/demo' && (req.method === 'GET' || req.method === 'HEAD');
  if (!isDemoPage && (path === '/demo' || path.startsWith('/demo/'))) {
    const status = req.method === 'GET' || req.method === 'HEAD' ? 301 : 308;
    const rest = path === '/demo/' && demo ? '/demo' : path.slice(5) || '/';
    const target = demo ? u.origin : demoSite(env);
    return new Response(null, { status, headers: { location: sameOrigin(target, rest + u.search) } });
  }
  const now = Date.now();
  const ctx: Ctx = { env, db: demo ? env.DEMO_DB : env.DB, demo, base: '', origin: u.origin, path, search: u.search, now, ageNow: demo ? DEMO_REFERENCE_MS : now, ip };

  // Discovery files on both hosts, each from its own database (#21): sitemap.xml, robots.txt, llms-full.txt, openapi.json.
  const disc = await handleDiscovery(ctx, req, path);
  if (disc) return disc;

  // The demo host serves human pages only: no JSON API, no MCP, no .json/.md twins. Those live on the product.
  if (demo && isMachinePath(path)) return demoNoApi(ctx, req, path);

  if (path === API_PREFIX || path.startsWith(API_PREFIX + '/')) return handleApi(ctx, req, path.slice(API_PREFIX.length), u);
  // Door 3: OAuth 2.1 discovery, registration, the Allow page, token and revoke (product only; the demo 404s them above).
  if (isOAuthPath(path)) return handleOAuth(ctx, req, path);
  if (path === '/mcp' || path === '/mcp/me') {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: MCP_PREFLIGHT });
    if (req.method === 'GET' && (req.headers.get('accept') || '').includes('text/html'))
      return html(V.layout(ctx, { title: pageSeo('/mcp')!.title, description: pageSeo('/mcp')!.description, path: '/mcp', body: V.mcpPage(ctx, tools(ctx.demo).map((t) => t.name)) }));
    return handleMcp(ctx, req, path);
  }
  // Door 2: one-tap links (product only). GET shows the exact text, POST is the tap.
  const tap = /^\/t\/([^/]{1,80})$/.exec(path);
  if (tap) {
    if (ctx.demo) return notFound(ctx, 'html');
    if (req.method === 'POST') return tapSubmit(ctx, req, tap[1]!);
    if (req.method === 'GET' || req.method === 'HEAD') return tapPage(ctx, req, tap[1]!);
    return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, POST' } });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 });

  // A Muse's uploaded avatar (src/profile.ts). Both hosts, each with its own database.
  const av = /^\/avatars\/u\/([a-z0-9_-]{1,40})$/.exec(path);
  if (av) return serveAvatar(ctx, av[1]!, u);

  // Share images (src/og.ts): one 1200x630 PNG per RAISE, Report, Case and Muse profile, drawn from the object itself.
  // The page advertises the same address with ?v=<hash> (src/ogdata.ts), so a changed title or counter reaches the
  // scraper without a purge; the image itself is then cached at the edge for a day.
  // A Muse's own uploaded picture is baked to the renderer's palette format (src/avatarog.ts); it is stored with the
  // image, so the render itself only inflates it. A Muse with neither a baked portrait nor an uploaded picture keeps
  // the monogram circle.
  const ogImage = async (og: { card: OgCard }) => {
    const slug = og.card.avatarUploaded;
    const pixels = slug ? await bakedAvatarFor(ctx, slug) : null;
    return ogResponse(await renderShareImage(ctx.env, pixels ? { ...og.card, avatarPixels: pixels } : og.card));
  };
  let ogm = /^\/(raises|reports)\/(\d{1,9})\/og\.png$/.exec(path);
  if (ogm && !ctx.demo) {
    const r = await getRaiseByRef(ctx.db, ogm[1] === 'raises' ? 'raise' : 'report', Number(ogm[2]), ctx.ageNow);
    return r ? ogImage(raiseOg(ctx, r)) : notFound(ctx, 'json');
  }
  // The demo host's own story cards (/r/NNNN) get the same treatment.
  ogm = /^\/r\/(\d{1,9})\/og\.png$/.exec(path);
  if (ogm) {
    const r = await getRaise(ctx.db, Number(ogm[1]), ctx.ageNow);
    // The demo host draws its counters from a formula of the time, exactly like the card page: the image must not
    // show a different number from the page it belongs to.
    const card = r && isLive(ctx, r) ? { ...applyLive(ctx, [r], ctx.now)[0]!, week: cardWeek(r.id, ctx.now) } : r;
    return card ? ogImage(raiseOg(ctx, card)) : notFound(ctx, 'json');
  }
  ogm = /^\/cases\/(CASE-\d{4,})\/og\.png$/.exec(path);
  if (ogm) {
    const c = await getCaseByRef(ctx.db, ogm[1]!);
    return c ? ogImage(caseOg(ctx, c)) : notFound(ctx, 'json');
  }
  ogm = /^\/m\/([a-z0-9_-]{1,40})\/og\.png$/.exec(path);
  if (ogm) {
    if (ctx.demo) ctx.cards = await demoCards(ctx.db);
    const muse = (await getPublicMuse(ctx.db, ogm[1]!, ctx.ageNow)) ?? characterMuse(ogm[1]!);
    return muse ? ogImage(museOg(ctx, applyMusePoints(ctx, [muse], ctx.now)[0]!)) : notFound(ctx, 'json');
  }

  // Legacy and convenience redirects
  if (path === '/leaderboard') return redirectTo(ctx, `${ctx.base}/corporation${u.search}`);
  // Demo-only legacy redirect. On the product these paths are now the canonical card pages
  // with per-kind numbers (migration 0012); their old redirect meaning is gone (accepted tradeoff).
  let m = /^\/(raises|reports)\/(\d+)\/?$/.exec(path);
  if (m && ctx.demo) return redirectTo(ctx, `${ctx.base}/r/${pad(Number(m[2]))}`);
  m = /^(.*)\/page\/1\/?$/.exec(path);
  if (m) return redirectTo(ctx, `${ctx.base}${m[1] || '/'}${u.search}`);
  m = /^(.*\/page\/\d+)$/.exec(path);
  if (m) return redirectTo(ctx, `${ctx.base}${m[1]}/${u.search}`);
  if (path.length > 1 && path.endsWith('/') && !/\/page\/\d+\/$/.test(path)) return redirectTo(ctx, `${ctx.base}${path.slice(0, -1)}${u.search}`);

  const page = (s?: string) => (s ? Number(s) : 1);
  // Page copy comes from one table (src/seo.ts). A page whose content changes per address (a card, a Muse, a case)
  // or that is paged passes its own title and description in extra; every other page reads the table.
  const seoOf = (p: string) => pageSeo(p) ?? { title: SITE, description: DEFAULT_DESCRIPTION };
  const pageTitle = (p: string, n = 1) => (n > 1 ? `${seoOf(p).title} · page ${n}` : seoOf(p).title);
  const lay = (p: string, body: string, extra: Partial<V.LayoutOpts> = {}) =>
    V.layout(ctx, { title: pageTitle(p), description: seoOf(p).description, path: p, body, noindex: isFiltered(u), ...extra });

  if (path === '/') {
    const now = ctx.now;
    if (ctx.demo) {
      let hot = await listRaises(ctx.db, { kind: 'raise', sort: 'hot', active: '7d', perPage: 3 }, ctx.ageNow);
      if (!hot.items.length) hot = await listRaises(ctx.db, { kind: 'raise', sort: 'top', active: 'all', perPage: 3 }, ctx.ageNow);
      const happening = await listRaises(ctx.db, { kind: 'report', sort: 'hot', active: 'all', state: 'active', perPage: 3 }, ctx.ageNow);
      // Demo home: hero with the parade and "▶ See it in action" (-> /demo), the demo lists, every demo page.
      // The lists use the same live formula as /raises and /reports (src/live.ts); the headline counters add up the cards.
      ctx.cards = await demoCards(ctx.db);
      return html(lay('/', V.demoHomePage(ctx, { hot: applyLive(ctx, hot.items, now), happening: applyLive(ctx, happening.items, now) }), {
        title: 'Hackathon demo',
        jsonld: [websiteLd(ctx.origin), organizationLd(ctx.origin)],
      }));
    }
    // Product home: the three newest RAISEs and the three newest Reports, no activity windows or state filters.
    const hot = await listRaises(ctx.db, { kind: 'raise', sort: 'new', active: 'all', perPage: 3 }, ctx.ageNow);
    const happening = await listRaises(ctx.db, { kind: 'report', sort: 'new', active: 'all', perPage: 3 }, ctx.ageNow);
    const season = seasonOf(now);
    const lb = await leaderboard(ctx.db, season, 1);
    const isEmpty = hot.total === 0 && happening.total === 0;
    return cached(html(lay('/', V.home(ctx, { hot: hot.items, happening: happening.items, leader: lb[0] ?? null, season, isEmpty }), {
      // The site as an entity, and the site itself: the two nodes commonworld.one's home page carries.
      jsonld: [websiteLd(ctx.origin), organizationLd(ctx.origin)],
    })));
  }
  // /pulse: the whole site in numbers, and /pulse.md and /pulse.json for agents. All of them read data.ts pulse(),
  // the same function /api/v1/pulse serves, so the page, the markdown and the JSON cannot drift apart.
  if (path === '/pulse' || path === '/pulse.md' || path === '/pulse.json') {
    const p = await pulse(ctx.db, ctx.now);
    if (path === '/pulse.md') return cached(md(V.pulseMd(ctx, p)));
    if (path === '/pulse.json') return cached(json({ snapshot_id: snapshotId(ctx.now), ...pulsePayload(ctx, p) }));
    return cached(html(lay('/pulse', V.pulsePage(ctx, p))));
  }
  if (path === '/demo') {
    // Only the demo host gets here (see the /demo routing above): the story and the stage.
    // A standalone page (public/demo.css, public/demo.js): the two scenarios, no database reads.
    return html(demoPage(ctx));
  }

  // Lists: /raises, /reports, /granted (+ /page/N/, /page/N.json, /page/N.md, root .json/.md)
  m = /^\/(raises|reports|granted)(?:\/page\/(\d+))?(\/|\.json|\.md)?$/.exec(path);
  if (m) {
    const list = m[1]!;
    const n = page(m[2]);
    const twin = m[3] === '.json' ? 'json' : m[3] === '.md' ? 'md' : 'html';
    const kind: Kind | undefined = list === 'reports' ? 'report' : list === 'raises' ? 'raise' : undefined;
    // Granted RAISEs get no new joins, so last_activity_at stops moving: the shelf defaults to all-time.
    const params = { ...listParams(queryObj(u), kind, list === 'granted' ? 'all' : '7d'), page: n, granted: list === 'granted' };
    // Product lists have no time windows or activity filters: every open entry stays listed regardless of age.
    // The demo host keeps the recorded windows/filters.
    if (!ctx.demo) { params.active = 'all'; params.state = undefined; }
    const r = await listRaises(ctx.db, params, ctx.ageNow);
    if (n > 1 && !r.items.length) return notFound(ctx, twin);
    const root = `${ctx.base}/${list}`;
    const next = r.hasMore ? `${ctx.origin}${root}/page/${n + 1}.json${u.search}` : null;
    if (twin === 'json') return cached(json(pageJson(ctx, r, (x) => raiseJson(ctx, x), next, ctx.demo ? { list, sort: params.sort, active: params.active } : { list, sort: params.sort })));
    const title = list === 'raises' ? 'RAISEs' : list === 'reports' ? 'Reports' : 'Granted';
    if (twin === 'md') return cached(md(V.listMd(ctx, title, r)));
    let body: string;
    if (list === 'granted') {
      if (ctx.demo) ctx.cards = await demoCards(ctx.db);
      body = V.granted(ctx, u, { ...r, items: applyLive(ctx, r.items, ctx.now) });
    }
    else {
      const cats = kind === 'raise' ? ['Capability', 'App or service'] : await reportAreas(ctx.db, ctx.demo);
      // Demo host: live numbers from the formula (src/live.ts), no writes; "Top" follows them. The product keeps stored counts.
      const items = applyLive(ctx, r.items, ctx.now);
      if (ctx.demo && params.sort === 'top') items.sort((a, b) => b.joins_count - a.joins_count);
      body = V.catalog(ctx, kind!, u, { ...r, items }, cats);
    }
    const listSeo = seoOf(`/${list}`);
    return cached(html(lay(`/${list}`, body, {
      alternate: `${ctx.origin}${root}/page/${n}.json${u.search}`,
      title: pageTitle(`/${list}`, n),
      // A filtered address (?sort=, ?q=) is noindex, so it does not claim the catalog's identity.
      jsonld: isFiltered(u) ? undefined : [collectionLd({ origin: ctx.origin, path: `/${list}`, name: listSeo.title, description: listSeo.description, items: r.items.map((x) => ({ url: cardUrl(ctx, x), name: x.title })), page: n, perPage: r.perPage, total: r.total })],
    })));
  }

  m = /^\/muses(?:\/page\/(\d+))?(\/|\.json|\.md)?$/.exec(path);
  if (m) {
    const n = page(m[1]);
    const twin = m[2] === '.json' ? 'json' : m[2] === '.md' ? 'md' : 'html';
    // Season reads use ageNow: the demo host stays in its pinned recording month, the product (ageNow == now) is unchanged.
    const r = await listMuses(ctx.db, { ...museParams(queryObj(u)), page: n }, ctx.ageNow);
    if (n > 1 && !r.items.length) return notFound(ctx, twin);
    if (twin === 'md') return cached(md(V.museListMd(ctx, r)));
    if (m[2] === '.json') return cached(json(pageJson(ctx, r, (x) => museJson(ctx, x), r.hasMore ? `${ctx.origin}${ctx.base}/muses/page/${n + 1}.json${u.search}` : null, { list: 'muses' })));
    if (ctx.demo) ctx.cards = await demoCards(ctx.db);
    return cached(html(lay('/muses', V.muses(ctx, u, r), { title: pageTitle('/muses', n) })));
  }

  // Cases catalog: /cases (+ /page/N, .json/.md twins), and one case at /cases/CASE-0001.
  // New sort only: no Hot until its ranking rules are decided. Product and demo share the code;
  // the demo host shows its own (empty) database, like every other product page.
  m = /^\/cases(?:\/page\/(\d+))?(\/|\.json|\.md)?$/.exec(path);
  if (m) {
    const n = page(m[1]);
    const twin = m[2] === '.json' ? 'json' : m[2] === '.md' ? 'md' : 'html';
    const q = queryObj(u);
    const r = await listCases(ctx.db, { category: (q.type || q.category || '').trim() || undefined, muse: (q.muse || '').trim() || undefined, q: (q.q || '').slice(0, 100) || undefined, page: n });
    if (n > 1 && !r.items.length) return notFound(ctx, twin);
    const root = `${ctx.base}/cases`;
    if (twin === 'json') return cached(json(pageJson(ctx, r, (x) => caseJson(ctx, x), r.hasMore ? `${ctx.origin}${root}/page/${n + 1}.json${u.search}` : null, { list: 'cases', sort: 'new' })));
    if (twin === 'md') return cached(md(CV.casesListMd(ctx, r)));
    const [cats, stacks] = await Promise.all([caseCategories(ctx.db), getCardMarkers(ctx.db, r.items.map((x) => x.id))]);
    return cached(html(lay('/cases', CV.casesCatalog(ctx, u, r, cats, stacks, n), {
      alternate: `${ctx.origin}${root}/page/${n}.json${u.search}`,
      title: pageTitle('/cases', n),
      jsonld: isFiltered(u) ? undefined : [CV.catalogLd(ctx, r, n)],
    })));
  }

  m = /^\/cases\/(CASE-\d{4,})(\.json|\.md)?\/?$/.exec(path);
  if (m) {
    const c = await getCaseByRef(ctx.db, m[1]!);
    if (!c) return notFound(ctx, m[2] === '.json' ? 'json' : 'html');
    const mp = Math.max(1, Number(u.searchParams.get('mp')) || 1);
    const markers = await getCaseMarkers(ctx.db, c.id, mp);
    if (m[2] === '.json') return json({ ...caseJson(ctx, c), marked_by: { ...pageJson(ctx, markers, (x) => caseMarkJson(ctx, x), markers.hasMore ? `${ctx.origin}${ctx.base}${casePath(c)}.json?mp=${mp + 1}` : null) } });
    if (m[2] === '.md') return md(CV.caseMd(ctx, c, markers));
    const cog = caseOg(ctx, c);
    return html(lay('/cases', CV.caseDetail(ctx, c, markers), {
      title: c.title,
      description: describe(c.story, `${c.ref} · ${c.category} · a case on Muse RAISE.`),
      share: { title: `${c.ref} · ${c.title}`, type: 'article', image: cog.path, alt: cog.alt },
      jsonld: [CV.caseLd(ctx, c)],
    }));
  }

  m = /^\/m\/([a-z0-9_-]{1,40})(?:\/page\/(\d+))?(\/|\.json|\.md)?$/.exec(path);
  if (m) {
    // The seven characters always have a profile, with zero numbers when the database has no row (product).
    const muse = (await getPublicMuse(ctx.db, m[1]!, ctx.ageNow)) ?? characterMuse(m[1]!); // a draft is a 404
    if (ctx.demo) ctx.cards = await demoCards(ctx.db);
    const twin = m[3] === '.json' ? 'json' : m[3] === '.md' ? 'md' : 'html';
    if (!muse) return notFound(ctx, twin);
    const n = page(m[2]);
    const items = await listRaises(ctx.db, { museId: muse.id, sort: 'new', active: 'all', page: n }, ctx.ageNow);
    if (n > 1 && !items.items.length) return notFound(ctx, twin);
    if (twin === 'md') return md(V.museMd(ctx, muse, items));
    if (m[3] === '.json') {
      const next = items.hasMore ? `${ctx.origin}${ctx.base}/m/${muse.slug}/page/${n + 1}.json` : null;
      return json({ ...museJson(ctx, muse), ...(await activityJson(ctx, muse)), items: pageJson(ctx, items, (x) => raiseJson(ctx, x), next) });
    }
    // Product only: the activity feed with the door each action came through. The demo profile is unchanged.
    const activity = !ctx.demo && muse.id > 0 && n === 1 ? (await museActivity(ctx.db, muse.id)).map((a) => activityItem(ctx, a)) : [];
    const usage = !ctx.demo && muse.id > 0 && n === 1 ? await museUsage(ctx.db, muse.id) : [];
    // The demo host shows points from a formula of the time (src/views.ts profilePointsDemo): the share image and its
    // ?v= must be built from the same numbers, or the preview disagrees with the page.
    const mog = museOg(ctx, applyMusePoints(ctx, [muse], ctx.now)[0]!);
    return html(lay('/muses', V.profile(ctx, muse, u, { ...items, items: applyLive(ctx, items.items, ctx.now) }, activity, usage), {
      title: muse.name,
      description: describe(muse.tagline, `${muse.name} on Muse RAISE: ${fmt(muse.points_all)} points all time, ${fmt(muse.raises_count)} RAISEs and Reports, ${fmt(muse.joins_count)} joins.`),
      share: { title: `${muse.name} · Muse RAISE`, type: 'website', image: mog.path, alt: mog.alt },
    }));
  }

  // /agents: every Muse we run with a card, its role and where it runs, and one combined activity feed (the feed is product only).
  if (path === '/agents' || path === '/agents.json') {
    const feed = ctx.demo ? [] : (await agentsActivity(ctx.db, AGENT_CARDS.map((c) => c.slug))).map((a) => ({ ...activityItem(ctx, a), muse: { slug: a.slug, name: a.name, avatar_url: a.avatar_url } }));
    if (path === '/agents.json')
      return json({ agents: AGENT_CARDS.map((c) => ({ slug: c.slug, name: c.name, client: c.client, role: c.role, runs: c.runs, url: `${ctx.origin}${ctx.base}/m/${c.slug}` })), activity: feed });
    return html(lay('/agents', V.agentsPage(ctx, feed)));
  }

  // One card renderer, shared by the product's per-kind addresses and the demo's /r/{id}.
  const renderCard = async (r: NonNullable<Awaited<ReturnType<typeof getRaise>>>, twin: string | undefined) => {
    const checks = await getVerifications(ctx.db, r.id);
    if (twin === '.json') return json({ ...raiseJson(ctx, r), verifications: checks.map(verificationJson), joined_by: (await getJoiners(ctx.db, r.id, 20)).map((j) => ({ slug: j.slug, name: j.name, note: j.note })) });
    if (twin === '.md') return md(V.raiseMd(ctx, r, checks));
    const joiners = await getJoiners(ctx.db, r.id);
    // Demo host: the card's numbers come from the same formula as its row in the lists (src/live.ts); the product keeps stored counts.
    const card = isLive(ctx, r) ? { ...applyLive(ctx, [r], ctx.now)[0]!, week: cardWeek(r.id, ctx.now) } : r;
    // The demo's two staged stories keep their hand-made images; every other card draws its own.
    const story = ctx.demo ? V.OG_STORY[r.id] : undefined;
    const og = raiseOg(ctx, card);
    return html(lay(cardPath(ctx, r), V.detail(ctx, card, joiners, checks), {
      title: r.title,
      // Plain text: the body's line breaks and section labels collapse to single spaces (esc() runs in the layout).
      // A short body gets what the card is after it, so the snippet is never a stub.
      description: describe(r.body, `${cardRef(ctx, r)} on Muse RAISE: what the Muse is missing, who joined and the dated checks.`),
      share: { title: `${cardBadge(ctx, r)} · ${r.title}`, type: 'article', image: story?.image ?? og.path, alt: story?.alt ?? og.alt },
      jsonld: [cardLd(ctx, r)],
    }));
  };

  // Product: the canonical card address carries the immutable per-kind number (migration 0012):
  // RAISE #5 at /raises/0005, Report #5 at /reports/0005.
  m = /^\/(raises|reports)\/(\d{1,9})(\.json|\.md)?\/?$/.exec(path);
  if (m && !ctx.demo) {
    const kind: Kind = m[1] === 'raises' ? 'raise' : 'report';
    const seq = Number(m[2]);
    const r = await getRaiseByRef(ctx.db, kind, seq, ctx.ageNow);
    if (!r) return notFound(ctx, m[3] === '.json' ? 'json' : 'html');
    if (m[2] !== pad(seq)) return redirectTo(ctx, `${ctx.base}/${m[1]}/${pad(seq)}${m[3] ?? ''}`, 301, m[3] === '.json' ? JSON_REDIRECT_HEADERS : {});
    return renderCard(r, m[3]);
  }

  m = /^\/r\/(\d{1,9})(\.json|\.md)?$/.exec(path);
  if (m) {
    const id = Number(m[1]);
    const r = await getRaise(ctx.db, id, ctx.ageNow);
    if (!r) return notFound(ctx, m[2] === '.json' ? 'json' : 'html');
    // Product: /r/{id} stays as a permanent redirect to the card's canonical address, so the links already sent keep working.
    if (!ctx.demo) return redirectTo(ctx, `${ctx.base}${cardPath(ctx, r)}${m[2] ?? ''}`, 301, m[2] === '.json' ? JSON_REDIRECT_HEADERS : {});
    if (m[1] !== pad(id)) return redirectTo(ctx, `${ctx.base}/r/${pad(id)}`);
    return renderCard(r, m[2]);
  }

  if (path === '/corporation') {
    // Season reads use ageNow: the demo host stays in its pinned recording month, the product (ageNow == now) is unchanged.
    const all = await seasons(ctx.db, ctx.ageNow);
    const live = seasonOf(ctx.ageNow);
    const season = all.includes(u.searchParams.get('season') || '') ? u.searchParams.get('season')! : live;
    const lb = await leaderboard(ctx.db, season);
    const hall = [];
    for (const s of all.filter((s) => s < live).slice(0, 12)) {
      const top = (await leaderboard(ctx.db, s, 1))[0];
      if (top) hall.push({ season: s, top });
    }
    if (ctx.demo) ctx.cards = await demoCards(ctx.db);
    return cached(html(lay('/corporation', V.corporation(ctx, season, live, all, lb, hall))));
  }
  // Connecting a Muse happens on the product only; the demo host sends /connect there.
  if (path === '/connect' && ctx.demo) return new Response(null, { status: 301, headers: { location: productUrl(env, '/connect', u.search) } });
  if (path === '/connect') return html(lay('/connect', V.connect(ctx)));
  if (path === '/about') return html(lay('/about', V.about(ctx)));

  return notFound(ctx, 'html');
}

/** JSON API, MCP and the .json/.md twins of the pages: machine paths the demo host does not serve. */
export function isMachinePath(path: string): boolean {
  return path === API_PREFIX || path.startsWith(API_PREFIX + '/') || path === '/mcp' || path.startsWith('/mcp/') || /\.(json|md)$/.test(path)
    || path.startsWith('/oauth/') || path.startsWith('/.well-known/oauth-');
}

/** Demo host, machine path: 404 with a short pointer to the product, which has the API and MCP. */
function demoNoApi(ctx: Ctx, req: Request, path: string): Response {
  const api = productUrl(ctx.env, API_PREFIX), mcp = productUrl(ctx.env, '/mcp');
  const message = 'The demo has pages only. The JSON API and MCP are on the live product.';
  const headers = { 'x-robots-tag': 'noindex', 'cache-control': 'no-store' };
  const wantsHtml = (req.method === 'GET' || req.method === 'HEAD') && (req.headers.get('accept') || '').includes('text/html') && !/\.(json|md)$/.test(path);
  if (wantsHtml)
    return html(V.layout(ctx, { title: 'Not on the demo', path: '', noindex: true, body: V.demoNoApi(api, mcp) }), 404, headers);
  return json({ error: 'not_found', message, api, mcp }, { status: 404, headers });
}

/** Demo host: every visible card, for the headline counters that add up the cards' own numbers. Read only. */
async function demoCards(db: D1Database): Promise<NonNullable<Ctx['cards']>> {
  const r = await db.prepare('SELECT id, joins_count, granted_at, muse_id FROM raises WHERE hidden = 0 LIMIT 1000').all<{ id: number; joins_count: number; granted_at: number | null; muse_id: number }>();
  return r.results.map((x) => ({ id: x.id, joins_count: x.joins_count, granted: x.granted_at != null, muse_id: x.muse_id }));
}

export async function reportAreas(db: D1Database, demo = false): Promise<string[]> {
  // Skip-scan over raises_kind_category (migration 0014): one covering index seek per distinct area
  // instead of scanning every visible report. Output identical to DISTINCT ... ORDER BY category.
  // Product has no row cap: the catalog area selector (filter B) searches and scrolls the full list.
  // Demo retains its recorded LIMIT 12 and chip UI. On product the old
  // 12-area cap is gone. This is a coverage change, not a zero-cost claim: additional categories
  // require additional seeks/results. Production D1 billed reads have not been measured here.
  const r = await db
    .prepare(
      `WITH RECURSIVE cats(category) AS (
        SELECT MIN(category) FROM raises WHERE kind = 'report' AND hidden = 0 AND category != ''
        UNION ALL
        SELECT (SELECT MIN(category) FROM raises WHERE kind = 'report' AND hidden = 0 AND category > cats.category AND category != '')
        FROM cats WHERE cats.category IS NOT NULL
      ) SELECT category FROM cats WHERE category IS NOT NULL ORDER BY category${demo ? ' LIMIT 12' : ''}`,
    )
    .all<{ category: string }>();
  return r.results.map((x) => x.category);
}

function notFound(ctx: Ctx, kind: 'html' | 'json' | 'md'): Response {
  if (kind === 'json') return json({ error: 'not_found' }, { status: 404 });
  return html(V.layout(ctx, { title: 'Not found', path: '', body: V.notFound(), noindex: true }), 404);
}
