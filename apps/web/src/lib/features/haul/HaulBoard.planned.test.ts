// The steps of the member's plans on the Haul page: a real plan of 50 steps
// (__fixtures__/plans.ts) beside the two real construction sites of the
// journeys' answer.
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
import type { HaulAnswer, HaulSite } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { planAccount } from '$lib/features/plan/account/plan-account.svelte';
import type { ColonyProjectRecord } from '$lib/persistence/storage';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import {
  colonyProjects,
  commanderShown,
  planLinks,
} from '$lib/persistence/stores';
import journey from '../../../../cypress/fixtures/journeys/haul/haul.json';
import evaluated from '../plan/__fixtures__/plan-evaluate-real.json';
import HaulBoard from './HaulBoardTestHost.svelte';
import {
  BODIES,
  FACILITIES,
  PLAN_SYSTEM,
  PLAN_SYSTEM_NAME,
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
const [FIRST] = answer.builds;
const BUILT_IN = FIRST.system_id64!;
const cargo = evaluated.answer.cargo.sites;
const NEXT = cargo[0];

function sign(authenticated: boolean): void {
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated,
    loading: false,
    user: authenticated
      ? { account_id: 'account-one', commander_name: null, is_owner: false }
      : null,
    ownerClaimAvailable: false,
    error: null,
  });
}
function keepPlans(...records: ColonyProjectRecord[]): void {
  colonyProjects.set({
    version: 3,
    state: {
      projects: Object.fromEntries(records.map((one) => [one.id, one])),
    },
  });
}
/** The real plan, as if it were for the first real build's system. */
const beside = () => planRecord(STEPS, BUILT_IN, FIRST.system_name!);
const ofMine = (sites: HaulSite[] = []) =>
  vi.mocked(api.getHaulSites).mockResolvedValue({
    sites,
    claims: [],
    my_commanders: [],
  });
const step = (id: string) => screen.findByTestId(`haul-plan-${id}`);
const tick = (id: string) => screen.findByTestId(`haul-count-plan-${id}`);
const leftTotal = () => screen.getByTestId('haul-left-total').textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T00:20:40Z'));
  vi.resetAllMocks();
  localStorage.clear();
  theAccount.clear();
  planLinks.set({});
  commanderShown.set('all');
  keepPlans(beside());
  sign(true);
  vi.mocked(api.getHaul).mockResolvedValue(answer);
  ofMine();
  vi.mocked(api.getHaulSellersOfGoods).mockReturnValue(new Promise(() => {}));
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

