// What Haul says at its top: a site that is finished, with what comes next in
// the plan, and a new site that no step of the plan is yet. The plan is a real
// one of 50 steps; the new site has EDDI's real list of a first outpost.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type { HaulAnswer, HaulSite } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import type { ColonyProjectRecord } from '$lib/persistence/storage';
import { get } from 'svelte/store';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import {
  colonyProjects,
  commanderShown,
  planLinks,
} from '$lib/persistence/stores';
import journey from '../../../../cypress/fixtures/journeys/haul/haul.json';
import { FACILITY_NAMES } from '$lib/words/facilities';
import HaulBoard from './HaulBoardTestHost.svelte';
import {
  BODIES,
  FACILITIES,
  STEPS,
  cargoFigures,
  depotNeeds,
  planRecord,
  untouched,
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
const [FIRST, SECOND] = answer.builds;
const BUILT_IN = FIRST.system_id64!;
const [NEXT] = STEPS.filter((step) => step.status === 'planned');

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
const beside = (steps = STEPS) =>
  planRecord(steps, BUILT_IN, FIRST.system_name!);
const ofMine = (sites: HaulSite[] = []) =>
  vi.mocked(api.getHaulSites).mockResolvedValue({
    sites,
    claims: [],
    my_commanders: [],
  });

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

const finished = (more: Partial<HaulSite> = {}): HaulSite => ({
  market_id: 42,
  read_at: '2026-12-14T10:00:00Z',
  system_id64: BUILT_IN,
  system_name: FIRST.system_name,
  site_name: 'Womack Landing',
  site_type: 'SpaceConstructionDepot',
  progress: 1,
  state: 'complete',
  left_t: 0,
  ...more,
});
const place = STEPS.indexOf(NEXT) + 1;
const facility = FACILITY_NAMES[NEXT.facility_id];

describe('a finished site, on Haul', () => {
  it('is said with the next step of the plan, which one press shops for', async () => {
    ofMine([finished()]);
    const { unmount } = render(HaulBoard, { system: SECOND.system_id64 });
    const line = await screen.findByTestId(`haul-finished-${BUILT_IN}`);
    expect(line).toHaveTextContent(
      `Womack Landing is finished. Next in your plan: step ${place}, ${facility}, about ${tonnes(8_500)}.`,
    );
    expect(
      within(line).getByRole('link', { name: 'Open the plan' }),
    ).toHaveAttribute('href', `/build/plan?system=${BUILT_IN}`);
    vi.mocked(api.getHaulSellersOfGoods).mockReturnValue(new Promise(() => {}));
    await fireEvent.click(within(line).getByTestId('haul-finished-shop'));
    // Where to buy it, as Plan's key of the same name.
    expect(
      await screen.findByRole('dialog', { name: /^Where to buy for Step/u }),
    ).toBeVisible();
    expect(screen.getByTestId('haul-system-select')).toHaveValue(BUILT_IN);
    expect(screen.getByTestId(`haul-plan-${NEXT.site_id}`)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // That was the answer to it: it goes, and does not come back.
    expect(screen.queryByTestId(`haul-finished-${BUILT_IN}`)).toBeNull();
    unmount();
    render(HaulBoard);
    await screen.findByTestId('haul-planned');
    expect(screen.queryByTestId(`haul-finished-${BUILT_IN}`)).toBeNull();
    expect(theAccount.has['account-one'].news).toEqual({
      'finished.42': 'seen',
    });
  });

  it('has the page go on to the next step, where it was the last build there', async () => {
    const old = { ...SECOND, read_at: '2026-10-01T10:00:00Z' };
    const none = { ...answer.together, goods: [], left_t: 0, to_buy_t: 0 };
    for (const [others, ticked, then] of [
      // One left long ago counts no more: there is nothing else to look at.
      [[old], 'all', `haul-plan-${NEXT.site_id}`],
      // One that counts is what they still haul for.
      [[SECOND], 'all', 'haul-all'],
      // It is in another system, and this one alone is being looked at.
      [[SECOND], null, `haul-plan-${NEXT.site_id}`],
    ] as const) {
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answer,
        builds: [FIRST, ...others],
      });
      render(HaulBoard, { system: BUILT_IN, ticked });
      await screen.findByTestId('haul-planned');
      expect(screen.getByTestId('haul-all')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answer,
        builds: [...others],
        together: others[0] === old ? none : answer.together,
      });
      await fireEvent.click(screen.getByTestId('haul-refresh'));
      await waitFor(() =>
        expect(
          screen.queryByTestId(`haul-build-${FIRST.market_id}`),
        ).toBeNull(),
      );
      await waitFor(() =>
        expect(screen.getByTestId(then)).toHaveAttribute(
          'aria-pressed',
          'true',
        ),
      );
      expect(screen.getByTestId('haul-system-select')).toHaveValue(BUILT_IN);
      cleanup();
    }
  });

  it('is not said when it was put away on another device, or on the front page', async () => {
    theAccount.has['account-one'] = { news: { 'finished.42': 'seen' } };
    ofMine([
      finished(),
      finished({ market_id: 43, site_name: 'Judson Depot' }),
    ]);
    render(HaulBoard);
    const line = await screen.findByTestId(`haul-finished-${BUILT_IN}`);
    await waitFor(() =>
      expect(line).toHaveTextContent(/^Judson Depot is finished\./u),
    );
  });

  it("is said with no plan too, and not at all for a friend's system", async () => {
    keepPlans();
    ofMine([finished()]);
    render(HaulBoard);
    const line = await screen.findByTestId(`haul-finished-${BUILT_IN}`);
    expect(line).toHaveTextContent(/^Womack Landing is finished\. *Plan what/u);
    expect(within(line).queryByTestId('haul-finished-shop')).toBeNull();
    cleanup();
    vi.mocked(api.getHaul).mockResolvedValue({ ...answer, claims_known: true });
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    await vi.waitFor(() => expect(api.getHaulSites).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId(`haul-finished-${BUILT_IN}`)).toBeNull();
  });
});

