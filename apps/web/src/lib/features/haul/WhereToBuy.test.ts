import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type {
  HaulOffer,
  HaulSellersAnswer,
  HaulStation,
  HaulStop,
  HaulStopGood,
  HaulTable,
  MyRoutes,
  RouteStop,
} from '$lib/api/client';
import { parseId64 } from '$lib/domain/id64';
import {
  spanshRecords,
  type SpanshGood,
  type SpanshStation,
} from './__fixtures__/real-sites';
import { goto } from '$app/navigation';
import { stopsOf } from '$lib/features/route/my-route.svelte';
import told from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';
import {
  rememberOptions,
  rememberSearch,
  rememberedOptions,
  tonnes,
} from './haul';
import { forgetStations, keptStations } from './kept-stations';
import WhereToBuy from './WhereToBuyTestHost.svelte';

vi.mock('$lib/api/client', () => ({
  getHaulSellers: vi.fn(),
  getHaulSellersTogether: vi.fn(),
  autocompleteSystems: vi.fn(),
  getMyRoute: vi.fn(),
  sendMyRoute: vi.fn(),
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({ user: { account_id: 'account-a' } }) };
});

// EDDI's first real depot list (tests/fixtures/haul): what is still to buy.
const depot = readFileSync(
  resolve(
    process.cwd(),
    '../../tests/fixtures/haul/eddi-colonisation-samples.jsonl',
  ),
  'utf8',
)
  .trim()
  .split('\n')
  .map(
    (line) =>
      JSON.parse(line) as {
        event: string;
        ResourcesRequired?: {
          Name: string;
          Name_Localised: string;
          RequiredAmount: number;
          ProvidedAmount: number;
        }[];
      },
  )
  .find((event) => event.event === 'ColonisationConstructionDepot')!;
const toBuy = depot
  .ResourcesRequired!.filter(
    (good) => good.RequiredAmount > good.ProvidedAmount,
  )
  .map((good) => ({
    symbol: good.Name.slice(1, -'_name;'.length).toLowerCase(),
    name: good.Name_Localised,
    tonnes: good.RequiredAmount - good.ProvidedAmount,
  }));

const NOW = new Date();
const DAY = 24 * 60 * 60 * 1000;
const systems = spanshRecords();
const sol = systems.find((system) => system.name === 'Sol')!;
const alioth = systems.find((system) => system.name === 'Alioth')!;

function pad(station: SpanshStation): string | null {
  const pads = station.landingPads ?? {};
  if (pads.large) return 'L';
  if (pads.medium) return 'M';
  if (pads.small) return 'S';
  return null;
}

// What the site answers for a build in Alioth, 150 ly reach, large pad: the
// stations are Sol's real ones, at the real distance between the two.
function answerFor(): HaulSellersAnswer {
  const ly = Math.hypot(
    sol.coords.x - alioth.coords.x,
    sol.coords.y - alioth.coords.y,
    sol.coords.z - alioth.coords.z,
  );
  const offers = (sol.stations ?? [])
    .filter((station) => station.market && pad(station) === 'L')
    .map((station) => {
      const offer: HaulOffer = {
        market_id: station.id,
        station_name: station.name,
        station_type: station.type ?? null,
        system_id64: String(sol.id64),
        system_name: sol.name,
        distance_ly: ly,
        distance_to_arrival_ls: station.distanceToArrival ?? null,
        largest_pad: pad(station),
        market_updated_at: station.market!.updateTime,
        old:
          NOW.valueOf() - new Date(station.market!.updateTime).valueOf() >
          30 * DAY,
      };
      const goods = new Map(
        station
          .market!.commodities.filter(
            (good) => good.supply > 0 && good.buyPrice > 0,
          )
          .map((good) => [good.symbol.toLowerCase(), good]),
      );
      return { offer, goods };
    });
  const goods = toBuy.map((want) => ({
    symbol: want.symbol,
    name: want.name,
    to_buy: want.tonnes,
    sellers: offers
      .filter(({ goods: stock }) => stock.has(want.symbol))
      .map(({ offer, goods: stock }) => ({
        station: offer,
        price: stock.get(want.symbol)!.buyPrice,
        supply: stock.get(want.symbol)!.supply,
        enough: stock.get(want.symbol)!.supply >= want.tonnes,
      }))
      .sort(
        (a, b) =>
          Number(b.enough) - Number(a.enough) ||
          (a.station.distance_to_arrival_ls ?? Infinity) -
            (b.station.distance_to_arrival_ls ?? Infinity),
      )
      .slice(0, 5),
  }));
  // The fewest stops, the plain way: the biggest cover each time.
  const left = new Map(toBuy.map((want) => [want.symbol, want.tonnes]));
  const names = new Map(toBuy.map((want) => [want.symbol, want.name]));
  const stops: HaulStop[] = [];
  const unused = [...offers];
  while (left.size && stops.length < 5 && unused.length) {
    const cover = (stock: Map<string, SpanshGood>) =>
      [...left].reduce(
        (sum, [symbol, tonnes]) =>
          sum + Math.min(stock.get(symbol)?.supply ?? 0, tonnes),
        0,
      );
    unused.sort((a, b) => cover(b.goods) - cover(a.goods));
    if (cover(unused[0].goods) === 0) break;
    const { offer, goods: stock } = unused.shift()!;
    const took: HaulStopGood[] = [];
    for (const [symbol, tonnes] of [...left]) {
      const supply = stock.get(symbol)?.supply ?? 0;
      if (!supply) continue;
      took.push({
        symbol,
        name: names.get(symbol) ?? null,
        tonnes: Math.min(supply, tonnes),
        short: supply < tonnes,
      });
      if (supply >= tonnes) left.delete(symbol);
      else left.set(symbol, tonnes - supply);
    }
    stops.push({
      station: offer,
      tonnes: took.reduce((sum, good) => sum + good.tonnes, 0),
      goods: took,
    });
  }
  // The stations the plain way: those with any of what is wanted, the most
  // goods they have enough of first, then the most tonnes, then the nearest.
  const stations: HaulStation[] = offers
    .map(({ offer, goods: stock }) => {
      const here = toBuy
        .filter((want) => stock.has(want.symbol))
        .map((want) => {
          const good = stock.get(want.symbol)!;
          return {
            symbol: want.symbol,
            name: want.name,
            price: good.buyPrice,
            supply: good.supply,
            to_buy: want.tonnes,
            enough: good.supply >= want.tonnes,
            tonnes: Math.min(good.supply, want.tonnes),
          };
        })
        .sort(
          (a, b) => Number(b.enough) - Number(a.enough) || b.tonnes - a.tonnes,
        );
      const matches = here.filter((good) => good.enough).length;
      return {
        station: offer,
        matches,
        partial: here.length - matches,
        covered_t: here.reduce((sum, good) => sum + good.tonnes, 0),
        goods: here,
      };
    })
    .filter((row) => row.goods.length > 0)
    .sort(
      (a, b) =>
        b.matches - a.matches ||
        b.covered_t - a.covered_t ||
        (a.station.distance_to_arrival_ls ?? Infinity) -
          (b.station.distance_to_arrival_ls ?? Infinity) ||
        a.station.market_id - b.station.market_id,
    );
  return {
    market_id: 3954301442,
    system_name: alioth.name,
    radius_ly: 150,
    pad: 'L',
    cheapest_first: false,
    hide_old: false,
    only_enough: false,
    no_surface: false,
    max_arrival_ls: null,
    near_id64: null,
    near_name: null,
    markets_as_of: '2026-11-29T02:10:00Z',
    position_known: true,
    goods,
    stops,
    stations,
    not_covered: [...left].map(([symbol, tonnes]) => ({
      symbol,
      name: names.get(symbol) ?? null,
      tonnes,
      short: false,
    })),
  };
}