describe('planned builds on the Haul page', () => {
  it('stand under their system, none ticked, and change nothing until one is', async () => {
    render(HaulBoard, { system: BUILT_IN, ticked: 'all' });
    const list = await screen.findByTestId('haul-planned');
    expect(list).toHaveAccessibleName(`Planned in ${FIRST.system_name}`);
    expect(within(list).getByText('Planned, an estimate')).toBeVisible();
    expect(within(list).getAllByRole('checkbox')).toSatisfy(
      (boxes: HTMLInputElement[]) => boxes.every((box) => !box.checked),
    );
    // A long plan shows its next five; the rest is one press away.
    expect(within(list).getAllByTestId(/^haul-plan-/u)).toHaveLength(5);
    await fireEvent.click(screen.getByTestId('haul-planned-more'));
    expect(within(list).getAllByTestId(/^haul-plan-/u)).toHaveLength(
      cargo.length,
    );
    expect(await step(NEXT.site_id)).toHaveTextContent(tonnes(NEXT.tonnes));
    expect(leftTotal()).toBe(tonnes(answer.together.left_t));
    expect(screen.getByTestId('haul-all')).toHaveTextContent('2 of 2 builds ·');
  });

  it('say what is left to buy, and which has everything aboard, by itself', async () => {
    const figures = cargoFigures();
    // Enough on one carrier for the tenth step planned, and nothing more.
    const later = cargo[9];
    const all = figures.facilities[later.facility_id].goods;
    const [one, ...others] = answer.carriers!;
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      together: { ...answer.together, goods: [], left_t: 0, to_buy_t: 0 },
      carriers: [{ ...one, goods: all }, ...others],
    });
    render(HaulBoard, { system: BUILT_IN });
    const first = await step(NEXT.site_id);
    const aboard = Object.entries(
      figures.facilities[NEXT.facility_id].goods,
    ).reduce(
      (sum, [good, amount]) => sum + Math.min(amount, all[good] ?? 0),
      0,
    );
    expect(first).toHaveTextContent(`${tonnes(NEXT.tonnes - aboard)} to buy`);
    // It is folded away, so it is said on top; one press opens it.
    expect(screen.queryByTestId(`haul-plan-${later.site_id}`)).toBeNull();
    const ready = screen.getByTestId('haul-planned-ready');
    expect(ready).toHaveTextContent(/^Everything is aboard for step \d+: /u);
    // The steps before it want the same goods.
    const planned = screen.getByTestId('haul-planned');
    const asked = within(planned).getByRole('button', {
      name: 'Planned, an estimate',
    });
    await fireEvent.click(asked);
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'still to buy is for each step by itself',
    );
    await fireEvent.click(asked);
    await fireEvent.click(ready);
    expect(await step(later.site_id)).toHaveAttribute('aria-pressed', 'true');
    expect(await step(later.site_id)).toHaveTextContent('Everything is aboard');
    expect(screen.queryByTestId('haul-planned-ready')).toBeNull();
    // The goods beside it say the same.
    expect(screen.getByTestId('haul-buy-total')).toHaveTextContent(tonnes(0));
  });

  it('say nothing of buying while nothing is aboard', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({ ...answer, carriers: [] });
    render(HaulBoard, { system: BUILT_IN });
    expect(await step(NEXT.site_id)).not.toHaveTextContent('to buy');
    await fireEvent.click(
      within(screen.getByTestId('haul-planned')).getByRole('button', {
        name: 'Planned, an estimate',
      }),
    );
    expect(screen.getByRole('tooltip')).not.toHaveTextContent('to buy');
  });

  it('is not offered to be shared: only a site of the game can be', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      sharing_ready: true,
    });
    render(HaulBoard, { system: BUILT_IN });
    await fireEvent.click(await step(NEXT.site_id));
    expect(screen.getByTestId('haul-now')).toHaveTextContent('Planned, an');
    expect(screen.queryByTestId('haul-share-open')).toBeNull();
    await fireEvent.click(screen.getByTestId(`haul-build-${FIRST.market_id}`));
    expect(screen.getByTestId('haul-share-open')).toBeInTheDocument();
  });

  it('count in the goods once ticked, with the carriers counted once, and stay ticked', async () => {
    const { unmount } = render(HaulBoard, { system: BUILT_IN, ticked: 'all' });
    await fireEvent.click(await tick(NEXT.site_id));
    const sum = answer.together.left_t + NEXT.tonnes;
    expect(leftTotal()).toBe(tonnes(sum));
    // 340 t and 200 t are aboard; the real builds need all of it already.
    const aboard = answer.together.left_t - answer.together.to_buy_t;
    expect(screen.getByTestId('haul-buy-total')).toHaveTextContent(
      tonnes(sum - aboard),
    );
    expect(screen.getByTestId('haul-all')).toHaveTextContent(
      '2 of 2 builds and 1 planned',
    );
    expect(screen.getByTestId('haul-about')).toHaveTextContent(
      '1 of them is only planned: an estimate.',
    );
    // The site was not asked to add anything up.
    expect(api.getHaul).toHaveBeenCalledTimes(1);

    unmount();
    render(HaulBoard, { system: BUILT_IN, ticked: 'all' });
    expect(await tick(NEXT.site_id)).toBeChecked();
    expect(leftTotal()).toBe(tonnes(sum));
  });

  it('count with their own system or with all, whichever side is picked', async () => {
    render(HaulBoard, { system: BUILT_IN });
    const side = await screen.findByRole('group', {
      name: 'Which ticked builds to add up',
    });
    await fireEvent.click(await tick(NEXT.site_id));
    expect(leftTotal()).toBe(tonnes(FIRST.needs.left_t + NEXT.tonnes));
    expect(screen.getByTestId('haul-all')).toHaveTextContent(
      '1 of 1 build and 1 planned',
    );
    // One is the game's and one a plan's: near this system, and no other.
    await fireEvent.click(screen.getByTestId('haul-where-open'));
    await waitFor(() => expect(api.getHaulSellersOfGoods).toHaveBeenCalled());
    const [goods, system] = vi.mocked(api.getHaulSellersOfGoods).mock.calls[0];
    expect(system).toBe(BUILT_IN);
    const aboard = FIRST.needs.left_t - FIRST.needs.to_buy_t;
    expect(goods.reduce((sum, good) => sum + good.to_buy, 0)).toBe(
      FIRST.needs.left_t + NEXT.tonnes - aboard,
    );
    await fireEvent.click(
      within(side).getByRole('button', { name: 'All ticked (3)' }),
    );
    expect(leftTotal()).toBe(tonnes(answer.together.left_t + NEXT.tonnes));
  });

  it('are left out with their system, when another one alone is added up', async () => {
    keepPlans(planRecord());
    render(HaulBoard, { system: PLAN_SYSTEM });
    await fireEvent.click(await tick(NEXT.site_id));
    cleanup();
    render(HaulBoard, { system: BUILT_IN });
    const all = await screen.findByRole('button', { name: 'All ticked (3)' });
    expect(leftTotal()).toBe(tonnes(FIRST.needs.left_t));
    expect(screen.getByTestId('haul-all')).toHaveTextContent('1 of 1 build ·');
    await fireEvent.click(all);
    expect(leftTotal()).toBe(tonnes(answer.together.left_t + NEXT.tonnes));
  });

  it('are bought for by their goods and tonnes, near the system they are for', async () => {
    vi.mocked(api.getHaulSellersOfGoods).mockRejectedValue(
      new ApiError(503, '/api/v1/haul/sellers/goods', {}),
    );
    render(HaulBoard, { system: BUILT_IN });
    await fireEvent.click(await step(NEXT.site_id));
    expect(screen.getByTestId('haul-about')).toHaveTextContent(
      'Planned, an estimate',
    );
    expect(leftTotal()).toBe(tonnes(NEXT.tonnes));
    await fireEvent.click(screen.getByTestId('haul-where-open'));
    await waitFor(() => expect(api.getHaulSellersOfGoods).toHaveBeenCalled());
    const [goods, system] = vi.mocked(api.getHaulSellersOfGoods).mock.calls[0];
    expect(system).toBe(BUILT_IN);
    const figures = cargoFigures().facilities[NEXT.facility_id].goods;
    expect(
      Object.fromEntries(goods.map((good) => [good.symbol, good.to_buy])),
    ).toEqual({
      ...figures,
      steel: figures.steel - 40,
      ...(figures.cmmcomposite
        ? { cmmcomposite: Math.max(0, figures.cmmcomposite - 500) }
        : {}),
    });
    expect(api.getHaulSellers).not.toHaveBeenCalled();
    expect(api.getHaulSellersTogether).not.toHaveBeenCalled();
  });

  it('can go on a carrier with the real builds, and be bought for as that load', async () => {
    vi.mocked(api.getHaulSellersOfGoods).mockRejectedValue(
      new ApiError(503, '', {}),
    );
    // Small enough to go with the real build on the carrier with the room.
    const small = cargo.find((one) => one.tonnes < 8_000)!;
    render(HaulBoard, { system: BUILT_IN, step: small.site_id });
    await fireEvent.click(await tick(small.site_id));
    await fireEvent.click(screen.getByTestId('haul-fit-open'));
    const load = within(await screen.findByTestId('haul-fit-in'));
    expect(load.getAllByRole('listitem')).toHaveLength(2);
    expect(load.getAllByRole('listitem')[1]).toHaveTextContent(
      `Planned, an estimate needs ${tonnes(small.tonnes)}`,
    );
    await fireEvent.click(screen.getByTestId('haul-fit-where'));
    await waitFor(() => expect(api.getHaulSellersOfGoods).toHaveBeenCalled());
    // The two together, with what is on both carriers taken off.
    const [goods, system] = vi.mocked(api.getHaulSellersOfGoods).mock.calls[0];
    expect(system).toBe(BUILT_IN);
    const figures = cargoFigures().facilities[small.facility_id].goods;
    const steel = FIRST.needs.goods.find(({ symbol }) => symbol === 'steel')!;
    expect(goods.find(({ symbol }) => symbol === 'steel')?.to_buy).toBe(
      figures.steel + steel.left - 40,
    );
  });

  it('say which body each is on, once that is known', async () => {
    keepPlans(planRecord());
    render(HaulBoard, { system: PLAN_SYSTEM });
    const { body_ref } = STEPS.find(({ site_id }) => site_id === NEXT.site_id)!;
    const { name } = BODIES.bodies.find(({ body_id }) => body_id === body_ref)!;
    await waitFor(() =>
      expect(
        screen.getByTestId(`haul-plan-${NEXT.site_id}`).querySelector('small'),
      ).toHaveTextContent(`Body ${name.slice(PLAN_SYSTEM_NAME.length + 1)}`),
    );
    expect(api.listV3PlanBodies).toHaveBeenCalledTimes(1);
  });
});