describe('a build whose port has been seen standing', () => {
  // As the site answers it: out of the list, and with it as before once asked
  // to count it.
  const gone = { ...SECOND, standing_at: '2026-12-14T09:00:00Z' };
  const without: HaulAnswer = { ...answer, builds: [FIRST], finished: [gone] };
  const line = `haul-finished-${SECOND.system_id64}`;
  const card = `haul-build-${SECOND.market_id}`;
  const siteOf = (state: 'complete' | 'building') =>
    finished({
      market_id: SECOND.market_id,
      system_id64: SECOND.system_id64,
      system_name: SECOND.system_name,
      site_name: SECOND.site_name,
      read_at: '2026-11-20T10:00:00Z',
      state,
      finished_at: state === 'complete' ? gone.standing_at : null,
    });
  beforeEach(() => {
    keepPlans();
    vi.mocked(api.getHaul).mockResolvedValue(without);
    ofMine([siteOf('complete')]);
  });

  it('is no longer listed, is said to be finished, and Undo puts it back', async () => {
    const { unmount } = render(HaulBoard);
    const said = await screen.findByTestId(line);
    // By the day it was seen, though the member read it long before.
    expect(said).toHaveTextContent(`${SECOND.site_name} is finished.`);
    expect(screen.queryByTestId(card)).toBeNull();
    expect(api.getHaul).toHaveBeenCalledTimes(1);

    await fireEvent.click(within(said).getByTestId('haul-finished-undo'));
    expect(screen.queryByTestId(line)).toBeNull();
    expect(screen.getByTestId(card)).toHaveAttribute('aria-pressed', 'true');
    expect(api.getHaul).toHaveBeenLastCalledWith(undefined, [
      ...[FIRST, SECOND]
        .sort((a, b) => b.read_at.localeCompare(a.read_at))
        .map((build) => build.market_id),
    ]);
    // It is still there when the page is opened again, and counted.
    unmount();
    render(HaulBoard, { system: SECOND.system_id64 });
    expect(await screen.findByTestId(card)).toBeVisible();
    expect(screen.queryByTestId(line)).toBeNull();
    expect(screen.queryByTestId('haul-finished-builds')).toBeNull();
    expect(screen.getByTestId(`haul-count-${SECOND.market_id}`)).toBeChecked();
  });

  it('can be put back from the foot of the list once the line is gone', async () => {
    render(HaulBoard);
    const said = await screen.findByTestId(line);
    await fireEvent.click(within(said).getByTestId('haul-finished-seen'));
    expect(screen.getByTestId('haul-finished-builds')).toHaveTextContent(
      `Show finished (1) ${SECOND.site_name} ${SECOND.system_name}. Its port was seen on`,
    );
    await fireEvent.click(
      screen.getByTestId(`haul-put-back-${SECOND.market_id}`),
    );
    expect(screen.getByTestId(card)).toBeVisible();
    expect(screen.queryByTestId('haul-finished-builds')).toBeNull();
    // When it is finished after all, that is news again.
    await waitFor(() => expect(theAccount.has['account-one'].news).toEqual({}));
  });

  it('is forgotten as put back once the site lists it by itself, so it can finish', async () => {
    localStorage.setItem(
      'edfinder.haul.put-back',
      JSON.stringify([SECOND.market_id]),
    );
    vi.mocked(api.getHaul).mockResolvedValue({ ...answer, finished: [] });
    ofMine([siteOf('building')]);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    await waitFor(() =>
      expect(theAccount.has['account-one'].finished).toEqual({}),
    );
  });

  it('is found on a page with nothing else on it', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({ ...without, builds: [] });
    render(HaulBoard);
    expect(await screen.findByTestId('haul-empty')).toBeVisible();
    expect(await screen.findByText('Show finished (1)')).toBeVisible();
  });

  it('has no way back when the game itself has said so', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({ ...without, finished: [] });
    render(HaulBoard);
    const said = await screen.findByTestId(line);
    expect(within(said).queryByTestId('haul-finished-undo')).toBeNull();
  });
});

