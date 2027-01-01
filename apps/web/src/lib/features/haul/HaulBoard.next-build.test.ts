// One carrier load that finishes what is being built and brings the plan's next
// build or two: on the Haul page, with the real plan of 50 steps beside the two
// real construction sites of the journeys' answer.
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
import type { HaulAnswer, HaulSellersAnswer } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import type { PlannerSite } from '$lib/features/plan/model';
import {
  ONE as FIRST,
  TWO as SECOND,
  theRoutes,
} from '$lib/features/route/__fixtures__/the-routes';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import {
  colonyProjects,
  commanderShown,
  planLinks,
} from '$lib/persistence/stores';
import journey from '../../../../cypress/fixtures/journeys/haul/haul.json';
import told from '../../../../cypress/fixtures/journeys/haul/loads.json';
import HaulBoard from './HaulBoardTestHost.svelte';
import {
  BODIES,
  FACILITIES,
  STEPS,
  cargoFigures,
  planRecord,
} from './__fixtures__/plans';
import { tonnes } from './haul';

vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  getHaul: vi.fn(),
  getHaulCarriers: vi.fn(),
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

const answer = journey as unknown as HaulAnswer;
// 15,661 t and 2,117 t still to buy. The first carrier has 24,660 t free, the
// second 1,000 t.
const [BIG, SMALL] = answer.builds;
const [ONE, TWO] = answer.carriers!;
const figures = cargoFigures().facilities;
/** The real plan's steps of these kinds, as if nothing of them was started. */
const LODGE = 'surface_settlement_tourism_t2_l'; // 8,538 t
const FARM = 'orbital_installation_space_farm'; // 6,722 t
const OUTPOST = 'orbital_outpost_commercial'; // 18,473 t
/** On the first carrier, and wanted by a planned build where no real one does. */
const STEEL = ONE.goods!.steel;
const takes = (facility: string): number =>
  Object.values(figures[facility].goods).reduce((sum, one) => sum + one, 0);

/** A plan whose first port stands, with these still to start after it. */
function stepsOf(...kinds: string[]): PlannerSite[] {
  const left = STEPS.filter((step) => step.status === 'planned');
  return [
    { ...STEPS[0], status: 'complete' },
    ...kinds.map((kind) => {
      const at = left.findIndex((step) => step.facility_id === kind);
      return { ...left.splice(at, 1)[0], name: '' };
    }),
  ];
}
let steps: PlannerSite[] = [];
function plan(build: (typeof answer.builds)[number], ...kinds: string[]) {
  steps = stepsOf(...kinds);
  const record = planRecord(steps, build.system_id64!, build.system_name!);
  colonyProjects.set({
    version: 3,
    state: { projects: { [record.id]: record } },
  });
}
const withRoom = (one: number, two: number) =>
  vi.mocked(api.getHaul).mockResolvedValue({
    ...answer,
    carriers: [
      { ...ONE, capacity_t: one + 340 },
      { ...TWO, capacity_t: two + 200 },
    ],
  });
const found = (id: string) => screen.findByTestId(id);
const press = async (id: string) => fireEvent.click(await found(id));
const text = (id: string) =>
  screen.getByTestId(id).textContent?.replace(/\s+/gu, ' ').trim();
