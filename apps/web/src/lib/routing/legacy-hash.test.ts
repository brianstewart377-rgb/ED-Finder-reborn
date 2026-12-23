import { describe, expect, it, vi } from 'vitest';
import {
  applyLegacyHash,
  legacyHashDestination,
  oldMapLinkDestination,
} from './legacy-hash';

describe('legacy hash compatibility', () => {
  it.each([
    ['#finder', '/find', ''],
    ['#map', '/map', ''],
    ['#system/9007199254740993', '/system', '?system=9007199254740993'],
    [
      '#map/system/18446744073709551615',
      '/map',
      '?system=18446744073709551615',
    ],
    ['#my-work', '/review', '?legacy=my-work'],
    ['#compare', '/review', '?legacy=compare'],
    ['#fc', '/build/plan', '?view=fleet-carrier'],
  ])('maps %s into the canonical journey', (hash, pathname, search) => {
    expect(legacyHashDestination(hash)).toEqual({ pathname, search });
  });

  it('preserves bounded planner state without restoring a planner catch-all route', () => {
    expect(
      legacyHashDestination(
        '#colony-planner/system/18446744073709551615/project/a%20b/mode/export/detail/9007199254740993',
        '?from=share',
      ),
    ).toEqual({
      pathname: '/build/plan',
      search:
        '?from=share&system=18446744073709551615&project=a+b&mode=export&detail=9007199254740993',
    });
  });

  it.each([
    '#system/-1',
    '#system/1e3',
    '#system/1.5',
    '#system/%201',
    '#system/18446744073709551616',
  ])('drops unsafe id64 in %s', (hash) => {
    expect(legacyHashDestination(hash)).toEqual({
      pathname: '/system',
      search: '',
    });
  });

  it('leaves "Skip to main content" on the page it is on', () => {
    const replace = vi.fn();
    expect(
      applyLegacyHash(
        { hash: '#main-content', search: '?system=42' } as Location,
        replace,
      ),
    ).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });

  it('is inactive after replacement and otherwise replaces exactly once', () => {
    const replace = vi.fn();
    expect(applyLegacyHash({ hash: '', search: '' } as Location, replace)).toBe(
      false,
    );
    expect(
      applyLegacyHash(
        {
          hash: '#system/18446744073709551615',
          search: '?source=legacy',
        } as Location,
        replace,
      ),
    ).toBe(true);
    expect(replace).toHaveBeenCalledOnce();
    expect(replace).toHaveBeenCalledWith(
      '/system?source=legacy&system=18446744073709551615',
    );
  });

  it('takes an old map link with a system selected to that system on the Map tab', () => {
    expect(legacyHashDestination('#map', '?selected=42&page_size=10')).toEqual({
      pathname: '/map',
      search: '?system=42',
    });
  });
});

describe('Explore links from when the map was on Explore', () => {
  it.each([
    '?selected=9007199254740993',
    '?by=economy&selected=9007199254740993',
    '?selected=9007199254740993&by=economy&reach=500',
  ])('%s, a system and no search, opens the Map tab on it', (search) => {
    expect(oldMapLinkDestination(search)).toEqual({
      pathname: '/map',
      search: '?system=9007199254740993',
    });
  });

  it.each([
    '',
    '?by=economy',
    // A search, with a line of it selected, is Find's own.
    '?selected=42&near=42',
    '?selected=42&by=economy&economy=Refinery',
    '?selected=42&page_size=10',
    '?selected=42&bodies=elw_count:1-',
    // The old detail over Explore keeps its own address.
    '?selected=42&system=43',
    // No system a number could name.
    '?selected=bad',
    '?selected=1&selected=2',
  ])('"%s" is not one for the map', (search) => {
    expect(oldMapLinkDestination(search)).toBeNull();
  });
});

describe('an invite link', () => {
  const secret = 'S'.repeat(43);
  // Also a secret that begins like the name of an old page.
  it.each([`#${secret}`, '#map', `#system/${secret}`])(
    'keeps what is behind its # to itself: %s',
    (hash) => {
      for (const pathname of ['/invite', '/invite/']) {
        const replace = vi.fn();
        const link = { pathname, hash, search: '' } as Location;
        expect(applyLegacyHash(link, replace)).toBe(false);
        expect(replace).not.toHaveBeenCalled();
      }
    },
  );

  it('changes nothing for the old links on any other page', () => {
    const replace = vi.fn();
    const old = { pathname: '/', hash: '#map', search: '' } as Location;
    expect(applyLegacyHash(old, replace)).toBe(true);
    expect(replace).toHaveBeenCalledWith('/map');
  });
});