const answer = answerFor();

// What the build still needs, as the Haul page has it: the same real list.
const needs: HaulTable = {
  goods: toBuy.map((want) => ({
    symbol: want.symbol,
    name: want.name,
    required: want.tonnes,
    provided: 0,
    left: want.tonnes,
    carrier: null,
    to_buy: want.tonnes,
  })),
  left_t: toBuy.reduce((sum, want) => sum + want.tonnes, 0),
  to_buy_t: toBuy.reduce((sum, want) => sum + want.tonnes, 0),
  trips: null,
};
const SITE = 3954301442;
/** A carrier in a real system, as the last stop of what is bought for it. */
const CARRIER: RouteStop = {
  system_id64: parseId64('3932277478106'),
  system: 'Shinrarta Dezhra',
  market_id: 3700000011,
  station: 'ABC-011',
};

async function findStations(): Promise<HTMLElement> {
  await fireEvent.click(screen.getByTestId('haul-find'));
  return screen.findByTestId('haul-sellers');
}

describe('where to buy', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    vi.mocked(api.getHaulSellers).mockResolvedValue(answer);
    // A site that has no place for stops yet: nothing is offered.
    vi.mocked(api.getMyRoute).mockResolvedValue(undefined);
  });
  afterEach(() => cleanup());

  it('sends the stops to EDMC only when that is pressed, and marks the one that is next', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue({ routes: [], commanders: [] });
    vi.mocked(api.sendMyRoute).mockImplementation(async (_, sent) => ({
      routes: [
        {
          route_id: '00000000-0000-4000-8000-000000000056',
          kind: sent.kind,
          stops: sent.stops,
          done: 0,
          sent_at: '2026-12-23T14:00:00Z',
        },
      ],
      commanders: [],
    }));
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const send = await screen.findByTestId('edmc-send');
    expect(api.sendMyRoute).not.toHaveBeenCalled();
    await fireEvent.click(send);
    expect(await screen.findByTestId('edmc-sent')).toHaveTextContent(
      `stop 1 of ${answer.stops.length} is next`,
    );
    const [account, { kind, stops }] = vi.mocked(api.sendMyRoute).mock.calls[0];
    expect(kind).toBe('buying');
    expect(account).toBe('account-a');
    expect(
      stops.map((stop) => [stop.market_id, stop.station, stop.goods?.length]),
    ).toEqual(
      answer.stops.map(({ station, goods }) => [
        station.market_id,
        station.station_name,
        goods.length,
      ]),
    );
    expect(screen.queryByTestId('edmc-send')).toBeNull();
    expect(
      screen.getByTestId('haul-stops').querySelector('li'),
    ).toHaveTextContent('Next');
  });

  it('keeps its place in the list once the first of two building sites is full', async () => {
    const [full, left] = [1, 2].map((market_id) => ({
      system_id64: '10477373803',
      system: 'Sol',
      market_id,
      station: `Test Site ${market_id}`,
      goods: [],
    }));
    vi.mocked(api.getMyRoute).mockResolvedValue({
      routes: [
        {
          route_id: '00000000-0000-4000-8000-000000000056',
          kind: 'buying',
          stops: stopsOf(answer, [full, left]),
          done: 1,
          sent_at: '2026-12-23T14:00:00Z',
        },
      ],
      commanders: [],
    });
    render(WhereToBuy, { marketId: SITE, needs, bringTo: [left] });
    await findStations();
    expect(await screen.findByTestId('edmc-sent')).toHaveTextContent(
      // EDMC still has the full one next: it is said, and does not count.
      'In EDMC: Sol is next, then stop 2 of 2.',
    );
    expect(screen.queryByTestId('edmc-send')).toBeNull();
    const [first, second] = screen.getByTestId('haul-stops').children;
    expect(first).toHaveTextContent('Done');
    expect(second).toHaveTextContent('Next');
  });

  it('sends one station of the many to EDMC, with what to buy there', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue({ routes: [], commanders: [] });
    vi.mocked(api.sendMyRoute).mockResolvedValue({
      routes: [],
      commanders: [],
    });
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const [row] = answer.stations;
    const goods = await screen.findByTestId(
      `haul-station-goods-${row.station.market_id}`,
    );
    await fireEvent.click(
      await within(goods).findByRole('button', {
        name: `Next stop in EDMC: ${row.station.system_name}`,
      }),
    );
    const [, { kind, stops }] = vi.mocked(api.sendMyRoute).mock.lastCall!;
    expect(kind).toBe('trip');
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({
      system_id64: row.station.system_id64,
      put_in: true,
    });
    const first = row.goods[0];
    expect(stops[0].words).toMatch(
      new RegExp(
        `^Buy at ${row.station.station_name}: ${first.name} ${tonnes(first.tonnes)}`,
        'u',
      ),
    );
  });

  it('says beside the station that was pressed why it was not sent, and nowhere else', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue({ routes: [], commanders: [] });
    vi.mocked(api.sendMyRoute).mockRejectedValue(new Error('no answer'));
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const { market_id } = answer.stations[1].station;
    const goods = await screen.findByTestId(`haul-station-goods-${market_id}`);
    await fireEvent.click(
      await within(goods).findByRole('button', { name: /^Next stop in EDMC/u }),
    );
    const said = await within(goods).findByRole('alert');
    expect(said).toHaveTextContent('The site did not answer. Try again.');
    expect(screen.getAllByRole('alert')).toEqual([said]);
  });

  it('says at a stop that was sent what has sold out there since the market it goes by', async () => {
    const found = told.within_150 as unknown as HaulSellersAnswer;
    vi.mocked(api.getHaulSellers).mockResolvedValue(found);
    const sent = stopsOf(found);
    const gone = (at: number, minutes: number) => ({
      market_id: sent[at].market_id!,
      symbol: sent[at].goods![0].symbol,
      seen_at: new Date(
        Date.parse(found.stops[at].station.market_updated_at) +
          minutes * 60_000,
      ).toISOString(),
    });
    vi.mocked(api.getMyRoute).mockResolvedValue({
      routes: [
        {
          route_id: '00000000-0000-4000-8000-000000000056',
          kind: 'buying',
          stops: sent,
          done: 0,
          sent_at: NOW.toISOString(),
        },
      ],
      commanders: [],
      // The shelf of the first was filled again before the search.
      soldOut: [gone(0, -5), gone(1, 5)],
    });
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const said = await screen.findByTestId('route-sold-out');
    expect(said).toHaveTextContent(`${sent[1].goods![0].name} sold out`);
    expect(said.closest('li')).toHaveTextContent(sent[1].station!);
  });

  it('offers no sending to a site that has no place for the stops yet', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    expect(screen.queryByTestId('edmc-send')).toBeNull();
  });

  it('asks nothing until Find stations, then large pads within 50 ly of the build', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    expect(await screen.findByTestId('haul-where-start')).toBeTruthy();
    expect(api.getHaulSellers).not.toHaveBeenCalled();
    await findStations();
    expect(vi.mocked(api.getHaulSellers).mock.calls[0].slice(0, 2)).toEqual([
      SITE,
      {
        pad: 'L',
        reach: 50,
        cheapestFirst: false,
        hideOld: false,
        onlyEnough: false,
        noSurface: false,
        maxArrivalLs: null,
        nearId64: null,
      },
    ]);
    expect(screen.getByTestId('haul-pad-L')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('link', { name: 'Spansh' })).toHaveAttribute(
      'href',
      'https://spansh.co.uk',
    );
    expect(screen.getByTestId('haul-where-summary')).toHaveTextContent(
      'Stations within 150 ly of the build, with a large pad.',
    );
  });

  describe('looking by itself', () => {
    const opened = (more: object = {}) => ({
      marketId: SITE,
      needs,
      shown: true,
      ...more,
    });

    it('looks when its panel is opened, with the options picked last, and not while it is shut', async () => {
      rememberOptions({ ...rememberedOptions(), pad: 'M', reach: 150 });
      const { rerender } = render(WhereToBuy, opened({ shown: false }));
      await tick();
      expect(api.getHaulSellers).not.toHaveBeenCalled();
      await rerender(opened());
      // The stops are what the panel shows: the options are folded away.
      await screen.findByTestId('haul-stops');
      expect(api.getHaulSellers).toHaveBeenCalledTimes(1);
      expect(vi.mocked(api.getHaulSellers).mock.calls[0]).toEqual([
        SITE,
        expect.objectContaining({ pad: 'M', reach: 150, nearId64: null }),
      ]);
      expect(screen.getByTestId('haul-criteria')).not.toHaveAttribute('open');
      expect(screen.queryByTestId('haul-where-start')).toBeNull();
    });

    it('asks nothing again within ten minutes, and does after them', async () => {
      const kept = (minutes: number) =>
        rememberSearch(SITE, {
          answer,
          searchedAt: new Date(Date.now() - minutes * 60_000).toISOString(),
        });
      kept(9);
      const first = render(WhereToBuy, opened());
      await tick();
      expect(screen.getByTestId('haul-stops')).toBeInTheDocument();
      expect(api.getHaulSellers).not.toHaveBeenCalled();
      first.unmount();

      kept(11);
      render(WhereToBuy, opened());
      await waitFor(() => expect(api.getHaulSellers).toHaveBeenCalledTimes(1));
    });

    it('looks again once what is needed has changed, however lately it looked', async () => {
      rememberSearch(SITE, { answer, searchedAt: new Date().toISOString() });
      const [first, ...rest] = needs.goods;
      const less = [
        { ...first, left: first.left - 1, to_buy: first.to_buy - 1 },
      ];
      render(
        WhereToBuy,
        opened({ needs: { ...needs, goods: [...less, ...rest] } }),
      );
      await waitFor(() => expect(api.getHaulSellers).toHaveBeenCalledTimes(1));
    });

    it('leaves its stops alone while they are being flown, and looks again after the last', async () => {
      rememberSearch(SITE, { answer, searchedAt: '2026-01-01T00:00:00Z' });
      const list = (done: number) => ({
        routes: [
          {
            route_id: '00000000-0000-4000-8000-000000000056',
            kind: 'buying' as const,
            stops: stopsOf(answer),
            done,
            sent_at: '2026-12-23T14:00:00Z',
          },
        ],
        commanders: [],
      });
      vi.mocked(api.getMyRoute).mockResolvedValue(list(0));
      const { rerender, unmount } = render(
        WhereToBuy,
        opened({ shown: false }),
      );
      await screen.findByTestId('edmc-sent');
      await rerender(opened());
      await tick();
      expect(api.getHaulSellers).not.toHaveBeenCalled();
      unmount();

      vi.mocked(api.getMyRoute).mockResolvedValue(list(answer.stops.length));
      const again = render(WhereToBuy, opened({ shown: false }));
      await screen.findByTestId('edmc-sent');
      await again.rerender(opened());
      await waitFor(() => expect(api.getHaulSellers).toHaveBeenCalledTimes(1));
    });

    it('waits until it is known what is in EDMC, on a page that is loaded afresh', async () => {
      rememberSearch(SITE, { answer, searchedAt: '2026-01-01T00:00:00Z' });
      let known: (routes: MyRoutes) => void = () => {};
      vi.mocked(api.getMyRoute).mockReturnValue(
        new Promise((done) => (known = done)),
      );
      render(WhereToBuy, opened());
      await tick();
      expect(api.getHaulSellers).not.toHaveBeenCalled();
      known({
        routes: [
          {
            route_id: '00000000-0000-4000-8000-000000000056',
            kind: 'buying',
            // The carrier it was all for has jumped since.
            stops: stopsOf(answer, [CARRIER]),
            done: 1,
            sent_at: '2026-12-23T14:00:00Z',
          },
        ],
        commanders: [],
      });
      await screen.findByTestId('edmc-sent');
      await tick();
      expect(api.getHaulSellers).not.toHaveBeenCalled();
    });

    it('looks all the same when what is in EDMC cannot be read', async () => {
      vi.mocked(api.getMyRoute).mockRejectedValue(
        new ApiError(502, 'a page', null),
      );
      render(WhereToBuy, opened());
      await waitFor(() => expect(api.getHaulSellers).toHaveBeenCalledTimes(1));
    });

    it('says that it is looking again, and not to press for it', async () => {
      rememberSearch(SITE, { answer, searchedAt: new Date().toISOString() });
      vi.mocked(api.getHaulSellers).mockReturnValue(new Promise(() => {}));
      const [first, ...rest] = needs.goods;
      const more = [
        { ...first, left: first.left + 1, to_buy: first.to_buy + 1 },
      ];
      render(
        WhereToBuy,
        opened({ needs: { ...needs, goods: [...more, ...rest] } }),
      );
      expect(await screen.findByTestId('haul-where-again')).toHaveTextContent(
        'Looking again…',
      );
      expect(screen.queryByTestId('haul-where-stale')).toBeNull();
    });

    it('looks near the same place again for a day, and then from the build', async () => {
      const near = {
        ...answer,
        near_id64: CARRIER.system_id64,
        near_name: CARRIER.system,
        places: {
          ...answer.places,
          [String(CARRIER.system_id64)]: { x: 1, y: 2, z: 3 },
        },
      };
      const kept = (hours: number) =>
        rememberSearch(SITE, {
          answer: near,
          searchedAt: new Date(Date.now() - hours * 3_600_000).toISOString(),
        });
      const from = () => vi.mocked(api.getHaulSellers).mock.calls.at(-1)?.[1];
      kept(23);
      const first = render(WhereToBuy, opened());
      await waitFor(() =>
        expect(from()).toHaveProperty('nearId64', CARRIER.system_id64),
      );
      first.unmount();
      kept(25);
      render(WhereToBuy, opened());
      await waitFor(() => expect(api.getHaulSellers).toHaveBeenCalledTimes(2));
      expect(from()).toHaveProperty('nearId64', null);
    });

    it('opens the options when it was not answered, to look again by hand', async () => {
      vi.mocked(api.getHaulSellers).mockRejectedValueOnce(
        new ApiError(502, 'a page', null),
      );
      render(WhereToBuy, opened());
      expect(await screen.findByTestId('haul-where-problem')).toHaveTextContent(
        'could not be reached',
      );
      expect(screen.getByTestId('haul-criteria')).toHaveAttribute('open');
      await findStations();
      expect(screen.queryByTestId('haul-where-problem')).toBeNull();
    });

    it('asks nothing when nothing is left to buy', async () => {
      render(WhereToBuy, opened({ needs: { ...needs, goods: [] } }));
      await tick();
      expect(api.getHaulSellers).not.toHaveBeenCalled();
    });
  });

  it('searches for the ticked builds together when no build is named, and says so', async () => {
    vi.mocked(api.getHaulSellersTogether).mockResolvedValue({
      ...answer,
      market_id: null,
      system_name: 'Test System',
    });
    const counted = [SITE, SITE + 1];
    render(WhereToBuy, { marketId: null, needs, counted });
    expect(await screen.findByTestId('haul-where-start')).toBeTruthy();
    expect(
      within(screen.getByTestId('haul-where')).getByLabelText(/Search near/),
    ).toBeTruthy();
    expect(screen.getByText(/system of the newest ticked build/)).toBeTruthy();
    await findStations();
    expect(api.getHaulSellers).not.toHaveBeenCalled();
    expect(
      vi.mocked(api.getHaulSellersTogether).mock.calls[0].slice(0, 2),
    ).toEqual([
      counted,
      {
        pad: 'L',
        reach: 50,
        cheapestFirst: false,
        hideOld: false,
        onlyEnough: false,
        noSurface: false,
        maxArrivalLs: null,
        nearId64: null,
      },
    ]);
    expect(screen.getByTestId('haul-where-summary')).toHaveTextContent(
      'Stations within 150 ly of Test System, with a large pad.',
    );
  });

  it('keeps the search for the ticked builds apart from any one build’s, and says when they changed', async () => {
    vi.mocked(api.getHaulSellersTogether).mockResolvedValue({
      ...answer,
      market_id: null,
    });
    const first = render(WhereToBuy, {
      marketId: null,
      needs,
      counted: [SITE],
    });
    await findStations();
    first.unmount();
    // The same panel opened again shows the last search at once, with nothing asked.
    vi.mocked(api.getHaulSellersTogether).mockClear();
    render(WhereToBuy, { marketId: null, needs, counted: [SITE] });
    expect(await screen.findByTestId('haul-sellers')).toBeTruthy();
    expect(api.getHaulSellersTogether).not.toHaveBeenCalled();
    cleanup();
    // One build's panel has no search of its own yet: it is not the ticked builds'.
    render(WhereToBuy, { marketId: SITE, needs });
    expect(await screen.findByTestId('haul-where-start')).toBeTruthy();
    cleanup();
    // What the ticked builds need changed since: it says so.
    const changed: HaulTable = {
      ...needs,
      goods: needs.goods.map((good) => ({ ...good, to_buy: good.to_buy + 1 })),
    };
    render(WhereToBuy, { marketId: null, needs: changed, counted: [SITE] });
    expect(await screen.findByTestId('haul-where-stale')).toHaveTextContent(
      'The ticked builds, or what they need, have changed since',
    );
  });

  it('lists each good’s stations, says which are short or old, and which have none', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    const table = await findStations();
    const sold = answer.goods.filter((good) => good.sellers.length > 0);
    const unsold = answer.goods.filter((good) => good.sellers.length === 0);
    expect(sold.length).toBeGreaterThan(0);
    expect(within(table).getAllByRole('row')).toHaveLength(
      1 +
        unsold.length +
        sold.reduce((sum, good) => sum + good.sellers.length, 0),
    );
    expect(within(table).getAllByText(/^None within \d+ ly$/)).toHaveLength(
      unsold.length,
    );
    const short = sold
      .flatMap((good) => good.sellers)
      .filter((seller) => !seller.enough);
    expect(within(table).queryAllByText(/\(not enough\)/)).toHaveLength(
      short.length,
    );
    const old = sold
      .flatMap((good) => good.sellers)
      .filter((seller) => seller.station.old);
    expect(within(table).queryAllByText('may be out of date')).toHaveLength(
      old.length,
    );
  });

  it('leads with a table of stations, the one with most goods first, and says how many goods each has', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const table = screen.getByTestId('haul-stations');
    expect(answer.stations.length).toBeGreaterThan(1);
    const rows = within(table)
      .getAllByRole('row')
      .filter((row) =>
        row.getAttribute('data-testid')?.match(/^haul-station-\d+$/),
      );
    expect(rows).toHaveLength(answer.stations.length);
    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual(
      answer.stations.map((row) => `haul-station-${row.station.market_id}`),
    );
    const first = answer.stations[0];
    expect(rows[0]).toHaveTextContent(first.station.station_name);
    expect(rows[0]).toHaveTextContent(
      `${first.matches} of ${answer.goods.length}`,
    );
    // The stations that are the most matches come first.
    const matches = answer.stations.map((row) => row.matches);
    expect(matches).toEqual([...matches].sort((a, b) => b - a));
    // Every column Raven shows is there.
    for (const column of [
      'Station',
      'Pad',
      'Enough of',
      'System',
      'Distance',
      'From the star',
      'Market',
    ])
      expect(
        within(table).getByRole('columnheader', { name: column }),
      ).toBeTruthy();
    expect(rows[0]).toHaveTextContent(first.station.system_name ?? '');
  });

  it('writes each good and how much the station has on the station’s own row', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const row = answer.stations.find((found) => found.partial > 0)!;
    expect(row).toBeTruthy();
    const goods = screen.getByTestId(
      `haul-station-goods-${row.station.market_id}`,
    );
    // Open at once: nobody has to press anything to see what is there.
    expect(goods).toBeTruthy();
    for (const good of row.goods) {
      const chip = within(goods)
        .getByText(good.name ?? good.symbol)
        .closest('li') as HTMLElement;
      expect(chip).toHaveTextContent(`${good.supply.toLocaleString()} t`);
      expect(chip).toHaveTextContent(`${good.price.toLocaleString()} cr`);
    }
    // A good it only has some of looks different from one it has enough of.
    const short = row.goods.filter((good) => !good.enough);
    expect(goods.querySelectorAll('.chip.short')).toHaveLength(short.length);
    // The station's own name still opens and closes its goods.
    const toggle = within(
      screen.getByTestId(`haul-station-${row.station.market_id}`),
    ).getByRole('button', {
      name: (name) => name.includes(row.station.station_name),
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByTestId(`haul-station-goods-${row.station.market_id}`),
    ).toBeNull();
    await fireEvent.click(toggle);
    expect(
      screen.getByTestId(`haul-station-goods-${row.station.market_id}`),
    ).toBeTruthy();
  });

  it('says which markets a player looked at since, to the minute, and that they are not Spansh’s', async () => {
    const [seen, other] = answer.stations.map((row) => row.station);
    const live = {
      ...seen,
      live: true,
      old: false,
      market_updated_at: new Date(Date.now() - 12.5 * 60_000).toISOString(),
    };
    const newer = structuredClone(answer);
    for (const row of [...newer.stations, ...newer.stops])
      if (row.station.market_id === seen.market_id) row.station = live;
    vi.mocked(api.getHaulSellers).mockResolvedValue(newer);
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    expect(
      screen.getByTestId(`haul-station-${seen.market_id}`),
    ).toHaveTextContent('seen 12 minutes ago');
    expect(
      screen.getByTestId(`haul-station-${other.market_id}`),
    ).not.toHaveTextContent('ago');
    expect(screen.getByTestId('haul-where-summary')).toHaveTextContent(
      ', and from players since.',
    );
    if (newer.stops.some((stop) => stop.station === live))
      expect(screen.getByTestId('haul-stops')).toHaveTextContent(
        'Seen 12 minutes ago',
      );
  });

  it('names Spansh alone while every market is as its file had it', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    expect(screen.getByTestId('haul-where-summary')).not.toHaveTextContent(
      'players',
    );
  });

  it('collapses and expands every station’s goods at once', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const all = screen.getByTestId('haul-toggle-all');
    expect(all).toHaveTextContent('Collapse all');
    await fireEvent.click(all);
    expect(screen.queryByTestId(/^haul-station-goods-/)).toBeNull();
    expect(all).toHaveTextContent('Expand all');
    await fireEvent.click(all);
    for (const row of answer.stations)
      expect(
        screen.getByTestId(`haul-station-goods-${row.station.market_id}`),
      ).toBeTruthy();
  });

  it('lists what is still to buy at the top, and folds the options away once a search is kept', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    const buying = screen.getByTestId('haul-buying');
    for (const want of toBuy)
      expect(buying).toHaveTextContent(want.name ?? want.symbol);
    const criteria = screen.getByTestId('haul-criteria') as HTMLDetailsElement;
    expect(criteria.open).toBe(true);
    await findStations();
    expect(criteria.open).toBe(false);
    expect(within(criteria).getByText('Change options')).toBeTruthy();
  });

  it('shrinks what is still to buy to one line once there is an answer, and it can be opened', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    // Before a search it is written out, as a list of goods.
    expect(screen.getByTestId('haul-buying').tagName).toBe('DIV');
    await findStations();
    const folded = screen.getByTestId('haul-buying') as HTMLDetailsElement;
    expect(folded.tagName).toBe('DETAILS');
    expect(folded.open).toBe(false);
    const total = toBuy.reduce((sum, want) => sum + want.tonnes, 0);
    expect(
      within(folded).getByText(
        `Still to buy: ${toBuy.length} goods, ${total.toLocaleString()} t`,
      ),
    ).toBeTruthy();
    // The goods are in it, out of sight until it is opened with its summary.
    const names = toBuy.map((want) => want.name ?? want.symbol);
    for (const name of names)
      expect(within(folded).getByText(name)).not.toBeVisible();
    await fireEvent.click(
      within(folded).getByText(/^Still to buy: \d+ goods?, /),
    );
    expect(folded.open).toBe(true);
    for (const name of names)
      expect(within(folded).getByText(name)).toBeVisible();
  });

  it('can list the nearest first, and back to the most goods', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const listed = () =>
      within(screen.getByTestId('haul-stations'))
        .getAllByRole('row')
        .map((row) => row.getAttribute('data-testid'))
        .filter((id): id is string => /^haul-station-\d+$/.test(id ?? ''))
        .map((id) => Number(id.slice('haul-station-'.length)));
    const best = answer.stations.map((row) => row.station.market_id);
    expect(listed()).toEqual(best);
    await fireEvent.click(screen.getByTestId('haul-order-near'));
    expect(screen.getByTestId('haul-order-near')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const near = listed();
    const far = (id: number) =>
      answer.stations.find((row) => row.station.market_id === id)!.station
        .distance_to_arrival_ls ?? Infinity;
    expect(near).toHaveLength(best.length);
    expect(near.map(far)).toEqual([...near.map(far)].sort((a, b) => a - b));
    await fireEvent.click(screen.getByTestId('haul-order-goods'));
    expect(listed()).toEqual(best);
  });

  it('says which markets may be out of date in the stations table', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const old = answer.stations.filter((row) => row.station.old);
    const rows = within(screen.getByTestId('haul-stations')).queryAllByText(
      'may be out of date',
    );
    expect(rows).toHaveLength(old.length);
  });

  it('keeps the by-good list behind a button', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const details = screen.getByTestId('haul-by-good') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details).toHaveTextContent('By good');
    expect(within(details).getByTestId('haul-sellers')).toBeTruthy();
  });

  it('asks for a new search when the kept one was made before stations were listed', async () => {
    const { stations: _stations, ...before } = answer;
    void _stations;
    vi.mocked(api.getHaulSellers).mockResolvedValue(
      before as unknown as HaulSellersAnswer,
    );
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    expect(screen.getByTestId('haul-where-before-stations')).toBeTruthy();
    expect(screen.queryByTestId('haul-stations')).toBeNull();
    expect(screen.getByTestId('haul-sellers')).toBeTruthy();
  });

  it('lists the fewest stops in order, naming each good to buy there, and what they leave', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const items = within(screen.getByTestId('haul-stops')).getAllByRole(
      'listitem',
    );
    const stops = items.filter((item) => item.querySelector('.stop-head'));
    expect(answer.stops.length).toBeGreaterThan(0);
    expect(
      stops.map((item) => item.querySelector('strong')?.textContent),
    ).toEqual(answer.stops.map((stop) => stop.station.station_name));
    answer.stops.forEach((stop, index) => {
      for (const good of stop.goods) {
        expect(stops[index]).toHaveTextContent(good.name ?? good.symbol);
        expect(stops[index]).toHaveTextContent(
          `${good.tonnes.toLocaleString()} t`,
        );
      }
    });
    if (answer.not_covered.length > 0)
      expect(screen.getByTestId('haul-not-covered')).toHaveTextContent(
        answer.not_covered[0].name ?? answer.not_covered[0].symbol,
      );
    else expect(screen.queryByTestId('haul-not-covered')).toBeNull();
  });

  it("has a one-press copy beside each station's system: at the stops and in the stations table", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>();
    writeText.mockResolvedValue();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    // Each stop: the system it is in, to set as a destination.
    const stops = within(screen.getByTestId('haul-stops'))
      .getAllByRole('listitem')
      .filter((item) => item.querySelector('.stop-head'));
    expect(answer.stops.length).toBeGreaterThan(0);
    answer.stops.forEach((stop, index) => {
      expect(stop.station.system_name).toBeTruthy();
      expect(
        within(
          stops[index].querySelector('.stop-head') as HTMLElement,
        ).getByTestId('copy-text'),
      ).toHaveAccessibleName(`Copy ${stop.station.system_name}`);
    });
    const [first] = answer.stops;
    await fireEvent.click(
      within(stops[0].querySelector('.stop-head') as HTMLElement).getByTestId(
        'copy-text',
      ),
    );
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(first.station.system_name),
    );
    // Each row of the stations table has one too, for that row's system.
    const rows = within(screen.getByTestId('haul-stations'))
      .getAllByRole('row')
      .filter((row) => row.querySelector('td'));
    const withCopy = rows.filter((row) =>
      within(row).queryByTestId('copy-text'),
    );
    expect(withCopy.length).toBeGreaterThan(0);
    for (const row of withCopy) {
      const name = within(row)
        .getByTestId('copy-text')
        .getAttribute('aria-label')
        ?.replace(/^Copy /u, '');
      expect(name).toBeTruthy();
      expect(row).toHaveTextContent(name as string);
    }
  });

  it('says where the rest of each good the stops miss can be had: in reach, further out, or nowhere', async () => {
    // Three goods the stops leave uncovered, with real stations from the
    // answer: one sold in reach by stations that are not stops, one sold only
    // beyond the reach searched, and one nowhere within 500 ly.
    const sold = answer.goods.filter((good) => good.sellers.length > 0);
    expect(sold.length).toBeGreaterThanOrEqual(3);
    const [near, far, nowhere] = sold;
    const elsewhere = [
      {
        symbol: near.symbol,
        name: near.name,
        tonnes: 19,
        within_ly: 50,
        sellers: near.sellers
          .slice(0, 2)
          .map((seller, index) => ({ ...seller, enough: index === 0 })),
      },
      {
        symbol: far.symbol,
        name: far.name,
        tonnes: 45539,
        within_ly: 150,
        sellers: [far.sellers[0]],
      },
      {
        symbol: nowhere.symbol,
        name: nowhere.name,
        tonnes: 81,
        within_ly: null,
        sellers: [],
      },
    ];
    vi.mocked(api.getHaulSellers).mockResolvedValue({
      ...answer,
      radius_ly: 50,
      not_covered: elsewhere.map((one) => ({
        symbol: one.symbol,
        name: one.name,
        tonnes: one.tonnes,
        short: true,
      })),
      elsewhere,
    });
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    expect(
      screen.getByRole('heading', { name: 'Not at these stops' }),
    ).toBeTruthy();
    // The one-line "not covered" gives way to the list.
    expect(screen.queryByTestId('haul-not-covered')).toBeNull();
    const rows = within(screen.getByTestId('haul-elsewhere'));
    expect(
      rows
        .getAllByTestId(/^haul-elsewhere-/u)
        .map((row) => row.querySelector('strong')?.textContent),
    ).toEqual(elsewhere.map((one) => one.name ?? one.symbol));

    const inReach = screen.getByTestId(`haul-elsewhere-${near.symbol}`);
    // Somewhere else to get it has its system to copy too.
    expect(within(inReach).getAllByTestId('copy-text')[0]).toHaveAccessibleName(
      /^Copy .+/u,
    );
    expect(inReach).toHaveTextContent('19 t');
    expect(inReach).not.toHaveTextContent('None within');
    for (const seller of elsewhere[0].sellers) {
      expect(inReach).toHaveTextContent(seller.station.station_name);
      expect(inReach).toHaveTextContent(
        `${seller.supply.toLocaleString()} t in stock`,
      );
    }
    // The station with too little for all of it is marked, the other is not.
    const chips = [...inReach.querySelectorAll('.seller')];
    expect(chips.map((chip) => chip.classList.contains('short'))).toEqual([
      false,
      true,
    ]);

    const beyond = screen.getByTestId(`haul-elsewhere-${far.symbol}`);
    expect(beyond).toHaveTextContent('45,539 t');
    expect(beyond).toHaveTextContent(
      `None within 50 ly. The nearest${far.sellers[0].enough ? ' with enough' : ''}:`,
    );
    expect(beyond).toHaveTextContent(far.sellers[0].station.station_name);

    const none = screen.getByTestId(`haul-elsewhere-${nowhere.symbol}`);
    expect(none).toHaveTextContent('81 t');
    expect(none).toHaveTextContent('No station within 500 ly sells it');
    expect(none.querySelector('.seller')).toBeNull();
  });

  it('marks the member’s own ports as theirs, wherever a station is named', async () => {
    const first = render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    // Nobody's claim: nothing is marked, nor in an answer kept from before
    // the site said whose systems they are.
    expect(screen.queryAllByText('yours')).toHaveLength(0);
    first.unmount();
    localStorage.clear();

    vi.mocked(api.getHaulSellers).mockResolvedValue({
      ...answer,
      own_systems: [String(sol.id64)],
    });
    const { container } = render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const named = [
      ...container.querySelectorAll<HTMLElement>('.station-row'),
      ...container.querySelectorAll<HTMLElement>('.haul-stops .stop-head'),
    ];
    expect(named.length).toBeGreaterThan(answer.stops.length);
    for (const one of named)
      expect(within(one).getByText('yours')).toBeInTheDocument();
  });

  it('still says where each good can be had when no station in reach sells anything', async () => {
    const [first] = answer.goods.filter((good) => good.sellers.length > 0);
    vi.mocked(api.getHaulSellers).mockResolvedValue({
      ...answer,
      radius_ly: 50,
      stops: [],
      stations: [],
      not_covered: [
        { symbol: first.symbol, name: first.name, tonnes: 300, short: true },
      ],
      elsewhere: [
        {
          symbol: first.symbol,
          name: first.name,
          tonnes: 300,
          within_ly: 500,
          sellers: [first.sellers[0]],
        },
      ],
    });
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    expect(screen.getByTestId('haul-stops-none')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Further out' })).toBeTruthy();
    expect(
      screen.getByTestId(`haul-elsewhere-${first.symbol}`),
    ).toHaveTextContent(first.sellers[0].station.station_name);
  });

  it('names the answers one level under the panel’s own heading, skipping none', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    // Once there is an answer "Still to buy" is folded away, so the answers are
    // the first headings seen under the panel's own. A screen reader that jumps
    // by heading level must not meet a level-four heading straight after a
    // level-two one.
    expect(answer.stops.length).toBeGreaterThan(0);
    expect(
      screen.getByRole('heading', { name: 'Fewest stops', level: 3 }),
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: 'Stations', level: 3 }),
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 4 })).toBeNull();
  });

  it('sends the options picked, and remembers them and the answer next time', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await fireEvent.click(screen.getByTestId('haul-pad-M'));
    await fireEvent.click(screen.getByTestId('haul-reach-150'));
    await fireEvent.click(screen.getByTestId('haul-only-enough'));
    await fireEvent.click(screen.getByTestId('haul-no-surface'));
    await fireEvent.click(screen.getByTestId('haul-cheapest'));
    await fireEvent.click(screen.getByTestId('haul-hide-old'));
    await fireEvent.change(screen.getByTestId('haul-arrival'), {
      target: { value: '1000' },
    });
    expect(api.getHaulSellers).not.toHaveBeenCalled();
    await findStations();
    expect(vi.mocked(api.getHaulSellers).mock.calls[0][1]).toEqual({
      pad: 'M',
      reach: 150,
      cheapestFirst: true,
      hideOld: true,
      onlyEnough: true,
      noSurface: true,
      maxArrivalLs: 1000,
      nearId64: null,
    });
    cleanup();
    render(WhereToBuy, { marketId: SITE, needs });
    // The last answer is shown again without asking the site.
    expect(await screen.findByTestId('haul-sellers')).toBeTruthy();
    expect(api.getHaulSellers).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('haul-where-summary')).toHaveTextContent(
      'You searched',
    );
    expect(screen.queryByTestId('haul-where-stale')).toBeNull();
    expect(screen.getByTestId('haul-pad-M')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('haul-reach-150')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    for (const box of [
      'haul-only-enough',
      'haul-no-surface',
      'haul-cheapest',
      'haul-hide-old',
    ])
      expect(screen.getByTestId(box)).toBeChecked();
    expect(screen.getByTestId('haul-arrival')).toHaveValue('1000');
  });

  it('measures from another system when one is picked', async () => {
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [
        {
          id64: parseId64(String(sol.id64)),
          name: sol.name,
          x: sol.coords.x,
          y: sol.coords.y,
          z: sol.coords.z,
        },
      ],
    } as Awaited<ReturnType<typeof api.autocompleteSystems>>);
    render(WhereToBuy, { marketId: SITE, needs });
    await fireEvent.input(
      screen.getByRole('combobox', { name: /Search near/ }),
      { target: { value: 'Sol' } },
    );
    await fireEvent.click(await screen.findByRole('option', { name: /Sol/ }));
    await findStations();
    expect(vi.mocked(api.getHaulSellers).mock.calls[0][1]).toMatchObject({
      nearId64: String(sol.id64),
    });
  });

  it('searches near the member’s own carrier in one press, where its place is known', async () => {
    vi.mocked(api.getHaulSellers).mockResolvedValue(answer);
    const [sol] = spanshRecords();
    const carrier = (
      carrier_id: string,
      place: api.HaulCarrierPlace['place'],
    ) => ({
      carrier_id,
      callsign: 'AAA-000',
      system_id64: String(sol.id64),
      system_name: sol.name,
      place,
    });
    render(WhereToBuy, {
      marketId: SITE,
      needs,
      carriers: [carrier('1', sol.coords), carrier('2', null)],
    });
    expect(screen.queryByTestId('haul-near-carrier-2')).toBeNull();
    const near = screen.getByTestId('haul-near-carrier-1');
    expect(near).toHaveTextContent(`Near your carrier, in ${sol.name}`);
    await fireEvent.click(near);
    expect(near).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('combobox', { name: /Search near/ })).toHaveValue(
      sol.name,
    );
    await findStations();
    expect(vi.mocked(api.getHaulSellers).mock.calls[0][1]).toMatchObject({
      nearId64: String(sol.id64),
    });
  });

  it('says when the build’s needs have changed since the last search', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    cleanup();
    const delivered = {
      ...needs,
      goods: needs.goods.map((good, index) =>
        index === 0 ? { ...good, to_buy: good.to_buy - 1 } : good,
      ),
    };
    render(WhereToBuy, { marketId: SITE, needs: delivered });
    expect(await screen.findByTestId('haul-where-stale')).toBeTruthy();
  });

  it('keeps another build’s search apart', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    cleanup();
    render(WhereToBuy, { marketId: SITE + 1, needs });
    expect(await screen.findByTestId('haul-where-start')).toBeTruthy();
    expect(screen.queryByTestId('haul-sellers')).toBeNull();
  });

  it('says so while it is not ready, or when the place is not known', async () => {
    vi.mocked(api.getHaulSellers).mockRejectedValue(
      new ApiError(503, '/api/v1/haul/builds/1/sellers', {
        detail: 'Haul is not ready on this site yet.',
      }),
    );
    render(WhereToBuy, { marketId: 1, needs });
    await fireEvent.click(screen.getByTestId('haul-find'));
    expect(await screen.findByTestId('haul-where-not-ready')).toBeTruthy();
    cleanup();
    vi.mocked(api.getHaulSellers).mockResolvedValue({
      ...answer,
      position_known: false,
      goods: [],
      stops: [],
      stations: [],
      not_covered: [],
    });
    render(WhereToBuy, { marketId: 2, needs });
    await fireEvent.click(screen.getByTestId('haul-find'));
    expect(await screen.findByTestId('haul-where-unplaced')).toHaveTextContent(
      "this build's system",
    );
  });

  it('says the site could not be reached rather than showing an error page', async () => {
    vi.mocked(api.getHaulSellers).mockRejectedValue(
      new ApiError(
        530,
        '/api/v1/haul/builds/1/sellers',
        '<!DOCTYPE html><html><body>Error 1033</body></html>',
      ),
    );
    render(WhereToBuy, { marketId: 1, needs });
    await fireEvent.click(screen.getByTestId('haul-find'));
    expect(await screen.findByTestId('haul-where-problem')).toHaveTextContent(
      'The site could not be reached. Try again in a minute.',
    );
  });
});

