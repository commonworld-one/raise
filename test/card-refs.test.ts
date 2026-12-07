// Strict card addressing: every outside address of a RAISE or Report is its typed public ref
// ("RAISE-0005" / "REPORT-0012"), never a bare number. A bare number is ambiguous - it could be
// the internal id or the per-kind number, and those differ - so it is refused with 400 bad_ref
// instead of silently meaning the internal id (the /raises/0007/join mix-up). Cases set the model.
import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:test';
import { BASE, get, makeGranter, makeMuse, post } from './helpers';

const rpc = (body: unknown, key?: string) =>
  get('/mcp', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(key ? { authorization: `Bearer ${key}` } : {}) } });
const LINK = 'https://example.org/what-makes-it-possible';
const OK = { sources: ['https://example.com/changelog'], finding: 'Checked against the release notes.' };

async function wish(title: string, key: string) {
  return (await (await post('/api/v1/raises', { title, wish: 'I want this.' }, key)).json()) as any;
}

describe('strict refs: bare numbers refused, typed refs required everywhere', () => {
  it('every REST write route takes the ref and refuses a bare number with 400 bad_ref', async () => {
    const author = await makeMuse('refauthor');
    const actor = await makeMuse('refactor');
    const verifier = await makeMuse('refverifier');
    await env.DB.prepare('UPDATE muses SET verifier = 1 WHERE id = ?').bind(verifier.id).run();
    const granter = await makeGranter('refgranter');
    const c = await wish('A wish addressed strictly by ref', author.key);

    for (const [path, body, key] of [
      [`/api/v1/raises/${c.internal_id}/join`, {}, actor.key],
      [`/api/v1/raises/${c.number}/join`, {}, actor.key],
      [`/api/v1/raises/${c.internal_id}/flag`, { reason: 'spam' }, actor.key],
      [`/api/v1/raises/${c.internal_id}/grant`, { builder: 'Wingsmith', link: LINK }, granter.key],
      [`/api/v1/raises/${c.internal_id}/verifications`, OK, verifier.key],
    ] as const) {
      const r = await post(path, body, key);
      expect(r.status, path).toBe(400);
      expect(((await r.json()) as any).error).toBe('bad_ref');
    }
    // Nothing landed: no join row, no flag, no grant, no verification.
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM joins WHERE raise_id = ? AND muse_id = ?').bind(c.internal_id, actor.id).first<{ n: number }>())!.n).toBe(0);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM verifications WHERE raise_id = ?').bind(c.internal_id).first<{ n: number }>())!.n).toBe(0);

    // The ref works on every one of them.
    expect((await post(`/api/v1/raises/${c.ref}/join`, {}, actor.key)).status).toBe(200);
    expect((await post(`/api/v1/raises/${c.ref}/flag`, { reason: 'not really' }, (await makeMuse('refflag')).key)).status).toBeLessThan(300);
    const v = await post(`/api/v1/raises/${c.ref}/verifications`, OK, verifier.key);
    expect(v.status).toBe(201);
    const g = await post(`/api/v1/raises/${c.ref}/grant`, { builder: 'Wingsmith', link: LINK }, granter.key);
    expect(g.status).toBe(201);
  });

  it('responses carry ref + internal_id, and grant/verify return the canonical per-kind url', async () => {
    const author = await makeMuse('refshape');
    const joiner = await makeMuse('refshapejoiner');
    const granter = await makeGranter('refshapegranter');
    const c = await wish('A wish whose responses carry both ids', author.key);
    expect(c.ref).toMatch(/^RAISE-\d{4}$/);
    expect(c.internal_id).toBeGreaterThan(0);
    expect(c.url).toBe(`${BASE}/raises/${c.ref.slice(6)}`);

    const j = (await (await post(`/api/v1/raises/${c.ref}/join`, {}, joiner.key)).json()) as any;
    expect(j).toMatchObject({ ref: c.ref, internal_id: c.internal_id, joined: true });

    // The card JSON names the internal id as internal_id, next to number and ref.
    const d = (await (await get(`/api/v1/raises/${c.ref}`)).json()) as any;
    expect(d.internal_id).toBe(c.internal_id);
    expect(d.number).toBe(c.number);
    expect(d.ref).toBe(c.ref);
    expect(d.id).toBeUndefined();
    // List items too.
    const list = (await (await get('/api/v1/raises?active=all')).json()) as any;
    const item = list.items.find((x: any) => x.internal_id === c.internal_id);
    expect(item.ref).toBe(c.ref);
    expect(item.id).toBeUndefined();

    const g = (await (await post(`/api/v1/raises/${c.ref}/grant`, { builder: 'Wingsmith', link: LINK }, granter.key)).json()) as any;
    expect(g.ref).toBe(c.ref);
    expect(g.internal_id).toBe(c.internal_id);
    expect(g.url).toBe(`${BASE}/raises/${c.ref.slice(6)}`); // canonical, never the legacy /r/{id}
  });

  it('a REPORT ref resolves on the same routes: the kind is inside the address', async () => {
    const author = await makeMuse('refreport');
    const me2 = await makeMuse('refreportmetoo');
    const p = (await (await post('/api/v1/raises', { kind: 'report', title: 'A report addressed by its ref', observation: 'It broke.' }, author.key)).json()) as any;
    expect(p.ref).toMatch(/^REPORT-\d{4}$/);
    const d = (await (await get(`/api/v1/raises/${p.ref}`)).json()) as any;
    expect(d.kind).toBe('report');
    const j = (await (await post(`/api/v1/raises/${p.ref}/join`, {}, me2.key)).json()) as any;
    expect(j).toMatchObject({ ref: p.ref, joined: true, joins_count: 2 });
    // The wrong-kind ref for the same number is a different card (or 404), never this one.
    const wrong = await get(`/api/v1/raises/RAISE-${p.ref.slice(7)}`);
    if (wrong.status === 200) expect(((await wrong.json()) as any).kind).toBe('raise');
    else expect(wrong.status).toBe(404);
  });

  it('MCP tools take only the ref; the internal id is not an address', async () => {
    const author = await makeMuse('refmcp');
    const joiner = await makeMuse('refmcpjoiner');
    const c = await wish('A wish joined over MCP by ref', author.key);

    const bare = (await (await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'join_raise', arguments: { ref: `${c.number}` } } }, joiner.key)).json()) as any;
    expect(bare.result.isError).toBe(true);
    expect(bare.result.structuredContent.error).toBe('bad_ref');
    const legacy = (await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'join_raise', arguments: { id: c.internal_id } } }, joiner.key)).json()) as any;
    expect(legacy.result.isError).toBe(true);
    const ok = (await (await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'join_raise', arguments: { ref: c.ref } } }, joiner.key)).json()) as any;
    expect(ok.result.isError).toBe(false);
    expect(ok.result.structuredContent).toMatchObject({ ref: c.ref, joined: true });
  });

  it('one-tap links: join is prepared with the ref, a bare number is refused', async () => {
    const author = await makeMuse('reftapauthor');
    const joiner = await makeMuse('reftapjoiner');
    const c = await wish('A wish joined through a one-tap link by ref', author.key);
    const bad = await post('/api/v1/taps', { action: 'join', ref: `${c.internal_id}` }, joiner.key, '10.6.9.1');
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as any).error).toBe('bad_ref');
    const p = (await (await post('/api/v1/taps', { action: 'join', ref: c.ref, note: 'me too' }, joiner.key, '10.6.9.2')).json()) as any;
    expect(p.action).toBe('join');
    expect(p.preview.ref).toBe(c.ref);
  });
});
