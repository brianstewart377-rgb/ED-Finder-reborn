// The line itself: what it says, and the box behind it.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type { MyRoute, RouteStop } from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { followedFactions } from '$lib/features/factions/followed';
import { areNext, asNextStops } from '$lib/features/route/next-stop';
import { GLOSSARY } from '$lib/words/glossary';
import { claimLine, runBy, WHOSE_HELP } from './can-claim';
import CanClaim from './CanClaimTestHost.svelte';
import { CLAIM_PLACES, CLAIM_STATES } from './fixtures';
import { claimStops } from './go-and-claim';

vi.mock('$lib/features/factions/followed', async () => {
  const { writable } = await import('svelte/store');
  return {
    followedFactions: writable<readonly string[]>([]),
    followMarks: {
      ...writable({ unreachable: false }),
      show: () => {},
      look: async () => {},
      waits: () => false,
    },
  };
});
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getClaimPlaces: vi.fn(),
  getMyRoute: vi.fn(),
  sendMyRoute: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({}) };
});

const NOW = Date.parse('2026-12-23T00:00:00Z');
const [NEAR, RUINS, FAR, SOL] = CLAIM_STATES;
const show = (state: (typeof CLAIM_STATES)[number], more = {}) =>
  render(CanClaim, {
    line: claimLine(state, NOW),
    name: 'Wregoe ZN-X c28-29',
    now: NOW,
    ...more,
  });
const box = () => document.querySelector('[data-can-claim-more]');

const follow = (...names: string[]) =>
  (followedFactions as unknown as { set(to: string[]): void }).set(names);

const session = (user: object | null) =>
  (auth as unknown as { set(to: object): void }).set({ loading: false, user });

beforeEach(() => {
  queryClient.clear();
  session(null);
  follow();
  vi.mocked(api.getClaimPlaces).mockReset().mockResolvedValue(CLAIM_PLACES);
});
afterEach(cleanup);

