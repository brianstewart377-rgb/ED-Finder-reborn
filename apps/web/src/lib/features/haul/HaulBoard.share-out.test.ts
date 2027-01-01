// The shopping shared out between a member's two commanders, on the Haul page
// from the search to what each has in EDMC. The builds, the carriers and the
// search are recorded ones.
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
import * as api from '$lib/api/client';
import type {
  HaulAnswer,
  HaulCarrierPlace,
  HaulSellersAnswer,
} from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import {
  ONE,
  TWO,
  routesApi,
  theRoutes,
} from '$lib/features/route/__fixtures__/the-routes';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { commanderShown } from '$lib/persistence/stores';
import HaulBoard from './HaulBoardTestHost.svelte';
import { lightYears, togetherTable, tonnes } from './haul';
import { forgetStations, keptStations } from './kept-stations';
import { shareOut, type Flyer } from './share-out';
import { shoppingList } from '$lib/features/map/hauling-view';
import journey from '../../../../cypress/fixtures/journeys/haul/haul.json';
import whereToBuy from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';

vi.mock('$lib/api/client', async () => {
  const { routesApi: site } =
    await import('$lib/features/route/__fixtures__/the-routes');
  return {
    ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
    ...site,
    sendMyRoute: vi.fn(),
    getHaul: vi.fn(),
    getHaulCarriers: vi.fn(),
    getHaulPace: vi.fn(),
    getExobiologyLastSeen: vi.fn(),
    getHaulSellers: vi.fn(),
    getHaulSellersTogether: vi.fn(),
    getPluginKeys: vi.fn(),
    getCarrierLink: vi.fn(),
  };
});
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const lately = new Date(Date.now() - 60 * 60 * 1000).toISOString();
const found = whereToBuy.within_150 as unknown as HaulSellersAnswer;
const build = {
  ...(journey as unknown as HaulAnswer).builds[0],
  read_at: lately,
};

/** Haul's answer, with this much brought of some goods by somebody else. */
function haul(
  brought: Record<string, number> = {},
  commanders = [ONE, TWO],
): HaulAnswer {
  const goods = build.needs.goods.map((good) => {
    const more = Math.min(good.left, brought[good.symbol] ?? 0);
    return {
      ...good,
      provided: good.provided + more,
      left: good.left - more,
      to_buy: Math.max(0, good.to_buy - more),
    };
  });
  const left = togetherTable([
    { ...build, needs: { ...build.needs, goods } },
  ] as never);
  const needs = {
    ...left,
    goods: left.goods.filter((good) => good.left > 0),
  };
  return {
    ...(journey as unknown as HaulAnswer),
    claims_known: true,
    my_commanders: commanders,
    commanders: commanders.map((one, at) => ({
      ...one,
      hold_size_t: [784, 1_232][at],
      hold_size_at: lately,
    })),
    builds: [{ ...build, needs }],
    together: { ...needs, delivered: [] },
  } as HaulAnswer;
}
/** The search, with nothing more to buy of these goods. */
const without = (symbol: string): HaulSellersAnswer => ({
  ...found,
  goods: found.goods.filter((good) => good.symbol !== symbol),
  stops: found.stops.map((stop) => {
    const goods = stop.goods.filter((good) => good.symbol !== symbol);
    return {
      ...stop,
      goods,
      tonnes: goods.reduce((all, good) => all + good.tonnes, 0),
    };
  }),
});

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  theAccount.clear();
  theRoutes.clear();
  // The other one flew last: that turns nothing round.
  theRoutes.commanders = [TWO, ONE];
  commanderShown.hydrate();
  vi.mocked(api.sendMyRoute).mockImplementation(routesApi.sendMyRoute as never);
  vi.mocked(api.getHaul).mockResolvedValue(haul());
  vi.mocked(api.getHaulSellers).mockResolvedValue(found);
  vi.mocked(api.getHaulSellersTogether).mockResolvedValue(found);
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [],
  });
  vi.mocked(api.getHaulPace).mockReturnValue(new Promise(() => {}));
  vi.mocked(api.getPluginKeys).mockResolvedValue([]);
  vi.mocked(api.getCarrierLink).mockReturnValue(new Promise(() => {}));
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated: true,
    loading: false,
    user: { account_id: 'account-one', commander_name: null, is_owner: false },
    ownerClaimAvailable: false,
    error: null,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const press = (id: string) => fireEvent.click(screen.getByTestId(id));
