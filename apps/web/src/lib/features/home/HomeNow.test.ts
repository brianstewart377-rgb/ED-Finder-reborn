import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type {
  ExobiologyMySamples,
  ExobiologyTargets,
  HaulAnswer,
  HaulClaim,
  HaulColoniesAnswer,
  HaulSellersAnswer,
  HaulSharedBuild,
} from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import { claimAnswer, CLAIM_STATES } from '$lib/features/claims/fixtures';
import { claimsMarked, markClaim } from '$lib/features/build/claim-marks';
import {
  isOver,
  keepNextTargets,
  nextTargets,
} from '$lib/features/exobiology/next-targets';
import {
  PLAN_SYSTEM,
  planRecord,
  STEPS,
  untouched,
} from '$lib/features/haul/__fixtures__/plans';
import { leg } from '$lib/features/exobiology/good-order';
import { lightYears, saveChoices } from '$lib/features/haul/haul';
import { nextStep } from '$lib/features/haul/next-trip';
import {
  ONE,
  theRoutes,
  TWO,
} from '$lib/features/route/__fixtures__/the-routes';
import { stopsOf } from '$lib/features/route/my-route.svelte';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { tick } from 'svelte';
import { whosePlace } from '$lib/features/last-seen/whose-place';
import {
  colonyProjects,
  commanderShown,
  exobiology,
} from '$lib/persistence/stores';
import BuildTile from './BuildTile.svelte';
import HomeNow from './HomeNowTestHost.svelte';
import { leftOff, mostNeeded, tripsLeft } from './now';
import haulAnswer from '../../../../cypress/fixtures/journeys/haul/haul.json';
import whereToBuy from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';
import samples from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import samplesDied from '../../../../cypress/fixtures/journeys/exobiology-my-samples-died.json';
import samplesDiedTwice from '../../../../cypress/fixtures/journeys/exobiology-my-samples-died-twice.json';
import targets from '../../../../cypress/fixtures/journeys/exobiology-high-value.json';
import WHERE from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/api/client', async (original) => ({
  ...(await original<typeof import('$lib/api/client')>()),
  getChanges: vi.fn(),
  getHaul: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
  getCanClaim: vi.fn(),
  getSystemNotes: vi.fn(),
  getHaulPace: vi.fn(),
  visitHome: vi.fn(),
  endTrip: vi.fn(),
  getTrips: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologyTargets: vi.fn(),
  getExobiologySystem: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
  getFlightDays: vi.fn(),
  getFlightDay: vi.fn(),
  sayNothingOnBoard: vi.fn(),
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  autocompleteSystems: vi.fn(),
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({}) };
});
const setAuth = (value: Partial<AuthState>) =>
  (auth as typeof auth & { set: (value: Partial<AuthState>) => void }).set(
    value,
  );

const HAUL = haulAnswer as unknown as HaulAnswer;
const [SITE, SHIP] = HAUL.builds;
const SAMPLES = samples as unknown as ExobiologyMySamples;
const TARGETS = targets as unknown as ExobiologyTargets;
/** An hour after the answer was made. */
const NOW = new Date('2026-12-15T00:20:40Z');
/** The claim of the system the colonisation ship is in. */
const CLAIM: HaulClaim = {
  system_id64: SHIP.system_id64!,
  system_name: SHIP.system_name,
  claimed_at: '2026-12-01T12:00:00Z',
  first_port: 'building',
  due_at: '2026-12-29T12:00:00Z',
};
const NO_BUILDS: HaulAnswer = {
  builds: [],
  together: { goods: [], left_t: 0, to_buy_t: 0 },
};
const NO_COLONIES: HaulColoniesAnswer = {
  claims_known: true,
  colonies: [],
  planned: [],
  my_commanders: [],
};
const NO_JOURNALS: ExobiologyMySamples = {
  holdings: [{ ...SAMPLES.holdings[1], read_to: null, total_cr: 0 }],
};
const CARRIER = {
  carrier_id: '3700000011',
  callsign: 'ABC-011',
  commander_name: 'Test Commander One',
  system_id64: '1694121347427',
  system_name: 'HR 3635',
  seen_at: '2026-12-14T22:20:40Z',
  jump: {
    system_id64: '3932277478106',
    system_name: 'Shinrarta Dezhra',
    leaves_at: '2026-12-15T00:35:00Z',
  },
};

/** A question the site never answers. */
const never = <T>() => new Promise<T>(() => {});

