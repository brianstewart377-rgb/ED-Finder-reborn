// Find's "Bookmarks and notes" for a signed-in member: one list on the account, and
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
import type { ExobiologyCommanderSeen, SystemNote } from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import type { AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import SystemActionsTestHost from '$lib/features/explore/SystemActionsTestHost.svelte';
import SavedSystemsTestHost from './SavedSystemsTestHost.svelte';
import { CLAIM_STATES, claimAnswer } from '$lib/features/claims/fixtures';
import { broughtOver } from '$lib/persistence/brought-over';
import { savedFree } from '$lib/persistence/saved-free';
import { pageStays } from '$lib/features/last-seen/whose-place';
import { compare, pins } from '$lib/persistence/stores';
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
  getSystemNotes: vi.fn(),
  setSystemBookmark: vi.fn(),
  addSystemBookmarks: vi.fn(),
  getCanClaim: vi.fn(),
  getHaulColonies: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getHaulCarriers: vi.fn(),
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
  pageStays.set(null);
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({ commanders: [] });
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [],
  });
  vi.mocked(api.getCanClaim).mockImplementation(claimAnswer);
  vi.mocked(api.getHaulColonies).mockResolvedValue({
    claims_known: true,
    colonies: [],
    planned: [],
    my_commanders: [],
  });
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: 'me', commander_name: null, is_owner: false },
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
  kept = [
    row(LP, { note: 'Two moons\nnear the ring' }),
    row(SOL),
    row(HD, { note: 'x'.repeat(300) }),
  ];
  render(SavedSystemsTestHost);
  await ready();
  await press(`Add to trip: ${LP.name}`);
  await waitFor(() =>
    expect(list()).toHaveTextContent(
      /Added to Trip of \d+ \p{L}+\. Open the trip Undo/u,
    ),
  );
  // With what they wrote about it, on one line.
  expect(theTrips.kept[0].stops).toEqual([
    {
      system_id64: LP.id64,
      system: LP.name,
      words: 'Two moons · near the ring',
    },
  ]);
  cleanup();
  render(SystemActionsTestHost, {
    system: { id64: HD.id64, name: HD.name, elw_count: 0 },
  });
  await fireEvent.click(
    await screen.findByRole('button', { name: 'Add to trip' }),
  );
  await waitFor(() => expect(theTrips.systems).toEqual([LP.name, HD.name]));
  // Cut to what a stop can hold.
  expect(theTrips.kept[0].stops[1].words).toBe(`${'x'.repeat(199)}…`);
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
    const { container } = render(SavedSystemsTestHost);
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
  });

  describe('from where each is measured', () => {
    const ago = (days: number) =>
      new Date(Date.now() - days * 24 * 3_600_000).toISOString();
    const one = {
      commander: 'Test Commander One',
      journal_fid: 'F1',
      system: { id64: LP.id64, name: LP.name },
      place: LP.place,
      seen_at: ago(2),
      plays: { now: false, since: ago(1), pc: null },
    };
    const two = {
      commander: 'Test Commander Two',
      journal_fid: 'F2',
      plays: { now: true, since: ago(0.1), pc: 'laptop' },
    };
    const facts = (of: typeof LP) =>
      document.querySelector(`[data-saved-system="${of.id64}"] .facts`)
        ?.textContent;
    const said = () => screen.queryByTestId('measured-from');
    const nearest = () => screen.getByRole('option', { name: /^Nearest to/u });
    async function show(...commanders: ExobiologyCommanderSeen[]) {
      kept = [row(LP), row(SOL)];
      vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
        ...commanders[0],
        commanders,
      });
      render(SavedSystemsTestHost);
      await ready();
      await waitFor(() => expect(facts(SOL)).toMatch(/from|where|here/u));
    }

    it('is the other commander by name, where the one who plays has no known system', async () => {
      await show(one, two);
      expect(facts(SOL)).toMatch(/ ly from Test Commander One · /u);
      expect(facts(LP)).toMatch(/^where Test Commander One is · /u);
      expect(nearest()).toHaveTextContent('Nearest to Test Commander One');
      expect(said()).toHaveTextContent(
        `Test Commander Two is playing on the laptop, and ED-Finder does not know in which system. Distances are from Test Commander One instead, last seen in ${LP.name} 2 days ago.`,
      );
      await fireEvent.click(screen.getByRole('button', { name: 'What to do' }));
      expect(screen.getByRole('tooltip')).toHaveTextContent(
        'No system has come from EDMC on the laptop since you began to play.',
      );
    });

    it('is Sol only where no place is known of any of them, and says so', async () => {
      await show({ ...one, system: null, place: null }, two);
      expect(facts(LP)).toMatch(/ ly from Sol · /u);
      expect(nearest()).toHaveTextContent('Nearest to Sol');
      expect(said()).toHaveTextContent('Distances are from Sol.');
    });

    it('is the one the page goes by where theirs is known, with nothing more to say', async () => {
      await show(
        { ...two, system: SOL, place: SOL.place, seen_at: ago(0) },
        one,
      );
      expect(facts(LP)).toMatch(/ ly from Test Commander Two · /u);
      expect(said()).toBeNull();
    });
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
    const first = render(SavedSystemsTestHost);
    await ready();
    expect(await claimOn(LP)).toHaveTextContent(
      'Too far to claim: 7+ colonies first',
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
    const second = render(SavedSystemsTestHost);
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
    render(SavedSystemsTestHost);
    await ready();
    expect(await claimOn(LP)).toHaveTextContent('Your colony');
  });

  it('asks about 200 systems at once at the most', async () => {
    kept = Array.from({ length: 201 }, (_, at) =>
      row({ ...LP, id64: parseId64(String(1000 + at)) }),
    );
    render(SavedSystemsTestHost);
    await ready();
    await waitFor(() => expect(api.getCanClaim).toHaveBeenCalledTimes(2));
    expect(
      vi.mocked(api.getCanClaim).mock.calls.map(([systems]) => systems.length),
    ).toEqual([200, 1]);
  });

  it('keeps a system whose bookmark is taken off while it has a note', async () => {
    kept = [row(LP, { note: 'Keep me' }), row(SOL)];
    render(SavedSystemsTestHost);
    await ready();
    await press(`Bookmarked ${SOL.name}`);
    await waitFor(() => expect(names()).toEqual([LP.name]));
    await press(`Bookmarked ${LP.name}`);
    await screen.findByRole('button', { name: `Bookmark ${LP.name}` });
    expect(names()).toEqual([LP.name]);
  });

  it('puts a system beside others in Compare', async () => {
    kept = [row(LP)];
    render(SavedSystemsTestHost);
    await ready();
    await fireEvent.click(
      screen.getByRole('button', { name: `Compare ${LP.name}` }),
    );
    expect(get(compare).value[0]).toMatchObject({
      id64: LP.id64,
      coords: LP.place,
    });
    expect(
      await screen.findByRole('button', { name: `Comparing ${LP.name}` }),
    ).toHaveTextContent('Comparing');
  });
});