describe('the line on a page', () => {
  it('opens where to buy the claim, with the system to copy, and shuts again', async () => {
    const { container } = show(NEAR);
    const line = screen.getByRole('button', { name: 'You can claim it now' });
    expect(line).toHaveAttribute('aria-expanded', 'false');
    expect(box()).toBeNull();
    await fireEvent.click(line);
    expect(line).toHaveAttribute('aria-expanded', 'true');
    expect(line.getAttribute('aria-controls')).toBe(box()!.id);
    expect(box()).toHaveTextContent('Buy the claim at');
    expect(box()).toHaveTextContent('Soundproof Hidden Basement Dungeon');
    expect(box()).toHaveTextContent('4.8 ly away');
    expect(box()).toHaveTextContent('Last seen selling claims on 3 September.');
    expect(
      screen.getByRole('button', { name: 'Copy Wregoe ZN-X c28-28' }),
    ).toBeInTheDocument();
    expect(
      (
        await axe.run(container, {
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
    // A press inside it, on Copy say, leaves it open.
    await fireEvent.pointerDown(box()!);
    expect(box()).not.toBeNull();
    await fireEvent.keyDown(line, { key: 'Escape' });
    expect(box()).toBeNull();
    expect(line).toHaveFocus();
    await fireEvent.click(line);
    await fireEvent.pointerDown(document.body);
    expect(box()).toBeNull();
    await fireEvent.click(line);
    await fireEvent.click(line);
    expect(box()).toBeNull();
  });

  it('does not press the card it is on', async () => {
    const pressed: string[] = [];
    document.body.addEventListener('click', () => pressed.push('card'));
    show(NEAR);
    await fireEvent.click(screen.getByRole('button'));
    expect(pressed).toEqual([]);
  });

  it('is only words when there is nothing behind it', () => {
    show(SOL);
    expect(screen.getByText('Somebody lives here')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says nothing while the answer is on its way', () => {
    render(CanClaim, { line: null, name: 'Wregoe ZN-X c28-29' });
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      document.querySelector('[data-can-claim="waiting"]'),
    ).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('whose colony it will be', () => {
  // Soundproof Hidden Basement Dungeon is in a system that another faction runs.
  const [HERE, ...OTHERS] = CLAIM_PLACES.places;
  const open = async (
    places = CLAIM_PLACES,
    state: (typeof CLAIM_STATES)[number] = NEAR,
  ) => {
    vi.mocked(api.getClaimPlaces).mockResolvedValue(places);
    const { container } = show(state);
    await fireEvent.click(screen.getByRole('button'));
    return container;
  };
  const whose = () => document.querySelector('[data-whose-colony]');

  it('says who runs the station, that the colony will be theirs, and how that is known', async () => {
    const seen = new Date(NOW - 86_400_000).toISOString();
    const container = await open({
      places: [{ ...HERE, run_by_seen_at: seen }, ...OTHERS],
      more: 0,
    });
    expect(await screen.findByText(/^Run by Interspecies/u)).toHaveTextContent(
      'Run by Interspecies Friendship Society. The colony will be theirs.',
    );
    expect(box()).not.toHaveTextContent('In a system run by');
    await fireEvent.click(
      screen.getByRole('button', { name: 'The colony will be theirs.' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(WHOSE_HELP);
    expect(vi.mocked(api.getClaimPlaces).mock.lastCall?.[0]).toBe(
      NEAR.system_id64,
    );
    expect(
      (
        await axe.run(container, {
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
  });

  it('gives the day when that was long ago, and is not sure of it then', async () => {
    await open();
    expect(await screen.findByText(/^Run by Interspecies/u)).toHaveTextContent(
      'Run by Interspecies Friendship Society, seen on 3 September. The colony will be theirs, if that is still so.',
    );
  });

  it('never says of a station who runs its system', async () => {
    await open({
      places: [{ ...HERE, run_by: null, run_by_seen_at: null }],
      more: 0,
    });
    expect(await screen.findByText(/^In a system run by/u)).toHaveTextContent(
      "In a system run by Alliance Rapid-reaction Corps. See the station's page in the game for who runs the station.",
    );
    expect(box()).not.toHaveTextContent('will be theirs');
    expect(document.querySelector('[data-claim-others]')).toBeNull();
  });

  it('names the other factions in reach, each by its nearest station', async () => {
    await open({ ...CLAIM_PLACES, more: 2 });
    const list = await screen.findByRole('list', {
      name: 'Whoever runs the station will run your colony. Others in reach:',
    });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((one) => one.textContent?.replace(/\s+/gu, ' ').trim()),
    ).toEqual([
      'Run by Alliance Rapid-reaction Corps, seen on 9 July Mackenzie Shirilla Driving School, in the same system',
      "Run by Aisling's Angels, seen on 10 May Matsubayashi Town, in the same system",
    ]);
    expect(screen.getByText('And 2 more.')).toBeInTheDocument();
    cleanup();
    queryClient.clear();
    // One in another system has that system's name to copy, and how far it is.
    const away = { ...OTHERS[0].seller, system_id64: '1', distance_ly: 12.1 };
    await open({
      places: [HERE, { ...OTHERS[0], seller: { ...away, system_name: 'Sol' } }],
      more: 0,
    });
    expect(await screen.findByRole('listitem')).toHaveTextContent(
      'Mackenzie Shirilla Driving School, Sol 12.1 ly',
    );
    expect(screen.getByRole('button', { name: 'Copy Sol' })).toBeEnabled();
  });

  it('names three of many, and the rest on asking', async () => {
    const many = Array.from({ length: 7 }, (_, at) => ({
      ...OTHERS[0],
      seller: { ...OTHERS[0].seller, station_name: `Station ${at}` },
    }));
    await open({ places: [HERE, ...many], more: 2 });
    expect(await screen.findAllByRole('listitem')).toHaveLength(3);
    expect(screen.queryByText('And 2 more.')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Show all 7' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(7);
    expect(screen.getByText('And 2 more.')).toBeInTheDocument();
  });

  it('says which is run by a faction the member follows, and names that one first', async () => {
    follow("Aisling's Angels", 'Interspecies Friendship Society');
    await open();
    expect(await screen.findByText(/^Run by yours/u)).toHaveTextContent(
      'Run by yours, Interspecies Friendship Society, seen on 3 September. The colony will be theirs, if that is still so.',
    );
    const list = () =>
      screen
        .getAllByRole('listitem')
        .map((one) => one.textContent?.replace(/\s+/gu, ' ').trim());
    expect(list()).toEqual([
      "Matsubayashi Town, in the same system, is run by yours Run by Aisling's Angels, seen on 10 May",
      'Run by Alliance Rapid-reaction Corps, seen on 9 July Mackenzie Shirilla Driving School, in the same system',
    ]);
    cleanup();
    queryClient.clear();
    follow('Alliance Rapid-reaction Corps');
    const [corps, angels] = OTHERS;
    const away = {
      ...corps.seller,
      system_id64: '1',
      system_name: 'Sol',
      distance_ly: 12.1,
    };
    await open({ places: [HERE, angels, { ...corps, seller: away }], more: 0 });
    await waitFor(() => expect(list()).toHaveLength(2));
    expect(list()[0]).toBe(
      'Mackenzie Shirilla Driving School, 12.1 ly, is run by yours Sol Run by Alliance Rapid-reaction Corps, seen on 9 July',
    );
    expect(whose()).toHaveTextContent('Run by Interspecies');
  });

  it('never calls a station theirs because its system is', () => {
    const place = {
      run_by: null,
      system_run_by: 'Alliance Rapid-reaction Corps',
    };
    const said = runBy(place, NOW, ['Alliance Rapid-reaction Corps']);
    expect([said.of, said.yours, said.words]).toEqual([
      'system',
      false,
      'In a system run by Alliance Rapid-reaction Corps',
    ]);
    // The faction of the system is theirs, and another one runs the station.
    const other = { ...place, run_by: "Aisling's Angels" };
    expect(runBy(other, NOW, ['Alliance Rapid-reaction Corps']).yours).toBe(
      false,
    );
  });

  it('says so where it cannot be read or nobody knows, and asks only of a place in reach', async () => {
    vi.mocked(api.getClaimPlaces).mockReturnValue(new Promise(() => undefined));
    show(NEAR);
    await fireEvent.click(screen.getByRole('button'));
    expect(whose()).toHaveTextContent('Looking up who runs it…');
    cleanup();
    queryClient.clear();
    vi.mocked(api.getClaimPlaces).mockRejectedValue(new Error('offline'));
    show(NEAR);
    await fireEvent.click(screen.getByRole('button'));
    await waitFor(() =>
      expect(whose()).toHaveTextContent(
        "Who runs it could not be read just now. See the station's page in the game.",
      ),
    );
    cleanup();
    await open({ places: [], more: 0 }, RUINS);
    await waitFor(() =>
      expect(whose()).toHaveTextContent('Not known who runs it.'),
    );
    cleanup();
    vi.mocked(api.getClaimPlaces).mockClear();
    await open(CLAIM_PLACES, FAR);
    expect(box()).toHaveTextContent('The nearest place that sells claims');
    // What a row of claims is, with the glossary's words on it.
    expect(box()).toHaveTextContent(
      'It takes at least 7 colonies on the way first. It takes more if there is no free system in the right place.',
    );
    await fireEvent.click(
      screen.getByRole('button', {
        name: 'at least 7 colonies on the way first',
      }),
    );
    expect(box()).toHaveTextContent(GLOSSARY['claims-in-a-row'].says);
    expect(whose()).toBeNull();
    expect(api.getClaimPlaces).not.toHaveBeenCalled();
  });
});

describe('going to claim it', () => {
  const NAME = 'Wregoe ZN-X c28-29';
  const { buy, beacon } = claimStops(
    claimLine(NEAR, NOW).seller!,
    NEAR.system_id64,
    NAME,
  );
  const stop = (id: string, words = 'A look'): RouteStop => ({
    system_id64: id,
    system: `System ${id}`,
    words,
  });
  const put = (one: RouteStop) => ({ ...one, put_in: true });
  const trip = (stops: RouteStop[], more: Partial<MyRoute> = {}): MyRoute => ({
    route_id: '1',
    sent_at: '2026-12-22T10:00:00Z',
    kind: 'trip',
    commander: 'F1',
    done: 0,
    stops,
    ...more,
  });
  const ONE = { journal_fid: 'F1', commander_name: 'Test Commander One' };
  const TWO = { journal_fid: 'F2', commander_name: 'Test Commander Two' };
  const there = (
    routes: MyRoute[] = [],
    commanders = [ONE],
    canWait: string[] = [],
  ) => ({
    ready: true,
    routes,
    commanders,
    soldOut: [],
    canWait,
  });
  const open = async (
    now: object | undefined,
    state: (typeof CLAIM_STATES)[number] = NEAR,
  ) => {
    session({ account_id: '1' });
    vi.mocked(api.getMyRoute)
      .mockReset()
      .mockResolvedValue(now as never);
    vi.mocked(api.sendMyRoute)
      .mockReset()
      .mockImplementation(
        async (_account, { stops, done, kind }) =>
          there([trip(stops, { done, kind })]) as never,
      );
    show(state);
    await fireEvent.click(screen.getByRole('button'));
  };
  // The one for the station the box names; each of the others has its own.
  const key = () =>
    screen.findByRole('button', {
      name: new RegExp(`^Go and claim it( for [^:]+)?: ${NAME}$`, 'u'),
    });

  it('puts the station and then the system next in EDMC, and says so', async () => {
    const pressed: string[] = [];
    const card = () => pressed.push('card');
    document.body.addEventListener('click', card);
    await open(there());
    pressed.length = 0;
    expect(await key()).toHaveAccessibleName(`Go and claim it: ${NAME}`);
    expect(box()).toHaveTextContent(
      'Two stops in EDMC: the station, then this system.',
    );
    await fireEvent.click(await key());
    document.body.removeEventListener('click', card);
    expect(pressed).toEqual([]);
    expect(vi.mocked(api.sendMyRoute).mock.lastCall).toEqual([
      '1',
      {
        kind: 'trip',
        done: 0,
        commander: 'F1',
        stops: [put(buy), put(beacon)],
      },
    ]);
    expect(buy.words).toBe(
      'Buy the claim at Soundproof Hidden Basement Dungeon. The 24 hours start then.',
    );
    expect(beacon.words).toBe(
      'Place the beacon within 24 hours of buying the claim.',
    );
    expect(await screen.findByText('Next in EDMC')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Go and/u })).toBeNull();
  });

  it('goes by whichever of the stations they press, their own faction’s first', async () => {
    follow("Aisling's Angels");
    const [here, corps, angels] = CLAIM_PLACES.places;
    const sol = {
      ...angels.seller,
      system_id64: '10477373803',
      system_name: 'Sol',
      distance_ly: 12.1,
    };
    vi.mocked(api.getClaimPlaces).mockResolvedValue({
      places: [here, corps, { ...angels, seller: sol }],
      more: 0,
    });
    await open(there([trip([stop('1')])]));
    const theirs = await screen.findByRole('button', {
      name: 'Go and claim it there: Matsubayashi Town',
    });
    expect(theirs.closest('[role=listitem]')).toHaveTextContent(
      'Two stops in EDMC: Matsubayashi Town, then this system. Your trip goes on after them.',
    );
    await fireEvent.click(theirs);
    const words = () =>
      vi
        .mocked(api.sendMyRoute)
        .mock.lastCall![1].stops.map((one) => [one.system, one.words]);
    const then = [
      [NAME, beacon.words],
      ['System 1', 'A look'],
    ];
    expect(words()).toEqual([
      ['Sol', 'Buy the claim at Matsubayashi Town. The 24 hours start then.'],
      ...then,
    ]);
    await screen.findByText('Next in EDMC');
    // Of their trip it is said, and not of the station that gives way.
    expect(box()).toHaveTextContent(
      'the station, then this system. Your trip goes on after them.',
    );
    // Another one instead: the claim is bought once.
    await fireEvent.click(
      screen.getByRole('button', {
        name: 'Buy it there: Mackenzie Shirilla Driving School',
      }),
    );
    expect(words()).toEqual([
      [
        corps.seller.system_name,
        'Buy the claim at Mackenzie Shirilla Driving School. The 24 hours start then.',
      ],
      ...then,
    ]);
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: /Mackenzie Shirilla/u }),
      ).toBeNull(),
    );
    await fireEvent.click(await key());
    expect(words()).toEqual([[buy.system, buy.words], ...then]);
  });

  it('offers no way to the other stations once the claim is bought, nor where the game may refuse', async () => {
    const elsewhere = () =>
      screen.queryAllByRole('button', { name: /^Buy it there|^Go and/u });
    follow("Aisling's Angels");
    // Nothing but the two of them is in EDMC: no trip that goes on after that.
    await open(there([trip([put(buy), put(beacon)])]));
    await screen.findByText('Next in EDMC');
    expect(elsewhere()).toHaveLength(2);
    expect(box()).not.toHaveTextContent('Your trip');
    cleanup();
    queryClient.clear();
    await open(there([trip([put(buy), put(beacon)], { done: 1 })]));
    await screen.findByRole('list');
    // Said once, and not beside their own faction's station.
    await screen.findByText('Next in EDMC');
    expect(elsewhere()).toEqual([]);
    cleanup();
    queryClient.clear();
    await open(there(), RUINS);
    await screen.findByRole('list');
    // Long enough for what may be sent to be known, and nothing comes of it.
    await new Promise((done) => setTimeout(done, 30));
    expect(elsewhere()).toEqual([]);
  });

  it('says what becomes of what they sent before, and for whom it is', async () => {
    await open(there([trip([stop('1'), stop('2')], { done: 1 })], [ONE, TWO]));
    expect(await key()).toHaveAccessibleName(
      `Go and claim it for Test Commander One: ${NAME}`,
    );
    expect(box()).toHaveTextContent('Your trip goes on after them.');
    cleanup();
    queryClient.clear();
    await open(there([trip([stop('1')], { kind: 'buying' })]));
    await key();
    expect(box()).toHaveTextContent(
      'They take the place of the stops you sent before.',
    );
    cleanup();
    queryClient.clear();
    await open(there([trip([stop('1')], { kind: 'buying' })], [ONE], ['1']));
    await key();
    expect(box()).toHaveTextContent(
      'Your shopping waits, and is back after them.',
    );
    cleanup();
    queryClient.clear();
    await open(there([trip([stop('1')], { done: 1 })]));
    await key();
    expect(box()).not.toHaveTextContent('before.');
    expect(box()).not.toHaveTextContent('Your trip');
  });

  it('goes before what is left of a trip, and never has a system twice', () => {
    const flown = trip([stop('1'), stop('2'), stop('3')], { done: 1 });
    expect(asNextStops(flown, [buy, beacon])).toEqual({
      stops: [stop('1'), put(buy), put(beacon), stop('2'), stop('3')],
      done: 1,
      replaces: false,
    });
    const planned = trip([stop('1'), stop(beacon.system_id64), stop('3')]);
    expect(asNextStops(planned, [buy, beacon]).stops).toEqual([
      put(buy),
      put(beacon),
      stop('1'),
      stop('3'),
    ]);
  });

  it('is on its way until the system is behind them', () => {
    const at = (done: number) =>
      areNext(trip([buy, beacon, stop('1')], { done }), [buy, beacon]);
    expect([0, 1, 2].map(at)).toEqual([true, true, false]);
    // Another system, with its claim from the same station.
    expect(areNext(trip([buy, stop('1')]), [buy, beacon])).toBe(false);
    expect(areNext(null, [buy, beacon])).toBe(false);
  });

  it('is there only where it can be claimed now and stops can be sent', async () => {
    for (const [now, state] of [
      [there(), FAR],
      [there(), RUINS],
      [undefined, NEAR],
    ] as const) {
      await open(now, state);
      if (!now) await waitFor(() => expect(api.getMyRoute).toHaveBeenCalled());
      await tick();
      expect(box()).not.toBeNull();
      expect(document.querySelector('[data-stops-in-edmc]')).toBeNull();
      cleanup();
      queryClient.clear();
    }
  });
});
