import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addWatchlist,
  getWatchlist,
  removeWatchlist,
  type WatchlistEntry,
} from '$lib/api/client';
import { queryClient, queryKeys } from '$lib/api/query';
import { parseId64 } from '$lib/domain/id64';
import type { AuthState } from '$lib/auth/auth';
import type { PersistenceContext } from '$lib/persistence/context';
import { applicationStores } from '$lib/persistence/stores';
import {
  createPersistedStore,
  compareCodec,
  pinnedCodec,
  syncKeyCodec,
  PERSISTENCE_KEYS,
  SNAPSHOT_SOL_ID64,
  type PinnedEntry,
} from '$lib/persistence/storage';
import WatchlistTestHost from './WatchlistTestHost.svelte';
import InspectPageTestHost from '../../../routes/system/InspectPageTestHost.svelte';

// Made first: some modules ask who is signed in as soon as they are read.
const session = await vi.hoisted(async () => {
  const { writable } = await import('svelte/store');
  return writable<AuthState>({
    loading: true,
    authenticated: false,
    user: null,
    ownerClaimAvailable: false,
    error: null,
  });
});
const { mockedPage, mockedGoto } = vi.hoisted(() => ({
  mockedPage: {
    url: new URL('http://localhost/find'),
    state: {} as App.PageState,
  },
  mockedGoto: vi.fn(),
}));

vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$app/navigation', () => ({ goto: mockedGoto }));

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getWatchlist: vi.fn(),
  addWatchlist: vi.fn(),
  removeWatchlist: vi.fn(),
  getSystem: vi.fn(() => new Promise(() => {})),
  // A site with no place for bookmarks yet, where a member has these two
  // lists as well (notes/MySavedSystems.test.ts has the list on the account).
  getSystemNotes: vi.fn(async () => null),
}));
vi.mock('$lib/persistence/context', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/persistence/context')>()),
  usePersistenceContext: () => services,
}));
vi.mock('$lib/auth/auth', () => ({
  auth: {
    subscribe: (run: (value: AuthState) => void) => session.subscribe(run),
  },
}));

let services: PersistenceContext;
const signedOut: AuthState = {
  loading: false,
  authenticated: false,
  user: null,
  ownerClaimAvailable: false,
  error: null,
};
session.set(signedOut);
const id64 = parseId64('18446744073709551615');
const entry: WatchlistEntry = {
  system_id64: id64,
  name: 'Far Reach',
  added_at: '2026-09-01T12:00:00Z',
  x: 3,
  y: 4,
  z: 0,
  population: 1200,
  is_colonised: true,
  archetype_score: 72,
  primary_archetype: 'industrial',
  secondary_archetype: 'refinery',
  economy_suggestion: 'Industrial',
  score: 65,
};
const getMock = vi.mocked(getWatchlist);
const addMock = vi.mocked(addWatchlist);
const removeMock = vi.mocked(removeWatchlist);