describe('what this browser had pinned', () => {
  const offer = (container: HTMLElement) =>
    container.querySelector('[data-bring-over]');

  beforeEach(() => pins.set([pin(LP), pin(SOL), pin(HD)]));

  it('is offered once by name, and brought over in one press', async () => {
    const { container } = render(SavedSystemsTestHost);
    await waitFor(() =>
      expect(offer(container)).toHaveTextContent(
        `You pinned 3 systems in this browser: ${LP.name}, ${SOL.name} and ${HD.name}.`,
      ),
    );
    const before = localStorage.getItem('ed_pinned');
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
    expect(offer(container)).toBeNull();
    // Only read: they are as they were.
    expect(localStorage.getItem('ed_pinned')).toBe(before);
    // Taken off the list later, it is not offered again.
    await press(`Bookmarked ${LP.name}`);
    await waitFor(() => expect(names()).toHaveLength(2));
    expect(offer(container)).toBeNull();
  });

  it('is left alone on "No thanks"', async () => {
    const { container } = render(SavedSystemsTestHost);
    await fireEvent.click(
      await screen.findByRole('button', { name: 'No thanks' }),
    );
    expect(offer(container)).toBeNull();
    expect(api.addSystemBookmarks).not.toHaveBeenCalled();
    expect(get(pins).value).toHaveLength(3);
  });

  it('offers only what is not there yet, and says what did not fit', async () => {
    kept = [row(LP)];
    vi.mocked(api.addSystemBookmarks).mockResolvedValue({
      leftOut: [HD.id64],
    });
    const { container } = render(SavedSystemsTestHost);
    await waitFor(() =>
      expect(offer(container)).toHaveTextContent(
        `2 systems in this browser: ${SOL.name} and ${HD.name}.`,
      ),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Bring them over' }),
    );
    await waitFor(() =>
      expect(list()).toHaveTextContent('1 brought over. 1 did not fit'),
    );
    // That one is still offered.
    expect(offer(container)).toHaveTextContent(
      `You pinned 1 system in this browser: ${HD.name}.`,
    );
  });

  it('names the first few of many', async () => {
    pins.set(
      Array.from({ length: 7 }, (_, at) => ({
        ...pin(LP),
        id64: parseId64(String(1000 + at)),
        name: `P${at}`,
      })),
    );
    const { container } = render(SavedSystemsTestHost);
    await waitFor(() =>
      expect(offer(container)).toHaveTextContent(
        '7 systems in this browser: P0, P1, P2, P3 and 3 more.',
      ),
    );
  });

  it('is still offered when bringing it over did not work', async () => {
    vi.mocked(api.addSystemBookmarks).mockRejectedValue(new Error('offline'));
    const { container } = render(SavedSystemsTestHost);
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Bring them over' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('not kept');
    expect(offer(container)).toHaveTextContent('3 systems');
  });

  it('is what a visitor is told to sign in for', async () => {
    session.set({ loading: false, authenticated: false, user: null });
    savedFree.set({ [LP.id64]: '2026-12-20' });
    render(SavedSystemsTestHost);
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeVisible();
    expect(
      screen.getByText(
        /on your account\. What you pinned in this browser is offered to it then/u,
      ),
    ).toBeVisible();
    expect(screen.queryByRole('button')).toBeNull();
    expect(api.getSystemNotes).not.toHaveBeenCalled();
    // What is known of the member's own list waits for them.
    expect(get(savedFree).value).toEqual({ [LP.id64]: '2026-12-20' });
    cleanup();
    pins.set([]);
    render(SavedSystemsTestHost);
    expect(screen.queryByText(/pinned/u)).toBeNull();
  });

  it('waits until the site has a place for bookmarks', async () => {
    kept = null;
    const { container } = render(SavedSystemsTestHost);
    expect(
      await screen.findByText(/not ready on this site yet/u),
    ).toBeVisible();
    expect(offer(container)).toBeNull();
  });
});

describe('beside a result in Find', () => {
  const system = { id64: LP.id64, name: LP.name };
  const keys = () =>
    screen.getAllByRole('button').map((one) => one.textContent?.trim());

  it('has one way to save it for a member: the bookmark', async () => {
    kept = [row(LP)];
    render(SystemActionsTestHost, { system });
    expect(
      await screen.findByRole('button', { name: `Bookmarked ${LP.name}` }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(keys()).toEqual(['Bookmarked', 'Compare', 'Add to trip']);
  });

  it('has none for a visitor', () => {
    session.set({ loading: false, authenticated: false, user: null });
    render(SystemActionsTestHost, { system });
    expect(keys()).toEqual(['Compare']);
  });
});