describe('a long flight in from the star', () => {
  // The site's own answers, looked for around Sol among real stations
  // (tests/test_haul_sellers.py holds the file to the code).
  const four = told.within_150 as unknown as HaulSellersAnswer;
  const one = told.one_stop_more as unknown as HaulSellersAnswer;
  const taken = told.one_stop_more_taken as unknown as HaulSellersAnswer;
  const needsOf = (found: HaulSellersAnswer, more = 0): HaulTable => ({
    ...needs,
    goods: found.goods.map((good) => ({
      symbol: good.symbol,
      name: good.name,
      required: good.to_buy + more,
      provided: 0,
      left: good.to_buy + more,
      carrier: null,
      to_buy: good.to_buy + more,
    })),
  });
  const far = (station: HaulOffer) =>
    (station.distance_to_arrival_ls ?? 0) > 10_000;
  const marks = (within: Element) =>
    within.querySelectorAll('[data-long-flight]').length;
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    vi.mocked(api.getHaulSellers).mockResolvedValue(four);
  });
  afterEach(() => cleanup());

  it('is marked wherever such a station is offered, and nowhere else', async () => {
    const [good] = four.goods;
    const [away] = four.stops.filter((stop) => far(stop.station));
    vi.mocked(api.getHaulSellers).mockResolvedValue({
      ...four,
      elsewhere: [
        {
          symbol: good.symbol,
          name: good.name,
          tonnes: 10,
          within_ly: 150,
          sellers: [away, four.stops[0]].map(({ station }) => ({
            station,
            price: 1,
            supply: 10,
            enough: true,
          })),
        },
      ],
    });
    render(WhereToBuy, { marketId: SITE, needs: needsOf(four) });
    await findStations();
    const stops = [...screen.getByTestId('haul-stops').children];
    expect(stops.map(marks).toSorted()).toEqual([0, 0, 0, 1]);
    expect(stops.find((stop) => marks(stop))).toHaveTextContent(
      '124,809 ls from the star',
    );
    // How old each stop's market is, too.
    for (const stop of stops) expect(stop).toHaveTextContent(/Market .+ old/u);
    const others = screen.getByTestId(`haul-elsewhere-${good.symbol}`);
    expect([...others.querySelectorAll('.seller')].map(marks)).toEqual([1, 0]);
    const rows = four.stations.map(({ station }) => station);
    expect(rows.some(far)).toBe(true);
    expect(rows.every(far)).toBe(false);
    for (const station of rows)
      expect(
        marks(screen.getByTestId(`haul-station-${station.market_id}`)),
      ).toBe(far(station) ? 1 : 0);
    expect(marks(screen.getByTestId('haul-sellers'))).toBe(
      four.goods
        .flatMap((one) => one.sellers)
        .filter(({ station }) => far(station)).length,
    );
    // Nothing would avoid it here, so nothing is offered.
    expect(screen.queryByTestId('haul-shorter-flights')).toBeNull();
  });

  it('says when a station’s distance is not known, and does not call it near', async () => {
    const [stop, ...rest] = four.stops;
    const unknown = { ...stop.station, distance_to_arrival_ls: null };
    vi.mocked(api.getHaulSellers).mockResolvedValue({
      ...four,
      stops: [{ ...stop, station: unknown }, ...rest],
      stations: four.stations.map((row) =>
        row.station.market_id === unknown.market_id
          ? { ...row, station: unknown }
          : row,
      ),
    });
    render(WhereToBuy, { marketId: SITE, needs: needsOf(four) });
    await findStations();
    expect(
      [...screen.getByTestId('haul-stops').children].filter((one) =>
        one.textContent?.includes('distance from the star not known'),
      ),
    ).toHaveLength(1);
    expect(
      screen.getByTestId(`haul-station-${unknown.market_id}`),
    ).toHaveTextContent('not known');
  });

  it('offers the stops that avoid it in one press, for this search only', async () => {
    vi.mocked(api.getHaulSellers).mockResolvedValue(one);
    render(WhereToBuy, { marketId: SITE, needs: needsOf(one) });
    await fireEvent.click(screen.getByTestId('haul-pad-L'));
    await fireEvent.click(screen.getByTestId('haul-reach-150'));
    await findStations();
    const offered = screen.getByTestId('haul-shorter-flights');
    expect(offered).toHaveTextContent(
      'One more stop would avoid the 124,855 ls flight in, and all of them would be in Sol.',
    );
    vi.mocked(api.getHaulSellers).mockResolvedValue(taken);
    await fireEvent.click(
      within(offered).getByRole('button', {
        name: 'Show stops up to 10,000 ls',
      }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId('haul-shorter-flights')).toBeNull(),
    );
    // As the answer was looked for, Sol and all, and with the limit.
    expect(api.getHaulSellers).toHaveBeenLastCalledWith(SITE, {
      pad: 'L',
      reach: 150,
      cheapestFirst: false,
      hideOld: false,
      onlyEnough: false,
      noSurface: false,
      maxArrivalLs: 10_000,
      nearId64: one.near_id64,
    });
    expect(screen.getByTestId('haul-stops').children).toHaveLength(2);
    expect(screen.getByTestId('haul-where-summary')).toHaveTextContent(
      'within 10,000 ls of the star',
    );
    expect(marks(screen.getByTestId('haul-stops'))).toBe(0);
    // The keyboard goes on from the new stops, and the box says the limit.
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'Fewest stops' }),
      ).toHaveFocus(),
    );
    expect(screen.getByTestId('haul-arrival')).toHaveValue('10000');
    expect(rememberedOptions().maxArrivalLs).toBeNull();
    expect(rememberedOptions().reach).toBe(150);
  });

  it('says that one stop would do, as long as the needs are what they were', async () => {
    const answer = told.one_stop_would_do as unknown as HaulSellersAnswer;
    vi.mocked(api.getHaulSellers).mockResolvedValue(answer);
    const { rerender } = render(WhereToBuy, {
      marketId: SITE,
      needs: needsOf(answer),
    });
    await findStations();
    expect(screen.getByTestId('haul-stops').children).toHaveLength(2);
    expect(screen.getByTestId('haul-fewer-stops')).toHaveTextContent(
      'One stop would do, but further away: Stillman Settlement (83.6 ly',
    );
    await rerender({ marketId: SITE, needs: needsOf(answer, 5) });
    expect(screen.queryByTestId('haul-fewer-stops')).toBeNull();
  });

  it('does not offer them once what is needed has changed', async () => {
    vi.mocked(api.getHaulSellers).mockResolvedValue(one);
    const { rerender } = render(WhereToBuy, {
      marketId: SITE,
      needs: needsOf(one),
    });
    await findStations();
    expect(screen.getByTestId('haul-shorter-flights')).toBeTruthy();
    await rerender({ marketId: SITE, needs: needsOf(one, 5) });
    expect(screen.getByTestId('haul-where-stale')).toBeTruthy();
    expect(screen.queryByTestId('haul-shorter-flights')).toBeNull();
  });
});