describe('"Shop for this"', () => {
  it('leaves the list of builds open on a phone when the plan comes in after it was opened', async () => {
    let come: () => void = () => {};
    vi.mocked(api.getPlanCargoFigures).mockReturnValue(
      new Promise((resolve) => (come = () => resolve(cargoFigures()))),
    );
    render(HaulBoard, { system: BUILT_IN, step: NEXT.site_id });
    await screen.findByTestId('haul-table');
    const key = screen.getByTestId('haul-list-open');
    await fireEvent.click(key);
    come();
    // The step it was opened for is chosen by the page, not by the member.
    await waitFor(async () =>
      expect(await step(NEXT.site_id)).toHaveAttribute('aria-pressed', 'true'),
    );
    expect(key).toHaveAttribute('aria-expanded', 'true');
    await fireEvent.click(await step(NEXT.site_id));
    await waitFor(() => expect(key).toHaveAttribute('aria-expanded', 'false'));
  });

  it('leaves the list shut on a phone, though nothing of that system is ticked', async () => {
    keepPlans(planRecord());
    render(HaulBoard, { system: PLAN_SYSTEM, step: NEXT.site_id });
    expect(await step(NEXT.site_id)).toHaveAttribute('aria-pressed', 'true');
    const key = screen.getByTestId('haul-list-open');
    expect(key).toHaveAttribute('aria-expanded', 'false');
    // Their ticks are in another system, and there is none here.
    await fireEvent.click(screen.getByTestId('haul-all'));
    expect(screen.getByTestId('haul-all')).toHaveTextContent('0 planned · 0 t');
    await waitFor(() => expect(key).toHaveAttribute('aria-expanded', 'true'));
  });

  it('opens on the planned build, with its goods', async () => {
    const wanted = cargo[7];
    render(HaulBoard, { system: BUILT_IN, step: wanted.site_id });
    const button = await step(wanted.site_id);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(leftTotal()).toBe(tonnes(wanted.tonnes));
    // Looked at, not ticked.
    expect(await tick(wanted.site_id)).not.toBeChecked();
  });

  it('opens on all of them', async () => {
    render(HaulBoard, { system: BUILT_IN, step: 'all' });
    expect(await screen.findByTestId('haul-planned-all')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(leftTotal()).toBe(tonnes(evaluated.answer.cargo.tonnes));
  });

  it("gives way to the game's own list once the member has docked and the step is linked", async () => {
    render(HaulBoard, { system: BUILT_IN, step: NEXT.site_id });
    expect(await step(NEXT.site_id)).toHaveAttribute('aria-pressed', 'true');
    planLinks.set({ [String(FIRST.market_id)]: NEXT.site_id });
    await waitFor(() =>
      expect(screen.queryByTestId(`haul-plan-${NEXT.site_id}`)).toBeNull(),
    );
    expect(screen.getByTestId(`haul-build-${FIRST.market_id}`)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(leftTotal()).toBe(tonnes(FIRST.needs.left_t));
  });

  it('opens Where to buy again for one the map was opened from', async () => {
    render(HaulBoard, { system: BUILT_IN, buy: `plan:${NEXT.site_id}` });
    const panel = await screen.findByRole('dialog', {
      name: /^Where to buy for Step/u,
    });
    // Which looks by itself.
    await waitFor(() =>
      expect(api.getHaulSellersOfGoods).toHaveBeenCalledTimes(1),
    );
    expect(panel).toBeVisible();
  });
});

describe('Haul opened from the plan of a system with no builds', () => {
  beforeEach(() => keepPlans(planRecord()));

  it("says so, and shows that system's planned builds, the next one first", async () => {
    render(HaulBoard, { system: PLAN_SYSTEM });
    const notice = await screen.findByTestId('haul-none-here');
    // Its plan has twenty finished builds, whether or not Haul read any.
    expect(notice).toHaveTextContent(/^Nothing is being built in .+ now\./u);
    expect(screen.getByTestId('haul-system-select')).toHaveValue(PLAN_SYSTEM);
    expect(await step(NEXT.site_id)).toHaveAttribute('aria-pressed', 'true');
    expect(leftTotal()).toBe(tonnes(NEXT.tonnes));
    expect(screen.queryByTestId(`haul-build-${FIRST.market_id}`)).toBeNull();
    // And back to the real ones.
    await fireEvent.click(screen.getByTestId('haul-show-others'));
    expect(screen.queryByTestId('haul-none-here')).toBeNull();
    expect(screen.getByTestId('haul-system-select')).toHaveValue(BUILT_IN);
    // Of that system: they came for one, and did not ask for all.
    expect(leftTotal()).toBe(tonnes(FIRST.needs.left_t));
  });

  it('waits for the plans in a browser that is new, and opens on what the system has next', async () => {
    keepPlans();
    planAccount.waiting = true;
    try {
      render(HaulBoard, { system: PLAN_SYSTEM });
      await screen.findByTestId('haul-all');
      // They come from the account.
      keepPlans(planRecord());
      planAccount.waiting = false;
      expect(await step(NEXT.site_id)).toHaveAttribute('aria-pressed', 'true');
    } finally {
      planAccount.waiting = false;
    }
  });

  it('says so for one with nothing planned either, by its name', async () => {
    vi.mocked(api.getPlanSystem).mockResolvedValue({
      name: 'Sol',
    } as Awaited<ReturnType<typeof api.getPlanSystem>>);
    render(HaulBoard, { system: '10477373803' });
    await waitFor(() =>
      expect(screen.getByTestId('haul-none-here')).toHaveTextContent(
        'No builds in Sol yet. Dock at a site there and it is listed.',
      ),
    );
    expect(screen.queryByTestId('haul-planned')).toBeNull();
    expect(api.getPlanSystem).toHaveBeenCalledWith(
      '10477373803',
      expect.anything(),
    );
  });

  it('says when everything there is finished', async () => {
    ofMine([
      {
        market_id: 5,
        read_at: '2026-12-10T10:00:00Z',
        system_id64: '10477373803',
        system_name: 'Sol',
        site_name: 'Womack Landing',
        site_type: 'SpaceConstructionDepot',
        progress: 1,
        state: 'complete',
        left_t: 0,
      },
    ]);
    render(HaulBoard, { system: '10477373803' });
    await waitFor(() =>
      expect(screen.getByTestId('haul-none-here')).toHaveTextContent(
        'Nothing is being built in Sol now.',
      ),
    );
    // The list and the choice of system say the same.
    expect(screen.getByTestId('haul-system-10477373803')).toHaveTextContent(
      'Nothing being built now',
    );
    expect(screen.getByTestId('haul-system-select')).toHaveTextContent(
      'Sol, nothing being built now',
    );
  });

  it('opens on where the member docked last when no system is asked for', async () => {
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(screen.getByTestId('haul-system-select')).toHaveValue(BUILT_IN);
    expect(leftTotal()).toBe(tonnes(answer.together.left_t));
    await waitFor(() =>
      expect(
        within(screen.getByTestId('haul-system-select'))
          .getAllByRole('option')
          .at(-1),
      ).toHaveTextContent(', nothing being built now'),
    );
  });

  it('works for a member who has not docked anywhere yet', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      builds: [],
      together: { goods: [], left_t: 0, to_buy_t: 0 },
    });
    const { container } = render(HaulBoard);
    expect(await screen.findByTestId('haul-empty')).toHaveTextContent(
      'No builds yet',
    );
    expect(await step(NEXT.site_id)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('haul-where-open')).toBeEnabled();
    const found = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(found.violations.map(({ id }) => id)).toEqual([]);
  });
});