/** A pin as it was saved while the old Find gave scores and colony types. */
function oldFindPin(
  id: string,
  fields: Partial<PinnedEntry> = {},
): PinnedEntry {
  return {
    id64: parseId64(id),
    name: `Candidate ${id}`,
    pinned_at: '2026-09-01T12:00:00Z',
    score_kind: 'selected_fit',
    selected_archetype: 'flexible',
    ranking_score: 95,
    ranking_tier: 'B',
    overall_development_potential: 80,
    primary_archetype: 'flexible',
    secondary_archetype: 'old_custom_key',
    distance: 0,
    distance_reference: { kind: 'sol', id64: SNAPSHOT_SOL_ID64, name: 'Sol' },
    ranking_provenance: {
      ranking_version: 'ranking-v1',
      ranking_sha256: 'a'.repeat(64),
      archetype_version: 'archetype-v1',
      archetype_model_sha256: 'b'.repeat(64),
      derived_generation_id: 'generation-1',
      publication_sequence: 1,
      archetype_manifest_sha256: 'c'.repeat(64),
    },
    ...fields,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
  localStorage.clear();
  session.set(signedOut);
  mockedPage.url = new URL('http://localhost/find');
  mockedPage.state = {};
  mockedGoto.mockImplementation(async (destination, options) => {
    mockedPage.url = new URL(destination, mockedPage.url);
    mockedPage.state = options.state;
  });
  services = {
    ...applicationStores,
    pins: createPersistedStore({
      key: PERSISTENCE_KEYS.pins,
      initial: () => [],
      codec: pinnedCodec,
    }),
    compare: createPersistedStore({
      key: PERSISTENCE_KEYS.compare,
      initial: () => [],
      codec: compareCodec,
    }),
    syncKey: createPersistedStore({
      key: PERSISTENCE_KEYS.syncKey,
      initial: () => ({
        state: { syncKey: 'commander-a-key-1234' },
        version: 0,
      }),
      codec: syncKeyCodec,
    }),
  };
  services.pins.hydrate();
  services.compare.hydrate();
  services.syncKey.hydrate();
  getMock.mockResolvedValue({
    sync_key: 'commander-a-key-1234',
    watchlist: [],
  });
  addMock.mockResolvedValue({ ok: true, sync_key: 'commander-a-key-1234' });
  removeMock.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe('saved systems panel', () => {
  it('shows a pin’s saved distance and where from, and none of the old Find’s scores saved with it', async () => {
    services.pins.set([oldFindPin('42')]);
    render(WatchlistTestHost);
    const table = await screen.findByRole('table', { name: 'Pinned systems' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual([
      'System',
      'Coords (ly)',
      'Saved distance',
      'Captured at',
      'Links',
      'Actions',
    ]);
    expect(within(table).getByText('0.00 ly')).toBeInTheDocument();
    expect(within(table).getByText('Distance from Sol')).toBeInTheDocument();
    // The pin was saved with a score, a tier and colony types. None is shown.
    expect(table).not.toHaveTextContent(
      /Potential|Tier|fit 95|Flexible|old custom key|score/i,
    );
    expect(
      within(screen.getByRole('combobox', { name: 'Sort pins' }))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Recently pinned', 'Name', 'Distance from Sol: nearest first']);
    await fireEvent.click(
      within(table).getByRole('button', { name: 'Compare Candidate 42' }),
    );
    expect(services.compare.read().value[0]).toMatchObject({
      distance: 0,
      distance_reference: { kind: 'sol', id64: SNAPSHOT_SOL_ID64 },
    });
  });

  it('keeps the oldest pins readable, with their distance not known, and does not rewrite them', async () => {
    const legacy = {
      id64,
      name: 'Older candidate',
      pinned_at: '2026-09-01T12:00:00Z',
      archetype_score: 99,
      primary_archetype: 'refinery_industrial',
      distance: 0,
    };
    localStorage.setItem(PERSISTENCE_KEYS.pins, JSON.stringify([legacy]));
    services.pins.hydrate();
    render(WatchlistTestHost);
    const table = await screen.findByRole('table', { name: 'Pinned systems' });
    expect(
      within(table).getByRole('columnheader', { name: 'Captured at' }),
    ).toBeInTheDocument();
    expect(within(table).getByText('2026-09-01 12:00:00 UTC')).toHaveAttribute(
      'datetime',
      '2026-09-01T12:00:00.000Z',
    );
    expect(within(table).getByText('Reference unknown')).toBeInTheDocument();
    expect(within(table).queryByText('0.00 ly')).not.toBeInTheDocument();
    expect(table).not.toHaveTextContent(/score|99|refinery industrial/i);
    expect(JSON.parse(localStorage.getItem(PERSISTENCE_KEYS.pins)!)).toEqual([
      legacy,
    ]);
  });

  it.each(['Pinned systems', 'Watched systems'])(
    'retains Finder query and anchor through the %s Inspect round trip',
    async (tableName) => {
      const source =
        'archetype=flexible&min-tier=A&page_size=1&offset=2&selected=42&survey=outer';
      mockedPage.url = new URL(`http://localhost/find?${source}`);
      const anchor = {
        id64: parseId64('128666762'),
        name: 'Achenar',
        x: 67.5,
        y: -12.25,
        z: 42,
      };
      mockedPage.state = { anchor };
      const outboundState = mockedPage.state;
      services.pins.set([
        { id64, name: entry.name, pinned_at: '2026-09-01T12:00:00Z' },
      ]);
      getMock.mockResolvedValue({
        sync_key: 'commander-a-key-1234',
        watchlist: [entry],
      });
      const mounted = render(WatchlistTestHost);
      const table = await screen.findByRole('table', { name: tableName });
      const link = within(table).getByRole('link', {
        name: 'Open Far Reach',
      });
      const destination = new URL(link.getAttribute('href')!, mockedPage.url);
      expect(destination.pathname).toBe('/system');
      expect(destination.searchParams.get('system')).toBe(id64);
      expect(destination.searchParams.get('from')).toBe(source);
      await fireEvent.click(link);
      expect(mockedGoto).toHaveBeenLastCalledWith(link.getAttribute('href'), {
        state: outboundState,
        replaceState: false,
        keepFocus: true,
        noScroll: true,
      });
      expect(mockedPage.state).toBe(outboundState);
      mounted.unmount();
      render(InspectPageTestHost);
      await fireEvent.click(
        screen.getByRole('link', { name: 'Back to results' }),
      );
      expect(mockedPage.url.pathname).toBe('/find');
      expect(Object.fromEntries(mockedPage.url.searchParams)).toEqual({
        archetype: 'flexible',
        'min-tier': 'A',
        page_size: '1',
        offset: '2',
        selected: '42',
        survey: 'outer',
      });
      expect(mockedPage.state).toBe(outboundState);
      expect(mockedPage.state.anchor).toEqual(anchor);
    },
  );

  it('explains the independent empty lists and sync-key ownership', async () => {
    render(WatchlistTestHost);
    expect(
      await screen.findByText('No systems watched yet'),
    ).toBeInTheDocument();
    expect(screen.getByText('No pinned systems yet')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Pins stay in this browser. Watched systems are saved online.',
      ),
    ).toBeInTheDocument();
    expect(getMock).toHaveBeenCalledWith(
      'commander-a-key-1234',
      expect.any(AbortSignal),
    );
  });

  it('waits for credential hydration and reports loading without an empty flash', async () => {
    services.syncKey = createPersistedStore({
      key: PERSISTENCE_KEYS.syncKey,
      initial: () => ({
        state: { syncKey: 'commander-a-key-1234' },
        version: 0,
      }),
      codec: syncKeyCodec,
    });
    getMock.mockImplementation(() => new Promise(() => {}));
    render(WatchlistTestHost);
    expect(getMock).not.toHaveBeenCalled();
    expect(
      screen.queryByText('No systems watched yet'),
    ).not.toBeInTheDocument();
    services.syncKey.hydrate();
    expect(await screen.findByText('Loading watchlist…')).toBeInTheDocument();
    await waitFor(() => expect(getMock).toHaveBeenCalledOnce());
  });

  it('renders the watchlist columns, safe inspect links, and comparison actions', async () => {
    getMock.mockResolvedValue({
      sync_key: 'commander-a-key-1234',
      watchlist: [entry],
    });
    render(WatchlistTestHost);
    const table = await screen.findByRole('table', { name: 'Watched systems' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['System', 'Coords (ly)', 'Population', 'Added', 'Actions']);
    expect(within(table).getByText('1,200')).toBeInTheDocument();
    // The old Find's score and colony types, where a watchlist answer still
    // carries them, are not shown.
    expect(table).not.toHaveTextContent(/score|72|industrial|refinery/i);
    expect(
      within(screen.getByRole('combobox', { name: 'Sort watchlist' }))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Recently added', 'Name', 'Distance from Sol: nearest first']);
    expect(within(table).getByText('5.0 ly from Sol')).toBeInTheDocument();
    expect(
      within(table).getByRole('link', { name: 'Open Far Reach' }),
    ).toHaveAttribute('href', `/system?system=${id64}&from=`);
    await fireEvent.click(
      within(table).getByRole('button', { name: 'Compare Far Reach' }),
    );
    expect(services.compare.read().value[0]).toMatchObject({
      id64,
      name: 'Far Reach',
      distance_reference: null,
    });
    expect(services.compare.read().value[0]).not.toHaveProperty(
      'archetype_score',
    );
    expect(
      within(table).getByRole('button', { name: 'Compare Far Reach' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await fireEvent.click(
      within(table).getByRole('button', { name: 'Pin Far Reach' }),
    );
    expect(services.pins.read().value[0]).toMatchObject({
      id64,
      name: 'Far Reach',
    });
  });

  it('renders pin snapshots, adds them to the watchlist, removes them, and exports exact IDs', async () => {
    services.pins.set([
      {
        id64,
        name: 'Far Reach',
        pinned_at: '2026-09-01T12:00:00Z',
        x: 3,
        y: 4,
        z: 0,
        archetype_score: 72,
        primary_archetype: 'industrial',
        distance: 12.5,
      },
    ]);
    render(WatchlistTestHost);
    await screen.findByText('No systems watched yet');
    const table = screen.getByRole('table', { name: 'Pinned systems' });
    // A pin saved before searches recorded what a distance was measured
    // from: its distance is not shown as if it were known.
    expect(
      within(table).getByRole('columnheader', { name: 'Saved distance' }),
    ).toBeInTheDocument();
    expect(within(table).getByText('Reference unknown')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'Spansh' })).toHaveAttribute(
      'href',
      `https://spansh.co.uk/system/${id64}`,
    );
    const exportLink = screen.getByRole('link', {
      name: 'Export pins as JSON',
    });
    expect(
      JSON.parse(
        decodeURIComponent(exportLink.getAttribute('href')!.split(',')[1]),
      )[0].id64,
    ).toBe(id64);
    getMock.mockResolvedValue({
      sync_key: 'commander-a-key-1234',
      watchlist: [entry],
    });
    await fireEvent.click(
      within(table).getByRole('button', { name: 'Watch Far Reach' }),
    );
    await waitFor(() =>
      expect(addMock).toHaveBeenCalledWith('commander-a-key-1234', id64),
    );
    await screen.findByRole('table', { name: 'Watched systems' });
    await fireEvent.click(
      within(table).getByRole('button', { name: 'Unpin Far Reach' }),
    );
    expect(services.pins.read().value).toEqual([]);
  });

  it('removes a watched system and refreshes only its captured cache scope', async () => {
    getMock
      .mockResolvedValueOnce({
        sync_key: 'commander-a-key-1234',
        watchlist: [entry],
      })
      .mockResolvedValue({ sync_key: 'commander-a-key-1234', watchlist: [] });
    render(WatchlistTestHost);
    await fireEvent.click(
      await screen.findByRole('button', {
        name: 'Remove Far Reach from watchlist',
      }),
    );
    await waitFor(() =>
      expect(removeMock).toHaveBeenCalledWith('commander-a-key-1234', id64),
    );
    expect(
      await screen.findByText('No systems watched yet'),
    ).toBeInTheDocument();
    expect(
      queryClient.getQueryData(
        queryKeys.watchlist(null, 'commander-a-key-1234'),
      ),
    ).toMatchObject({ watchlist: [] });
  });

  it('treats legacy zero sentinels as unknown (coords, reference distance, inhabited population)', async () => {
    services.pins.set([
      {
        id64,
        name: 'Ghost',
        pinned_at: '2026-09-01T12:00:00Z',
        x: 0,
        y: 0,
        z: 0,
        archetype_score: 50,
        primary_archetype: 'industrial',
        distance: 0,
      },
    ]);
    getMock.mockResolvedValue({
      sync_key: 'commander-a-key-1234',
      watchlist: [{ ...entry, population: 0, is_colonised: true }],
    });
    render(WatchlistTestHost);
    const pins = await screen.findByRole('table', { name: 'Pinned systems' });
    // distance 0 is the "no reference" sentinel, not a measured 0.0 ly.
    expect(within(pins).queryByText('0.0 ly')).not.toBeInTheDocument();
    // (0,0,0) on a non-Sol system is unknown, not 0 ly from Sol.
    expect(within(pins).queryByText(/ly from Sol/)).not.toBeInTheDocument();
    // Zero population on an inhabited system is unknown, not literal zero.
    const watched = await screen.findByRole('table', {
      name: 'Watched systems',
    });
    expect(within(watched).getByText('Population unknown')).toBeInTheDocument();
  });

  it('shows a retryable error without exposing backend text or credentials', async () => {
    getMock
      .mockRejectedValueOnce(
        new Error('private commander-a-key-1234 /api/watchlist'),
      )
      .mockResolvedValue({
        sync_key: 'commander-a-key-1234',
        watchlist: [entry],
      });
    render(WatchlistTestHost);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your watchlist could not be loaded. Try again.',
    );
    expect(
      screen.queryByText(/private commander-a-key-1234/),
    ).not.toBeInTheDocument();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Retry watchlist' }),
    );
    expect(
      await screen.findByRole('table', { name: 'Watched systems' }),
    ).toBeInTheDocument();
  });

  it('switches account caches without showing the previous account list', async () => {
    getMock
      .mockResolvedValueOnce({
        sync_key: 'commander-a-key-1234',
        watchlist: [entry],
      })
      .mockResolvedValue({ sync_key: 'commander-a-key-1234', watchlist: [] });
    render(WatchlistTestHost);
    await screen.findByRole('table', { name: 'Watched systems' });
    session.set({
      ...signedOut,
      authenticated: true,
      user: {
        account_id: 'another-account',
        commander_name: null,
        is_owner: false,
      },
    });
    expect(
      await screen.findByText('No systems watched yet'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('table', { name: 'Watched systems' }),
    ).not.toBeInTheDocument();
    expect(
      queryClient.getQueryData(
        queryKeys.watchlist('another-account', 'commander-a-key-1234'),
      ),
    ).toMatchObject({ watchlist: [] });
  });

  it('sorts watchlist rows by name, distance, and recently added', async () => {
    const second = {
      ...entry,
      system_id64: parseId64('42'),
      name: 'Achenar',
      archetype_score: 90,
      x: 12,
      y: 0,
      z: 0,
      added_at: '2026-09-02T12:00:00Z',
    };
    getMock.mockResolvedValue({
      sync_key: 'commander-a-key-1234',
      watchlist: [entry, second],
    });
    render(WatchlistTestHost);
    const table = await screen.findByRole('table', { name: 'Watched systems' });
    const firstRowName = () =>
      within(table).getAllByRole('rowheader')[0].textContent;
    expect(firstRowName()).toContain('Achenar');
    const sort = screen.getByRole('combobox', { name: 'Sort watchlist' });
    await fireEvent.change(sort, { target: { value: 'distance' } });
    expect(firstRowName()).toContain('Far Reach');
    await fireEvent.change(sort, { target: { value: 'name' } });
    expect(firstRowName()).toContain('Achenar');
    await fireEvent.change(sort, { target: { value: 'recent' } });
    expect(firstRowName()).toContain('Achenar');
  });

  it('keeps saved rows visible after a refresh fails', async () => {
    getMock
      .mockResolvedValueOnce({
        sync_key: 'commander-a-key-1234',
        watchlist: [entry],
      })
      .mockRejectedValue(new Error('unavailable'));
    render(WatchlistTestHost);
    await screen.findByRole('table', { name: 'Watched systems' });
    await fireEvent.click(
      screen.getByRole('button', { name: 'Refresh watchlist' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your watchlist could not be loaded. Try again.',
    );
    expect(
      screen.getByRole('table', { name: 'Watched systems' }),
    ).toBeInTheDocument();
  });

  it('retries a failed mutation while retaining the watched system', async () => {
    getMock
      .mockResolvedValueOnce({
        sync_key: 'commander-a-key-1234',
        watchlist: [entry],
      })
      .mockResolvedValue({ sync_key: 'commander-a-key-1234', watchlist: [] });
    removeMock
      .mockRejectedValueOnce(new Error('private credential'))
      .mockResolvedValue({ ok: true });
    render(WatchlistTestHost);
    await fireEvent.click(
      await screen.findByRole('button', {
        name: 'Remove Far Reach from watchlist',
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your watchlist could not be updated. Try again.',
    );
    expect(
      screen.getByRole('table', { name: 'Watched systems' }),
    ).toBeInTheDocument();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Retry watchlist change' }),
    );
    expect(
      await screen.findByText('No systems watched yet'),
    ).toBeInTheDocument();
    expect(removeMock).toHaveBeenCalledTimes(2);
  });

  it('retries loading without repeating an earlier failed removal', async () => {
    getMock
      .mockResolvedValueOnce({
        sync_key: 'commander-a-key-1234',
        watchlist: [entry],
      })
      .mockRejectedValueOnce(new Error('load failed'))
      .mockResolvedValue({
        sync_key: 'commander-a-key-1234',
        watchlist: [entry],
      });
    removeMock.mockRejectedValue(new Error('remove failed'));
    render(WatchlistTestHost);
    await fireEvent.click(
      await screen.findByRole('button', {
        name: 'Remove Far Reach from watchlist',
      }),
    );
    await screen.findByRole('button', { name: 'Retry watchlist change' });
    await fireEvent.click(
      screen.getByRole('button', { name: 'Refresh watchlist' }),
    );
    await fireEvent.click(
      await screen.findByRole('button', {
        name: 'Retry watchlist',
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByText('Your watchlist could not be loaded. Try again.'),
      ).not.toBeInTheDocument(),
    );
    expect(removeMock).toHaveBeenCalledOnce();
  });

  it('does not expose an old mutation error after switching the sync key', async () => {
    let rejectRemove!: (error: Error) => void;
    removeMock.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectRemove = reject;
        }),
    );
    getMock
      .mockResolvedValueOnce({
        sync_key: 'commander-a-key-1234',
        watchlist: [entry],
      })
      .mockResolvedValue({ sync_key: 'commander-b-key-1234', watchlist: [] });
    render(WatchlistTestHost);
    await fireEvent.click(
      await screen.findByRole('button', {
        name: 'Remove Far Reach from watchlist',
      }),
    );
    await waitFor(() => expect(removeMock).toHaveBeenCalledOnce());
    services.syncKey.set({
      state: { syncKey: 'commander-b-key-1234' },
      version: 0,
    });
    await screen.findByText('No systems watched yet');
    rejectRemove(new Error('late private failure'));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      queryClient.getQueryData(
        queryKeys.watchlist(null, 'commander-b-key-1234'),
      ),
    ).toMatchObject({ watchlist: [] });
  });

  it('retains the original credential when an inactive cached query is refetched', async () => {
    getMock.mockImplementation(async (key) => ({
      sync_key: key,
      watchlist: [],
    }));
    render(WatchlistTestHost);
    await screen.findByText('No systems watched yet');
    services.syncKey.set({
      state: { syncKey: 'commander-b-key-1234' },
      version: 0,
    });
    await waitFor(() =>
      expect(getMock).toHaveBeenCalledWith(
        'commander-b-key-1234',
        expect.any(AbortSignal),
      ),
    );
    await queryClient.refetchQueries({
      queryKey: queryKeys.watchlist(null, 'commander-a-key-1234'),
      exact: true,
      type: 'inactive',
    });
    expect(getMock).toHaveBeenLastCalledWith(
      'commander-a-key-1234',
      expect.any(AbortSignal),
    );
    expect(
      queryClient.getQueryData(
        queryKeys.watchlist(null, 'commander-a-key-1234'),
      ),
    ).toMatchObject({ sync_key: 'commander-a-key-1234' });
  });

  it('waits for the session bootstrap before requesting an account-scoped list', async () => {
    session.set({ ...signedOut, loading: true });
    render(WatchlistTestHost);
    expect(getMock).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Refresh watchlist' }),
    ).toBeDisabled();
    session.set({
      ...signedOut,
      authenticated: true,
      user: { account_id: 'captain', commander_name: null, is_owner: false },
    });
    await screen.findByText('No systems watched yet');
    expect(
      queryClient.getQueryData(
        queryKeys.watchlist('captain', 'commander-a-key-1234'),
      ),
    ).toMatchObject({ watchlist: [] });
  });

  it('confirms clearing local pins without removing the server watchlist', async () => {
    services.pins.set([
      { id64, name: 'Far Reach', pinned_at: '2026-09-01T12:00:00Z' },
    ]);
    render(WatchlistTestHost);
    await screen.findByText('No systems watched yet');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Clear all pins' }),
    );
    expect(services.pins.read().value).toHaveLength(1);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Confirm clear pins' }),
    );
    expect(services.pins.read().value).toEqual([]);
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('reports pins that could not be restored without exposing stored content', async () => {
    localStorage.setItem(PERSISTENCE_KEYS.pins, 'corrupt private snapshot');
    services.pins = createPersistedStore({
      key: PERSISTENCE_KEYS.pins,
      initial: () => [],
      codec: pinnedCodec,
    });
    services.pins.hydrate();
    render(WatchlistTestHost);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your pins could not be saved or restored in this browser.',
    );
    expect(
      screen.queryByText(/corrupt private snapshot/),
    ).not.toBeInTheDocument();
  });
});