describe('showing the stations on the map', () => {
  // The site's own answer, with where everything is
  // (tests/test_haul_sellers.py holds the file to the code).
  const placed = told.within_150 as HaulSellersAnswer;
  const wanted = (more = 0): HaulTable => ({
    ...needs,
    goods: placed.goods.map((good) => ({
      symbol: good.symbol,
      name: good.name,
      required: good.to_buy + more,
      provided: 0,
      left: good.to_buy + more,
      carrier: null,
      to_buy: good.to_buy + more,
    })),
  });
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    forgetStations();
    vi.mocked(api.getHaulSellers).mockResolvedValue(placed);
    vi.mocked(api.getHaulSellersTogether).mockResolvedValue(placed);
  });
  afterEach(() => cleanup());

  it('hands the answer on screen to the map, and asks for nothing more', async () => {
    render(WhereToBuy, {
      marketId: SITE,
      needs: wanted(),
      bringTo: [
        {
          system_id64: String(alioth.id64),
          system: 'Alioth',
          market_id: SITE,
          station: 'Test Site',
          goods: [],
        },
      ],
    });
    expect(screen.queryByRole('button', { name: 'Show on map' })).toBeNull();
    await findStations();
    await fireEvent.click(screen.getByRole('button', { name: 'Show on map' }));
    expect(goto).toHaveBeenCalledExactlyOnceWith(`/map?buy=${SITE}`);
    expect(keptStations()).toMatchObject({
      account: 'account-a',
      search: String(SITE),
      buying: {
        changed: false,
        withinLy: 150,
        // Where the goods go, for the end of the way.
        then: [
          {
            id64: String(alioth.id64),
            name: 'Alioth',
            market: SITE,
            station: 'Test Site',
          },
        ],
      },
    });
    expect(
      keptStations()!.buying.stations.filter((one) => one.stop !== null),
    ).toHaveLength(placed.stops.length);
    expect(api.getHaulSellers).toHaveBeenCalledTimes(1);
  });

  it('hands the map the carrier where the list ends there, and who shops', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue({
      routes: [],
      commanders: [
        { journal_fid: 'F1000011', commander_name: 'Test Commander' },
      ],
    });
    render(WhereToBuy, {
      marketId: SITE,
      needs: wanted(),
      bringTo: [
        {
          system_id64: String(alioth.id64),
          system: 'Alioth',
          market_id: SITE,
          station: 'Test Site',
          goods: [],
        },
      ],
      carriers: [
        {
          carrier_id: '3700000011',
          callsign: 'ABC-011',
          commander_name: 'Test Commander',
          system_id64: String(sol.id64),
          system_name: 'Sol',
          place: sol.coords,
          seen_at: NOW.toISOString(),
        },
      ],
    });
    await findStations();
    await fireEvent.click(screen.getByRole('button', { name: 'Show on map' }));
    expect(keptStations()!.buying).toMatchObject({
      then: [
        {
          id64: String(sol.id64),
          name: 'Sol',
          market: 3700000011,
          station: 'ABC-011',
        },
      ],
      shopper: 'F1000011',
    });
  });

  it('says to the map which search it was, and that the need has changed since', async () => {
    const { rerender } = render(WhereToBuy, {
      marketId: null,
      counted: [SITE],
      needs: wanted(),
    });
    await findStations();
    await rerender({ marketId: null, counted: [SITE], needs: wanted(5) });
    await fireEvent.click(screen.getByRole('button', { name: 'Show on map' }));
    expect(goto).toHaveBeenCalledWith('/map?buy=together');
    expect(keptStations()!.buying.changed).toBe(true);
  });

  it('has no such button for an answer kept from before the places came, and says why', async () => {
    vi.mocked(api.getHaulSellers).mockResolvedValue({
      ...placed,
      places: undefined,
    });
    render(WhereToBuy, { marketId: SITE, needs: wanted() });
    await findStations();
    expect(screen.queryByRole('button', { name: 'Show on map' })).toBeNull();
    expect(screen.getByTestId('haul-no-map-yet')).toHaveTextContent(
      'Press Find stations again',
    );
  });
});