async function openWhere(): Promise<void> {
  render(HaulBoard);
  await screen.findByTestId('haul-table');
  await press('haul-where-open');
  await waitFor(() =>
    expect(screen.queryAllByTestId('haul-stops').length).toBeGreaterThan(0),
  );
}

/** Where each of them is, in a system that the search has a station in. */
function areIn(one: string, two: string): void {
  const seen = (commander: typeof ONE, name: string) => {
    const { station } = found.stations.find(
      (each) => each.station.system_name === name,
    )!;
    return {
      journal_fid: commander.journal_fid,
      commander: commander.commander_name,
      system: { id64: station.system_id64, name },
      place: found.places![station.system_id64],
      seen_at: lately,
      source: 'plugin' as const,
    };
  };
  const commanders = [seen(ONE, one), seen(TWO, two)];
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
    ...commanders[0],
    commanders,
  } as never);
}
/** The stations of a list on the screen, and of one that was sent. */
const shown = (within: HTMLElement) =>
  [...within.querySelectorAll('[data-testid=haul-stops] > li')]
    .filter((one) => !one.matches('[data-testid=haul-bring-to]'))
    .map((one) => one.querySelector('strong')!.textContent);
const sentTo = (fid: string) =>
  theRoutes.routes
    .find((one) => one.commander === fid)!
    .stops.slice(0, -1)
    .map((one) => one.station);
const [FURUKAWA, DAEDALUS, CROSBY, STILLMAN] = found.stops.map(
  ({ station }) => station.station_name,
);
const cards = () => screen.getAllByTestId('haul-share');
/** What each is to buy, by who has the list in EDMC. */
const inEdmc = (fid: string) => {
  const list = theRoutes.routes.find((one) => one.commander === fid);
  const all = new Map<string, number>();
  for (const { goods } of list?.stops ?? [])
    for (const { symbol, tonnes: some } of goods ?? [])
      all.set(symbol, (all.get(symbol) ?? 0) + some);
  return all;
};
const sum = (all: Map<string, number>) =>
  [...all.values()].reduce((total, one) => total + one, 0);

