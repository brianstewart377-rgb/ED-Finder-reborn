// This system | All ticked, on the Haul page: which of the ticked builds every
// figure and every search is of. The builds, the carriers and the search are
// recorded ones: two real construction sites, each in a system of its own.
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
import type { HaulAnswer, HaulBuild, HaulSellersAnswer } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import {
  ONE,
  routesApi,
  theRoutes,
} from '$lib/features/route/__fixtures__/the-routes';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { commanderShown } from '$lib/persistence/stores';
import HaulBoard from './HaulBoardTestHost.svelte';
import { rememberedSearch, saveChoices, tableFor, tonnes } from './haul';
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
    getHaulSellers: vi.fn(),
    getHaulSellersTogether: vi.fn(),
    getPluginKeys: vi.fn(),
    getCarrierLink: vi.fn(),
  };
});
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const lately = new Date(Date.now() - 60 * 60 * 1000).toISOString();
const recorded = journey as unknown as HaulAnswer;
const [HERE, THERE] = recorded.builds.map((build) => ({
  ...build,
  read_at: lately,
}));
/** The second site's list once more, as a site in the first one's system. */
const BESIDE: HaulBuild = {
  ...THERE,
  market_id: 3963439107,
  system_id64: HERE.system_id64,
  system_name: HERE.system_name,
  site_name: 'Judson Depot',
};
const SYSTEM = HERE.system_id64!;
const found = whereToBuy.within_150 as unknown as HaulSellersAnswer;