describe('the front page of a member', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    localStorage.clear();
    whosePlace.pick(null);
    theAccount.clear();
    exobiology.hydrate();
    fakeChanges.begin('one');
    vi.mocked(api.getChanges).mockImplementation(fakeChanges.answer);
    vi.mocked(api.getHaul).mockResolvedValue(HAUL);
    vi.mocked(api.visitHome).mockResolvedValue({
      lived_in: [],
      fights: [],
      claimed: [],
      shared: [],
    });
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [CARRIER],
    });
    vi.mocked(api.getHaulPace).mockResolvedValue({
      market_id: SITE.market_id,
      deliveries: [],
    });
    vi.mocked(api.getHaulColonies).mockResolvedValue(NO_COLONIES);
    vi.mocked(api.getCanClaim).mockImplementation(claimAnswer);
    vi.mocked(api.getSystemNotes).mockResolvedValue([]);
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue(SAMPLES);
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({ system: null });
    vi.mocked(api.getFlightDays).mockResolvedValue({
      commanders: [],
      time_zone: 'UTC',
    });
    vi.mocked(api.getExobiologyWhereToSell).mockResolvedValue(
      WHERE as api.ExobiologyWhereToSell,
    );
    theRoutes.clear();
    setAuth({
      loading: false,
      authenticated: true,
      user: { account_id: 'one', commander_name: null, is_owner: false },
    });
  });
  afterEach(() => {
    cleanup();
    setAuth({ loading: false, authenticated: false, user: null });
    vi.useRealTimers();
  });

  it('opens on the build docked at last, with what it needs most', async () => {
    render(HomeNow);
    const build = await screen.findByTestId('now-build');
    expect(build).toHaveTextContent(SITE.site_name!);
    expect(build).toHaveTextContent(SITE.system_name!);
    expect(build).toHaveTextContent('24%');
    expect(build).toHaveTextContent('Still to buy');
    // Less what is on the carriers, the most first.
    expect(
      within(screen.getByTestId('now-goods'))
        .getAllByRole('listitem')
        .map((good) => good.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual(['Steel 4,262 t', 'Titanium 4,150 t', 'CMM Composite 3,868 t']);
    // The orange bar says what it says on Haul: how much is there already, and
    // not that steel is the most of the three.
    expect(build).toHaveTextContent('Still to buy Bar: delivered so far');
    const bars = [
      ...screen.getByTestId('now-goods').querySelectorAll<HTMLElement>('li'),
    ].map((row) => Number(row.style.getPropertyValue('--v')));
    const shares = ['Steel', 'Titanium', 'CMM Composite'].map((name) => {
      const good = SITE.needs.goods.find((one) => one.name === name)!;
      return good.provided / good.required;
    });
    expect(bars).toEqual(shares);
    expect(Math.max(...bars)).toBeLessThan(1);
    expect(
      within(build).getByRole('link', { name: 'Where to buy' }),
    ).toHaveAttribute(
      'href',
      `/build/haul?system=${SITE.system_id64}&buy=${SITE.market_id}`,
    );
    expect(
      within(build).getByRole('link', { name: 'Haul, and 1 more build' }),
      // It names more than this one, and there all of them are added up.
    ).toHaveAttribute(
      'href',
      `/build/haul?system=${SITE.system_id64}&ticked=all`,
    );
    // One question for the builds, not one for each.
    expect(api.getHaul).toHaveBeenCalledTimes(1);
  });

  describe('with one trip left to a build', () => {
    const ship = {
      commander_name: 'Test Commander One',
      hold_size_t: 1_232,
      hold_size_at: '2026-12-14T00:00:00Z',
    };
    /** All that is left of the build in hand is `goods`, on their carrier. */
    const leaves = (toBuy: number): HaulAnswer => {
      const [tea, water] = SITE.needs.goods;
      const goods = [
        { ...tea, left: 7, carrier: 7 - toBuy, to_buy: toBuy },
        { ...water, left: 693, carrier: 693, to_buy: 0 },
      ].map((good) => ({
        ...good,
        by_carrier: { [CARRIER.carrier_id]: good.carrier },
      }));
      return {
        ...HAUL,
        builds: [
          { ...SITE, needs: { goods, left_t: 700, to_buy_t: toBuy } },
          SHIP,
        ],
        carriers: [{ ...CARRIER, counted_t: 0 }],
        commanders: [ship],
        hold_size_t: ship.hold_size_t,
      };
    };

    it('says that one trip finishes it, and counts no trips beside that', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(leaves(0));
      render(HomeNow);
      const build = await screen.findByTestId('now-build');
      expect(within(build).getByTestId('now-trip')).toHaveTextContent(
        /^One trip finishes it\. All of it is on your carrier\.$/u,
      );
      expect(within(build).getByText('To load')).toBeVisible();
      expect(build).toHaveTextContent('Still to deliver');
      expect(build).not.toHaveTextContent('Trips');
      expect(build).not.toHaveTextContent('Where to buy');
    });

    it('puts the carrier and then the site next in EDMC with one press', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(leaves(0));
      render(HomeNow);
      await fireEvent.click(
        await screen.findByRole('button', {
          name: `Load there, then bring it: ${SITE.site_name}`,
        }),
      );
      await waitFor(() =>
        expect(theRoutes.routes[0]?.stops.map((one) => one.system)).toEqual([
          CARRIER.system_name,
          SITE.system_name,
        ]),
      );
    });

    it('says what is still to buy for it', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(leaves(7));
      render(HomeNow);
      expect(await screen.findByTestId('now-trip')).toHaveTextContent(
        `One trip finishes it. 7 t of ${SITE.needs.goods[0].name} is still to buy. The rest is on your carrier.`,
      );
      expect(
        screen.getByRole('link', { name: 'Where to buy' }),
      ).toBeInTheDocument();
    });

    it('says it on the tile too', () => {
      render(BuildTile, {
        props: {
          build: leaves(0).builds[0],
          answer: leaves(0),
          others: 0,
          now: NOW,
        },
      });
      expect(screen.getByTestId('now-build-tile')).toHaveTextContent(
        '700 t still to deliver One trip finishes it.',
      );
    });

    it('counts the trips as before where it takes more', async () => {
      vi.mocked(api.getHaul).mockResolvedValue({
        ...HAUL,
        carriers: [],
        commanders: [ship],
        hold_size_t: ship.hold_size_t,
      });
      render(HomeNow);
      const build = await screen.findByTestId('now-build');
      expect(build).toHaveTextContent(
        /Trips to the site.*in your 1,232 t ship/u,
      );
      expect(within(build).queryByTestId('now-trip')).toBeNull();
    });
  });

  describe('with a build that one load of a carrier finishes', () => {
    const carrier = (free_t: number) => ({
      ...CARRIER,
      counted_t: 0,
      capacity_t: free_t,
    });
    const answer = (free_t: number): HaulAnswer => ({
      ...HAUL,
      carriers: [carrier(free_t)],
      hold_size_t: 784,
    });
    const keys = (build: HTMLElement) =>
      within(build)
        .getAllByRole('link')
        .map((key) => [
          key.textContent!.trim(),
          key.classList.contains('main'),
          key.getAttribute('href'),
        ]);
    const at = `/build/haul?system=${SITE.system_id64}`;

    it('says it as Haul does, and the orange key fills the carrier for it', async () => {
      const room = SITE.needs.to_buy_t;
      vi.mocked(api.getHaul).mockResolvedValue(answer(room));
      render(HomeNow);
      const build = await screen.findByTestId('now-build');
      const { what, where } = nextStep(SITE.needs, answer(room)).words!;
      expect(what).toBe('One load of your carrier finishes it.');
      expect(within(build).getByTestId('now-trip')).toHaveTextContent(
        `${what} ${where}`,
      );
      expect(keys(build)).toEqual([
        ['Fill a carrier', true, `${at}&build=${SITE.market_id}&buy=load`],
        ['Where to buy', false, `${at}&buy=${SITE.market_id}`],
        ['Haul, and 1 more build', false, `${at}&ticked=all`],
      ]);
      // The ship's trips are another thing than the carrier's one load.
      expect(build).toHaveTextContent(
        /Trips, carrier to site\s*(\d+)\s*\1\s*in your 784 t ship/u,
      );
      expect((await axe.run(build)).violations).toEqual([]);
    });

    it('promises nothing a tonne short, and Where to buy leads', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(answer(SITE.needs.to_buy_t - 1));
      render(HomeNow);
      const build = await screen.findByTestId('now-build');
      expect(within(build).queryByTestId('now-trip')).toBeNull();
      expect(keys(build).map(([name, main]) => [name, main])).toEqual([
        ['Where to buy', true],
        ['Haul, and 1 more build', false],
      ]);
    });

    it('says it on the tile too', () => {
      render(BuildTile, {
        props: {
          build: SITE,
          answer: answer(SITE.needs.to_buy_t),
          others: 0,
          now: NOW,
        },
      });
      expect(screen.getByTestId('now-build-tile')).toHaveTextContent(
        'One load of your carrier finishes it.',
      );
    });
  });

  it('no longer says what is not sold once it has been sold in the game, on a page left open', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({
      now: NOW,
      toFake: ['Date', 'setInterval', 'clearInterval'],
    });
    render(HomeNow);
    const tile = await screen.findByTestId('now-unsold');
    expect(tile).toHaveTextContent('120 million credits');
    const asked = () => vi.mocked(api.getExobiologyMySamples).mock.calls.length;
    // An hour of flying: the scans come in every two minutes.
    for (let minute = 0; minute < 60; minute += 2) {
      fakeChanges.tell('flown', 'place', 'pcs');
      await vi.advanceTimersByTimeAsync(2 * 60_000);
    }
    expect(screen.getByTestId('now-unsold')).toHaveTextContent(
      '120 million credits',
    );
    expect(screen.queryByTestId('now-failed')).toBeNull();
    // All of the member's scans are read for it.
    expect(asked()).toBeLessThanOrEqual(7);
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue({
      holdings: SAMPLES.holdings.map((one) => ({
        ...one,
        samples: [],
        samples_total: 0,
        samples_cr: 0,
        older: [],
        scans: null,
        total_cr: 0,
      })),
    });
    fakeChanges.tell('sold', 'flown');
    await vi.advanceTimersByTimeAsync(75_000);
    expect(screen.queryByTestId('now-unsold')).toBeNull();
  });

  it('says for a day that a death took samples, and leads to where they are', async () => {
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue(
      samplesDied as unknown as ExobiologyMySamples,
    );
    vi.setSystemTime(new Date('2026-12-22T20:04:00Z'));
    render(HomeNow);
    const line = await screen.findByTestId('now-lost');
    expect(line).toHaveTextContent(
      'Test Pilot died 4 minutes ago and lost 3 samples that would have paid 115 M in 2 systems. See what and where',
    );
    expect(line).toHaveAttribute('href', '/exobiology?view=mine');
    cleanup();
    vi.setSystemTime(new Date('2026-12-23T20:00:01Z'));
    render(HomeNow);
    await screen.findByText(/^Plugin:/u);
    await waitFor(() =>
      expect(api.getExobiologyMySamples).toHaveBeenCalledTimes(2),
    );
    expect(screen.queryByTestId('now-lost')).toBeNull();
  });

  it('names the newest of two deaths, and says that there is an earlier one', async () => {
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue(
      samplesDiedTwice as unknown as ExobiologyMySamples,
    );
    vi.setSystemTime(new Date('2026-12-22T21:24:00Z'));
    render(HomeNow);
    expect(await screen.findByTestId('now-lost')).toHaveTextContent(
      'Test Pilot died 4 minutes ago and lost 2 samples that would have paid 50.6 M in 2 systems. From an earlier death, 2 samples are still to be taken again too. See what and where',
    );
  });

  it('says nothing of a death where none took a sample', async () => {
    render(HomeNow);
    await screen.findByTestId('now-unsold');
    expect(screen.queryByTestId('now-lost')).toBeNull();
  });

  it('with no build shows the carriers on the map, in its Hauling view', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({ ...HAUL, builds: [] });
    render(HomeNow);
    const carrier = await screen.findByTestId('now-carriers');
    await waitFor(() =>
      expect(within(carrier).getByRole('link')).toHaveAttribute(
        'href',
        '/map?view=hauling',
      ),
    );
  });

  it('says where the carrier is and when it jumps, and what is not sold', async () => {
    render(HomeNow);
    const carrier = await screen.findByTestId('now-carriers');
    expect(carrier).toHaveTextContent('HR 3635');
    expect(carrier).toHaveTextContent(
      /Leaves for Shinrarta Dezhra in \d+ min, at \d\d:35/,
    );
    expect(carrier).toHaveTextContent(
      'ABC-011, Test Commander One, seen 2 hours ago',
    );
    expect(within(carrier).getByRole('link')).toHaveAttribute(
      'href',
      '/build/haul?open=carrier',
    );
    const unsold = await screen.findByTestId('now-unsold');
    // Of two commanders whose journals end apart.
    expect(unsold).toHaveTextContent('Not sold, as far as we know');
    expect(unsold).toHaveTextContent(
      'We have no flights of Second Pilot since 30 November, 12:30. Sold or lost since? Send the missing flights',
    );
    expect(unsold).toHaveTextContent('120 million credits');
    expect(unsold).toHaveTextContent('117 M in samples, 3.0 M in scans');
    expect(within(unsold).getByRole('link')).toHaveAttribute(
      'href',
      '/exobiology?view=mine',
    );
    expect((await axe.run(document.body)).violations).toEqual([]);
  });

  it('says where to sell it: the nearest place and their own port, one press from EDMC', async () => {
    render(HomeNow);
    const sell = await screen.findByTestId('now-sell');
    const summary = sell.querySelector('summary')!;
    const said = [summary, ...sell.querySelectorAll('[data-sell]')].map((one) =>
      one.textContent!.replace(/\s+/gu, ' ').trim(),
    );
    expect(said[0]).toBe('Nearest place to sell: The Pipework, 3,118.5 ly');
    expect(said[1]).toMatch(
      /^In NGC 5315 Sector PD-S b4-1\. Services seen on \d+ \w+ 2026\./u,
    );
    expect(said[2]).toMatch(
      /^Your own port: Zhuravleva Landing, CPD-65 2513, .+ seen on \d+ \w+ 2026\./u,
    );
    // Only the place itself is on the page until it is asked for.
    expect(sell.querySelector('[data-sell]')).not.toBeVisible();
    await fireEvent.click(summary);
    expect(sell.querySelector('[data-sell]')).toBeVisible();
    await fireEvent.click(
      await within(sell).findByRole('button', {
        name: 'Next stop in EDMC: CPD-65 2513',
      }),
    );
    expect(await within(sell).findByText('Next in EDMC')).toBeVisible();
    expect(theRoutes.routes[0].stops).toEqual([
      expect.objectContaining({
        system: 'CPD-65 2513',
        words: 'Sell samples and scans at Zhuravleva Landing',
      }),
    ]);
    cleanup();
    // Nothing is said where it could not be read, and nothing asked without samples.
    vi.mocked(api.getExobiologyWhereToSell).mockRejectedValue(new Error('no'));
    render(HomeNow);
    await screen.findByTestId('now-unsold');
    expect(screen.queryByTestId('now-sell')).toBeNull();
  });

  it('says it when their own carrier is the nearest place to sell, with its jump, and a station behind it', async () => {
    const places = WHERE as api.ExobiologyWhereToSell;
    /** Made up, in the shape of the site's answer. */
    const carrier = {
      carrier_id: CARRIER.carrier_id,
      callsign: CARRIER.callsign,
      journal_fid: null,
      system: { id64: CARRIER.system_id64, name: CARRIER.system_name },
      distance_ly: 14.4,
      seen_at: CARRIER.seen_at,
      sold_at: '2026-12-10T20:00:00Z',
      jump: {
        system: {
          id64: CARRIER.jump.system_id64,
          name: CARRIER.jump.system_name,
        },
        leaves_at: CARRIER.jump.leaves_at,
      },
    };
    const at = (distance_ly: number) => {
      const one = { ...carrier, distance_ly };
      vi.mocked(api.getExobiologyWhereToSell).mockResolvedValue({
        ...places,
        samples: { ...places.samples, carrier: one },
        scans: { ...places.scans, carrier: one },
      });
    };
    const lines = (sell: HTMLElement) =>
      [
        sell.querySelector('summary')!,
        ...sell.querySelectorAll('[data-sell]'),
      ].map((one) => one.textContent!.replace(/\s+/gu, ' ').trim());
    at(14.4);
    render(HomeNow);
    const sell = await screen.findByTestId('now-sell');
    const [summary, mine, station, own] = lines(sell);
    expect(summary).toBe(
      'Nearest place to sell: your carrier ABC-011, 14.4 ly',
    );
    expect(mine).toMatch(
      /^In HR 3635\. You last sold there on 10 December( 2026)?\. Leaves for Shinrarta Dezhra in 15 min/u,
    );
    expect(station).toMatch(
      /^Or at a station: The Pipework, NGC 5315 Sector PD-S b4-1, 3,118\.5 ly\. Services seen/u,
    );
    expect(own).toMatch(/^Your own port: Zhuravleva Landing/u);
    await fireEvent.click(sell.querySelector('summary')!);
    await fireEvent.click(
      await within(sell).findByRole('button', {
        name: 'Next stop in EDMC: HR 3635',
      }),
    );
    await waitFor(() =>
      expect(theRoutes.routes[0].stops).toEqual([
        expect.objectContaining({
          system: 'HR 3635',
          words: 'Sell samples and scans at your carrier ABC-011',
        }),
      ]),
    );
    expect((await axe.run(document.body)).violations).toEqual([]);
    cleanup();

    // Further than a station, it comes after the stations.
    at(4_000);
    render(HomeNow);
    const [nearest, , , last] = lines(await screen.findByTestId('now-sell'));
    expect(nearest).toBe('Nearest place to sell: The Pipework, 3,118.5 ly');
    expect(last).toMatch(/^Your carrier ABC-011, HR 3635, 4,000 ly\./u);
  });

  it('sends the place to sell to the commander who carries the samples', async () => {
    const [together, first, second] = SAMPLES.holdings;
    // The other one flew last, and has a trip.
    theRoutes.commanders = [second, first].map((one) => ({
      commander_name: one.commander!,
      journal_fid: one.journal_fid!,
    }));
    theRoutes.has({
      kind: 'trip',
      stops: [{ system_id64: '1', system: 'Sol' }],
      commander: second.journal_fid,
    });
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue({
      ...SAMPLES,
      holdings: [together, first, { ...second, total_cr: 0 }],
    });
    render(HomeNow);
    await screen.findByTestId('now-sell');
    await fireEvent.click(
      document.querySelector('[data-testid=now-sell] > summary')!,
    );
    await fireEvent.click(
      await screen.findByRole('button', {
        name: `Next stop in EDMC for ${first.commander}: CPD-65 2513`,
      }),
    );
    await screen.findByText(`Next in EDMC for ${first.commander}`);
    // The nearest to where that one is, not to the one who flew last.
    expect(api.getExobiologyWhereToSell).toHaveBeenCalledExactlyOnceWith(
      first.journal_fid,
      expect.any(AbortSignal),
    );
    expect(
      theRoutes.routes.map(({ commander, stops }) => [commander, stops.length]),
    ).toEqual([
      [first.journal_fid, 1],
      [second.journal_fid, 1],
    ]);
  });

  it('says when that was, when it is not now, and what brings it up to date', async () => {
    vi.setSystemTime(new Date('2026-12-22T09:00:00Z'));
    const [, first] = SAMPLES.holdings;
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue({
      holdings: [
        {
          ...first,
          not_checked: true,
          older: [
            {
              hole_from: '2026-12-20T17:52:00Z',
              hole_to: '2026-12-21T11:02:00Z',
              samples: [],
              samples_total: 13,
              bodies: 0,
              worth_cr: 1,
            },
          ],
        },
      ],
      plugin_heard_at: '2026-12-22T08:55:00Z',
    });
    render(HomeNow);
    const unsold = await screen.findByTestId('now-unsold');
    expect(unsold).toHaveTextContent('Still not sold on 21 December, 20:00');
    expect(unsold).toHaveTextContent(
      '13 older samples may be sold or lost: part of your journals is missing.',
    );
    expect(unsold).toHaveTextContent(
      'Some of it may be sold: ED-Finder could not look for missing parts of the journals just now.',
    );
    expect(unsold).not.toHaveTextContent('lost if you die');
    expect(unsold).toHaveTextContent(
      'EDMC does not send your samples and sales. Turn it on',
    );
    await fireEvent.click(
      within(unsold).getByRole('button', { name: 'Turn it on' }),
    );
    const panel = document.querySelector('#bring-up-to-date')!;
    expect(panel).toBeVisible();
    expect(panel).toHaveTextContent('Tick Send my exploration to ED-Finder');
    expect((await axe.run(document.body)).violations).toEqual([]);
  });

  it('takes the word of a member who sold or lost it all, and gives it back', async () => {
    const [, first] = SAMPLES.holdings;
    const one = { ...SAMPLES, holdings: [first] };
    const empty = {
      ...SAMPLES,
      holdings: [
        {
          ...first,
          samples: [],
          unfinished: [],
          samples_total: 0,
          samples_cr: 0,
          scans: null,
          total_cr: 0,
          said_empty_at: '2026-12-22T08:59:00Z',
        },
      ],
    };
    vi.setSystemTime(new Date('2026-12-22T09:00:00Z'));
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue(one);
    vi.mocked(api.sayNothingOnBoard).mockImplementation(async (_, nothing) =>
      nothing ? empty : one,
    );
    render(HomeNow);
    const sell = await screen.findByTestId('now-sell');
    // Behind the line that names the place: the tile is small.
    const key = within(sell).getByRole('button', {
      name: 'I sold or lost it all',
      hidden: true,
    });
    expect(key).not.toBeVisible();
    await fireEvent.click(sell.querySelector('summary')!);
    expect(key).toBeVisible();
    await fireEvent.click(key);
    const tile = screen.getByTestId('now-unsold');
    await waitFor(() =>
      expect(tile).toHaveTextContent(
        /^Nothing on board› You said on 22 December, 08:59 that nothing was on board\. Undo$/u,
      ),
    );
    expect(api.sayNothingOnBoard).toHaveBeenCalledExactlyOnceWith(
      first.journal_fid,
      true,
    );
    await fireEvent.click(within(tile).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(tile).toHaveTextContent('108 million credits'));
    expect(tile).not.toHaveTextContent('You said');
    // With no place to sell it at, the key stands on the tile by itself.
    cleanup();
    vi.mocked(api.getExobiologyWhereToSell).mockRejectedValue(new Error('no'));
    render(HomeNow);
    expect(
      await screen.findByRole('button', { name: 'I sold or lost it all' }),
    ).toBeVisible();
    expect(api.getExobiologyMySamples).toHaveBeenCalledTimes(2);
    // Come back later, it is not brought up again.
    cleanup();
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue(empty);
    render(HomeNow);
    await screen.findByTestId('now-build');
    await waitFor(() =>
      expect(screen.queryByText('Reading your journals…')).toBeNull(),
    );
    expect(screen.queryByTestId('now-unsold')).toBeNull();
  });

  it('leaves out a build that was unticked in Haul, and one not read for a fortnight', async () => {
    saveChoices(localStorage, { [SITE.market_id]: false });
    render(HomeNow);
    expect(await screen.findByTestId('now-build')).toHaveTextContent(
      SHIP.site_name!,
    );
    cleanup();
    vi.setSystemTime(new Date('2027-01-05T00:00:00Z'));
    render(HomeNow);
    await screen.findByTestId('now-carriers');
    expect(screen.queryByTestId('now-build')).toBeNull();
  });

  it('shows a claim’s clock beside another build, and with the first port when that is in hand', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({ ...HAUL, first_ports: [CLAIM] });
    render(HomeNow);
    const claims = await screen.findByTestId('now-claims');
    expect(claims).toHaveTextContent(SHIP.system_name!);
    // What happens if it is not.
    expect(claims).toHaveTextContent(
      'Finish the first port, or lose the claim',
    );
    expect(claims).toHaveTextContent('By about 29 December');
    expect(claims).toHaveTextContent('14');
    expect(screen.queryByTestId('first-port-clock')).toBeNull();
    cleanup();
    saveChoices(localStorage, { [SITE.market_id]: false });
    render(HomeNow);
    expect(await screen.findByTestId('first-port-clock')).toHaveTextContent(
      'First port due by about 29 December: 14 days left',
    );
    expect(screen.queryByTestId('now-claims')).toBeNull();
  });

  describe('between the claim and the first docking', () => {
    const [PORT] = STEPS;
    const claim: HaulClaim = {
      ...CLAIM,
      system_id64: PLAN_SYSTEM,
      system_name: 'LP 634-1',
      first_port: 'waiting',
    };
    const plan = (sites = untouched()) =>
      colonyProjects.set({
        version: 3,
        state: {
          projects: Object.fromEntries(
            [planRecord(sites)].map((one) => [one.id, one]),
          ),
        },
      });
    const claimed = (...first_ports: HaulClaim[]) =>
      vi.mocked(api.getHaul).mockResolvedValue({ ...HAUL, first_ports });
    const shop = () => screen.queryByTestId('now-shop-first-port');
    afterEach(() =>
      colonyProjects.set({ version: 3, state: { projects: {} } }),
    );

    it('says by when the beacon is to be placed, for the first day, whichever claim runs out first', async () => {
      const bought = {
        ...claim,
        claimed_at: '2026-12-14T20:00:00Z',
        due_at: '2027-01-11T20:00:00Z',
      };
      claimed(bought);
      render(HomeNow);
      const tile = await screen.findByTestId('now-claims');
      expect(tile).toHaveTextContent(
        /LP 634-1.* Place the beacon by \d\d:\d\d (today|tomorrow), if you have not yet\..*By about/u,
      );
      expect(
        await within(tile).findByRole('button', {
          name: /^Next stop in EDMC.*: LP 634-1$/u,
        }),
      ).toBeVisible();
      expect((await axe.run(document.body)).violations).toEqual([]);
      cleanup();
      claimed(bought, { ...CLAIM, due_at: '2026-12-20T12:00:00Z' });
      render(HomeNow);
      expect(await screen.findByTestId('now-claims')).toHaveTextContent(
        /LP 634-1: \d+ days left Place the beacon by/u,
      );
      // Also with more claims than are named: it is the last to run out.
      cleanup();
      claimed(
        bought,
        ...['2026-12-20', '2026-12-22', '2026-12-24', '2026-12-26'].map(
          (day, at) => ({
            ...CLAIM,
            system_id64: String(at + 1),
            due_at: `${day}T12:00:00Z`,
          }),
        ),
      );
      render(HomeNow);
      const all = await screen.findByTestId('now-claims');
      expect(all).toHaveTextContent('Place the beacon by');
      expect(all).toHaveTextContent('and 1 more');
      cleanup();
      // Building has begun: it is placed.
      claimed({ ...bought, first_port: 'building' });
      render(HomeNow);
      expect(await screen.findByTestId('now-claims')).not.toHaveTextContent(
        'beacon',
      );
    });

    it('one press shops for the first port that is planned, and it counts', async () => {
      plan();
      claimed(claim, {
        ...claim,
        system_id64: '1',
        system_name: 'Sol',
        due_at: '2027-01-02T12:00:00Z',
      });
      render(HomeNow);
      const tile = await screen.findByTestId('now-claims');
      const key = within(tile).getByRole('link', {
        name: 'Shop for the first port',
      });
      expect(key).toHaveAttribute(
        'href',
        `/build/haul?system=${PLAN_SYSTEM}&step=${PORT.site_id}`,
      );
      // The other claim has no plan, and no way to shop for one.
      expect(within(tile).queryByRole('link', { name: /of Sol/u })).toBeNull();
      expect((await axe.run(document.body)).violations).toEqual([]);
      await fireEvent.click(key);
      await waitFor(() =>
        expect(theAccount.has.one?.planned).toEqual({ [PORT.site_id]: 'on' }),
      );
    });

    it('is offered for a claim that is not the first to run out, too', async () => {
      plan();
      claimed(claim, { ...CLAIM, due_at: '2026-12-20T12:00:00Z' });
      render(HomeNow);
      const link = await screen.findByRole('link', {
        name: 'Shop for the first port of LP 634-1',
      });
      expect(link).toHaveTextContent('Shop');
      expect(shop()).toBeNull();
    });

    it('is not offered once its day has passed: it is finished or lost', async () => {
      plan();
      const late = { ...claim, due_at: '2026-12-10T12:00:00Z' };
      claimed(late);
      render(HomeNow);
      expect(await screen.findByTestId('now-claims')).toHaveTextContent(
        'Was due about 10 December',
      );
      expect(shop()).toBeNull();
      cleanup();
      claimed(late, { ...CLAIM, due_at: '2026-12-09T12:00:00Z' });
      render(HomeNow);
      const tile = await screen.findByTestId('now-claims');
      expect(tile).toHaveTextContent('LP 634-1: was due about 10 December');
      expect(within(tile).queryByRole('link', { name: /Shop/u })).toBeNull();
    });

    it('is not offered once they have docked there, or the port is being built', async () => {
      plan();
      claimed({ ...claim, first_port: 'building' });
      render(HomeNow);
      await screen.findByTestId('now-claims');
      expect(shop()).toBeNull();
      cleanup();
      plan(STEPS.map((step) => ({ ...step, status: 'building' })));
      claimed(claim);
      render(HomeNow);
      await screen.findByTestId('now-claims');
      expect(shop()).toBeNull();
    });
  });

  describe('and the next colony', () => {
    const FREE = CLAIM_STATES[0].system_id64;
    const COLONY = {
      system_id64: SITE.system_id64!,
      system_name: SITE.system_name,
      place: null,
      claimed_at: '2026-10-01T12:00:00Z',
      building: 0,
      complete: 3,
      left_t: 0,
      journal_fids: ['F1000001'],
    };
    const plan = () =>
      colonyProjects.set({
        version: 3,
        state: {
          projects: { one: planRecord(untouched(), FREE, 'LHS 1047') },
        },
      });
    beforeEach(() =>
      vi
        .mocked(api.getHaulColonies)
        .mockResolvedValue({ ...NO_COLONIES, colonies: [COLONY] }),
    );
    afterEach(() =>
      colonyProjects.set({ version: 3, state: { projects: {} } }),
    );
    const tile = () => screen.findByTestId('now-next-colony');

    it('is the one that is planned and can be claimed now, with where to buy it', async () => {
      plan();
      render(HomeNow);
      const next = await tile();
      expect(next).toHaveTextContent('LHS 1047');
      expect(
        within(next).getByRole('link', {
          name: `Your plan: ${STEPS.length} builds`,
        }),
      ).toHaveAttribute('href', `/build/plan?system=${FREE}`);
      await fireEvent.click(
        within(next).getByRole('button', { name: /^You can claim it now: /u }),
      );
      expect(next).toHaveTextContent('Soundproof Hidden Basement Dungeon');
      expect(
        within(next).getByRole('button', { name: /^Go and claim it/u }),
      ).toBeInTheDocument();
      expect((await axe.run(document.body)).violations).toEqual([]);
      // While something is being built their bookmarks are not looked through.
      expect(api.getSystemNotes).not.toHaveBeenCalled();
    });

    it('is not spoken of while a first port is due: nothing else can be claimed then', async () => {
      plan();
      vi.mocked(api.getHaul).mockResolvedValue({
        ...HAUL,
        first_ports: [CLAIM],
      });
      render(HomeNow);
      await screen.findByTestId('now-build');
      await screen.findByTestId('now-carriers');
      expect(screen.queryByTestId('now-next-colony')).toBeNull();
      expect(api.getHaulColonies).not.toHaveBeenCalled();
      cleanup();
      // Another of their commanders may, and is named.
      vi.mocked(api.getHaul).mockResolvedValue({
        ...HAUL,
        first_ports: [{ ...CLAIM, journal_fid: 'F1000001' }],
        my_commanders: [
          { journal_fid: 'F1000001', commander_name: 'Test Commander One' },
          { journal_fid: 'F1000002', commander_name: 'Test Commander Two' },
        ],
      });
      setAuth({
        loading: false,
        authenticated: true,
        user: { account_id: 'two', commander_name: null, is_owner: false },
      });
      render(HomeNow);
      expect(await tile()).toHaveTextContent(
        /Test Commander Two can claim it now: .+Your other commander has a first port to finish\./u,
      );
    });

    it('with nothing being built is one they saved, or the way to look for one near the last', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(NO_BUILDS);
      vi.mocked(api.getSystemNotes).mockResolvedValue([
        {
          system_id64: FREE,
          system_name: 'LHS 1047',
          place: null,
          bookmarked: true,
          note: '',
          changed_at: '2026-12-01T12:00:00Z',
        },
      ]);
      render(HomeNow);
      expect(await tile()).toHaveTextContent('LHS 1047');
      expect(
        within(await tile()).getByRole('link', {
          name: 'You saved it: its page',
        }),
      ).toHaveAttribute('href', `/system?system=${FREE}`);
      cleanup();
      vi.mocked(api.getSystemNotes).mockResolvedValue([]);
      setAuth({
        loading: false,
        authenticated: true,
        user: { account_id: 'two', commander_name: null, is_owner: false },
      });
      render(HomeNow);
      expect(await tile()).toHaveTextContent(
        'Nothing of yours is being built.',
      );
      expect(
        within(await tile()).getByRole('link', {
          name: 'Find one you can claim now',
        }),
      ).toHaveAttribute(
        'href',
        `/find?by=economy&claimable=now&near=${COLONY.system_id64}`,
      );
    });

    it('takes no room beside the build while it has nothing to say', async () => {
      // One colony, a build in hand, and nothing planned, carried or flown to.
      vi.mocked(api.getHaulCarriers).mockResolvedValue({
        ready: true,
        carriers: [],
      });
      vi.mocked(api.getExobiologyMySamples).mockResolvedValue(NO_JOURNALS);
      render(HomeNow);
      await screen.findByTestId('now-build');
      await waitFor(() => expect(api.getHaulColonies).toHaveBeenCalled());
      await waitFor(() => expect(document.querySelector('.side')).toBeNull());
      expect(document.querySelector('.now')).not.toHaveClass('beside');
      cleanup();
      // With one that is planned it has its place.
      plan();
      setAuth({
        loading: false,
        authenticated: true,
        user: { account_id: 'two', commander_name: null, is_owner: false },
      });
      render(HomeNow);
      await tile();
      expect(document.querySelector('.now')).toHaveClass('beside');
    });

    it('is no business of who has no colony', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(NO_BUILDS);
      vi.mocked(api.getHaulColonies).mockResolvedValue(NO_COLONIES);
      render(HomeNow);
      await screen.findByTestId('now-carriers');
      await waitFor(() => expect(api.getSystemNotes).toHaveBeenCalled());
      expect(screen.queryByTestId('now-next-colony')).toBeNull();
    });
  });

  it('drops the clock of a claim that is no longer the member’s', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({ ...HAUL, first_ports: [CLAIM] });
    claimsMarked.show();
    markClaim(CLAIM, { gone: true });
    render(HomeNow);
    await screen.findByTestId('now-build');
    expect(screen.queryByTestId('now-claims')).toBeNull();
  });

  it('says what a long shot pays on average, and with the bonus', async () => {
    const low = TARGETS.stops.find(
      ({ targets: [one] }) => (one.finds[0].chance ?? 1) < 0.5,
    )!;
    keepNextTargets({ ...TARGETS, stops: [low] }, NOW);
    render(HomeNow);
    const target = await screen.findByTestId('now-target');
    expect(target).toHaveTextContent('on average');
    const [, all] = target.textContent!.match(
      /(\d+) M with the bonus if all of it is there/u,
    )!;
    // As the planet's own line has it, and EDMC.
    expect(Number(all)).toBe(
      Math.round(
        Math.max(
          low.targets[0].all_life?.most_with_bonus_cr ?? 0,
          low.targets[0].finds[0].value_with_bonus_cr,
        ) / 1e6,
      ),
    );
    expect(target).toHaveTextContent(`${Math.round(low.pay_cr / 1e6)} M`);
  });

  it('gives the next target of the last search, past the ones marked since, and asks for none', async () => {
    keepNextTargets(TARGETS, NOW);
    const [first, second] = TARGETS.stops;
    exobiology.set({
      jumpRange: '',
      distance: null,
      marks: Object.fromEntries(
        first.targets.map((planet) => [planet.body_id, 'done']),
      ),
    });
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    render(HomeNow);
    const target = await screen.findByTestId('now-target');
    expect(target).toHaveTextContent(second.system.name);
    expect(target).toHaveTextContent(
      `From your search near ${TARGETS.start.name}, less than a minute ago`,
    );
    await fireEvent.click(
      within(target).getByRole('button', { name: /^Copy/u }),
    );
    expect(writeText).toHaveBeenCalledWith(second.system.name);
    expect(api.getExobiologyTargets).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    // Not another member's on this browser, nor one from weeks ago.
    cleanup();
    vi.setSystemTime(new Date('2026-12-30T00:20:40Z'));
    render(HomeNow);
    await screen.findByTestId('now-unsold');
    expect(screen.queryByTestId('now-target')).toBeNull();
    expect(nextTargets.read().value?.stops.length).toBeGreaterThan(1);
  });

  it('measures the next target from where the one is whose list it is, while two fly', async () => {
    const [first, second] = TARGETS.stops;
    const of = (
      who: 'One' | 'Two',
      one: { id64: string; name: string },
      minutesAgo: number,
    ) => ({
      system: one,
      place: TARGETS.places[one.id64],
      seen_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
      source: 'plugin' as const,
      commander: `Test Commander ${who}`,
      journal_fid: who === 'One' ? 'F1' : 'F2',
    });
    const answer = (oneAgo: number, twoAgo: number) => {
      const commanders = [
        of('One', first.system, oneAgo),
        of('Two', second.system, twoAgo),
      ].toSorted((a, b) => b.seen_at.localeCompare(a.seen_at));
      return { ...commanders[0], commanders };
    };
    const from = async () => {
      cleanup();
      render(HomeNow);
      await waitFor(() =>
        expect(screen.getByTestId('now-target-from')).toHaveTextContent(
          'was seen there',
        ),
      );
      return screen.getByTestId('now-target-from').textContent;
    };
    keepNextTargets(TARGETS, NOW, 'F1');
    // Both fly, and it is Two who was heard of last.
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(answer(1, 0));
    expect(await from()).toContain('Test Commander One was seen there');
    // One has stopped, and it is their list all the same, also after a pick.
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(answer(11, 0));
    expect(await from()).toContain('Test Commander One was seen there');
    whosePlace.pick({ fid: 'F2', during: '' });
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(answer(3000, 0));
    expect(await from()).toContain('Test Commander One was seen there');
    // One that was kept before that was known goes by the one seen last.
    whosePlace.pick(null);
    keepNextTargets(TARGETS, NOW);
    expect(await from()).toContain('Test Commander Two was seen there');
  });

  it('sells what both carry from where the same one is, after a look at another page too', async () => {
    const [together, one, two] = SAMPLES.holdings;
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue({
      ...SAMPLES,
      holdings: [together, one, { ...two, total_cr: one.total_cr }],
    });
    const seen = (whose: typeof one, at: number, minutesAgo: number) => ({
      system: TARGETS.stops[at].system,
      seen_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
      source: 'plugin' as const,
      commander: whose.commander!,
      journal_fid: whose.journal_fid!,
      plays: { now: playing.includes(whose), since: '2026-12-14T20:00:00Z' },
    });
    const answers = (...commanders: ReturnType<typeof seen>[]) =>
      vi
        .mocked(api.getExobiologyLastSeen)
        .mockResolvedValue({ ...commanders[0], commanders });
    let playing = [one, two];
    const soldFrom = async () => {
      cleanup();
      vi.mocked(api.getExobiologyWhereToSell).mockClear();
      render(HomeNow);
      await screen.findByTestId('now-sell');
      const { calls } = vi.mocked(api.getExobiologyWhereToSell).mock;
      return calls.map(([whose]) => whose);
    };
    answers(seen(one, 0, 0), seen(two, 1, 1));
    expect(await soldFrom()).toEqual([one.journal_fid]);
    answers(seen(two, 1, 0), seen(one, 0, 9));
    expect(await soldFrom()).toEqual([one.journal_fid]);
    // That one has stopped.
    playing = [two];
    answers(seen(two, 1, 0), seen(one, 0, 1));
    expect(await soldFrom()).toEqual([two.journal_fid]);
  });

  describe('while one of two commanders plays', () => {
    const [together, first, second] = SAMPLES.holdings;
    /** The build is the other one's, read so many hours ago. */
    const buildOf = (fid: string | null, hours: number) =>
      vi.mocked(api.getHaul).mockResolvedValue({
        ...HAUL,
        claims_known: true,
        my_commanders: [first, second].map((one) => ({
          journal_fid: one.journal_fid!,
          commander_name: one.commander!,
        })),
        builds: [
          {
            ...SITE,
            journal_fid: fid,
            read_at: new Date(NOW.valueOf() - hours * 3_600_000).toISOString(),
          },
        ],
      });
    const seen = (
      whose: typeof first,
      place: number | { x: number; y: number; z: number },
      plays: boolean,
      minutesAgo = 1,
    ) => {
      const system =
        typeof place === 'number'
          ? TARGETS.stops[place].system
          : { id64: '10477373803', name: 'Sol' };
      return {
        system,
        place: typeof place === 'number' ? TARGETS.places[system.id64] : place,
        seen_at: new Date(NOW.valueOf() - minutesAgo * 60_000).toISOString(),
        source: 'plugin' as const,
        commander: whose.commander!,
        journal_fid: whose.journal_fid!,
        plays: { now: plays, since: '2026-12-14T20:00:00Z', pc: null },
        explored_at: null as string | null,
      };
    };
    const theyAre = (...commanders: ReturnType<typeof seen>[]) =>
      vi
        .mocked(api.getExobiologyLastSeen)
        .mockResolvedValue({ ...commanders[0], commanders });

    beforeEach(() => {
      theRoutes.commanders = [first, second].map((one) => ({
        commander_name: one.commander!,
        journal_fid: one.journal_fid!,
      }));
    });

    it("is not about the other one's flight where the one who plays has no known system, and says whose is missing", async () => {
      const played = seen(second, 0, false, 3000);
      vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
        ...played,
        commanders: [
          played,
          {
            commander: first.commander!,
            journal_fid: first.journal_fid!,
            plays: { now: true, since: '2026-12-14T20:00:00Z', pc: 'laptop' },
            told_at: new Date(NOW.valueOf() - 9 * 60_000).toISOString(),
          },
        ],
      });
      render(HomeNow);
      const said = await screen.findByTestId('now-place-not-known');
      expect(said).toHaveTextContent(
        `${first.commander} is playing on the laptop, and ED-Finder does not know in which system.`,
      );
      expect(screen.queryByTestId('now-flight')).toBeNull();
      await fireEvent.click(
        within(said).getByRole('button', { name: 'What to do' }),
      );
      expect(said).toHaveTextContent('is ticked and working');
      expect(said.textContent).not.toMatch(/tick it|Tick "Tell/u);
    });

    it('says from whom the place to sell is measured, where both carry and the one who plays has no known system', async () => {
      const played = seen(second, 0, false, 3000);
      vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
        ...played,
        commanders: [
          played,
          {
            commander: first.commander!,
            journal_fid: first.journal_fid!,
            plays: { now: true, since: '2026-12-14T20:00:00Z', pc: 'laptop' },
          },
        ],
      });
      render(HomeNow);
      const sell = await screen.findByTestId('now-sell');
      // Never a distance with nobody's name on it beside "does not know".
      expect(sell.querySelector('summary')).toHaveTextContent(
        `Nearest place to sell: The Pipework, 3,118.5 ly from ${second.commander}`,
      );
      expect(api.getExobiologyWhereToSell).toHaveBeenLastCalledWith(
        second.journal_fid,
        expect.any(AbortSignal),
      );
      await screen.findByTestId('now-place-not-known');
    });

    it('is about where that one goes next, with the build as a tile', async () => {
      keepNextTargets(TARGETS, NOW, first.journal_fid!);
      buildOf(second.journal_fid!, 6 * 24);
      theyAre(seen(first, 1, true), seen(second, 0, false, 3000));
      render(HomeNow);
      const card = await screen.findByTestId('now-flight');
      const [{ system, targets: planets }] = TARGETS.stops;
      expect(card).toHaveTextContent(`Playing now · ${first.commander}`);
      expect(within(card).getByRole('heading', { level: 2 })).toHaveTextContent(
        system.name,
      );
      expect(card).toHaveTextContent(
        `From ${TARGETS.stops[1].system.name}, where ${first.commander} is now.`,
      );
      expect(
        within(screen.getByTestId('now-planets')).getAllByRole('listitem'),
      ).toHaveLength(Math.min(3, planets.length));
      // Money is no share of something done: no orange bar.
      expect(
        screen.getByTestId('now-planets').querySelector('li i'),
      ).toBeNull();
      const chances = planets.flatMap(({ finds }) => finds[0].chance ?? []);
      expect(card).toHaveTextContent(
        `${Math.round(Math.max(...chances) * 100)}%`,
      );
      // What is on board is this one's, and is said once.
      await waitFor(() =>
        expect(card).toHaveTextContent('108 million credits'),
      );
      expect(screen.queryByTestId('now-target')).toBeNull();
      expect(screen.queryByTestId('now-build')).toBeNull();
      const tile = screen.getByTestId('now-build-tile');
      expect(tile).toHaveTextContent(`Building: ${second.commander}`);
      expect(tile).toHaveTextContent(SITE.site_name!);
      expect(tile).toHaveTextContent('24%');
      expect(within(tile).getAllByRole('link')[0]).toHaveAttribute(
        'href',
        `/build/haul?system=${SITE.system_id64}`,
      );
      // The other one's cargo is a tile of its own, by name.
      expect(
        screen.getAllByTestId('now-unsold').find((one) => !card.contains(one)),
      ).toHaveTextContent(`: ${second.commander}`);
      expect((await axe.run(document.body)).violations).toEqual([]);

      // One press, and it is next in EDMC for the one who plays.
      await fireEvent.click(
        await within(card).findByRole('button', {
          name: new RegExp(`^Next stop in EDMC.*: ${system.name}$`, 'u'),
        }),
      );
      await waitFor(() =>
        expect(theRoutes.routes[0]).toMatchObject({
          commander: first.journal_fid,
          stops: [{ system: system.name }],
        }),
      );
      await waitFor(() => expect(card).toHaveTextContent('Next in EDMC'));
      expect(card).toHaveTextContent('Next target:');
    });

    it('stays with the build where somebody was at it just now, or it is their own', async () => {
      keepNextTargets(TARGETS, NOW, first.journal_fid!);
      theyAre(seen(first, 1, true), seen(second, 0, false, 3000));
      for (const [fid, hours] of [
        [second.journal_fid!, 1],
        [first.journal_fid!, 48],
        [null, 48],
      ] as const) {
        cleanup();
        buildOf(fid, hours);
        render(HomeNow);
        const build = await screen.findByTestId('now-build');
        expect(build).toHaveTextContent(
          hours === 1 ? /^Building now/u : /^Your build/u,
        );
        expect(screen.queryByTestId('now-flight')).toBeNull();
        expect(await screen.findByTestId('now-target')).toBeVisible();
      }
    });

    it('calls nothing the next target from too far away, or with a trip under way, and leads to a new search', async () => {
      keepNextTargets(TARGETS, NOW, first.journal_fid!);
      buildOf(second.journal_fid!, 48);
      theyAre(seen(first, { x: 0, y: 0, z: 0 }, true));
      render(HomeNow);
      let card = await screen.findByTestId('now-flight');
      expect(card).not.toHaveTextContent('Next target');
      expect(
        await within(card).findByRole('link', {
          name: 'Look for targets from here',
        }),
      ).toHaveAttribute('href', '/exobiology');
      expect(card).not.toHaveTextContent('Next target');
      cleanup();
      theRoutes.has({
        kind: 'trip',
        stops: [{ system_id64: '10477373803', system: 'Sol' }],
        commander: first.journal_fid,
      });
      theyAre(seen(first, 1, true));
      render(HomeNow);
      await screen.findByTestId('now-next-stop');
      card = await screen.findByTestId('now-flight');
      await waitFor(() =>
        expect(card).toHaveTextContent(TARGETS.stops[1].system.name),
      );
      await waitFor(() => expect(card).not.toHaveTextContent('Next target'));
      expect(
        within(card).getByRole('link', { name: 'All targets' }),
      ).toBeVisible();
    });

    it('is about the next stop of a trip, wherever that stands among the targets', async () => {
      keepNextTargets(TARGETS, NOW, first.journal_fid!);
      buildOf(second.journal_fid!, 48);
      theyAre(seen(first, 1, true));
      // As "Fly these tonight" sends it: the best of the list comes last.
      const [best, , next] = TARGETS.stops;
      theRoutes.has({
        kind: 'trip',
        stops: [next, best].map(({ system }) => ({
          system_id64: system.id64,
          system: system.name,
          words: 'Stratum Tectonicas, in the words of the trip',
        })),
        commander: first.journal_fid,
      });
      render(HomeNow);
      const card = await screen.findByTestId('now-flight');
      await waitFor(() =>
        expect(
          within(card).getByRole('heading', { level: 2 }),
        ).toHaveTextContent(next.system.name),
      );
      expect(
        within(screen.getByTestId('now-planets')).getAllByRole('listitem'),
      ).toHaveLength(Math.min(3, next.targets.length));
      expect(card).toHaveTextContent(/Next target: \d jumps?, [\d.]+ ly/u);
      // EDMC has it, though the words there are others than here.
      expect(card).toHaveTextContent('Next in EDMC');
      expect(
        within(card).queryByRole('button', {
          name: new RegExp(`^Next stop in EDMC.*: ${next.system.name}$`, 'u'),
        }),
      ).toBeNull();
      cleanup();

      // They have arrived.
      theyAre(seen(first, 2, true));
      render(HomeNow);
      await waitFor(() =>
        expect(screen.getByTestId('now-flight')).toHaveTextContent(
          `You are at your next target Where ${first.commander} is now`,
        ),
      );
      cleanup();

      // Nothing is left there: it is about the stop after it, and once nothing is
      // left of the trip no other system is called the next one.
      const doneIn = (
        ...stops: readonly ExobiologyTargets['stops'][number][]
      ) =>
        Object.fromEntries(
          stops.flatMap(({ targets: planets }) =>
            planets.map(({ body_id }) => [body_id, 'done'] as const),
          ),
        );
      theAccount.has.one = { planet: doneIn(next) };
      render(HomeNow);
      await waitFor(() =>
        expect(
          within(screen.getByTestId('now-flight')).getByRole('heading', {
            level: 2,
          }),
        ).toHaveTextContent(best.system.name),
      );
      cleanup();
      theAccount.has.one = { planet: doneIn(next, best) };
      render(HomeNow);
      await screen.findByTestId('now-next-stop');
      await waitFor(() =>
        expect(screen.getByTestId('now-flight')).not.toHaveTextContent(
          'Next target',
        ),
      );
    });

    it('goes on to the stop after the one where all is sampled, with nothing pressed', async () => {
      keepNextTargets(TARGETS, NOW, first.journal_fid!);
      buildOf(second.journal_fid!, 48);
      const [here, , next] = TARGETS.stops;
      theyAre(seen(first, 0, true));
      const stops = [here, next].map(({ system }) => ({
        system_id64: system.id64,
        system: system.name,
        words: 'To sample',
      }));
      theRoutes.has({ kind: 'trip', stops, commander: first.journal_fid });
      vi.mocked(api.getExobiologySystem).mockResolvedValue({
        system: here.system,
        lived_in: false,
        planets: here.targets.map((target) => ({
          body_id: target.body_id,
          body_name: target.body_name,
          biological_signals: target.biological_signals,
          kinds: [],
          walked: target.walked,
          bonus: target.bonus,
          target: {
            ...target,
            sampled_at: NOW.toISOString(),
            finds: target.finds.map((find) => ({
              ...find,
              sampled_at: NOW.toISOString(),
            })),
          },
          sampled: 1,
          done: false,
        })),
      });
      render(HomeNow);
      const card = await screen.findByTestId('now-flight');
      await waitFor(() =>
        expect(
          within(card).getByRole('heading', { level: 2 }),
        ).toHaveTextContent(next.system.name),
      );
      expect(api.getExobiologySystem).toHaveBeenCalledExactlyOnceWith(
        here.system.id64,
        expect.any(AbortSignal),
      );
      // Of a planet that turned out to have none of it the same is so.
      expect(isOver(nextTargets.read().value, {}, here.system.id64)).toBe(true);
      // EDMC goes on as they jump, or now with one press, and the trip is as it was.
      await fireEvent.click(
        within(card).getByRole('button', {
          name: new RegExp(`^Next stop in EDMC.*: ${next.system.name}$`, 'u'),
        }),
      );
      await waitFor(() => expect(card).toHaveTextContent('Next in EDMC'));
      expect(theRoutes.routes[0]).toMatchObject({ done: 1, stops });
    });

    it('says what they sold and flew on the day, and with nobody in the game that it was the last flight', async () => {
      keepNextTargets(TARGETS, NOW, first.journal_fid!);
      buildOf(second.journal_fid!, 48);
      theyAre({ ...seen(first, 1, true), explored_at: NOW.toISOString() });
      vi.mocked(api.getFlightDays).mockResolvedValue({
        commanders: [second, first].map((one, at) => ({
          commander_id: `id-${at}`,
          journal_fid: one.journal_fid!,
          name: one.commander!,
          days: at ? ['2026-12-15', '2026-12-10'] : ['2026-12-09'],
        })),
        time_zone: 'UTC',
      });
      const day = {
        commander_id: 'id-1',
        time_zone: 'UTC',
        day: '2026-12-15',
        jumps: 12,
        light_years: 500,
        carrier_jumps: 0,
        carried_ly: 0,
        bodies_scanned: 20,
        earned_cr: 1_200_000_000,
        stops: [],
      };
      vi.mocked(api.getFlightDay).mockResolvedValue(day);
      render(HomeNow);
      let card = await screen.findByTestId('now-flight');
      expect(card).toHaveTextContent(`Exploring now · ${first.commander}`);
      await waitFor(() =>
        expect(card).toHaveTextContent(
          /Sold today.*1,200 M.*12 jumps, 500 ly/u,
        ),
      );
      expect(api.getFlightDay).toHaveBeenCalledExactlyOnceWith(
        '2026-12-15',
        'id-1',
        'UTC',
        expect.any(AbortSignal),
      );
      expect(card).not.toHaveTextContent('on the map');
      expect((await axe.run(document.body)).violations).toEqual([]);
      cleanup();
      vi.mocked(api.getFlightDay).mockResolvedValue({ ...day, earned_cr: 0 });
      theyAre(seen(first, 1, false, 14 * 60));
      render(HomeNow);
      card = await screen.findByTestId('now-flight');
      expect(card).toHaveTextContent(
        `Nobody is playing · ${first.commander} flew last`,
      );
      expect(card).toHaveTextContent(
        `where ${first.commander} was 14 hours ago.`,
      );
      await waitFor(() =>
        expect(card).toHaveTextContent(/Flown today.*500 ly.*12 jumps/u),
      );
      // The site is not sent what goods sold for, so it cannot say that nothing was.
      expect(card).not.toHaveTextContent('nothing sold');
      expect(
        within(card).getByRole('link', { name: 'See that flight on the map' }),
      ).toHaveAttribute('href', '/map?log=2026-12-15');
    });

    it('says of a day on a carrier how far it carried them, and never that they flew it', async () => {
      buildOf(second.journal_fid!, 48);
      theyAre({ ...seen(first, 1, true), explored_at: NOW.toISOString() });
      vi.mocked(api.getFlightDays).mockResolvedValue({
        commanders: [
          {
            commander_id: 'id-1',
            journal_fid: first.journal_fid!,
            name: first.commander!,
            days: ['2026-12-15'],
          },
        ],
        time_zone: 'UTC',
      });
      const both = {
        commander_id: 'id-1',
        time_zone: 'UTC',
        day: '2026-12-15',
        jumps: 12,
        light_years: 500,
        carrier_jumps: 2,
        carried_ly: 620,
        bodies_scanned: 0,
        earned_cr: 0,
        stops: [],
      };
      const aboard = { ...both, jumps: 2, light_years: 0 };
      for (const [day, words] of [
        [
          both,
          /Flown today ?500 ly ?500 ly ?12 jumps, 2 of them on a carrier\. Carried 620 ly/u,
        ],
        [aboard, /On a carrier today ?620 ly ?620 ly ?2 jumps/u],
        [
          { ...both, earned_cr: 9_000_000 },
          /Sold today.*12 jumps, 2 of them on a carrier\. Flown 500 ly, carried 620 ly/u,
        ],
        [
          { ...aboard, earned_cr: 9_000_000 },
          /Sold today.*2 jumps on a carrier, 620 ly/u,
        ],
        // The journals do not say where the carrier came from.
        [
          { ...aboard, earned_cr: 9_000_000, carried_ly: 0 },
          /Sold today.*2 jumps on a carrier(?!,)/u,
        ],
      ] as const) {
        vi.mocked(api.getFlightDay).mockResolvedValue(day);
        render(HomeNow);
        const card = await screen.findByTestId('now-flight');
        await waitFor(() =>
          expect(card.textContent!.replace(/\s+/gu, ' ')).toMatch(words),
        );
        if (!day.light_years) expect(card).not.toHaveTextContent('Flown');
        cleanup();
      }
    });

    it('keeps the first steps for who has nothing else yet', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(NO_BUILDS);
      vi.mocked(api.getHaulCarriers).mockResolvedValue({
        ready: true,
        carriers: [],
      });
      vi.mocked(api.getExobiologyMySamples).mockResolvedValue(NO_JOURNALS);
      theyAre(seen(first, 1, false, 60));
      render(HomeNow);
      expect(await screen.findByTestId('now-first-steps')).toBeVisible();
      expect(screen.queryByTestId('now-flight')).toBeNull();
    });

    it('goes on from a search that was kept without its chances', async () => {
      keepNextTargets(TARGETS, NOW, first.journal_fid!);
      const kept = nextTargets.read().value!;
      nextTargets.set({
        ...kept,
        stops: kept.stops.map((stop) => ({
          ...stop,
          planets: stop.planets.map((planet) => ({
            ...planet,
            chance: undefined,
          })),
        })),
      });
      buildOf(second.journal_fid!, 48);
      theyAre(seen(first, 1, true));
      render(HomeNow);
      const card = await screen.findByTestId('now-flight');
      expect(card).toHaveTextContent('Next target');
      expect(card.querySelector('.kit-gauge')).toBeNull();
    });

    it('waits a moment, and no longer, for who plays', async () => {
      buildOf(second.journal_fid!, 48);
      vi.mocked(api.getExobiologyLastSeen).mockReturnValue(never());
      render(HomeNow);
      expect(await screen.findByText('Reading your builds…')).toBeVisible();
      expect(
        await screen.findByTestId('now-build', {}, { timeout: 4000 }),
      ).toBeVisible();
    });

    it('gives no place to what is not worth selling', async () => {
      vi.mocked(api.getExobiologyMySamples).mockResolvedValue({
        ...SAMPLES,
        holdings: [
          { ...together, total_cr: 40_000 },
          { ...first, total_cr: 0 },
          { ...second, total_cr: 40_000 },
        ],
      });
      render(HomeNow);
      await screen.findByTestId('now-build');
      await waitFor(() =>
        expect(screen.queryByText('Reading your journals…')).toBeNull(),
      );
      expect(screen.queryByTestId('now-unsold')).toBeNull();
    });

    it('has a small sum too, where that is only a part of it', async () => {
      const scans = { ...together.scans!, complete: false };
      vi.mocked(api.getExobiologyMySamples).mockResolvedValue({
        ...SAMPLES,
        holdings: [
          { ...together, total_cr: 40_000, scans },
          { ...first, total_cr: 40_000, scans },
          { ...second, total_cr: 0 },
        ],
      });
      render(HomeNow);
      const unsold = await screen.findByTestId('now-unsold');
      expect(unsold).toHaveTextContent('at least 40,000');
      // And the scans in it, as My samples has them.
      expect(unsold).toHaveTextContent('117 M in samples, at least 3.0 M in');
    });
  });

  it('says how far that is from where they are now, and whose place it is', async () => {
    // A system of the list that is neither its first nor where it was looked for.
    const [, , { system }] = TARGETS.stops;
    expect(system.id64).not.toBe(TARGETS.start.id64);
    const seen = (one: { id64: string; name: string }, minutesAgo: number) => ({
      system: one,
      place: TARGETS.places[one.id64],
      seen_at: new Date(NOW.valueOf() - minutesAgo * 60_000).toISOString(),
      source: 'plugin' as const,
    });
    keepNextTargets(TARGETS, NOW);
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(seen(system, 9));
    render(HomeNow);
    const tile = await screen.findByTestId('now-target');
    const [first] = TARGETS.stops;
    const { jumps, ly } = leg(
      TARGETS.places[system.id64],
      TARGETS.places[first.system.id64],
      TARGETS.jump_range_ly,
    );
    await waitFor(() =>
      expect(tile).toHaveTextContent(
        `${jumps} ${jumps === 1 ? 'jump' : 'jumps'} · ${lightYears(ly)}`,
      ),
    );
    expect(within(tile).getByTestId('now-target-from')).toHaveTextContent(
      `From ${system.name}. You were seen there 9 minutes ago. Found near ${TARGETS.start.name}, less than a minute ago`,
    );
    cleanup();
    // Of two it is the one who is picked, or else the one seen last. What is
    // carried is sold from where the one is who carries it.
    const [together, holds, other] = SAMPLES.holdings;
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue({
      ...SAMPLES,
      holdings: [together, holds, { ...other, total_cr: 0 }],
    });
    const of = (whose: typeof holds, where: ReturnType<typeof seen>) => ({
      ...where,
      commander: whose.commander!,
      journal_fid: whose.journal_fid!,
    });
    const commanders = [
      of(other, seen(first.system, 1)),
      of(holds, seen(system, 17)),
    ];
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      ...commanders[0],
      commanders,
    });
    render(HomeNow);
    await waitFor(() =>
      expect(screen.getByTestId('now-target-from')).toHaveTextContent(
        `From ${first.system.name}. ${other.commander} was seen there 1 minute ago.`,
      ),
    );
    expect(await screen.findByTestId('now-sell')).toHaveTextContent(
      `The Pipework, 3,118.5 ly from ${holds.commander}`,
    );
    // Whose samples are looked at moves nothing here; the pick of a place does.
    const from = () => screen.getByTestId('now-target-from');
    commanderShown.set(holds.journal_fid!);
    await tick();
    expect(from()).toHaveTextContent(`From ${first.system.name}.`);
    commanderShown.set('all');
    whosePlace.pick({ fid: holds.journal_fid!, during: '' });
    await waitFor(() =>
      expect(from()).toHaveTextContent(
        `From ${system.name}. ${holds.commander} was seen there 17 minutes ago.`,
      ),
    );
    whosePlace.pick(null);
  });

  it('asks again where to sell once they are somewhere else, and not before', async () => {
    const at = (number: number) => ({
      system: TARGETS.stops[number].system,
      seen_at: NOW.toISOString(),
      source: 'plugin' as const,
    });
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(at(0));
    render(HomeNow);
    await screen.findByTestId('now-sell');
    const lookAgain = async () => {
      const before = vi.mocked(api.getExobiologyLastSeen).mock.calls.length;
      vi.setSystemTime(Date.now() + 60_000);
      // They have been seen: a jump, or a scan where they were.
      fakeChanges.say('place');
      await waitFor(() =>
        expect(
          vi.mocked(api.getExobiologyLastSeen).mock.calls.length,
        ).toBeGreaterThan(before),
      );
    };
    await lookAgain();
    expect(api.getExobiologyWhereToSell).toHaveBeenCalledTimes(1);
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(at(1));
    vi.mocked(api.getExobiologyWhereToSell).mockReturnValue(never());
    await lookAgain();
    await waitFor(() =>
      expect(api.getExobiologyWhereToSell).toHaveBeenCalledTimes(2),
    );
    // What was said stays until the new answer is there.
    expect(screen.getByTestId('now-sell')).toBeInTheDocument();
  });

  it('goes by what was marked and ticked on another device', async () => {
    keepNextTargets(TARGETS, NOW);
    const [first, second] = TARGETS.stops;
    theAccount.has.one = {
      planet: Object.fromEntries(
        first.targets.map((planet) => [planet.body_id, 'skip']),
      ),
      build: { [SITE.market_id]: 'off' },
    };
    render(HomeNow);
    await waitFor(() => {
      expect(screen.getByTestId('now-target')).toHaveTextContent(
        second.system.name,
      );
      expect(screen.getByTestId('now-build')).toHaveTextContent(
        SHIP.site_name!,
      );
    });
  });

  it('says since when the site has not answered, or that the sign-in has ended, on a page left open', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({
      now: NOW,
      toFake: ['Date', 'setInterval', 'clearInterval'],
    });
    render(HomeNow);
    const build = await screen.findByTestId('now-build');
    const line = () => screen.queryByTestId('not-answered');
    const away = (why: unknown = new Error('away')) => {
      vi.mocked(api.getHaul).mockRejectedValue(why);
      vi.mocked(api.getChanges).mockRejectedValue(why);
    };
    // The computer slept: the first question after it is asked in vain.
    away();
    vi.setSystemTime(Date.now() + 8 * 60 * 60_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(line()).toBeNull();
    vi.mocked(api.getHaul).mockResolvedValue(HAUL);
    vi.mocked(api.getChanges).mockImplementation(fakeChanges.answer);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(line()).toBeNull();
    away();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(line()).toBeNull();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(line()).toHaveTextContent('ED-Finder has not answered since');
    away(new ApiError(401, '/api/v1/haul', { detail: 'Sign-in required' }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(line()).toHaveTextContent('Your sign-in has ended');
    expect(
      screen.getByRole('button', { name: 'Sign in again' }),
    ).toBeInTheDocument();
    expect(build).toBeInTheDocument();
  });

  it('goes along with a delivery and a carrier within a beat, and asks little while nothing changes', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({
      now: NOW,
      toFake: ['Date', 'setInterval', 'clearInterval'],
    });
    render(HomeNow);
    await screen.findByTestId('now-build');
    vi.mocked(api.getHaul).mockResolvedValue({
      ...HAUL,
      builds: [{ ...SITE, progress: 0.5 }],
    });
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [{ ...CARRIER, system_name: 'Achenar', jump: null }],
    });
    fakeChanges.tell('haul', 'carriers', 'place', 'pcs');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(screen.getByTestId('now-build')).toHaveTextContent('50%');
    expect(screen.getByTestId('now-carriers')).toHaveTextContent('Achenar');
    vi.mocked(api.getHaul).mockClear();
    vi.mocked(api.getHaulCarriers).mockClear();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(vi.mocked(api.getHaul).mock.calls.length).toBeLessThanOrEqual(4);
    expect(
      vi.mocked(api.getHaulCarriers).mock.calls.length,
    ).toBeLessThanOrEqual(4);
  });

  it('waits for nothing slow, and says what could not be read', async () => {
    vi.mocked(api.getExobiologyMySamples).mockReturnValue(never());
    vi.mocked(api.getHaulCarriers).mockRejectedValue(new Error('down'));
    render(HomeNow);
    expect(await screen.findByTestId('now-build')).toBeVisible();
    expect(screen.getByText('Reading your journals…')).toBeVisible();
    expect(await screen.findByTestId('now-failed')).toHaveTextContent(
      'Could not be read just now: your carriers.',
    );
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [CARRIER],
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('now-carriers')).toBeVisible();
    expect(screen.queryByTestId('now-failed')).toBeNull();
  });

  it('names three things that could not be read in one plain row', async () => {
    const down = new Error('down');
    vi.mocked(api.getHaul).mockRejectedValue(down);
    vi.mocked(api.getHaulCarriers).mockRejectedValue(down);
    vi.mocked(api.getExobiologyMySamples).mockRejectedValue(down);
    render(HomeNow);
    await waitFor(() =>
      expect(screen.getByTestId('now-failed')).toHaveTextContent(
        'Could not be read just now: your builds, your carriers and your journals.',
      ),
    );
  });

  it('leads to the year behind them from 27 December to 15 January, and on no other day', async () => {
    const on = async (day: string, answered = 'now-unsold') => {
      vi.setSystemTime(new Date(day));
      render(HomeNow);
      await screen.findByRole('heading', { name: 'Now' });
      await screen.findByTestId(answered);
      const link = screen.queryByTestId('now-year');
      const said = link && [
        link.textContent?.replace(/\s+/gu, ' ').trim(),
        link.getAttribute('href'),
      ];
      cleanup();
      return said;
    };
    const said = (year: string) => [
      `Your ${year}: how far you flew, what you found and what you built`,
      `/year?of=${year}`,
    ];
    expect(await on('2026-12-26T20:00:00')).toBeNull();
    expect(await on('2026-12-27T08:00:00')).toEqual(said('2026'));
    expect(await on('2027-01-15T20:00:00')).toEqual(said('2026'));
    expect(await on('2027-01-16T08:00:00')).toBeNull();
    expect(await on('2027-12-31T20:00:00')).toEqual(said('2027'));
    // Who has sent no journal has no year behind them here.
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue(NO_JOURNALS);
    expect(await on('2026-12-28T08:00:00', 'now-carriers')).toBeNull();
  });

  describe('the next stop', () => {
    const stops = stopsOf(
      whereToBuy.within_150 as unknown as HaulSellersAnswer,
    );
    it('is not there until some were sent', async () => {
      render(HomeNow);
      await screen.findByTestId('now-build');
      expect(screen.queryByTestId('now-next-stop')).toBeNull();
    });

    it('says where to go and what to buy, and moves on and back', async () => {
      theRoutes.has({ stops });
      render(HomeNow);
      const next = await screen.findByTestId('now-next-stop');
      expect(next).toHaveTextContent(`Your stops Stop 1 of ${stops.length}`);
      expect(next).toHaveTextContent(stops[0].station!);
      expect(next).toHaveTextContent(stops[0].goods![0].name);
      expect(
        within(next).getByRole('button', { name: /^Copy/u }),
      ).toBeVisible();
      expect(within(next).getByRole('link')).toHaveAttribute(
        'href',
        '/build/haul',
      );
      // Taking the stops off is Haul's, where all of them are seen.
      expect(within(next).queryByTestId('route-off')).toBeNull();
      expect(within(next).queryByTestId('route-back')).toBeNull();
      await fireEvent.click(within(next).getByTestId('route-next'));
      await waitFor(() => expect(next).toHaveTextContent(stops[1].station!));
      await fireEvent.click(within(next).getByTestId('route-back'));
      await waitFor(() => expect(next).toHaveTextContent(stops[0].station!));
      expect((await axe.run(document.body)).violations).toEqual([]);
    });

    it('says what has sold out there since, as Haul does', async () => {
      const [{ market_id, goods }] = stops;
      theRoutes.has({ stops });
      theRoutes.soldOut = [
        {
          market_id: market_id!,
          symbol: goods![0].symbol,
          seen_at: new Date(NOW.valueOf() - 20 * 60_000).toISOString(),
        },
      ];
      render(HomeNow);
      const next = await screen.findByTestId('now-next-stop');
      expect(within(next).getByTestId('route-sold-out')).toHaveTextContent(
        `${goods![0].name} sold out 20 minutes ago`,
      );
      await fireEvent.click(within(next).getByTestId('route-next'));
      await waitFor(() => expect(next).toHaveTextContent(stops[1].station!));
      expect(within(next).queryByTestId('route-sold-out')).toBeNull();
    });

    it('is a system of a trip, with what to do there, and the last one can be taken back', async () => {
      const trip = stops.map(({ system, system_id64 }, place) => ({
        system,
        system_id64,
        words: place === stops.length - 1 ? 'Sell the samples' : null,
      }));
      theRoutes.has({ kind: 'trip', stops: trip, done: trip.length - 1 });
      render(HomeNow);
      const next = await screen.findByTestId('now-next-stop');
      expect(next).toHaveTextContent(trip.at(-1)!.system);
      expect(next).toHaveTextContent('Sell the samples');
      expect(within(next).getByRole('link')).toHaveAttribute(
        'href',
        '/map?log=planned',
      );
      await fireEvent.click(within(next).getByRole('button', { name: 'Done' }));
      await waitFor(() =>
        expect(next).toHaveTextContent(`All ${trip.length} done`),
      );
      await fireEvent.click(within(next).getByRole('button', { name: 'Back' }));
      await waitFor(() => expect(next).toHaveTextContent(trip.at(-1)!.system));
    });

    it('is done, and not all of one, when it was the only one', async () => {
      const [{ system, system_id64 }] = stops;
      theRoutes.has({ kind: 'trip', stops: [{ system, system_id64 }] });
      render(HomeNow);
      const next = await screen.findByTestId('now-next-stop');
      await fireEvent.click(within(next).getByRole('button', { name: 'Done' }));
      await waitFor(() =>
        expect(within(next).getByRole('status')).toHaveTextContent(/^Done$/u),
      );
    });

    it('asks after the last stop of a trip whether it ends here, once', async () => {
      const [first, last] = stops.map(({ system, system_id64 }) => ({
        system,
        system_id64,
      }));
      const flown: api.JournalTrip = {
        trip_id: '00000000-0000-4000-8000-000000000046',
        commander_id: 'one',
        journal_fid: ONE.journal_fid,
        name: 'Week out',
        first_day: '2026-12-10',
        last_day: null,
        planned: '00000000-0000-4000-8000-000000000059',
      };
      // Another's trip, and one that was not planned: neither is this one.
      let there: api.JournalTrip[] = [
        { ...flown, trip_id: 'x', journal_fid: TWO.journal_fid },
        { ...flown, trip_id: 'y', planned: null },
      ];
      vi.mocked(api.getTrips).mockImplementation(async () => ({
        ready: true,
        trips: there,
      }));
      vi.mocked(api.endTrip).mockImplementation(async () => {
        there = [{ ...flown, last_day: '2026-12-14' }];
        return there[0];
      });
      theRoutes.commanders = [ONE, TWO];
      theRoutes.has({
        kind: 'trip',
        stops: [first, last],
        done: 2,
        commander: ONE.journal_fid,
      });
      const { unmount } = render(HomeNow);
      await screen.findByTestId('now-build');
      await waitFor(() =>
        expect(api.getTrips).toHaveBeenCalledWith(null, expect.anything()),
      );
      expect(screen.queryByTestId('now-next-stop')).toBeNull();
      unmount();

      there = [flown, ...there];
      render(HomeNow);
      const next = await screen.findByTestId('now-next-stop');
      expect(next).toHaveTextContent(
        '“Week out” is still going in the flight log. End the trip here?',
      );
      expect((await axe.run(document.body)).violations).toEqual([]);
      await fireEvent.click(
        within(next).getByRole('button', { name: 'End it' }),
      );
      await waitFor(() =>
        expect(next).toHaveTextContent('“Week out” has ended.'),
      );
      expect(vi.mocked(api.endTrip).mock.calls[0].slice(0, 2)).toEqual([
        flown.trip_id,
        last.system_id64,
      ]);
      expect(
        within(next).getByRole('link', { name: 'See what came of it' }),
      ).toHaveAttribute('href', `/map?log=${flown.trip_id}`);
    });

    it('is not said again once the list is done', async () => {
      theRoutes.has({ stops, done: stops.length });
      render(HomeNow);
      await screen.findByTestId('now-build');
      expect(screen.queryByTestId('now-next-stop')).toBeNull();
    });

    it('says when a list was sent long ago, and can be taken off here then', async () => {
      theRoutes.has({ stops, sent_at: '2026-11-20T10:00:00Z' });
      render(HomeNow);
      const next = await screen.findByTestId('now-next-stop');
      expect(next).toHaveTextContent('sent on 20 November 2026');
      await fireEvent.click(within(next).getByTestId('route-off'));
      await waitFor(() =>
        expect(screen.queryByTestId('now-next-stop')).toBeNull(),
      );
    });

    it('is said for each of two commanders, by name, and only theirs moves on', async () => {
      theRoutes.commanders = [ONE, TWO];
      theRoutes.has({ stops, commander: ONE.journal_fid });
      theRoutes.has({
        kind: 'trip',
        stops: [{ system_id64: '1', system: 'Sol' }],
        commander: TWO.journal_fid,
      });
      render(HomeNow);
      const [trip, buying] = await screen.findAllByTestId('now-next-stop');
      expect(trip).toHaveTextContent(`Your trip: ${TWO.commander_name}`);
      expect(trip).toHaveTextContent('Sol');
      expect(buying).toHaveTextContent(`Your stops: ${ONE.commander_name}`);
      await fireEvent.click(within(buying).getByTestId('route-next'));
      await waitFor(() => expect(buying).toHaveTextContent(stops[1].station!));
      expect(trip).toHaveTextContent('1 of 1');
      expect((await axe.run(document.body)).violations).toEqual([]);
    });
  });

  describe('where they left off', () => {
    /** Three weeks after both builds were read. */
    const LATER = new Date('2027-01-05T00:20:40Z');
    const total = HAUL.builds.reduce((sum, one) => sum + one.needs.left_t, 0);

    it('is one line after a long trip, and one press goes on with them', async () => {
      vi.setSystemTime(LATER);
      render(HomeNow);
      const left = await screen.findByTestId('now-left-off');
      expect(left).toHaveTextContent(
        /^Where you left off 2 builds, last read 1[34] December 2026, [\d,]+ t to go\./u,
      );
      expect(left).toHaveTextContent(total.toLocaleString('en-GB'));
      expect(left).toHaveTextContent(SITE.site_name!);
      expect(screen.queryByTestId('now-build')).toBeNull();
      expect(screen.queryByTestId('now-first-steps')).toBeNull();
      expect((await axe.run(document.body)).violations).toEqual([]);
      await fireEvent.click(
        within(left).getByRole('button', { name: 'Go on with them' }),
      );
      expect(await screen.findByTestId('now-build')).toHaveTextContent(
        SITE.site_name!,
      );
      expect(screen.queryByTestId('now-left-off')).toBeNull();
      await waitFor(() =>
        expect(theAccount.has.one?.build).toEqual({
          [SITE.market_id]: 'on',
          [SHIP.market_id]: 'on',
        }),
      );
    });

    it('leaves out a first port whose claim has run out, and says which year', async () => {
      vi.setSystemTime(new Date('2027-12-20T00:20:40Z'));
      vi.mocked(api.getHaul).mockResolvedValue({
        ...HAUL,
        builds: [SITE, { ...SHIP, claim_over: true }],
      });
      render(HomeNow);
      const left = await screen.findByTestId('now-left-off');
      expect(left).toHaveTextContent(
        /^Where you left off 1 build, last read 1[34] December 2026, /u,
      );
      expect(left).not.toHaveTextContent(SHIP.site_name!);
    });

    it('goes when they leave them, for good', async () => {
      vi.setSystemTime(LATER);
      render(HomeNow);
      const left = await screen.findByTestId('now-left-off');
      await fireEvent.click(
        within(left).getByRole('button', { name: 'Leave them' }),
      );
      await waitFor(() =>
        expect(screen.queryByTestId('now-left-off')).toBeNull(),
      );
      expect(screen.queryByTestId('now-build')).toBeNull();
    });

    it('stays in hand by itself when it is a port they were at last', async () => {
      vi.setSystemTime(LATER);
      vi.mocked(api.getHaul).mockResolvedValue({
        ...HAUL,
        builds: [{ ...SITE, becomes_port: true, still_on: true }, SHIP],
      });
      render(HomeNow);
      expect(await screen.findByTestId('now-build')).toHaveTextContent(
        SITE.site_name!,
      );
      const left = screen.getByTestId('now-left-off');
      expect(left).toHaveTextContent('1 more build, last read');
      expect(left).not.toHaveTextContent(SITE.site_name!);
      expect(
        within(left).getByRole('button', { name: 'Go on with it' }),
      ).toBeVisible();
    });

    it('is only what was in hand when they went, and only after a fortnight without any', () => {
      const long = { ...SHIP, market_id: 1, read_at: '2026-08-01T10:00:00Z' };
      expect(
        leftOff([SITE, long], {}, LATER)?.builds.map((one) => one.market_id),
      ).toEqual([SITE.market_id]);
      const lately = { ...SHIP, read_at: '2027-01-02T10:00:00Z' };
      expect(leftOff([SITE, lately], {}, LATER)).toBeNull();
      expect(leftOff([SITE], { [SITE.market_id]: true }, LATER)).toBeNull();
      expect(leftOff([], {}, LATER)).toBeNull();
      expect(leftOff(HAUL.builds, {}, NOW)).toBeNull();
    });
  });

  describe('with nothing yet', () => {
    beforeEach(() => {
      vi.mocked(api.getHaul).mockResolvedValue(NO_BUILDS);
      vi.mocked(api.getHaulCarriers).mockResolvedValue({
        ready: true,
        carriers: [],
      });
      vi.mocked(api.getExobiologyMySamples).mockResolvedValue(NO_JOURNALS);
    });

    const waysOf = (steps: HTMLElement) =>
      within(steps)
        .getAllByRole('link')
        .map((link) => [
          link.querySelector('strong')?.textContent,
          link.getAttribute('href'),
        ]);

    it('shows a new member a way to start for each kind of player, then the plugin, and the search', async () => {
      setAuth({
        user: {
          account_id: 'one',
          commander_name: 'Test Commander One',
          is_owner: false,
        },
      });
      render(HomeNow);
      const steps = await screen.findByTestId('now-first-steps');
      expect(steps).toHaveTextContent(
        /Three ways to start\s*Each works now, with nothing to install\./u,
      );
      expect(waysOf(steps)).toEqual([
        ['Find life worth millions', '/exobiology'],
        ['Claim a system', '/find?by=economy&claimable=now'],
        ['Haul for a friend', '/build/haul'],
        ['Then get the plugin', '/account'],
      ]);
      // What the friend has to type.
      expect(steps).toHaveTextContent(
        'Ask them to share their build with Test Commander One.',
      );
      expect(screen.getByRole('form', { name: 'Find a system' })).toBeVisible();
      expect((await axe.run(document.body)).violations).toEqual([]);
    });

    it('has a friend’s build before the others, once one is shared', async () => {
      const shared: HaulSharedBuild = {
        ...SITE,
        owner_name: 'Test Commander Two',
        helping: false,
      };
      const answer = { ...NO_BUILDS, shared: [shared] };
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      render(HomeNow);
      const steps = await screen.findByTestId('now-first-steps');
      const [help] = within(steps).getAllByRole('link');
      expect(help).toHaveTextContent(
        `Help haul Test Commander Two is building ${SITE.site_name}: 16,201 t to go.`,
      );
      expect(help).toHaveAttribute(
        'href',
        `/build/haul?build=${SITE.market_id}`,
      );
      expect(waysOf(steps)).toHaveLength(4);
      expect(steps).not.toHaveTextContent('Haul for a friend');
      expect(steps).not.toHaveTextContent('shared with you');
      expect((await axe.run(document.body)).violations).toEqual([]);
      cleanup();
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answer,
        shared: [shared, { ...shared, market_id: 1 }],
      });
      render(HomeNow);
      expect(await screen.findByTestId('now-first-steps')).toHaveTextContent(
        '1 more build is shared with you.',
      );
    });

    it('sends nobody to a friend’s build that was not read for a fortnight', async () => {
      const shared: HaulSharedBuild = {
        ...SITE,
        read_at: '2026-04-03T20:00:00Z',
        owner_name: 'Test Commander Two',
        helping: false,
      };
      vi.mocked(api.getHaul).mockResolvedValue({
        ...NO_BUILDS,
        shared: [shared],
      });
      render(HomeNow);
      const steps = await screen.findByTestId('now-first-steps');
      expect(steps).toHaveTextContent('Haul for a friend');
      expect(steps).not.toHaveTextContent('Test Commander Two');
    });

    it('asks for the flights once the plugin is there, and does not call the page empty before it knows', async () => {
      vi.mocked(api.getHaul).mockResolvedValue({
        ...NO_BUILDS,
        plugin_seen_at: '2026-12-15T00:00:00Z',
      });
      let answer: (value: ExobiologyMySamples) => void = () => {};
      vi.mocked(api.getExobiologyMySamples).mockReturnValue(
        new Promise((resolve) => (answer = resolve)),
      );
      render(HomeNow);
      expect(await screen.findByText('Plugin: 20 minutes ago')).toBeVisible();
      expect(screen.queryByTestId('now-first-steps')).toBeNull();
      answer(NO_JOURNALS);
      const steps = await screen.findByTestId('now-first-steps');
      expect(waysOf(steps).at(-1)).toEqual([
        'Send your flights too',
        '/account',
      ]);
      expect(steps).not.toHaveTextContent('nothing to install');
    });
  });
});

