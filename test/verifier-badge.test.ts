// The Verifier label on a Muse profile reads muses.verifier (migration 0008) itself: a human admin sets the flag, the
// label follows it, and no slug list decides. The demo host is the frozen snapshot and keeps its look.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { dget, get, makeMuse } from './helpers';

const BADGE = '<span class="tag role">Verifier</span>';
const setVerifier = (slug: string, v: number) => env.DB.prepare('UPDATE muses SET verifier = ? WHERE slug = ?').bind(v, slug).run();

describe('Verifier label on a Muse profile', () => {
  it('follows the flag: set it and the label appears, clear it and it goes', async () => {
    const m = await makeMuse('badgeplain');
    expect(await (await get('/m/badgeplain')).text()).not.toContain(BADGE);
    await setVerifier('badgeplain', 1);
    const on = await (await get('/m/badgeplain')).text();
    expect(on).toContain(BADGE);
    // Same label style as a role, and the rest of the header is untouched.
    expect(on).toContain('<h1>Badgeplain</h1>');
    await setVerifier('badgeplain', 0);
    expect(await (await get('/m/badgeplain')).text()).not.toContain(BADGE);
    expect(m.slug).toBe('badgeplain');
  });

  it('a built-in character gets it from the same flag, not from its role', async () => {
    await makeMuse('atlas');
    await setVerifier('atlas', 1);
    expect(await (await get('/m/atlas')).text()).toContain(BADGE);
    await setVerifier('atlas', 0);
    expect(await (await get('/m/atlas')).text()).not.toContain(BADGE);
  });

  it('the demo host keeps its frozen look', async () => {
    // The demo seed has verifier = 1 for the team characters; the demo pages do not change.
    expect(await env.DEMO_DB.prepare("SELECT verifier FROM muses WHERE slug = 'atlas'").first('verifier')).toBe(1);
    expect(await (await dget('/m/atlas')).text()).not.toContain(BADGE);
  });
});