describe('what is asked of the site for planned builds', () => {
  it('is nothing for a member with no plan', async () => {
    keepPlans();
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(api.getPlanCargoFigures).not.toHaveBeenCalled();
    expect(api.getV3PlanCatalogue).not.toHaveBeenCalled();
    // Once, for the sites that are finished.
    expect(api.getHaulSites).toHaveBeenCalledTimes(1);
    expect(api.listV3PlanBodies).not.toHaveBeenCalled();
  });

  // The page once waited for ever when the figures came before the catalogue.
  it.each([
    [0, 1, 2],
    [2, 1, 0],
    [1, 2, 0],
    [1, 0, 2],
  ])('may be answered in any order (%i, %i, %i)', async (...order) => {
    const answers: (() => void)[] = [];
    const later = <T>(value: T, at: number) =>
      new Promise<T>((done) => (answers[at] = () => done(value)));
    vi.mocked(api.getV3PlanCatalogue).mockReturnValue(
      later({ rulebook_release: '', facilities: FACILITIES }, 0),
    );
    vi.mocked(api.getPlanCargoFigures).mockReturnValue(
      later(cargoFigures(), 1),
    );
    vi.mocked(api.getHaulSites).mockReturnValue(
      later({ sites: [], claims: [], my_commanders: [] }, 2),
    );
    keepPlans(planRecord());
    render(HaulBoard, { system: PLAN_SYSTEM });
    await screen.findByTestId('haul-table');
    await vi.waitFor(() => expect(Object.keys(answers)).toHaveLength(3));
    for (const at of order) {
      expect(screen.queryByTestId('haul-none-here')).toBeNull();
      answers[at]();
      await new Promise((done) => setTimeout(done, 20));
    }
    expect(await screen.findByTestId('haul-none-here')).toBeVisible();
    expect(await step(NEXT.site_id)).toHaveAttribute('aria-pressed', 'true');
  });

  it('is asked again when it could not be read, and the page says so', async () => {
    vi.mocked(api.getPlanCargoFigures).mockRejectedValueOnce(
      new ApiError(502, '/api/v1/plan/cargo', {}),
    );
    render(HaulBoard, { system: BUILT_IN, ticked: 'all' });
    const notice = await screen.findByTestId('haul-planned-failed');
    expect(leftTotal()).toBe(tonnes(answer.together.left_t));
    await fireEvent.click(within(notice).getByRole('button'));
    expect(await step(NEXT.site_id)).toBeVisible();
    expect(screen.queryByTestId('haul-planned-failed')).toBeNull();
  });
});
