import { describe, expect, it } from 'vitest';
import { parseEconomySearchParams } from './economy-state';
import { findHome, findOptions } from './find-home';

describe('where the app opens Find', () => {
  it('opens Find by economy with nothing chosen, where it is on', () => {
    expect(findHome(true)).toBe('/explore?by=economy');
    expect(
      parseEconomySearchParams(
        new URL(findHome(true), 'http://l').searchParams,
      ),
    ).toEqual({
      state: { on: true, economies: [], order: 'strongest' },
      issues: [],
    });
    expect(findHome(false)).toBe('/explore');
  });

  it('starts a search from outside Find as Find by economy, keeping the other options in order', () => {
    const options = new URLSearchParams(
      'near=10477373803&selected=10477373803',
    );
    expect(findOptions(options, true).toString()).toBe(
      'by=economy&near=10477373803&selected=10477373803',
    );
    expect(findOptions(options, false).toString()).toBe(
      'near=10477373803&selected=10477373803',
    );
    // The options given are not changed.
    expect(options.toString()).toBe('near=10477373803&selected=10477373803');
  });
});