async function fill(build: (typeof answer.builds)[number]): Promise<void> {
  render(HaulBoard, { system: build.system_id64! });
  await found('haul-planned');
  await press('haul-fit-open');
  await found('haul-fit-room');
}
/** The tonnes of every good in the list, added up. */
const listed = (): number =>
  screen
    .getAllByTestId(/^haul-fit-good-/u)
    .map((row) => row.lastElementChild!.textContent!.replace(/\D/gu, ''))
    .reduce((sum, one) => sum + Number(one), 0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T00:20:40Z'));
  vi.resetAllMocks();
  localStorage.clear();
  theAccount.clear();
  theRoutes.clear();
  planLinks.set({});
  commanderShown.set('all');
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated: true,
    loading: false,
    user: { account_id: 'account-one', commander_name: null, is_owner: false },
    ownerClaimAvailable: false,
    error: null,
  });
  vi.mocked(api.getHaul).mockResolvedValue(answer);
  vi.mocked(api.getHaulSites).mockResolvedValue({
    sites: [],
    claims: [],
    my_commanders: [],
  });
  vi.mocked(api.getHaulSellersOfGoods).mockRejectedValue(
    new ApiError(503, '', {}),
  );
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [],
  });
  vi.mocked(api.getV3PlanCatalogue).mockResolvedValue({
    rulebook_release: '',
    facilities: FACILITIES,
  });
  vi.mocked(api.getPlanCargoFigures).mockResolvedValue(cargoFigures());
  vi.mocked(api.listV3PlanBodies).mockResolvedValue(
    BODIES as unknown as Awaited<ReturnType<typeof api.listV3PlanBodies>>,
  );
  vi.mocked(api.getPluginKeys).mockResolvedValue([]);
  vi.mocked(api.getCarrierLink).mockResolvedValue({
    available: false,
    links: [],
    recent_seconds_left: 0,
  } as unknown as Awaited<ReturnType<typeof api.getCarrierLink>>);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the next planned builds in Fill a carrier', () => {
  it('go on one by one, and the load, its list and its total go with them', async () => {
    plan(BIG, FARM, LODGE);
    await fill(BIG);
    expect(text('haul-fit-result')).toContain(
      'Load 15,661 t to finish the site. That leaves 8,999 t of room.',
    );
    const next = screen.getByTestId('haul-fit-next');
    // The second would take the room twice over.
    expect(within(next).getAllByRole('listitem')).toHaveLength(1);
    expect(next).toHaveTextContent("Your plan's next build fits whole");
    expect(next).toHaveTextContent(`${tonnes(takes(FARM))} more to load`);
    expect(screen.queryByTestId('haul-fit-add-all')).toBeNull();
    expect(text('haul-fit-planned-note')).toContain(
      'goods cannot be unloaded until you have placed its site in the game, so they stay on the carrier until then.',
    );

    await press('haul-fit-add');
    const all = BIG.needs.to_buy_t + takes(FARM);
    expect(text('haul-fit-result')).toContain(
      `Load ${tonnes(all)} to finish the site and bring 1 planned build. That leaves ${tonnes(24_660 - all)} of room.`,
    );
    expect(text('haul-fit-load-total')).toBe(tonnes(all));
    expect(listed()).toBe(all);
    // It is ticked in the list, and the top counts it too.
    expect(
      screen.getByTestId(`haul-count-plan-${steps[1].site_id}`),
    ).toBeChecked();
    expect(text('haul-buy-total')).toBe(tonnes(all));
    // The one after it is too big for what is left, and that is said.
    expect(screen.queryByTestId('haul-fit-next')).toBeNull();
    expect(text('haul-fit-next-too-big')).toContain(
      `takes ${tonnes(takes(LODGE))} more, and ${tonnes(24_660 - all)} of room is left.`,
    );
    expect(screen.getByTestId('haul-fit-planned-note')).toBeInTheDocument();

    await press(`haul-fit-off-${steps[1].site_id}`);
    expect(text('haul-fit-load-total')).toBe(tonnes(BIG.needs.to_buy_t));
    expect(
      screen.getByTestId(`haul-count-plan-${steps[1].site_id}`),
    ).not.toBeChecked();
    expect(screen.getByTestId('haul-fit-next')).toBeInTheDocument();
  });

  it('go on two at a time, and Where to buy is for the whole load', async () => {
    plan(SMALL, LODGE, LODGE, FARM);
    await fill(SMALL);
    const two = 2 * takes(LODGE) - STEEL;
    expect(text('haul-fit-add-all')).toBe(`Add the next 2: ${tonnes(two)}`);
    const { violations } = await axe.run(screen.getByTestId('haul-fit'), {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(violations).toEqual([]);
    await press('haul-fit-add-all');
    const all = SMALL.needs.to_buy_t + two;
    expect(text('haul-fit-result')).toContain(
      'to finish the site and bring 2 planned builds.',
    );
    expect(text('haul-fit-load-total')).toBe(tonnes(all));
    await press('haul-fit-where');
    await waitFor(() => expect(api.getHaulSellersOfGoods).toHaveBeenCalled());
    const [goods, system] = vi.mocked(api.getHaulSellersOfGoods).mock.calls[0];
    expect(system).toBe(SMALL.system_id64);
    expect(goods.reduce((sum, one) => sum + one.to_buy, 0)).toBe(all);
  });

  it('are in the stops that go to EDMC, to the tonne', async () => {
    plan(BIG, FARM);
    theRoutes.commanders = [FIRST];
    // The recorded answer's own first station, asked for these goods.
    const one = told.loads.one.answer as unknown as HaulSellersAnswer;
    vi.mocked(api.getHaulSellersOfGoods).mockImplementation(async (goods) => {
      const all = goods.filter(({ to_buy }) => to_buy > 0);
      return {
        ...one,
        goods: all.map(({ symbol, to_buy }) => ({
          symbol,
          name: symbol,
          to_buy,
          sellers: [],
        })),
        stops: [
          {
            ...one.stops[0],
            tonnes: all.reduce((sum, { to_buy }) => sum + to_buy, 0),
            goods: all.map(({ symbol, to_buy }) => ({
              symbol,
              name: symbol,
              tonnes: to_buy,
              short: false,
            })),
          },
        ],
      };
    });
    await fill(BIG);
    await press('haul-fit-add');
    await press('haul-fit-where');
    await fireEvent.click(await screen.findByTestId('edmc-send'));
    await waitFor(() => expect(theRoutes.routes).toHaveLength(1));
    const sent = (theRoutes.routes[0].stops[0].goods ?? []).reduce(
      (sum, { tonnes: bought }) => sum + (bought ?? 0),
      0,
    );
    expect(sent).toBe(BIG.needs.to_buy_t + takes(FARM));
  });

  it('are not offered past one that is too big', async () => {
    plan(BIG, OUTPOST, FARM);
    await fill(BIG);
    expect(screen.queryByTestId('haul-fit-next')).toBeNull();
    expect(text('haul-fit-next-too-big')).toMatch(
      /^The next build of your plan does not fit whole: Step 2: .+ takes 18,473 t more, and 8,999 t of room is left\.$/u,
    );
    expect(screen.queryByTestId('haul-room-for-next')).toBeNull();
  });

  it('are not offered while a real site is left out: the room is for that', async () => {
    plan(BIG, FARM);
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      // Both in one system, and room for the small one and a planned one.
      builds: [
        BIG,
        {
          ...SMALL,
          system_id64: BIG.system_id64,
          system_name: BIG.system_name,
        },
      ],
      carriers: [{ ...ONE, capacity_t: 15_000 }],
    });
    await fill(BIG);
    expect(text('haul-fit-result')).toContain('to finish 1 of the 2 sites.');
    expect(screen.queryByTestId('haul-fit-next')).toBeNull();
    expect(screen.queryByTestId('haul-fit-next-too-big')).toBeNull();
    expect(screen.getByTestId('haul-fit-fill-rest')).toBeInTheDocument();
  });

  it('are offered for the carrier that is pressed, and it stays pressed', async () => {
    plan(SMALL, LODGE);
    withRoom(2_500, 24_000);
    await fill(SMALL);
    // The first finishes the site, and has no room for more.
    expect(screen.getByTestId('haul-fit-next-too-big')).toBeInTheDocument();
    await press(`haul-fit-carrier-${TWO.carrier_id}`);
    await press('haul-fit-add');
    expect(text('haul-fit-load-total')).toBe(
      tonnes(SMALL.needs.to_buy_t + takes(LODGE) - STEEL),
    );
    expect(
      screen.getByTestId(`haul-fit-carrier-${TWO.carrier_id}`),
    ).toHaveAttribute('aria-pressed', 'true');
    // The top now names that one.
    expect(text('haul-next')).toMatch(
      /^One load of Test Commander Two's carrier finishes Judson Depot and brings 1 planned build\./u,
    );
  });

  describe('stay on the carrier that is shown, though the top names another', () => {
    const isShown = (one: typeof ONE) =>
      expect(
        screen.getByTestId(`haul-fit-carrier-${one.carrier_id}`),
      ).toHaveAttribute('aria-pressed', 'true');
    /** All the build needs is on the first carrier. */
    const aboard = {
      ...SMALL,
      needs: {
        ...SMALL.needs,
        to_buy_t: 0,
        goods: SMALL.needs.goods.map((good) => ({
          ...good,
          carrier: good.left,
          to_buy: 0,
          by_carrier: { [ONE.carrier_id]: good.left, [TWO.carrier_id]: 0 },
        })),
      },
    };
    const both = [
      { ...ONE, capacity_t: 25_000 },
      { ...TWO, capacity_t: 30_000 },
    ];
    const hold = (whose: typeof ONE) => [
      {
        commander_name: whose.commander_name,
        hold_size_t: SMALL.needs.left_t,
        hold_size_at: answer.carrier_at!,
      },
    ];

    it.each([
      [
        "a ship's trip finishes the build",
        'One trip by',
        { ...answer, carriers: both, commanders: hold(ONE) },
      ],
      [
        'all of the build is aboard',
        'All of it is on',
        { ...answer, carriers: both, builds: [BIG, aboard] },
      ],
    ])('where %s', async (_, top, has) => {
      plan(SMALL, FARM, FARM);
      vi.mocked(api.getHaul).mockResolvedValue(has);
      await fill(SMALL);
      expect(text('haul-next')).toContain(top);
      isShown(ONE);
      await press(`haul-fit-carrier-${TWO.carrier_id}`);
      await press('haul-fit-add');
      await found(`haul-fit-off-${steps[1].site_id}`);
      isShown(TWO);
      await press('haul-fit-add');
      await found(`haul-fit-off-${steps[2].site_id}`);
      isShown(TWO);
      await press(`haul-fit-off-${steps[2].site_id}`);
      await press(`haul-fit-off-${steps[1].site_id}`);
      await found('haul-fit-add-all');
      isShown(TWO);
      await press('haul-fit-add-all');
      await found(`haul-fit-off-${steps[2].site_id}`);
      isShown(TWO);
    });

    it('also where none was picked, and the build is of the other commander', async () => {
      plan(SMALL, FARM);
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answer,
        builds: [BIG, { ...SMALL, journal_fid: 'F1000062' }],
        my_commanders: [FIRST, SECOND],
        carriers: both,
        commanders: hold(TWO),
      });
      await fill(SMALL);
      isShown(ONE);
      await press('haul-fit-add');
      await found(`haul-fit-off-${steps[1].site_id}`);
      expect(text('haul-next')).toContain("Test Commander Two's carrier");
      isShown(ONE);
    });

    it('until the top names another for a reason of its own', async () => {
      plan(SMALL, FARM);
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answer,
        carriers: both,
        commanders: hold(ONE),
      });
      await fill(SMALL);
      await press(`haul-fit-carrier-${TWO.carrier_id}`);
      await press('haul-fit-add');
      await found(`haul-fit-off-${steps[1].site_id}`);
      isShown(TWO);
      // The tick is taken off in the list.
      await press(`haul-count-plan-${steps[1].site_id}`);
      await found('haul-fit-next');
      isShown(ONE);
    });
  });

  it('are offered by themselves where nothing is being built', async () => {
    plan({ ...BIG, system_id64: '288232575176', system_name: 'Test' }, FARM);
    render(HaulBoard, { system: '288232575176' });
    await found('haul-planned');
    await press('haul-fit-open');
    await press('haul-fit-add');
    const all = takes(FARM) - STEEL;
    expect(text('haul-fit-result')).toBe(
      `Load ${tonnes(all)} to bring 1 planned build. That leaves ${tonnes(24_660 - all)} of room.`,
    );
  });

  it('are none for a member with no plan', async () => {
    render(HaulBoard, { system: BIG.system_id64! });
    await press('haul-fit-open');
    await found('haul-fit-result');
    expect(screen.queryByTestId('haul-fit-next')).toBeNull();
    expect(screen.queryByTestId('haul-fit-next-too-big')).toBeNull();
    expect(screen.queryByTestId('haul-fit-planned-note')).toBeNull();
    expect(screen.queryByTestId('haul-room-for-next')).toBeNull();
  });
});

