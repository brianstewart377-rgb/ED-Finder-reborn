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
import * as api from '$lib/api/client';
import type {
  ExobiologyMySamples,
  ExobiologyTargets,
  HaulAnswer,
  HaulClaim,
} from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { claimMarks, markClaim } from '$lib/features/build/claim-marks';
import {
  keepNextTargets,
  nextTargets,
} from '$lib/features/exobiology/next-targets';
import { saveChoices } from '$lib/features/haul/haul';
import { theRoutes } from '$lib/features/route/__fixtures__/the-routes';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { exobiology } from '$lib/persistence/stores';
import HomeNow from './HomeNowTestHost.svelte';
import { mostNeeded, tripsLeft } from './now';
import haulAnswer from '../../../../cypress/fixtures/journeys/haul/haul.json';
import samples from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import targets from '../../../../cypress/fixtures/journeys/exobiology-high-value.json';
import WHERE from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/api/client', async (original) => ({
  ...(await original<typeof import('$lib/api/client')>()),
  getHaul: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulPace: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyTargets: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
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
    theAccount.clear();
    exobiology.hydrate();
    vi.mocked(api.getHaul).mockResolvedValue(HAUL);
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [CARRIER],
    });
    vi.mocked(api.getHaulPace).mockResolvedValue({
      market_id: SITE.market_id,
      deliveries: [],
    });
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue(SAMPLES);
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
    expect(
      within(build).getByRole('link', { name: 'Where to buy' }),
    ).toHaveAttribute(
      'href',
      `/build/haul?system=${SITE.system_id64}&buy=${SITE.market_id}`,
    );
    expect(
      within(build).getByRole('link', { name: 'Haul, and 1 more build' }),
    ).toHaveAttribute('href', `/build/haul?system=${SITE.system_id64}`);
    // One question for the builds, not one for each.
    expect(api.getHaul).toHaveBeenCalledTimes(1);
  });

  it('says where the carrier is and when it jumps, and what is not sold', async () => {
    render(HomeNow);
    const carrier = await screen.findByTestId('now-carriers');
    expect(carrier).toHaveTextContent('HR 3635');
    expect(carrier).toHaveTextContent(/Jumping to Shinrarta Dezhra at \d\d:35/);
    expect(carrier).toHaveTextContent(
      'ABC-011, Test Commander One, seen 2 hours ago',
    );
    expect(within(carrier).getByRole('link')).toHaveAttribute(
      'href',
      '/build/haul?open=carrier',
    );
    const unsold = await screen.findByTestId('now-unsold');
    // The second commander's journals are the oldest.
    expect(unsold).toHaveTextContent('On board on 30 November, 12:30');
    expect(unsold).toHaveTextContent('120 M');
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
    const [nearest, own] = [...sell.querySelectorAll('p')].map((one) =>
      one.textContent!.replace(/\s+/gu, ' ').trim(),
    );
    expect(nearest).toMatch(
      /^Nearest to sell The Pipework, NGC 5315 Sector PD-S b4-1, 3,118\.5 ly\./u,
    );
    expect(own).toMatch(
      /^Your own port Zhuravleva Landing, CPD-65 2513, .+ seen on \d+ \w+ 2026\./u,
    );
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
    await fireEvent.click(
      await screen.findByRole('button', {
        name: `Next stop in EDMC for ${first.commander}: CPD-65 2513`,
      }),
    );
    await screen.findByText(`Next in EDMC for ${first.commander}`);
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
    expect(unsold).toHaveTextContent('On board on 21 December, 20:00');
    expect(unsold).toHaveTextContent(
      '13 older samples may be sold or lost: part of your journals is missing.',
    );
    expect(unsold).not.toHaveTextContent('at risk');
    await fireEvent.click(
      within(unsold).getByRole('button', { name: 'Bring it up to date' }),
    );
    const panel = document.querySelector('#bring-up-to-date')!;
    expect(panel).toBeVisible();
    expect(panel).toHaveTextContent('Tick Send my exploration to ED-Finder');
    expect((await axe.run(document.body)).violations).toEqual([]);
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

  it('drops the clock of a claim that is no longer the member’s', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({ ...HAUL, first_ports: [CLAIM] });
    claimMarks.hydrate();
    markClaim(CLAIM, { gone: true });
    render(HomeNow);
    await screen.findByTestId('now-build');
    expect(screen.queryByTestId('now-claims')).toBeNull();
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
    await fireEvent.click(within(target).getByTestId('now-copy-target'));
    expect(writeText).toHaveBeenCalledWith(second.system.name);
    expect(await within(target).findByText('Copied')).toBeVisible();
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

  describe('with nothing yet', () => {
    beforeEach(() => {
      vi.mocked(api.getHaul).mockResolvedValue(NO_BUILDS);
      vi.mocked(api.getHaulCarriers).mockResolvedValue({
        ready: true,
        carriers: [],
      });
      vi.mocked(api.getExobiologyMySamples).mockResolvedValue(NO_JOURNALS);
    });

    it('shows a new member the three things to do first, and the search', async () => {
      render(HomeNow);
      const steps = await screen.findByTestId('now-first-steps');
      expect(steps).toHaveTextContent('Three things to do first');
      expect(
        within(steps)
          .getAllByRole('link')
          .map((link) => [
            link.querySelector('strong')?.textContent,
            link.getAttribute('href'),
          ]),
      ).toEqual([
        ['Get the plugin', '/account'],
        ['Bring your journals', '/account'],
        ['Find a system', '/find?by=economy'],
      ]);
      expect(screen.getByRole('form', { name: 'Find a system' })).toBeVisible();
      expect((await axe.run(document.body)).violations).toEqual([]);
    });

    it('ticks what is done, and does not call the page empty before it knows', async () => {
      vi.mocked(api.getHaul).mockResolvedValue({
        ...NO_BUILDS,
        plugin_seen_at: '2026-12-15T00:00:00Z',
      });
      let answer: (value: ExobiologyMySamples) => void = () => {};
      vi.mocked(api.getExobiologyMySamples).mockReturnValue(
        new Promise((resolve) => (answer = resolve)),
      );
      render(HomeNow);
      expect(
        await screen.findByText('Plugin last heard from 20 minutes ago'),
      ).toBeVisible();
      expect(screen.queryByTestId('now-first-steps')).toBeNull();
      answer(NO_JOURNALS);
      const steps = await screen.findByTestId('now-first-steps');
      expect(within(steps).getAllByText('Done.')).toHaveLength(1);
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
    expect(tripsLeft(SITE, { ...HAUL, hold_size_t: 700 })).toEqual({
      trips: Math.ceil(SITE.needs.left_t / 700),
      hold: 700,
      whose: null,
    });
    expect(tripsLeft(SITE, HAUL)).toBeNull();
  });
});