describe('a new site that no step of the plan is', () => {
  const [port] = untouched();
  beforeEach(() => {
    // Nothing is started yet, and the member has docked at the first port.
    keepPlans(beside(untouched()));
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      builds: [{ ...FIRST, needs: depotNeeds(0) }, SECOND],
    });
  });
  const linked = () => get(planLinks).value;

  it('is asked about by the step its goods are for, and linked only at the word', async () => {
    render(HaulBoard, { system: BUILT_IN });
    const asked = await screen.findByTestId('new-site');
    expect(asked).toHaveTextContent(
      `New site: ${FIRST.site_name}, ${FIRST.system_name}. Is it step 1, Industrial outpost`,
    );
    expect(linked()).toEqual({});
    expect(screen.getByTestId(`haul-plan-${port.site_id}`)).toBeVisible();

    await fireEvent.click(within(asked).getByTestId('new-site-yes'));
    expect(linked()).toEqual({ [String(FIRST.market_id)]: port.site_id });
    // The game's own list has taken the step's place.
    expect(screen.queryByTestId(`haul-plan-${port.site_id}`)).toBeNull();
    expect(screen.queryByTestId('new-site')).toBeNull();
    expect(screen.getByTestId('haul-linked')).toHaveTextContent(
      `${FIRST.site_name} is step 1, Industrial outpost`,
    );
    await fireEvent.click(screen.getByTestId('haul-linked-undo'));
    expect(linked()).toEqual({});
    expect(screen.getByTestId('new-site')).toBeVisible();
  });

  it('can be another step', async () => {
    render(HaulBoard, { system: BUILT_IN });
    await fireEvent.click(await screen.findByTestId('new-site-other'));
    const select = screen.getByTestId('new-site-step');
    // Only the ones in orbit: that is where the game says the site is.
    const orbital = untouched().filter((one) => one.slot_kind === 'orbital');
    expect(within(select).getAllByRole('option')).toHaveLength(orbital.length);
    const wanted = orbital[3];
    await fireEvent.change(select, { target: { value: wanted.site_id } });
    expect(linked()).toEqual({ [String(FIRST.market_id)]: wanted.site_id });
  });

  it('is not asked about again once the member has said it is not in the plan', async () => {
    const { unmount } = render(HaulBoard, { system: BUILT_IN });
    await fireEvent.click(await screen.findByTestId('new-site-leave'));
    expect(screen.queryByTestId('new-site')).toBeNull();
    expect(linked()).toEqual({});
    unmount();
    render(HaulBoard, { system: BUILT_IN });
    await screen.findByTestId('haul-planned');
    expect(screen.queryByTestId('new-site')).toBeNull();
  });

  it('is asked about with no guess when its goods are near no step', async () => {
    keepPlans(beside());
    render(HaulBoard, { system: BUILT_IN });
    expect(await screen.findByTestId('new-site')).toHaveTextContent(
      'Which step of your plan is it?',
    );
    expect(screen.queryByTestId('new-site-yes')).toBeNull();
    expect(screen.getByTestId('new-site-step')).toBeVisible();
  });

  it('is not asked about when it was docked at long ago, or the system has no plan', async () => {
    const [first, second] = [FIRST, SECOND].map((build) => ({
      ...build,
      read_at: '2026-11-20T10:00:00Z',
    }));
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      builds: [first, second],
    });
    render(HaulBoard, { system: BUILT_IN });
    await screen.findByTestId('haul-planned');
    expect(screen.queryByTestId('new-site')).toBeNull();
  });
});
