// Fill a carrier, load by load, on the Haul page: a Coriolis as a system's
// first port, planned, with the site's own answers for what is still to buy
// and for each load the page makes of it (fixtures/journeys/haul/loads.json).
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type { HaulAnswer, HaulCarrier, HaulTable } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import {
  ONE as FIRST,
  theRoutes,
  TWO as SECOND,
} from '$lib/features/route/__fixtures__/the-routes';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import {
  colonyProjects,
  commanderShown,
  planLinks,
} from '$lib/persistence/stores';
import haul from '../../../../cypress/fixtures/journeys/haul/haul.json';
import told from '../../../../cypress/fixtures/journeys/haul/loads.json';
import whereToBuy from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';
import HaulBoard from './HaulBoardTestHost.svelte';
import {
  FACILITIES,
  PLAN_SYSTEM,
  cargoFigures,
  planRecord,
  untouched,
} from './__fixtures__/plans';
import { countPlanned } from './build-marks';
import { goodsKey } from './load-to-buy';

vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  getHaul: vi.fn(),
  getHaulCarriers: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getHaulSites: vi.fn(),
  getHaulSellers: vi.fn(),
  getHaulSellersOfGoods: vi.fn(),
  getHaulSellersTogether: vi.fn(),
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  getPlanCargoFigures: vi.fn(),
  getPlanSystem: vi.fn(),
  getV3PlanCatalogue: vi.fn(),
  listV3PlanBodies: vi.fn(),
  autocompleteSystems: vi.fn(),
  getPluginKeys: vi.fn(),
  getCarrierLink: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

const NOW = '2026-12-15T00:20:40Z';
const NOTHING: HaulTable = { goods: [], left_t: 0, to_buy_t: 0 };
const [ONE, TWO] = haul.carriers.map((one) => ({
  ...one,
  capacity_t: 25_000,
  read_at: '2026-12-14T21:20:40Z',
})) as unknown as HaulCarrier[];
const PORT = { ...untouched()[0], facility_id: 'coriolis_station' };

/** The site's own answers, by the goods they are for. */
const ANSWERS = new Map(
  [told.still_to_buy, ...Object.values(told.loads)].map(({ goods, answer }) => [
    goodsKey(
      Object.entries(goods).map(([symbol, to_buy]) => ({ symbol, to_buy })),
    ),
    answer,
  ]),
);

/** What each commander's ship holds. */
let ships: HaulAnswer['commanders'] = [];

async function openLoads(...carriers: HaulCarrier[]): Promise<HTMLElement> {
  vi.mocked(api.getHaul).mockResolvedValue({
    ...(haul as unknown as HaulAnswer),
    builds: [],
    together: NOTHING,
    carriers,
    commanders: ships,
  });
  render(HaulBoard, { system: PLAN_SYSTEM });
  await screen.findByTestId(`haul-plan-${PORT.site_id}`);
  await fireEvent.click(screen.getByTestId('haul-fit-open'));
  return screen.findByTestId('haul-fit-panel');
}
/** The same, for the first carrier alone. */
async function openOne(): Promise<HTMLElement> {
  const panel = await openLoads(ONE, TWO);
  await fireEvent.click(
    screen.getByTestId(`haul-fit-carrier-${ONE.carrier_id}`),
  );
  return panel;
}
const load = (carrier: HaulCarrier) =>
  screen.getByTestId(`haul-load-${carrier.carrier_id}`);