describe('the next planned build at the top of Haul', () => {
  it('is said in one line where one load finishes the build and it fits whole', async () => {
    plan(BIG, FARM, LODGE);
    render(HaulBoard, { system: BIG.system_id64! });
    await found('haul-planned');
    expect(text('haul-next')).toContain('carrier finishes it.');
    expect(text('haul-room-for-next')).toMatch(
      /^There is room for your plan's next too: step 2, .+, 6,722 t more\.$/u,
    );
    // Once it is on, the top says what the load does, and adds up with it.
    await fireEvent.click(
      screen.getByTestId(`haul-count-plan-${steps[1].site_id}`),
    );
    const all = BIG.needs.to_buy_t + takes(FARM);
    expect(text('haul-next')).toContain(
      'finishes Confessor Prospect and brings 1 planned build.',
    );
    expect(text('haul-next')).toContain(`${tonnes(all)}, are still to buy`);
    expect(text('haul-buy-total')).toBe(tonnes(all));
    expect(screen.queryByTestId('haul-room-for-next')).toBeNull();
  });

  it('is not said where every ticked build is added up, in two systems', async () => {
    plan(BIG, FARM);
    render(HaulBoard, { system: BIG.system_id64!, ticked: 'all' });
    await found('haul-planned');
    expect(screen.queryByTestId('haul-room-for-next')).toBeNull();
    expect(screen.queryByTestId('haul-next')).toBeNull();
  });

  it('is not said where it takes one load of each carrier', async () => {
    plan(BIG, FARM);
    withRoom(12_000, 12_000);
    render(HaulBoard, { system: BIG.system_id64! });
    await found('haul-planned');
    expect(text('haul-next')).toContain('One load of each carrier finishes it');
    expect(screen.queryByTestId('haul-room-for-next')).toBeNull();
  });

  it('names both builds where two are being built', async () => {
    plan(BIG, FARM);
    const both = {
      ...answer,
      builds: [
        BIG,
        {
          ...SMALL,
          system_id64: BIG.system_id64,
          system_name: BIG.system_name,
        },
      ],
    };
    vi.mocked(api.getHaul).mockResolvedValue(both);
    render(HaulBoard, { system: BIG.system_id64! });
    await found('haul-planned');
    expect(text('haul-next')).toContain('carrier finishes both builds.');
    expect(text('haul-room-for-next')).toContain('6,722 t more.');
    await fireEvent.click(
      screen.getByTestId(`haul-count-plan-${steps[1].site_id}`),
    );
    expect(text('haul-next')).toContain(
      'finishes both builds and brings 1 planned build.',
    );
    // Where it takes a load of each carrier, the top names none of them.
    cleanup();
    vi.mocked(api.getHaul).mockResolvedValue({
      ...both,
      carriers: [ONE, TWO].map((one) => ({ ...one, capacity_t: 14_000 })),
    });
    render(HaulBoard, { system: BIG.system_id64! });
    await found('haul-planned');
    expect(screen.queryByTestId('haul-next')).toBeNull();
  });

  it('leaves room for the other ticked builds where one is pressed', async () => {
    plan(BIG, FARM, FARM);
    withRoom(BIG.needs.to_buy_t + 2 * takes(FARM), 1_000);
    render(HaulBoard, { system: BIG.system_id64! });
    await found('haul-planned');
    await fireEvent.click(
      screen.getByTestId(`haul-count-plan-${steps[1].site_id}`),
    );
    await press(`haul-build-${BIG.market_id}`);
    expect(text('haul-next')).toContain('carrier finishes it. ');
    expect(text('haul-room-for-next')).toMatch(
      /^With the other ticked builds on it there is still room for your plan's next: step 3, .+, 6,722 t more\.$/u,
    );
    // One tonne less, and there is not.
    cleanup();
    withRoom(BIG.needs.to_buy_t + 2 * takes(FARM) - 1, 1_000);
    render(HaulBoard, { system: BIG.system_id64! });
    await found('haul-planned');
    await press(`haul-build-${BIG.market_id}`);
    expect(screen.queryByTestId('haul-room-for-next')).toBeNull();
  });

  it("is not said while a ship's trip finishes the build", async () => {
    plan(SMALL, FARM);
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      commanders: [
        {
          commander_name: ONE.commander_name,
          hold_size_t: SMALL.needs.left_t,
          hold_size_at: answer.carrier_at!,
        },
      ],
    });
    render(HaulBoard, { system: SMALL.system_id64! });
    await found('haul-planned');
    expect(text('haul-next')).toContain('One trip');
    expect(screen.queryByTestId('haul-room-for-next')).toBeNull();
  });
});
