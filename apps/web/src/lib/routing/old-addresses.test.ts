import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRedirect } from '@sveltejs/kit';
import { afterEach, describe, expect, it } from 'vitest';
import { load } from '../../routes/[journey=journey]/+page';
import { newAddress, OLD_ADDRESSES } from './old-addresses';

/** Opens an old address as the browser does, and says where it leads. */
function open(address: string, addressBar = address) {
  history.replaceState(null, '', addressBar);
  const url = new URL(address, location.origin);
  try {
    // Only what the page's load reads.
    load({
      params: { journey: url.pathname.slice(1) },
      url,
    } as Parameters<typeof load>[0]);
  } catch (thrown) {
    if (isRedirect(thrown)) return thrown;
    throw thrown;
  }
  return null;
}

afterEach(() => history.replaceState(null, '', '/'));

describe('the addresses pages had until December 2026', () => {
  it.each([
    ['/explore', '/find'],
    [
      '/explore?by=economy&economy=Refinery&near=10477373803',
      '/find?by=economy&economy=Refinery&near=10477373803',
    ],
    ['/inspect', '/system'],
    [
      '/inspect?system=10477373803&from=by%3Deconomy%26near%3D1&tab=bodies',
      '/system?system=10477373803&from=by%3Deconomy%26near%3D1&tab=bodies',
    ],
    ['/plan', '/build/plan'],
    ['/plan?choose=1', '/build/plan?choose=1'],
    [
      '/plan?system=18446744073709551615&tab=build-order',
      '/build/plan?system=18446744073709551615&tab=build-order',
    ],
    ['/haul', '/build/haul'],
    [
      '/haul?system=1458040738922&carrier=kept',
      '/build/haul?system=1458040738922&carrier=kept',
    ],
    // The oldest links have the page itself behind the #.
    ['/explore?by=economy#finder', '/find?by=economy'],
    ['/explore#map', '/map'],
    ['/inspect#map/system/10477373803', '/map?system=10477373803'],
    // Explore had the map: with a system and no search, that is what it was for.
    ['/explore?by=economy&selected=10477373803', '/map?system=10477373803'],
    [
      '/explore?near=10477373803&selected=10477373803',
      '/find?near=10477373803&selected=10477373803',
    ],
    [
      '/plan?tab=bodies#system/18446744073709551615',
      '/system?tab=bodies&system=18446744073709551615',
    ],
    [
      '/inspect#colony-planner/system/10477373803',
      '/build/plan?system=10477373803',
    ],
  ])('%s leads to %s', (old, now) => {
    expect(open(old)).toMatchObject({ location: now });
  });

  it('does not take the hash of the page the member is still on', () => {
    expect(open('/haul', '/find#map')).toMatchObject({
      location: '/build/haul',
    });
  });

  it('leaves the one page that has not moved', () => {
    expect(open('/review?legacy=compare')).toBeNull();
    expect(newAddress('toString')).toBeNull();
  });

  // They work, but cost a second look-up, and are for what is outside the app.
  it('are not used by any link in the app', () => {
    const names = Object.keys(OLD_ADDRESSES).join('|');
    const old = new RegExp(`['"\`]/(?:${names})(?=[?'"\`#])`, 'u');
    const using = readdirSync('src', { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(?:svelte|ts)$/u.test(file))
      .filter((file) => !/\.test\.ts$|^lib\/api\/generated/u.test(file))
      .filter((file) => old.test(readFileSync(join('src', file), 'utf8')));
    expect(using).toEqual([]);
  });
});