const sum = (carrier: HaulCarrier) =>
  within(load(carrier)).getByTestId('haul-load-sum');

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  vi.resetAllMocks();
  localStorage.clear();
  theAccount.clear();
  ships = [];
  planLinks.set({});
  commanderShown.set('all');
  const record = planRecord([PORT]);
  colonyProjects.set({
    version: 3,
    state: { projects: { [record.id]: record } },
  });
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated: true,
    loading: false,
    user: { account_id: 'account-one', commander_name: null, is_owner: false },
    ownerClaimAvailable: false,
    error: null,
  });
  vi.mocked(api.getHaulSites).mockResolvedValue({
    sites: [],
    claims: [],
    my_commanders: [],
  });
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [],
  });
  vi.mocked(api.getV3PlanCatalogue).mockResolvedValue({
    rulebook_release: '',
    facilities: FACILITIES,
  });
  vi.mocked(api.getPlanCargoFigures).mockResolvedValue(cargoFigures());
  vi.mocked(api.getPluginKeys).mockResolvedValue([]);
  theRoutes.clear();
  vi.mocked(api.getCarrierLink).mockResolvedValue({
    available: false,
    links: [],
    recent_seconds_left: 0,
  } as unknown as Awaited<ReturnType<typeof api.getCarrierLink>>);
  // Only what the site's own file has an answer for: a load of any other
  // goods is a mistake.
  vi.mocked(api.getHaulSellersOfGoods).mockImplementation(async (goods) => {
    const answer = ANSWERS.get(goodsKey(goods));
    if (!answer) throw new Error(`Nobody asks for ${goodsKey(goods)}`);
    return answer;
  });
  await countPlanned([PORT.site_id], true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a site bigger than a carrier', () => {
  it('is so many loads, and the first says what to buy and where', async () => {
    await openOne();
    await waitFor(() =>
      expect(sum(ONE)).toHaveTextContent('24,660 t to buy, 1 stop'),
    );
    expect(screen.getByTestId('haul-loads-count')).toHaveTextContent(
      '3 loads to finish the site, with 69,993 t to buy.',
    );
    expect(within(load(ONE)).getByRole('heading')).toHaveTextContent(
      'Load 1: Test Commander One',
    );
    expect(within(load(ONE)).getByTestId('haul-load-room')).toHaveTextContent(
      '24,660 t free, with 340 t for the site aboard, as of',
    );
    const stops = within(load(ONE)).getByTestId('haul-stops');
    expect(stops.children).toHaveLength(1);
    expect(stops).toHaveTextContent(/Steel\s*19,396 t\s*Aluminium\s*5,264 t/u);
    const { violations } = await axe.run(screen.getByTestId('haul-loads'), {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(violations).toEqual([]);
  });

  it('sends its own stops to EDMC, and opens Where to buy on them', async () => {
    await openOne();
    await waitFor(() => expect(sum(ONE)).toHaveTextContent('1 stop'));
    await fireEvent.click(await within(load(ONE)).findByTestId('edmc-send'));
    expect(await within(load(ONE)).findByTestId('edmc-sent')).toHaveTextContent(
      'In EDMC: stop 1 of 1 is next.',
    );
    const [sent] = theRoutes.routes;
    expect(sent.stops.map((stop) => stop.market_id)).toEqual(
      told.loads.one.answer.stops.map((stop) => stop.station.market_id),
    );
    const asked = vi.mocked(api.getHaulSellersOfGoods).mock.calls.length;
    await fireEvent.click(within(load(ONE)).getByTestId('haul-load-where'));
    const where = screen.getByTestId('haul-where-panel');
    expect(where).toBeVisible();
    expect(where).toHaveTextContent('Load 1 for Test Commander One');
    // The answer the load has already: nothing is asked again.
    expect(within(where).getByTestId('haul-stops').children).toHaveLength(1);
    expect(within(where).queryByTestId('haul-where-stale')).toBeNull();
    expect(api.getHaulSellersOfGoods).toHaveBeenCalledTimes(asked);
    await fireEvent.click(screen.getByTestId('haul-back-to-loads'));
    expect(screen.getByTestId('haul-fit-panel')).toBeVisible();
  });

  it('ends at its last stop where it is a load whose carrier is nowhere known, and not at the build', async () => {
    theRoutes.commanders = [FIRST];
    vi.mocked(api.getHaulSellersOfGoods).mockResolvedValue(
      whereToBuy.within_150 as never,
    );
    await openOne();
    const line = await within(load(ONE)).findByTestId('haul-stops-order');
    expect(line).toHaveTextContent(
      /^In the order of the shortest way: [\d.]+ ly from stop 1\./u,
    );
    await fireEvent.click(within(load(ONE)).getByTestId('haul-load-where'));
    expect(
      within(screen.getByTestId('haul-where-panel')).getByTestId(
        'haul-stops-order',
      ),
    ).toHaveTextContent(line.textContent!);
  });

  it('is for its own carrier in Where to buy too: two commanders do not share it out', async () => {
    theRoutes.commanders = [FIRST, SECOND];
    ships = [FIRST, SECOND].map(({ commander_name }) => ({
      commander_name,
      hold_size_t: 1_232,
      hold_size_at: NOW,
    }));
    await openOne();
    await waitFor(() => expect(sum(ONE)).toHaveTextContent('1 stop'));
    await fireEvent.click(within(load(ONE)).getByTestId('haul-load-where'));
    const where = within(screen.getByTestId('haul-where-panel'));
    expect(await where.findAllByTestId('edmc-for')).toHaveLength(2);
    expect(where.queryByTestId('haul-where-stale')).toBeNull();
    expect(where.queryByTestId('haul-share-it')).toBeNull();
    expect(where.queryByTestId('haul-share-out')).toBeNull();
    // Nor can it end anywhere else, here or on its card.
    expect(screen.queryByTestId('haul-end')).toBeNull();
  });

  it('has its stops in the order of the way from who loads to their carrier', async () => {
    // The stations are of another recorded search: four, in three systems.
    const four = whereToBuy.within_150;
    const at = (name: string) => {
      const { station } = four.stations.find(
        (one) => one.station.system_name === name,
      )!;
      const id64 = station.system_id64 as keyof typeof four.places;
      return { system_id64: id64, place: four.places[id64] };
    };
    theRoutes.commanders = [SECOND, FIRST];
    ships = [FIRST, SECOND].map(({ commander_name }) => ({
      commander_name,
      hold_size_t: 1_232,
      hold_size_at: NOW,
    }));
    vi.mocked(api.getHaulSellersOfGoods).mockResolvedValue(four as never);
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [
        {
          carrier_id: ONE.carrier_id,
          callsign: ONE.callsign,
          commander_name: ONE.commander_name,
          system_name: 'Alioth',
          ...at('Alioth'),
        },
      ],
    } as never);
    const seen = (
      { journal_fid, commander_name }: typeof FIRST,
      name: string,
    ) => ({
      journal_fid,
      commander: commander_name,
      system: { id64: at(name).system_id64, name },
      place: at(name).place,
      seen_at: NOW,
    });
    const commanders = [seen(SECOND, 'Alioth'), seen(FIRST, 'Sol')];
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      ...commanders[0],
      commanders,
    } as never);
    const words =
      "In the order of the shortest way from Sol to Test Commander One's carrier in Alioth: 175.7 ly once through. It takes 13 trips of 1,232 t.";
    const [furukawa, daedalus, crosby, stillman] = four.stops.map(
      ({ station }) => station.market_id,
    );
    const order = [furukawa, daedalus, stillman, crosby];
    await openOne();
    await waitFor(() => expect(sum(ONE)).toHaveTextContent('4 stops'));
    await waitFor(() =>
      expect(
        within(load(ONE)).getByTestId('haul-stops-order'),
      ).toHaveTextContent(words),
    );
    // Where to buy of this load says the same, and neither shares it out.
    await fireEvent.click(within(load(ONE)).getByTestId('haul-load-where'));
    const where = screen.getByTestId('haul-where-panel');
    expect(within(where).getByTestId('haul-stops-order')).toHaveTextContent(
      words,
    );
    expect(within(where).queryByTestId('haul-share-it')).toBeNull();
    await fireEvent.click(await within(load(ONE)).findByTestId('edmc-send'));
    await waitFor(() => expect(theRoutes.routes).toHaveLength(1));
    const [sent] = theRoutes.routes;
    expect(sent.commander).toBe(FIRST.journal_fid);
    expect(sent.stops.map((stop) => stop.market_id)).toEqual([
      ...order,
      Number(ONE.carrier_id),
    ]);
  });

  it('is told by tonnes alone when the stations cannot be looked up', async () => {
    vi.mocked(api.getHaulSellersOfGoods).mockRejectedValue(
      new ApiError(503, '/api/v1/haul/sellers/goods', {}),
    );
    await openOne();
    expect(await screen.findByTestId('haul-loads-problem')).toHaveTextContent(
      'The stations could not be looked up',
    );
    expect(sum(ONE)).toHaveTextContent(/^24,660 t to buy$/u);
    // Then no load of its own is asked for.
    const whole = goodsKey(
      Object.entries(told.still_to_buy.goods).map(([symbol, to_buy]) => ({
        symbol,
        to_buy,
      })),
    );
    for (const [goods] of vi.mocked(api.getHaulSellersOfGoods).mock.calls)
      expect(goodsKey(goods)).toBe(whole);
  });
});

