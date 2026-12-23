// Find's "Saved systems" for a signed-in member: one list on the account, and
// what the browser had saved by itself still there.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { get, writable } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import lpSystem from '../../../../cypress/fixtures/journeys/lp-634-1/system.json';
import recordedHd from '../../../../cypress/fixtures/journeys/hd-52057-system.json';
import recordedSol from '../../../../cypress/fixtures/journeys/sol-system.json';
import * as api from '$lib/api/client';
import type { SystemNote } from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import type { AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import SystemActionsTestHost from '$lib/features/explore/SystemActionsTestHost.svelte';
import WatchlistTestHost from '$lib/features/explore/WatchlistTestHost.svelte';
import { CLAIM_STATES, claimAnswer } from '$lib/features/claims/fixtures';
import { broughtOver } from '$lib/persistence/brought-over';
import { savedFree } from '$lib/persistence/saved-free';
import { compare, pins, syncKey } from '$lib/persistence/stores';
import { theTrips } from '$lib/features/trips-ahead/__fixtures__/the-trips';

const session = vi.hoisted(() => ({
  set: (() => {}) as (state: Partial<AuthState>) => void,
}));
vi.mock('$app/state', () => ({
  page: { url: new URL('http://localhost/find'), state: {} },
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/auth/auth', () => {
  const auth = writable<Partial<AuthState>>({});
  session.set = auth.set;
  return { auth };
});
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getWatchlist: vi.fn(),
  getSystemNotes: vi.fn(),
  setSystemBookmark: vi.fn(),
  addSystemBookmarks: vi.fn(),
  getCanClaim: vi.fn(),
  getHaulColonies: vi.fn(),
  ...(await import('$lib/features/trips-ahead/__fixtures__/the-trips'))
    .tripsApi,
}));

const real = (one: {
  id64: string;
  name: string;
  x_ly: number;
  y_ly: number;
  z_ly: number;
}) => ({
  id64: parseId64(one.id64),
  name: one.name,
  place: { x: one.x_ly, y: one.y_ly, z: one.z_ly },
});
const [LP, HD, SOL] = [lpSystem, recordedHd, recordedSol].map((one) =>
  real(one as Parameters<typeof real>[0]),
);
const row = (
  { id64, name, place }: typeof LP,
  more: Partial<SystemNote> = {},
): SystemNote => ({
  system_id64: id64,
  system_name: name,
  place,
  bookmarked: true,
  note: '',
  changed_at: '2026-12-03T10:00:00Z',
  ...more,
});
const KEY = 'test-watchlist-sync-key';
const pin = ({ id64, name }: typeof LP) => ({
  id64,
  name,
  pinned_at: '2026-11-01T00:00:00Z',
});
let kept: SystemNote[] | null;

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
  localStorage.clear();
  kept = [];
  pins.set([]);
  compare.set([]);
  broughtOver.set([]);
  savedFree.set({});
  vi.mocked(api.getCanClaim).mockImplementation(claimAnswer);
  vi.mocked(api.getHaulColonies).mockResolvedValue({
    claims_known: true,
    colonies: [],
    planned: [],
    my_commanders: [],
  });
  syncKey.set({ state: { syncKey: KEY }, version: 0 });
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: 'me', commander_name: null, is_owner: false },
  });
  vi.mocked(api.getWatchlist).mockResolvedValue({
    sync_key: KEY,
    watchlist: [],
  });
  vi.mocked(api.getSystemNotes).mockImplementation(
    async () => kept && [...kept],
  );
  vi.mocked(api.addSystemBookmarks).mockImplementation(async (systems) => {
    const every = [LP, HD, SOL];
    kept = systems.map((id64) => row(every.find((one) => one.id64 === id64)!));
    return { leftOut: [] };
  });
  vi.mocked(api.setSystemBookmark).mockImplementation(
    async (id64, bookmarked) => {
      const now = {
        ...kept!.find((one) => one.system_id64 === id64)!,
        bookmarked,
      };
      return bookmarked || now.note ? now : null;
    },
  );
});
afterEach(cleanup);

const list = () => screen.getByRole('region', { name: 'Bookmarks and notes' });
const names = () =>
  within(list())
    .queryAllByRole('heading', { level: 3 })
    .map((one) => one.textContent);
/** Presses one of the list's buttons, once the change before it is done. */
async function press(name: string): Promise<void> {
  const button = within(list()).getByRole('button', { name });
  await waitFor(() => expect(button).toBeEnabled());
  await fireEvent.click(button);
}
const ready = () => waitFor(() => expect(names().length).toBeGreaterThan(0));

