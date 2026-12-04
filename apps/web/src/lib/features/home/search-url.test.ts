import { describe, expect, it } from 'vitest';
import type { AutocompleteSystem } from '$lib/api/client';
import { parseId64 } from '$lib/domain/id64';
import {
  ECONOMY_NAMES,
  parseEconomySearchParams,
  serializeEconomySearchParams,
} from '$lib/features/explore/economy-state';
import { parseExploreSearchParams } from '$lib/features/explore/search-state';
import { buildHomeSearchUrl } from './search-url';

const selected = { id64: parseId64('9007199254740993') };

describe('home search URL', () => {
  it('uses the selected lossless id64 for a near-only URL', () => {
    expect(buildHomeSearchUrl(selected)).toBe('/explore?near=9007199254740993');
    expect(
      buildHomeSearchUrl({ id64: parseId64('18446744073709551615') }),
    ).toBe('/explore?near=18446744073709551615');
  });

  it('opens Find by economy near the system, with it selected, where it is on', () => {
    const destination = buildHomeSearchUrl(selected, '', true);
    expect(destination).toBe(
      `/explore?by=economy&near=${selected.id64}&selected=${selected.id64}`,
    );
    const params = new URL(destination!, 'http://localhost').searchParams;
    expect(parseEconomySearchParams(params)).toEqual({
      state: { on: true, economies: [], order: 'strongest' },
      issues: [],
    });
    expect(parseExploreSearchParams(params)).toMatchObject({
      near: selected.id64,
      issues: [],
    });
  });

  it.each(ECONOMY_NAMES)(
    'asks Find by economy for %s, in the address Find writes itself',
    (economy) => {
      const destination = buildHomeSearchUrl(selected, economy, true);
      expect(destination).toBe(
        `/explore?by=economy&economy=${economy}&near=${selected.id64}&selected=${selected.id64}`,
      );
      const params = new URL(destination!, 'http://localhost').searchParams;
      const parsed = parseEconomySearchParams(params);
      expect(parsed).toEqual({
        state: { on: true, economies: [economy], order: 'strongest' },
        issues: [],
      });
      // The same address as choosing the economy on Find's own page.
      expect(`?${serializeEconomySearchParams(parsed.state, params)}`).toBe(
        new URL(destination!, 'http://localhost').search,
      );
      expect(parseExploreSearchParams(params)).toMatchObject({
        near: selected.id64,
        issues: [],
      });
    },
  );

  it('leaves economies out where Find by economy is off', () => {
    for (const economy of ['', 'Refinery', 'unknown']) {
      expect(buildHomeSearchUrl(selected, economy, false)).toBe(
        '/explore?near=9007199254740993',
      );
    }
  });

  it.each([null, undefined])('requires a chosen suggestion: %s', (value) => {
    expect(buildHomeSearchUrl(value)).toBeNull();
  });

  it.each([
    '',
    'Sol',
    '01',
    '-1',
    '1.5',
    '1e3',
    ' 42',
    '42 ',
    '18446744073709551616',
    '1'.repeat(21),
    42,
    9007199254740993n,
    null,
    undefined,
  ])('rejects an invalid selected id64: %s', (id64) => {
    const malformed = { id64 } as unknown as Pick<AutocompleteSystem, 'id64'>;
    expect(buildHomeSearchUrl(malformed)).toBeNull();
  });

  it.each(['unknown', 'High Tech', 'mining_hub', 'Refinery&near=42'])(
    'fails closed on an economy that is not one: %s',
    (economy) => {
      expect(buildHomeSearchUrl(selected, economy, true)).toBeNull();
    },
  );
});
