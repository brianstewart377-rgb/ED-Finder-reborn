import { beforeEach, expect, it } from 'vitest';
import { buildHomeSearchUrl } from '$lib/features/home/search-url';
import { parseEconomySearchParams } from './economy-state';
import { findOptions } from './find-home';
import { chooseStart, FIND_STARTS, findStart } from './find-start';
import { parseExploreSearchParams } from './search-state';

beforeEach(() => localStorage.clear());

it('starts with the cleaner markets and what can be claimed, until they choose', () => {
  expect(findStart()).toEqual({ order: 'purest', claimable: true });
  chooseStart({ claimable: false });
  expect(findStart()).toEqual({ order: 'purest', claimable: false });
  chooseStart({ order: 'strongest' });
  expect(findStart()).toEqual({ order: 'strongest', claimable: false });
  // Nothing that can be read is no choice.
  for (const kept of ['{', 'null', '{"order":"best","claimable":"yes"}']) {
    localStorage.setItem('ed-finder:find-start:v1', kept);
    expect(findStart(), kept).toEqual(FIND_STARTS);
  }
});

it('is in the address of each search begun elsewhere', () => {
  const sol = { id64: '10477373803' } as Parameters<
    typeof buildHomeSearchUrl
  >[0];
  const near = new URLSearchParams({ near: '10477373803' });
  expect(buildHomeSearchUrl(sol)).toContain('claimable=now');
  expect(buildHomeSearchUrl(sol, 'Refinery')).toContain('order=purest');
  expect(findOptions(near).get('claimable')).toBe('now');
  chooseStart({ claimable: false, order: 'strongest' });
  expect(buildHomeSearchUrl(sol, 'Refinery')).not.toMatch(/claimable|order/u);
  expect(findOptions(near).has('claimable')).toBe(false);
});

it('changes nothing of what an address means', () => {
  const old = new URLSearchParams('by=economy&economy=Refinery');
  expect(parseEconomySearchParams(old).state.order).toBe('strongest');
  expect(parseExploreSearchParams(old).claimable).toBe(false);
});