describe('what a build needs', () => {
  it('is what is still to deliver, once the carriers have all of it', () => {
    const goods = SITE.needs.goods.map((good) => ({ ...good, to_buy: 0 }));
    const { what, goods: most } = mostNeeded({
      ...SITE,
      needs: { ...SITE.needs, goods },
    });
    expect(what).toBe('Still to deliver');
    expect(most.map((one) => one.tonnes)).toEqual([4368, 4302, 4150]);
  });

  it('counts as more only what is still to buy, too', () => {
    const [tea, ...rest] = SITE.needs.goods;
    const { goods: most, more } = mostNeeded({
      ...SITE,
      needs: {
        ...SITE.needs,
        goods: [
          { ...tea, to_buy: 7 },
          ...rest.map((good) => ({ ...good, to_buy: 0 })),
        ],
      },
    });
    expect(most.map((one) => one.tonnes)).toEqual([7]);
    expect(more).toBe(0);
    expect(mostNeeded(SITE).more).toBe(
      SITE.needs.goods.filter((good) => good.to_buy > 0).length - 3,
    );
  });

  it('counts trips in the ship of the commander whose build it is', () => {
    const mine = { ...SITE, journal_fid: 'F2' };
    const [one, two] = [
      { commander_name: 'Test Commander One', hold_size_t: 784 },
      { commander_name: 'Test Commander Two', hold_size_t: 1200 },
    ].map((ship) => ({ ...ship, hold_size_at: '2026-12-14T00:00:00Z' }));
    const my_commanders = [
      { journal_fid: 'F1', commander_name: 'Test Commander One' },
      { journal_fid: 'F2', commander_name: 'Test Commander Two' },
    ];
    const both = { ...HAUL, commanders: [one, two], my_commanders };
    expect(tripsLeft(mine, both)).toEqual({
      trips: Math.ceil(SITE.needs.left_t / 1200),
      hold: 1200,
      whose: 'Test Commander Two',
    });
    // Theirs is a small ship: the other's hauler.
    expect(
      tripsLeft(mine, {
        ...both,
        commanders: [one, { ...two, hold_size_t: 8 }],
      })?.whose,
    ).toBe('Test Commander One');
    // Only one of the two has been seen in a ship: it is that one's.
    expect(
      tripsLeft(mine, {
        ...both,
        commanders: [one],
        hold_size_t: one.hold_size_t,
      }),
    ).toMatchObject({ hold: one.hold_size_t, whose: 'Test Commander One' });
    expect(tripsLeft(SITE, { ...HAUL, hold_size_t: 700 })).toEqual({
      trips: Math.ceil(SITE.needs.left_t / 700),
      hold: 700,
      whose: null,
    });
    expect(tripsLeft(SITE, HAUL)).toBeNull();
  });
});
