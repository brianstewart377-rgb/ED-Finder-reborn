import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type {
  HaulOffer,
  HaulSellersAnswer,
  HaulStop,
  HaulStopGood,
  HaulTable,
} from '$lib/api/client';
import { parseId64 } from '$lib/domain/id64';
import WhereToBuy from './WhereToBuyTestHost.svelte';

vi.mock('$lib/api/client', () => ({
  getHaulSellers: vi.fn(),
  autocompleteSystems: vi.fn(),
}));

// The real Spansh records (tests/fixtures/ratings_v4_sources), read from
// their zip with nothing but Node's own inflate.
interface SpanshGood {
  symbol: string;
  name: string;
  buyPrice: number;
  supply: number;
}
interface SpanshStation {
  id: number;
  name: string;
  type?: string;
  distanceToArrival?: number;
  landingPads?: { large?: number; medium?: number; small?: number };
  market?: { updateTime: string; commodities: SpanshGood[] };
}
interface SpanshSystem {
  id64: number;
  name: string;
  coords: { x: number; y: number; z: number };
  stations?: SpanshStation[];
}

function records(): SpanshSystem[] {
  const zip = readFileSync(
    resolve(
      process.cwd(),
      '../../tests/fixtures/ratings_v4_sources/spansh-system-dumps.zip',
    ),
  );
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const found: SpanshSystem[] = [];
  for (let entry = 0; entry < count; entry += 1) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extra = zip.readUInt16LE(at + 30);
    const comment = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const start =
      local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(start, start + size);
    const text = (method === 8 ? inflateRawSync(body) : body).toString('utf8');
    found.push((JSON.parse(text) as { system: SpanshSystem }).system);
    at += 46 + nameLength + extra + comment;
  }
  return found;
}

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
const systems = records();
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
    hold: null,
    to_buy: want.tonnes,
  })),
  left_t: toBuy.reduce((sum, want) => sum + want.tonnes, 0),
  to_buy_t: toBuy.reduce((sum, want) => sum + want.tonnes, 0),
  trips: null,
};
const SITE = 3954301442;

async function findStations(): Promise<HTMLElement> {
  await fireEvent.click(screen.getByTestId('haul-find'));
  return screen.findByTestId('haul-sellers');
}

describe('where to buy', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    vi.mocked(api.getHaulSellers).mockResolvedValue(answer);
  });
  afterEach(() => cleanup());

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
      'Stations within 150 ly of the build, with a large pad or bigger.',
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
    expect(within(table).getAllByText('None in reach')).toHaveLength(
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

  it('lists the fewest stops in order, and what they leave', async () => {
    render(WhereToBuy, { marketId: SITE, needs });
    await findStations();
    const items = within(screen.getByTestId('haul-stops')).getAllByRole(
      'listitem',
    );
    expect(answer.stops.length).toBeGreaterThan(0);
    expect(
      items.map((item) => item.querySelector('strong')?.textContent),
    ).toEqual(answer.stops.map((stop) => `${stop.station.station_name}, Sol`));
    if (answer.not_covered.length > 0)
      expect(screen.getByTestId('haul-not-covered')).toHaveTextContent(
        answer.not_covered[0].name ?? answer.not_covered[0].symbol,
      );
    else expect(screen.queryByTestId('haul-not-covered')).toBeNull();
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