it('goes from the list, and from a result of Find, into a planned trip', async () => {
  theTrips.clear();
  kept = [row(LP), row(SOL)];
  render(WatchlistTestHost);
  await ready();
  await press(`Add to trip: ${LP.name}`);
  await waitFor(() =>
    expect(list()).toHaveTextContent('Added to My trip. Open the trip Undo'),
  );
  expect(theTrips.kept[0].stops).toEqual([
    { system_id64: LP.id64, system: LP.name },
  ]);
  cleanup();
  render(SystemActionsTestHost, {
    system: { id64: HD.id64, name: HD.name, elw_count: 0 },
  });
  await fireEvent.click(
    await screen.findByRole('button', { name: 'Add to trip' }),
  );
  await waitFor(() => expect(theTrips.systems).toEqual([LP.name, HD.name]));
});

describe('the member’s own list', () => {
  it('has their bookmarks and notes, searched by every word of name or note', async () => {
    kept = [
      row(LP, {
        note: 'Two moons <b>near</b> the ring',
        changed_at: '2026-12-04T10:00:00Z',
      }),
      row(HD, { bookmarked: false, note: 'Ask about the ring' }),
      row(SOL, { changed_at: '2026-12-05T10:00:00Z' }),
    ];
    const { container } = render(WatchlistTestHost);
    await ready();
    expect(names()).toEqual([SOL.name, LP.name, HD.name]);
    expect(
      (
        await axe.run(container, {
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
    const box = screen.getByRole('searchbox', {
      name: 'Search names and notes',
    });
    await fireEvent.input(box, { target: { value: 'RING moons' } });
    expect(names()).toEqual([LP.name]);
    expect(list()).toHaveTextContent('Two moons <b>near</b> the ring');
    await fireEvent.input(box, { target: { value: 'nothing like it' } });
    expect(names()).toEqual([]);
    await fireEvent.input(box, { target: { value: '' } });
    await fireEvent.change(screen.getByRole('combobox', { name: 'Order' }), {
      target: { value: 'distance' },
    });
    expect(names()[0]).toBe(SOL.name);
    // Nothing is saved in this browser, so nothing is said of it.
    expect(container.querySelector('[data-in-browser]')).toBeNull();
  });

  /** The line on one system's card, once it is there. */
  const claimOn = async (one: typeof LP): Promise<HTMLElement> => {
    const card = document.querySelector<HTMLElement>(
      `[data-saved-system="${one.id64}"]`,
    )!;
    await waitFor(() =>
      expect(
        card.querySelector('[data-can-claim]:not([data-can-claim=waiting])'),
      ).not.toBeNull(),
    );
    return card.querySelector<HTMLElement>('[data-can-claim]')!;
  };

  it('says how each can be claimed, asked for once, and what was claimed since it was saved', async () => {
    kept = [row(LP), row(SOL)];
    const first = render(WatchlistTestHost);
    await ready();
    expect(await claimOn(LP)).toHaveTextContent(
      'Not yet: at least 8 claims in a row',
    );
    // Nothing says that Sol was ever free, so nothing says "since".
    expect(await claimOn(SOL)).toHaveTextContent('Somebody lives here');
    expect(api.getCanClaim).toHaveBeenCalledOnce();
    const today = new Date().toISOString().slice(0, 10);
    await waitFor(() =>
      expect(get(savedFree).value).toEqual({ [LP.id64]: today }),
    );
    first.unmount();

    // Later, somebody has claimed it.
    savedFree.set({ [LP.id64]: '2025-12-20' });
    queryClient.clear();
    vi.mocked(api.getCanClaim).mockResolvedValue(
      CLAIM_STATES.map((state) =>
        state.system_id64 === LP.id64
          ? { ...state, status: 'being_claimed', building: true }
          : state,
      ),
    );
    const second = render(WatchlistTestHost);
    await ready();
    expect(await claimOn(LP)).toHaveTextContent(
      'Claimed since you saved it (free on 20 December 2025)',
    );
    second.unmount();

    // The member's own colony is theirs, and is no news.
    queryClient.clear();
    vi.mocked(api.getHaulColonies).mockResolvedValue({
      claims_known: true,
      colonies: [
        {
          system_id64: LP.id64,
          system_name: LP.name,
          building: 1,
          complete: 0,
          left_t: 5,
        },
      ],
      planned: [],
      my_commanders: [],
    });
    render(WatchlistTestHost);
    await ready();
    expect(await claimOn(LP)).toHaveTextContent('Your colony');
  });

  it('asks about 200 systems at once at the most', async () => {
    kept = Array.from({ length: 201 }, (_, at) =>
      row({ ...LP, id64: parseId64(String(1000 + at)) }),
    );
    render(WatchlistTestHost);
    await ready();
    await waitFor(() => expect(api.getCanClaim).toHaveBeenCalledTimes(2));
    expect(
      vi.mocked(api.getCanClaim).mock.calls.map(([systems]) => systems.length),
    ).toEqual([200, 1]);
  });

  it('keeps a system whose bookmark is taken off while it has a note', async () => {
    kept = [row(LP, { note: 'Keep me' }), row(SOL)];
    render(WatchlistTestHost);
    await ready();
    await press(`Bookmarked ${SOL.name}`);
    await waitFor(() => expect(names()).toEqual([LP.name]));
    await press(`Bookmarked ${LP.name}`);
    await screen.findByRole('button', { name: `Bookmark ${LP.name}` });
    expect(names()).toEqual([LP.name]);
  });

  it('puts a system beside others in Compare', async () => {
    kept = [row(LP)];
    render(WatchlistTestHost);
    await ready();
    await fireEvent.click(
      screen.getByRole('button', { name: `Compare ${LP.name}` }),
    );
    expect(get(compare).value[0]).toMatchObject({
      id64: LP.id64,
      coords: LP.place,
    });
  });
});

describe('what this browser had saved by itself', () => {
  beforeEach(() => {
    pins.set([pin(LP), pin(SOL)]);
    vi.mocked(api.getWatchlist).mockResolvedValue({
      sync_key: KEY,
      watchlist: [{ system_id64: HD.id64, name: HD.name }],
    });
  });

  it('is offered once, brought over in one press, and stays in the browser', async () => {
    const { container } = render(WatchlistTestHost);
    await screen.findByText('3 systems are saved in this browser only.');
    const before = get(pins).value;
    await fireEvent.click(
      screen.getByRole('button', { name: 'Bring them over' }),
    );
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(api.addSystemBookmarks).toHaveBeenCalledExactlyOnceWith([
      LP.id64,
      SOL.id64,
      HD.id64,
    ]);
    await waitFor(() => expect(list()).toHaveTextContent('3 brought over.'));
    expect(container.querySelector('[data-bring-over]')).toBeNull();
    expect(get(pins).value).toEqual(before);
    expect(
      screen.getByText('Saved in this browser: 2 pinned, 1 watched'),
    ).toBeInTheDocument();
    // Taken off the list later, it is not offered again.
    await press(`Bookmarked ${LP.name}`);
    await waitFor(() => expect(names()).toHaveLength(2));
    expect(container.querySelector('[data-bring-over]')).toBeNull();
  });

  it('is left alone on "No thanks", and each can still be bookmarked', async () => {
    const { container } = render(WatchlistTestHost);
    await fireEvent.click(
      await screen.findByRole('button', { name: 'No thanks' }),
    );
    expect(container.querySelector('[data-bring-over]')).toBeNull();
    expect(api.addSystemBookmarks).not.toHaveBeenCalled();
    expect(get(pins).value).toHaveLength(2);
    expect(
      within(container.querySelector('[data-in-browser]')!).getByRole(
        'button',
        { name: `Bookmark ${HD.name}`, hidden: true },
      ),
    ).toBeEnabled();
  });

  it('offers only what is not there yet, and says what did not fit', async () => {
    kept = [row(LP)];
    vi.mocked(api.addSystemBookmarks).mockResolvedValue({
      leftOut: [HD.id64],
    });
    render(WatchlistTestHost);
    await screen.findByText('2 systems are saved in this browser only.');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Bring them over' }),
    );
    await waitFor(() =>
      expect(list()).toHaveTextContent('1 brought over. 1 did not fit'),
    );
    // That one is still offered.
    expect(
      screen.getByText('1 system is saved in this browser only.'),
    ).toBeVisible();
  });

  it('is still offered when bringing it over did not work', async () => {
    vi.mocked(api.addSystemBookmarks).mockRejectedValue(new Error('offline'));
    render(WatchlistTestHost);
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Bring them over' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('not kept');
    expect(
      screen.getByText('3 systems are saved in this browser only.'),
    ).toBeVisible();
  });

  it('is as it was for a visitor, with one line about signing in', async () => {
    session.set({ loading: false, authenticated: false, user: null });
    render(WatchlistTestHost);
    expect(screen.getByRole('heading', { name: 'Pinned (2)' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Bookmark/u })).toBeNull();
    expect(api.getSystemNotes).not.toHaveBeenCalled();
  });

  it('is as it was for a member until the site has a place for bookmarks', async () => {
    kept = null;
    render(WatchlistTestHost);
    expect(
      await screen.findByText(/not ready on this site yet/u),
    ).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Pinned (2)' })).toBeVisible();
    expect(
      screen.getByRole('button', { name: `Pin ${HD.name}` }),
    ).toBeInTheDocument();
  });
});

describe('beside a result in Find', () => {
  const system = { id64: LP.id64, name: LP.name };

  it('has one way to save it for a member: the bookmark', async () => {
    kept = [row(LP)];
    render(SystemActionsTestHost, { system });
    expect(
      await screen.findByRole('button', { name: `Bookmarked ${LP.name}` }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getAllByRole('button').map((one) => one.textContent?.trim()),
    ).toEqual(['Bookmarked', 'Compare', 'Add to trip']);
  });

  it('has Pin and Watch until the site has a place for bookmarks', async () => {
    kept = null;
    render(SystemActionsTestHost, { system });
    expect(
      await screen.findByRole('button', { name: `Pin ${LP.name}` }),
    ).toBeEnabled();
    expect(
      screen.getByRole('button', { name: `Watch ${LP.name}` }),
    ).toBeInTheDocument();
  });
});
