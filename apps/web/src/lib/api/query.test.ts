import { describe, expect, it } from 'vitest';
import { queryClient, queryKeys } from './query';
import { parseId64 } from '$lib/domain/id64';

describe('Svelte Query application contract', () => {
  it('uses the accepted root defaults', () => {
    expect(queryClient.getDefaultOptions()).toMatchObject({
      queries: {
        staleTime: 30_000,
        gcTime: 300_000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: 0 },
    });
  });

  it('keeps canonical Id64 in query keys', () => {
    expect(queryKeys.system(parseId64('9007199254740993'))).toEqual([
      'ed-finder',
      'system',
      '9007199254740993',
    ]);
  });

  it('isolates watchlists by both account and sync credential', () => {
    expect(queryKeys.watchlist('account-a', 'sync-a')).not.toEqual(
      queryKeys.watchlist('account-b', 'sync-a'),
    );
    expect(queryKeys.watchlist('account-a', 'sync-a')).not.toEqual(
      queryKeys.watchlist('account-a', 'sync-b'),
    );
    expect(queryKeys.watchlist(null, 'sync-a')).not.toEqual(
      queryKeys.watchlist('account-a', 'sync-a'),
    );
  });
});

describe('Find by economy query keys', () => {
  const request = {
    scope: 'near' as const,
    economies: ['Refinery' as const],
    order: 'strongest' as const,
    reference_coords: { x: 1, y: 2, z: 3 },
    radius_ly: 250,
    reach_ly: 250 as const,
    size: 50,
    from: 0,
  };

  it('partitions results by the system searched near, not only its coordinates', () => {
    const first = queryKeys.findByEconomy(request, {
      id64: parseId64('158872029'),
      name: 'HD 38179',
    });
    const renamed = queryKeys.findByEconomy(request, {
      id64: parseId64('158872029'),
      name: 'HD 38179 (renamed)',
    });
    const twin = queryKeys.findByEconomy(request, {
      id64: parseId64('158872030'),
      name: 'HD 38179',
    });
    expect(first).not.toEqual(renamed);
    expect(first).not.toEqual(twin);
    expect(first).toEqual(
      queryKeys.findByEconomy(request, {
        id64: parseId64('158872029'),
        name: 'HD 38179',
      }),
    );
    expect(queryKeys.findByEconomy(request)).toEqual(
      queryKeys.findByEconomy(request, null),
    );
    expect(queryKeys.findByEconomy(request)).not.toEqual(first);
  });

  it('keys results by page size and offset through the request sent', () => {
    expect(queryKeys.findByEconomy({ ...request, size: 1 })).not.toEqual(
      queryKeys.findByEconomy(request),
    );
    expect(queryKeys.findByEconomy({ ...request, from: 2 })).not.toEqual(
      queryKeys.findByEconomy(request),
    );
  });

  it('keys results by the page size of the address even when the clamped request sent is identical', () => {
    const clamped = { ...request, size: 25, from: 975 };
    expect(queryKeys.findByEconomy(clamped, null, 50)).not.toEqual(
      queryKeys.findByEconomy(clamped, null, 25),
    );
    expect(queryKeys.findByEconomy(clamped, null, 25)).toEqual(
      queryKeys.findByEconomy(clamped),
    );
  });
});