describe('the shopping shared out between two commanders', () => {
  it('is offered beside the two keys, seen before anything is sent, and sent in one press', async () => {
    await openWhere();
    const keys = await screen.findAllByTestId('edmc-for');
    expect(keys).toHaveLength(2);
    const share = screen.getByTestId('haul-share-it');
    expect(share).toHaveTextContent(
      'Share it between Test Commander One and Test Commander Two',
    );
    await fireEvent.click(share);
    // What each buys, One first, and nothing has left the page.
    expect(cards().map((card) => card.getAttribute('aria-label'))).toEqual([
      ONE.commander_name,
      TWO.commander_name,
    ]);
    expect(cards()[0]).toHaveTextContent(/trips? of 784 t/u);
    expect(cards()[1]).toHaveTextContent(/trips? of 1,232 t/u);
    expect(theRoutes.routes).toHaveLength(0);
    expect(
      (
        await axe.run(screen.getByTestId('haul-share-out'), {
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations,
    ).toEqual([]);

    await press('haul-share-send');
    await waitFor(() => expect(theRoutes.routes).toHaveLength(2));
    const all = found.stops.flatMap((stop) => stop.goods);
    expect(sum(inEdmc('F1000061')) + sum(inEdmc('F1000062'))).toBe(
      all.reduce((total, good) => total + good.tonnes, 0),
    );
    // Each brings it to the site.
    for (const { stops } of theRoutes.routes)
      expect(stops.at(-1)?.station).toBe(build.site_name);
    await waitFor(() =>
      expect(screen.queryByTestId('haul-share-send')).toBeNull(),
    );
    // Haul counts both as on their way, and the boxes stand One before Two.
    expect(screen.getByTestId('haul-now')).toHaveTextContent('on the way');
    expect(
      screen
        .getAllByTestId('route-box')
        .map((box) => within(box).getByRole('heading').textContent?.trim()),
    ).toEqual([
      'Your stops: Test Commander One',
      'Your stops: Test Commander Two',
    ]);
    // Who sent them is not asked to take back what was told to nobody.
    expect(screen.getAllByTestId('haul-on-the-way')[0]).toHaveTextContent(
      /^Test Commander (One|Two) is bringing [\d,]+ t/u,
    );
    expect(screen.queryByTestId('haul-take-back')).toBeNull();
  });

  // Two tests, as each opening of the page takes the machine a second or so.
  it('opens shared the next time, and can be undone', async () => {
    await openWhere();
    await fireEvent.click(await screen.findByTestId('haul-share-it'));
    cleanup();
    await openWhere();
    expect(cards()).toHaveLength(2);
    await press('haul-share-whole');
    expect(await screen.findAllByTestId('edmc-for')).toHaveLength(2);
    expect(screen.queryByTestId('haul-share')).toBeNull();
  });

  it('stays shared while one of them still flies, and looks for nothing else meanwhile', async () => {
    await openWhere();
    await fireEvent.click(await screen.findByTestId('haul-share-it'));
    await press('haul-share-send');
    await waitFor(() => expect(theRoutes.routes).toHaveLength(2));
    // One is through. An hour later the panel is opened again.
    theRoutes.routes = theRoutes.routes.map((one) =>
      one.commander === 'F1000061' ? { ...one, done: one.stops.length } : one,
    );
    cleanup();
    const later = Date.now() + 60 * 60_000;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(later);
    const asked = vi.mocked(api.getHaulSellersTogether).mock.calls.length;
    await openWhere();
    expect(cards()).toHaveLength(2);
    // It looks, if it does, once it is known what is in EDMC.
    await screen.findAllByTestId('edmc-sent');
    expect(api.getHaulSellersTogether).toHaveBeenCalledTimes(asked);
  });

  it('is still offered beside "Send to ... too", where both would have bought it all', async () => {
    await openWhere();
    await fireEvent.click((await screen.findAllByTestId('edmc-for'))[0]);
    expect(await screen.findByTestId('edmc-too')).toBeVisible();
    await press('haul-share-it');
    expect(screen.getByTestId('haul-share-out')).toHaveTextContent(
      'Test Commander Two: In the place of the stops you sent before.',
    );
    // What was bought from those is not known until it is brought.
    expect(screen.getByTestId('haul-share-on-board')).toBeVisible();
  });

  it('knows that one still flies their part when the other has taken theirs off', async () => {
    await openWhere();
    await fireEvent.click(await screen.findByTestId('haul-share-it'));
    expect(screen.queryByTestId('haul-share-on-board')).toBeNull();
    await press('haul-share-send');
    await waitFor(() => expect(theRoutes.routes).toHaveLength(2));
    // One is through, and has brought all of theirs.
    const brought = Object.fromEntries(inEdmc('F1000061'));
    theRoutes.routes = theRoutes.routes.filter(
      (one) => one.commander !== 'F1000061',
    );
    vi.mocked(api.getHaul).mockResolvedValue(haul(brought));
    const asked = vi.mocked(api.getHaulSellersTogether).mock.calls.length;
    // Also where the site is on that one, who would else have the whole list.
    for (const picked of ['all', ONE.journal_fid]) {
      cleanup();
      commanderShown.set(picked);
      await openWhere();
      expect(screen.getByTestId('haul-where-stale')).toHaveTextContent(
        'Look again for new ones once what is on board has been brought',
      );
      expect(api.getHaulSellersTogether).toHaveBeenCalledTimes(asked);
      expect(cards()).toHaveLength(2);
      expect(screen.queryByTestId('edmc-send')).toBeNull();
      expect(screen.queryByTestId('haul-share-send')).toBeNull();
    }
  });

  it('says who has their part when the second was not taken, and sends only that one again', async () => {
    // Both have the whole list from before.
    await openWhere();
    for (const one of [ONE, TWO])
      await routesApi.sendMyRoute('', {
        kind: 'buying',
        commander: one.journal_fid,
        stops: [{ system_id64: '10477373803', system: 'Sol' }],
      } as never);
    cleanup();
    await openWhere();
    await fireEvent.click(await screen.findByTestId('haul-share-it'));
    // Not even the first is taken: then the second is not tried.
    vi.mocked(api.sendMyRoute).mockRejectedValueOnce(new Error('away'));
    await press('haul-share-send');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^The site did not answer\. Try again\.$/u,
    );
    expect(api.sendMyRoute).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('haul-share-send')).toHaveTextContent(
      'Send each their own',
    );
    vi.mocked(api.sendMyRoute).mockClear();
    vi.mocked(api.sendMyRoute)
      .mockImplementationOnce(routesApi.sendMyRoute as never)
      .mockRejectedValueOnce(new Error('away'));
    await press('haul-share-send');
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('One has their part'),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Test Commander One has their part in EDMC. Test Commander Two does not, and still has the stops from before. The site did not answer. Try again.',
    );
    const first = inEdmc('F1000061');
    expect(inEdmc('F1000062').size).toBe(0);
    const again = screen.getByTestId('haul-share-send');
    expect(again).toHaveTextContent('Send to Test Commander Two');
    await fireEvent.click(again);
    await waitFor(() => expect(inEdmc('F1000062').size).toBeGreaterThan(0));
    // The first one's was not touched.
    expect(inEdmc('F1000061')).toEqual(first);
    expect(
      vi.mocked(api.sendMyRoute).mock.calls.map(([, to]) => to.commander),
    ).toEqual(['F1000061', 'F1000062', 'F1000062']);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('when a friend has brought some meanwhile, says that the lists are as they were, and shares out only what is left', async () => {
    await openWhere();
    await fireEvent.click(await screen.findByTestId('haul-share-it'));
    await press('haul-share-send');
    await waitFor(() => expect(theRoutes.routes).toHaveLength(2));
    const before = theRoutes.now();
    // The friend brings all that was to buy of one good, in two loads.
    const { symbol, name, to_buy } = build.needs.goods.find((good) =>
      found.stops.some((stop) =>
        stop.goods.some((one) => one.symbol === good.symbol),
      ),
    )!;
    vi.mocked(api.getHaulSellersTogether).mockResolvedValue(without(symbol));
    const way = () =>
      screen
        .queryAllByTestId('haul-on-the-way')
        .find((line) =>
          line.closest('tr')?.textContent?.includes(name ?? symbol),
        )?.textContent ?? '';
    // First all but 100 t: no more than that is said to be on its way.
    vi.mocked(api.getHaul).mockResolvedValue(haul({ [symbol]: to_buy - 100 }));
    await press('haul-refresh');
    await waitFor(() => expect(way()).toMatch(/is bringing 100 t/u));
    // Then the rest, and nobody is said to bring it any more.
    vi.mocked(api.getHaul).mockResolvedValue(haul({ [symbol]: to_buy }));
    await press('haul-refresh');
    await waitFor(() => expect(way()).toBe(''));
    expect(theRoutes.now()).toEqual(before);
    expect(screen.getByTestId('haul-where-stale')).toHaveTextContent(
      'The stops in EDMC are as you sent them.',
    );
    await press('haul-look-again');
    await waitFor(() =>
      expect(screen.queryByTestId('haul-where-stale')).toBeNull(),
    );
    for (const card of cards())
      expect(within(card).queryByText(name ?? symbol)).toBeNull();
    await press('haul-share-send');
    await waitFor(() => expect(theRoutes.now()).not.toEqual(before));
    await waitFor(() =>
      expect(screen.queryByTestId('haul-share-send')).toBeNull(),
    );
    for (const fid of ['F1000061', 'F1000062']) {
      expect(inEdmc(fid).has(symbol)).toBe(false);
      expect(inEdmc(fid).size).toBeGreaterThan(0);
    }
    expect(tonnes(sum(inEdmc('F1000061')) + sum(inEdmc('F1000062')))).toBe(
      tonnes(
        without(symbol).stops.reduce((total, stop) => total + stop.tonnes, 0),
      ),
    );
  });

  it('is nothing at all to a member with one commander, or where one is picked for the whole site', async () => {
    theRoutes.commanders = [ONE];
    vi.mocked(api.getHaul).mockResolvedValue(haul({}, [ONE]));
    await openWhere();
    expect(await screen.findByTestId('edmc-send')).toHaveTextContent(
      'Send to EDMC',
    );
    expect(screen.queryByTestId('haul-share-it')).toBeNull();
    // Nor is one told what they are on their way for themselves.
    const before = screen.getByTestId('haul-now').textContent;
    await press('edmc-send');
    await waitFor(() => expect(theRoutes.routes).toHaveLength(1));
    await screen.findByTestId('route-box');
    expect(screen.getByTestId('haul-now').textContent).toBe(before);
    expect(screen.queryByTestId('haul-on-the-way')).toBeNull();
    cleanup();
    theRoutes.clear();
    theRoutes.commanders = [TWO, ONE];
    vi.mocked(api.getHaul).mockResolvedValue(haul());
    commanderShown.set(ONE.journal_fid);
    await openWhere();
    expect(await screen.findByTestId('edmc-send')).toBeVisible();
    expect(screen.queryByTestId('haul-share-it')).toBeNull();
  });
});

describe('the order of the stops', () => {
  const where = () => screen.getByTestId('haul-where-panel');
  const order = () => within(where()).getByTestId('haul-stops-order');

  it('is the shortest way for who shops: on the page, on the map and in EDMC', async () => {
    areIn('Sol', 'Alioth');
    vi.mocked(api.getHaul).mockResolvedValue(haul({}, [TWO]));
    theRoutes.commanders = [TWO];
    await openWhere();
    await waitFor(() =>
      expect(order()).toHaveTextContent('from Alioth to the'),
    );
    expect(order()).toHaveTextContent(
      /: [\d.]+ ly once through\. It takes 20 trips of 784 t\.$/u,
    );
    const now = [CROSBY, STILLMAN, FURUKAWA, DAEDALUS];
    expect(shown(where())).toEqual(now);
    await press('haul-show-on-map');
    const { buying } = keptStations()!;
    const onMap = buying.stations.filter((one) => one.stop);
    expect(onMap.map((one) => one.name)).toEqual(now);
    // The same way to each from the one before it, and no figure from elsewhere.
    expect(onMap.map((one) => one.leg?.from)).toEqual([
      'Alioth',
      'stop 1',
      'stop 2',
      'stop 3',
    ]);
    const lines = [...where().querySelectorAll('.stop-head')];
    for (const [index, { leg }] of onMap.entries())
      expect(lines[index]).toHaveTextContent(
        `${lightYears(leg!.ly)} from ${leg!.from}`,
      );
    expect(lines.at(-1)).toHaveTextContent('ly from stop 4');
    await press('edmc-send');
    await waitFor(() => expect(theRoutes.routes).toHaveLength(1));
    expect(sentTo(TWO.journal_fid)).toEqual(now);
    forgetStations();

    // On the way, two stops further on, it is opened again: nothing has moved.
    cleanup();
    theRoutes.routes = [{ ...theRoutes.routes[0], done: 2 }];
    areIn('Sol', 'Deriv-Dar');
    await openWhere();
    await waitFor(() => expect(order()).toHaveTextContent('you sent them'));
    expect(shown(where())).toEqual(now);
    expect(
      screen.getAllByTestId('haul-stops')[0].children[2],
    ).toHaveTextContent('Next');
  });

  it('is each one’s own where they share it out, which is the same wherever they are', async () => {
    const both = async (one: string, two: string) => {
      cleanup();
      areIn(one, two);
      await openWhere();
      if (!screen.queryByTestId('haul-share-out'))
        await fireEvent.click(await screen.findByTestId('haul-share-it'));
      return cards().map(shown);
    };
    await both('Sol', 'Deriv-Dar');
    await waitFor(() =>
      expect(cards()[1]).toHaveTextContent('from Deriv-Dar to'),
    );
    // How many trips it is stands on each card once.
    for (const card of cards())
      expect(card.textContent!.match(/trips? of/gu)).toHaveLength(1);
    const theirs = cards().map(shown);
    expect(theirs[1]).toEqual([STILLMAN, CROSBY]);
    const split = shareOut(
      found.stops,
      [ONE, TWO].map((one, at) => ({
        fid: one.journal_fid,
        name: one.commander_name,
        hold_t: [784, 1_232][at],
      })) as [Flyer, Flyer],
    )!;
    expect(theirs.map((one) => one.toSorted())).toEqual(
      split.map(({ stops }) =>
        stops.map(({ station }) => station.station_name).toSorted(),
      ),
    );
    await press('haul-share-send');
    await waitFor(() => expect(theRoutes.routes).toHaveLength(2));
    expect([ONE, TWO].map((one) => sentTo(one.journal_fid))).toEqual(theirs);
    // One of them has flown on: both lists are as they were.
    expect(await both('Deriv-Dar', 'Alioth')).toEqual(theirs);
  });

  /** One's carrier, in Alioth. */
  function carrierInAlioth(): string {
    const at = found.stops[2].station;
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [
        {
          carrier_id: '3700000011',
          callsign: 'ABC-011',
          commander_name: ONE.commander_name,
          system_id64: at.system_id64,
          system_name: at.system_name,
          place: found.places![at.system_id64],
        } as HaulCarrierPlace,
      ],
    });
    return 'ABC-011';
  }
  const end = () => within(where()).getByTestId('haul-bring-to');
  const lastOf = (fid: string) =>
    theRoutes.routes.find((one) => one.commander === fid)?.stops.at(-1)
      ?.station;

  it('ends at their carrier, in the list too, and stays so once it is sent', async () => {
    areIn('Sol', 'Sol');
    vi.mocked(api.getHaul).mockResolvedValue(haul({}, [ONE]));
    theRoutes.commanders = [ONE];
    const carrier = carrierInAlioth();
    await openWhere();
    await waitFor(() =>
      expect(order()).toHaveTextContent(
        'In the order of the shortest way from Sol to your carrier in Alioth: 175.7 ly once through. It takes 20 trips of 784 t.',
      ),
    );
    expect(shown(where()).at(-1)).toBe(CROSBY);
    expect(end()).toHaveTextContent(
      `${carrier} Alioth 0 ly from stop 4 Your carrier. Bring what you bought here`,
    );
    await press('edmc-send');
    await waitFor(() => expect(lastOf(ONE.journal_fid)).toBe(carrier));
    expect(await screen.findByTestId('edmc-sent')).toHaveTextContent(
      'stop 1 of 5',
    );
    // It has jumped since, which the site puts into the list: still the same one.
    cleanup();
    const [sent] = theRoutes.routes;
    const moved = {
      ...sent.stops.at(-1)!,
      system: 'HR 3635',
      system_id64: '5',
    };
    theRoutes.routes = [
      { ...sent, done: 4, stops: [...sent.stops.slice(0, -1), moved] },
    ];
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [],
    });
    await openWhere();
    expect(await screen.findByTestId('edmc-sent')).toHaveTextContent(
      'stop 5 of 5',
    );
    expect(end()).toHaveTextContent('HR 3635');
    expect(end()).toHaveTextContent('Next');
  });

  it('says that the carrier is about to leave, and measures from where it goes', async () => {
    areIn('Sol', 'Sol');
    vi.mocked(api.getHaul).mockResolvedValue(haul({}, [ONE]));
    theRoutes.commanders = [ONE];
    carrierInAlioth();
    const [carrier] = (await api.getHaulCarriers()).carriers;
    // Minutes are said whole, and never fewer than are left.
    const leaves_at = new Date(Date.now() + 11.5 * 60_000).toISOString();
    const jumpsTo = (id64: string, system_name: string) =>
      vi.mocked(api.getHaulCarriers).mockResolvedValue({
        ready: true,
        carriers: [
          {
            ...carrier,
            jump: {
              system_id64: id64,
              system_name,
              leaves_at,
              place: found.places![id64],
            },
          },
        ],
      });
    jumpsTo(found.stops[0].station.system_id64, 'Sol');
    await openWhere();
    await waitFor(() => expect(end()).toHaveTextContent('once it has jumped'));
    expect(order()).toHaveTextContent('to your carrier, which jumps to Sol: ');
    // It is in Alioth until then, and the list says both.
    expect(end()).toHaveTextContent(
      /^ABC-011 Alioth [\d.]+ ly from stop 4 once it has jumped Your carrier\. Bring what you bought here\. Leaves for Sol in 1[12] min, at \d\d:\d\d/u,
    );
    // One that stays says neither.
    cleanup();
    carrierInAlioth();
    await openWhere();
    await waitFor(() => expect(end()).toHaveTextContent('ly from stop 4'));
    expect(end()).not.toHaveTextContent(/jumped|Leaves/u);
  });

  const ends = (of: HTMLElement = where()) =>
    within(of).queryByTestId('haul-end');
  const pickEnd = (name: string, of?: HTMLElement) =>
    fireEvent.click(within(ends(of)!).getByRole('button', { name }));
  /** Which of the two is pressed. */
  const pressed = (of?: HTMLElement) =>
    within(ends(of)!)
      .getAllByRole('button')
      .filter((one) => one.getAttribute('aria-pressed') === 'true')
      .map((one) => one.textContent);

  it('can end at the building site for once, and the page and the map follow', async () => {
    areIn('Sol', 'Sol');
    vi.mocked(api.getHaul).mockResolvedValue(haul({}, [ONE]));
    theRoutes.commanders = [ONE];
    const carrier = carrierInAlioth();
    forgetStations();
    await openWhere();
    await waitFor(() => expect(end()).toHaveTextContent(carrier));
    expect(pressed()).toEqual([carrier]);
    await press('haul-show-on-map');
    const onMap = () =>
      keptStations()!.buying.then!.map(({ market }) => market);
    expect(onMap()).toEqual([3700000011]);
    await pickEnd(build.site_name!);
    expect(pressed()).toEqual([build.site_name]);
    expect(end()).toHaveTextContent(build.site_name!);
    expect(order()).toHaveTextContent(
      `to the build in ${build.system_name}: 513.5 ly once through.`,
    );
    // The map's own copy of this search too, though it was handed over before.
    expect(onMap()).toEqual([build.market_id]);
    const { violations } = await axe.run(ends()!, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(violations).toEqual([]);
    forgetStations();
  });

  it('goes on the map to where it was picked to end, and to the site where the carrier is full', async () => {
    areIn('Sol', 'Sol');
    vi.mocked(api.getHaul).mockResolvedValue(haul({}, [ONE]));
    theRoutes.commanders = [ONE];
    carrierInAlioth();
    /** The map's Hauling view of what Haul has handed over. */
    const onTheMap = () => {
      const list = shoppingList({
        buying: keptStations()!.buying,
        asked: true,
        routes: [],
        whose: ONE.journal_fid,
      })!;
      return [
        list.stops.map(({ name }) => name),
        list.then.map(({ station }) => station),
      ];
    };
    await openWhere();
    await waitFor(() => expect(end()).toHaveTextContent('ABC-011'));
    await press('haul-show-on-map');
    expect(onTheMap()).toEqual([shown(where()), ['ABC-011']]);
    await pickEnd(build.site_name!);
    expect(onTheMap()).toEqual([shown(where()), [build.site_name]]);
    // A carrier with 15,660 t free, where 15,661 t are to be bought.
    const full = haul({}, [ONE]);
    const [carrier] = full.carriers!;
    vi.mocked(api.getHaul).mockResolvedValue({
      ...full,
      carriers: [{ ...carrier, capacity_t: carrier.counted_t + 15_660 }],
    });
    forgetStations();
    cleanup();
    await openWhere();
    await waitFor(() =>
      expect(order()).toHaveTextContent('ABC-011 has no room for 15,661 t'),
    );
    await press('haul-show-on-map');
    expect(onTheMap()).toEqual([shown(where()), [build.site_name]]);
    forgetStations();
  });

  it('ends where it was picked as long as that search is, until a new one, and is sent so', async () => {
    areIn('Sol', 'Sol');
    vi.mocked(api.getHaul).mockResolvedValue(haul({}, [ONE]));
    theRoutes.commanders = [ONE];
    const carrier = carrierInAlioth();
    await openWhere();
    await waitFor(() => expect(pressed()).toEqual([carrier]));
    await pickEnd(build.site_name!);
    // As on the way back from the map.
    cleanup();
    await openWhere();
    await waitFor(() => expect(pressed()).toEqual([build.site_name]));
    // A moment later, so that it is another search.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 1_000);
    await press('haul-find');
    await waitFor(() => expect(pressed()).toEqual([carrier]));
    expect(end()).toHaveTextContent(carrier);
    await pickEnd(build.site_name!);
    await press('edmc-send');
    await waitFor(() => expect(lastOf(ONE.journal_fid)).toBe(build.site_name));
    // It is sent: now there is nothing to choose.
    await waitFor(() => expect(ends()).toBeNull());
  });

  it('is each one’s to pick where they share it out, and a full carrier is no end', async () => {
    areIn('Sol', 'Sol');
    const carrier = carrierInAlioth();
    const [one] = (await api.getHaulCarriers()).carriers;
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [
        one,
        {
          ...one,
          carrier_id: '3700000012',
          callsign: 'ABC-012',
          commander_name: TWO.commander_name,
        },
      ],
    });
    await openWhere();
    await fireEvent.click(await screen.findByTestId('haul-share-it'));
    const of = (at: number) => cards()[at];
    await waitFor(() => expect(of(0)).toHaveTextContent(carrier));
    // Two's can hold 1,200 t, and 200 t are on it.
    expect(of(1)).toHaveTextContent(
      /ABC-012 has no room for [\d,]+ t: it has 1,000 t free\./u,
    );
    expect(ends(of(1))).toBeNull();
    expect(within(of(1)).getByTestId('haul-bring-to')).toHaveTextContent(
      build.site_name!,
    );
    expect(pressed(of(0))).toEqual([carrier]);
    await pickEnd(build.site_name!, of(0));
    expect(within(of(0)).getByTestId('haul-bring-to')).toHaveTextContent(
      build.site_name!,
    );
    await pickEnd(carrier, of(0));
    await press('haul-share-send');
    await waitFor(() => expect(theRoutes.routes).toHaveLength(2));
    expect(lastOf(ONE.journal_fid)).toBe(carrier);
    expect(lastOf(TWO.journal_fid)).toBe(build.site_name);
  });

  it('ends at each one’s own, where both take the whole list', async () => {
    areIn('Sol', 'Sol');
    theRoutes.commanders = [ONE, TWO];
    const carrier = carrierInAlioth();
    await openWhere();
    await waitFor(() => expect(end()).toHaveTextContent(carrier));
    expect(end()).toHaveTextContent("Test Commander One's carrier. Bring");
    const other = `Ends at the build in ${build.system_name}.`;
    const keys = where().querySelector('[data-to-edmc]')!;
    await waitFor(() => expect(keys).toHaveTextContent(other));
    await fireEvent.click(screen.getAllByTestId('edmc-for')[0]);
    await waitFor(() => expect(lastOf(ONE.journal_fid)).toBe(carrier));
    const too = await screen.findByTestId('edmc-too');
    expect(where()).toHaveTextContent(other);
    // What goes to a carrier is on its way for the build as well.
    expect(screen.getAllByTestId('haul-on-the-way')[0]).toHaveTextContent(
      'Test Commander One is bringing',
    );
    await fireEvent.click(too);
    await waitFor(() => expect(lastOf(TWO.journal_fid)).toBe(build.site_name));
    // Both have it, and neither is asked to take it again.
    await waitFor(() =>
      expect(screen.getAllByTestId('edmc-sent')).toHaveLength(2),
    );
    expect(screen.queryByTestId('edmc-too')).toBeNull();
  });
});