describe('two carriers', () => {
  it('get a load each, with no good in both, and one can be taken by itself', async () => {
    await openLoads(ONE, { ...TWO, read_at: '2026-12-10T00:00:00Z' });
    await waitFor(() =>
      expect(sum(ONE)).toHaveTextContent('24,372 t to buy, 1 stop'),
    );
    await waitFor(() =>
      expect(sum(TWO)).toHaveTextContent('24,778 t to buy, 1 stop'),
    );
    expect(screen.getByTestId('haul-loads-count')).toHaveTextContent(
      '3 loads to finish the site',
    );
    // How old each one's figures are, and what to do about old ones.
    const old = 'Open Carrier Management in the game';
    expect(load(ONE)).not.toHaveTextContent(old);
    expect(load(TWO)).toHaveTextContent(
      /as of 10 Dec 2026, 00:00\. *Open Carrier/u,
    );
    const button = screen.getByTestId(`haul-fit-carrier-${ONE.carrier_id}`);
    expect(screen.getByTestId('haul-fit-carrier-all')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await fireEvent.click(button);
    // The other's goods stay taken off; this one fills itself.
    await waitFor(() => expect(sum(ONE)).toHaveTextContent('24,660 t to buy'));
    expect(screen.queryByTestId(`haul-load-${TWO.carrier_id}`)).toBeNull();
  });

  it('each send their stops to the commander whose carrier it is, and ask nothing', async () => {
    theRoutes.commanders = [FIRST, SECOND];
    await openLoads(ONE, TWO);
    for (const [carrier, commander] of [
      [ONE, FIRST],
      [TWO, SECOND],
    ] as const) {
      await waitFor(() => expect(sum(carrier)).toHaveTextContent('1 stop'));
      const send = await within(load(carrier)).findByTestId('edmc-send');
      // Nothing of theirs goes, and whose it is stands above.
      expect(load(carrier)).not.toHaveTextContent('In the place of');
      expect(load(carrier)).not.toHaveTextContent('For another commander');
      await fireEvent.click(send);
      expect(
        await within(load(carrier)).findByTestId('edmc-sent'),
      ).toHaveTextContent(`${commander.commander_name}: stop 1 of 1 is next.`);
      expect(within(load(carrier)).queryByTestId('edmc-for')).toBeNull();
      expect(within(load(carrier)).queryByTestId('edmc-too')).toBeNull();
    }
    expect(theRoutes.routes.map((one) => one.commander)).toEqual([
      SECOND.journal_fid,
      FIRST.journal_fid,
    ]);
    // The first load's is still there.
    expect(within(load(ONE)).getByTestId('edmc-sent')).toBeVisible();
  });

  it('share nothing out while it is not known how much one can hold', async () => {
    await openLoads(ONE, { ...TWO, capacity_t: null });
    expect(await screen.findByTestId('haul-fit-not-shared')).toHaveTextContent(
      'Haul does not know how much each can hold',
    );
    expect(screen.queryByTestId('haul-fit-carrier-all')).toBeNull();
    expect(screen.queryByTestId(`haul-load-${TWO.carrier_id}`)).toBeNull();
  });
});