/** The site, with these builds: it adds up the ones it is asked for. */
function theSiteHas(...builds: HaulBuild[]): void {
  vi.mocked(api.getHaul).mockImplementation(async (_, counted) => ({
    ...recorded,
    claims_known: true,
    my_commanders: [ONE],
    hold_size_t: 784,
    hold_size_at: lately,
    builds,
    together: tableFor(
      builds.filter((build) => counted?.includes(build.market_id) ?? true),
      784,
    ),
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  theAccount.clear();
  theRoutes.clear();
  theRoutes.commanders = [ONE];
  commanderShown.hydrate();
  theSiteHas(HERE, THERE);
  vi.mocked(api.sendMyRoute).mockImplementation(routesApi.sendMyRoute as never);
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
afterEach(cleanup);

const shown = () => screen.findByTestId('haul-now');
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const side = () =>
  screen.queryByRole('group', { name: 'Which ticked builds to add up' });
const key = (name: string) => within(side()!).getByRole('button', { name });
const left = () => screen.getByTestId('haul-left-total').textContent;
const toBuy = () => screen.getByTestId('haul-buy-total').textContent;
const heading = () =>
  within(screen.getByTestId('haul-now')).getByRole('heading');
const where = () => vi.mocked(api.getHaulSellersTogether);

describe('This system | All ticked', () => {
  it('adds up the ticked builds of the system it was opened from, and all of them at one press', async () => {
    theSiteHas(HERE, BESIDE, THERE);
    const here = tableFor([HERE, BESIDE], 784);
    const all = tableFor([HERE, BESIDE, THERE], 784);
    const onpick = vi.fn();
    render(HaulBoard, { system: SYSTEM, onpick });
    await shown();
    expect(key('This system (2)')).toHaveAttribute('aria-pressed', 'true');
    expect(key('All ticked (3)')).toHaveAttribute('aria-pressed', 'false');
    const saysOf = (table: typeof here, builds: number, name: string) => {
      const top = screen.getByTestId('haul-now');
      expect(heading()).toHaveTextContent(name);
      expect(left()).toBe(tonnes(table.left_t));
      expect(toBuy()).toBe(tonnes(table.to_buy_t));
      expect(top).toHaveTextContent(tonnes(table.to_buy_t));
      expect(screen.getByTestId('haul-trips')).toHaveTextContent(
        `Trips left: ${table.trips} (hold 784 t)`,
      );
      expect(
        screen.getByRole('heading', { name: `Goods for ${builds} builds` }),
      ).toBeVisible();
      // The list's own line says the same, on a phone too.
      expect(screen.getByTestId('haul-all')).toHaveTextContent(
        `${name} ${builds} of ${builds} builds · ${tonnes(table.left_t)} still to deliver`,
      );
      expect(
        screen.getByTestId('haul-list-open').parentElement,
      ).toHaveTextContent(
        `${builds} of ${builds} builds ticked${name.replace('Ticked builds', '')}`,
      );
    };
    saysOf(here, 2, `Ticked builds in ${HERE.system_name}`);
    await fireEvent.click(key('All ticked (3)'));
    saysOf(all, 3, 'Ticked builds');
    expect(heading()).not.toHaveTextContent(HERE.system_name!);
    expect(onpick).toHaveBeenLastCalledWith(SYSTEM, 'all');
    await fireEvent.click(key('This system (2)'));
    saysOf(here, 2, `Ticked builds in ${HERE.system_name}`);
    expect(onpick).toHaveBeenLastCalledWith(SYSTEM, 'here');
    // No tick was changed, and the site was asked nothing more.
    expect(theAccount.has['account-one'] ?? {}).toEqual({});
    expect(api.getHaul).toHaveBeenCalledTimes(1);
    for (const build of [HERE, BESIDE])
      expect(screen.getByTestId(`haul-count-${build.market_id}`)).toBeChecked();
    expect(
      (
        await axe.run(screen.getByTestId('haul-now'), {
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
  });

  it('starts on all of them from the menu, as before there was a switch', async () => {
    render(HaulBoard);
    await shown();
    expect(key('All ticked (2)')).toHaveAttribute('aria-pressed', 'true');
    expect(left()).toBe(tonnes(recorded.together.left_t));
    // Another system is looked at, and the side stays.
    await fireEvent.change(screen.getByTestId('haul-system-select'), {
      target: { value: THERE.system_id64 },
    });
    expect(key('All ticked (2)')).toHaveAttribute('aria-pressed', 'true');
    expect(left()).toBe(tonnes(recorded.together.left_t));
    await fireEvent.click(key('This system (1)'));
    expect(left()).toBe(tonnes(THERE.needs.left_t));
    // And this side goes along with the system.
    await fireEvent.change(screen.getByTestId('haul-system-select'), {
      target: { value: SYSTEM },
    });
    expect(key('This system (1)')).toHaveAttribute('aria-pressed', 'true');
    expect(left()).toBe(tonnes(HERE.needs.left_t));
  });

  it('is about the one build where one is ticked there, with what finishes it', async () => {
    render(HaulBoard, { system: SYSTEM });
    await shown();
    expect(heading()).toHaveTextContent(HERE.site_name!);
    expect(screen.getByTestId('haul-next')).toHaveTextContent(
      "One load of Test Commander One's carrier finishes it.",
    );
    await fireEvent.click(key('All ticked (2)'));
    expect(heading()).toHaveTextContent('Ticked builds');
    expect(screen.queryByTestId('haul-next')).toBeNull();
  });

  it('shops for the side that is on, each with a search of its own', async () => {
    theSiteHas(HERE, BESIDE, THERE);
    render(HaulBoard, { system: SYSTEM });
    await shown();
    const open = screen.getByTestId('haul-where-open');
    expect(open).toHaveAccessibleName(
      `Where to buy for the ticked builds in ${HERE.system_name}`,
    );
    await fireEvent.click(open);
    expect(
      await screen.findByRole('dialog', {
        name: `Where to buy for Ticked builds in ${HERE.system_name}`,
      }),
    ).toBeVisible();
    await waitFor(() => expect(where()).toHaveBeenCalledTimes(1));
    expect(where().mock.calls[0][0]).toEqual([
      HERE.market_id,
      BESIDE.market_id,
    ]);
    // The two searches are kept apart.
    expect(rememberedSearch(`here:${SYSTEM}`)).not.toBeNull();
    expect(rememberedSearch('together')).toBeNull();

    // The other side is another question: its panel is opened anew.
    await fireEvent.click(key('All ticked (3)'));
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: /^Where to buy/u }),
      ).toBeNull(),
    );
    await press('haul-where-open');
    await waitFor(() => expect(where()).toHaveBeenCalledTimes(2));
    expect(where().mock.calls[1][0]).toEqual([
      HERE.market_id,
      BESIDE.market_id,
      THERE.market_id,
    ]);
  });

  it('sends the stops with the way to this system’s site alone', async () => {
    render(HaulBoard, { system: SYSTEM });
    await shown();
    await press('haul-where-open');
    await fireEvent.click(await screen.findByTestId('edmc-send'));
    await waitFor(() => expect(theRoutes.routes).toHaveLength(1));
    const [{ stops }] = theRoutes.routes;
    expect(stops.slice(found.stops.length).map((stop) => stop.station)).toEqual(
      [HERE.site_name],
    );
  });

  it('comes back from the map to the search of the side it was sent from', async () => {
    theSiteHas(HERE, BESIDE, THERE);
    // The system looked at last time was the other one.
    localStorage.setItem('edfinder.haul.system', THERE.system_id64!);
    for (const [buy, name, sites] of [
      [`here:${SYSTEM}`, `Ticked builds in ${HERE.system_name}`, 2],
      ['together', 'Ticked builds', 3],
    ] as const) {
      render(HaulBoard, { buy });
      expect(
        await screen.findByRole('dialog', { name: `Where to buy for ${name}` }),
      ).toBeVisible();
      await waitFor(() =>
        expect(where().mock.lastCall?.[0]).toHaveLength(sites),
      );
      cleanup();
    }
  });

  it('fills a carrier for the one system on either side, and says so where all are added up', async () => {
    render(HaulBoard, { system: SYSTEM });
    await shown();
    await press('haul-fit-open');
    const fits = () => screen.getByTestId('haul-fit-in').textContent;
    await screen.findByTestId('haul-fit-in');
    const before = fits();
    expect(before).toContain(HERE.site_name);
    expect(before).not.toContain(THERE.site_name);
    expect(screen.queryByTestId('haul-fit-here')).toBeNull();
    await fireEvent.click(key('All ticked (2)'));
    expect(fits()).toBe(before);
    expect(screen.getByTestId('haul-fit-here')).toHaveTextContent(
      `Only the ticked builds in ${HERE.system_name}: a carrier is in one system at a time.`,
    );
  });

  it('says what is on its way to this system’s sites alone, or to all', async () => {
    // Titanium is wanted in both systems, and a friend brings some to each.
    const brings = {
      symbol: 'titanium',
      who: 'Test Commander Three',
      until: '',
    };
    theSiteHas(
      { ...HERE, bringing: [{ ...brings, tonnes: 30 }] },
      { ...THERE, bringing: [{ ...brings, tonnes: 50 }] },
    );
    render(HaulBoard, { system: SYSTEM });
    await shown();
    const lines = () =>
      screen
        .getAllByTestId('haul-on-the-way')
        .map((one) => one.textContent?.replace(/\s+/gu, ' ').trim());
    const line = (tonnes: number, build: HaulBuild) =>
      `Test Commander Three is bringing ${tonnes} t to ${build.site_name}`;
    expect(lines()).toEqual([line(30, HERE)]);
    await fireEvent.click(key('All ticked (2)'));
    expect(lines()).toEqual([line(30, HERE) + line(50, THERE)]);
  });

  it('says what was just brought to this system’s sites alone, or to all', async () => {
    render(HaulBoard, { system: SYSTEM });
    await shown();
    // The same list of the other system's site, read since, with 7 t more.
    const [good, ...rest] = THERE.needs.goods;
    theSiteHas(HERE, {
      ...THERE,
      read_at: new Date(Date.now() - 60_000).toISOString(),
      needs: {
        ...THERE.needs,
        goods: [
          { ...good, provided: good.provided + 7, left: good.left - 7 },
          ...rest,
        ],
      },
    });
    await press('haul-refresh');
    await waitFor(() => expect(api.getHaul).toHaveBeenCalledTimes(2));
    await fireEvent.click(key('All ticked (2)'));
    expect(await screen.findByTestId('haul-brought')).toHaveTextContent(
      /^7 t brought, /u,
    );
    await fireEvent.click(key('This system (1)'));
    expect(screen.queryByTestId('haul-brought')).toBeNull();
  });

  it('says when what is aboard is wanted in another system too, on this side alone', async () => {
    const said = () => screen.queryByTestId('haul-aboard-elsewhere');
    // 1,000 t of titanium is aboard, and each site alone could use all of it.
    const withTitanium = (build: HaulBuild): HaulBuild => ({
      ...build,
      needs: {
        ...build.needs,
        goods: build.needs.goods.map((good) =>
          good.symbol === 'titanium'
            ? { ...good, carrier: 1_000, to_buy: good.left - 1_000 }
            : good,
        ),
      },
    });
    theSiteHas(withTitanium(HERE), withTitanium(THERE));
    render(HaulBoard, { system: SYSTEM });
    await shown();
    expect(said()).toHaveTextContent(
      /^Ticked builds in other systems need some of what is aboard too\.$/u,
    );
    // The trips are read before it.
    expect(
      screen.getByTestId('haul-trips').compareDocumentPosition(said()!),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await fireEvent.click(key('All ticked (2)'));
    expect(said()).toBeNull();
    cleanup();
    // Nothing that the other one needs is aboard, as the list was recorded.
    theSiteHas(HERE, THERE);
    render(HaulBoard, { system: SYSTEM });
    await shown();
    expect(said()).toBeNull();
  });

  it('is not there where it would change nothing', async () => {
    // Every build is in this system.
    theSiteHas(HERE, BESIDE);
    render(HaulBoard, { system: SYSTEM });
    await shown();
    expect(side()).toBeNull();
    expect(heading()).toHaveTextContent(/^Ticked builds$/u);
    cleanup();

    // The build in the other system is not ticked; once it is, there are two.
    theSiteHas(HERE, BESIDE, THERE);
    saveChoices(localStorage, { [String(THERE.market_id)]: false });
    render(HaulBoard, { system: SYSTEM });
    await shown();
    await waitFor(() =>
      expect(screen.getByTestId('haul-all')).toHaveTextContent('2 of 3 builds'),
    );
    expect(side()).toBeNull();
    cleanup();
    localStorage.clear();
    theAccount.clear();

    // One build is pressed: the page is about that one, on either side.
    render(HaulBoard, { system: SYSTEM });
    await shown();
    await waitFor(() => expect(side()).not.toBeNull());
    await press(`haul-build-${BESIDE.market_id}`);
    expect(side()).toBeNull();
    await press('haul-all');
    expect(key('This system (2)')).toHaveAttribute('aria-pressed', 'true');
    cleanup();

    // Nothing there can be ticked: the page is as it was.
    render(HaulBoard, { system: '999' });
    await screen.findByTestId('haul-none-here');
    expect(side()).toBeNull();
    expect(screen.getByTestId('haul-all')).toHaveTextContent('3 of 3 builds');
  });

  it('says that none is ticked there, and never shows another system’s goods for it', async () => {
    render(HaulBoard, { system: SYSTEM });
    await shown();
    await press(`haul-count-${HERE.market_id}`);
    expect(await screen.findByTestId('haul-nothing-to-add')).toHaveTextContent(
      `No build in ${HERE.system_name} is ticked. Tick the ones to add up in the list.`,
    );
    expect(key('This system (0)')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('haul-where-open')).toBeDisabled();
    await fireEvent.click(key('All ticked (1)'));
    await waitFor(() => expect(left()).toBe(tonnes(THERE.needs.left_t)));
  });
});
