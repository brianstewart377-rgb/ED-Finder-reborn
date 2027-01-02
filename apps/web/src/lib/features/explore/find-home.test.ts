import { describe, expect, it } from 'vitest';
import { parseEconomySearchParams } from './economy-state';
import { findHome, findOptions } from './find-home';
import { findClaimable } from './find-link';
import { parseExploreSearchParams } from './search-state';

describe('where the app opens Find', () => {
  it('opens Find by economy with nothing chosen', () => {
    expect(findHome()).toBe('/find?by=economy');
    // Find itself ticks there what every search starts with (ExploreWorkspace.svelte).
    expect(`${findHome()}&claimable=now`).toBe(
      `/find?${findOptions(new URLSearchParams())}`,
    );
    expect(
      parseEconomySearchParams(new URL(findHome(), 'http://l').searchParams),
    ).toEqual({
      state: { on: true, economies: [], order: 'strongest' },
      issues: [],
    });
  });

  it('opens it with only what can be claimed now', () => {
    const { searchParams } = new URL(findClaimable(), 'http://l');
    expect(parseEconomySearchParams(searchParams).state.on).toBe(true);
    expect(parseExploreSearchParams(searchParams)).toMatchObject({
      claimable: true,
      issues: [],
    });
  });

  it('starts a search from outside Find as Find by economy, keeping the other options in order', () => {
    const options = new URLSearchParams(
      'near=10477373803&selected=10477373803',
    );
    expect(findOptions(options).toString()).toBe(
      'by=economy&near=10477373803&selected=10477373803&claimable=now',
    );
    // The options given are not changed.
    expect(options.toString()).toBe('near=10477373803&selected=10477373803');
  });
});
