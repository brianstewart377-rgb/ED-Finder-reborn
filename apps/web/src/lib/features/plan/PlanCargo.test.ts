import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type {
  HaulAnswer,
  PlanCargoV1,
  PlanEvaluationV1,
  PlanFacilityV1,
} from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { tonnes } from '$lib/features/haul/haul';
import { GLOSSARY } from '$lib/words/glossary';
import real from './__fixtures__/plan-cargo-real.json';
import PlanCargo from './PlanCargoTestHost.svelte';
import type { PlannerModel, PlannerSite } from './model';

vi.mock('$lib/api/client', () => ({ getHaul: vi.fn() }));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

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

// What Plan's own check answered for a real system's plan (the fixture says
// how it was asked): as saved, before anything was built, and all built.
const saved: PlanCargoV1 = real.saved;
const beforeBuilding: PlanCargoV1 = real.before_building;
const allBuilt: PlanCargoV1 = real.all_built;
const facilities = real.facilities as PlanFacilityV1[];
const sites = real.sites.map((site): PlannerSite => ({
  ...(site as Omit<PlannerSite, 'schema' | 'name'>),
  schema: 'cpe_site_v1',
  name: '',
}));
const model: PlannerModel = { system_id64: '148100877195', sites, slots: {} };

/** The check's answer with that cargo. The pane reads nothing else of it,
 * so the rest is left empty. */
function checked(cargo?: PlanCargoV1 | null): PlanEvaluationV1 {
  return {
    system_id64: model.system_id64,
    rulebook_release: '',
    now: { t2: 0, t3: 0 },
    after_plan: { t2: 0, t3: 0 },
    next_port_cost: { t2: 0, t3: 0 },
    steps: [],
    plan_checks: [],
    summary: { OK: 0, BLOCKED: 0, NEEDS_INFO: 0, COUNTED: 0, IGNORED: 0 },
    explanations: {},
    economies: { now: [], after_plan: [], notes: [] },
    ...(cargo === undefined ? {} : { cargo }),
  };
}

/** Haul's answer for a member whose ship holds that much. */
function haulAt(hold: number | null): HaulAnswer {
  return {
    hold_size_t: hold,
    hold_size_at: hold ? '2026-06-04T18:54:51Z' : null,
    carrier_at: null,
    builds: [],
    together: { goods: [], left_t: 0, to_buy_t: 0, trips: null },
  };
}

function show(
  evaluation: PlanEvaluationV1 | null,
  options: { model?: PlannerModel; stale?: boolean } = {},
) {
  const onstep = vi.fn();
  render(PlanCargo, {
    model: options.model ?? model,
    facilities,
    evaluation,
    stale: options.stale ?? false,
    onstep,
  });
  return { onstep };
}

/** Each good of a list: its name and its tonnes. */
function goodsOf(list: HTMLElement): string[][] {
  return within(list)
    .getAllByRole('listitem', { hidden: true })
    .map((item) =>
      [...item.querySelectorAll('span')].map(
        (part) => part.textContent?.trim() ?? '',
      ),
    );
}

describe("what a plan's planned builds take to build", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    sign(false);
  });
  afterEach(() => cleanup());

  it('shows the tonnes of each good, most first, for the planned builds together', () => {
    show(checked(saved));
    const pane = screen.getByTestId('plan-cargo');
    expect(pane).toHaveAccessibleName('Cargo for planned builds');
    const rest = within(pane).getByTestId('plan-cargo-rest');
    expect(
      within(rest).getByRole('heading', { name: 'The 39 planned builds' }),
    ).toBeInTheDocument();
    expect(rest).toHaveTextContent(`${tonnes(353_544)}.`);
    const goods = goodsOf(
      within(rest).getByRole('list', {
        name: 'The planned builds together, good by good',
      }),
    );
    expect(goods).toHaveLength(39);
    expect(goods.slice(0, 3)).toEqual([
      ['Steel', tonnes(124_331)],
      ['Aluminium', tonnes(76_434)],
      ['Titanium', tonnes(35_655)],
    ]);
    expect(rest).toHaveTextContent('Tonnes of each good (39 goods)');
    // The first port is built already, so it is not set apart.
    expect(within(pane).queryByTestId('plan-cargo-first-port')).toBeNull();
    expect(within(pane).queryByTestId('plan-cargo-all')).toBeNull();
  });

  it('says each figure is an estimate and whose, and that sites being built are in Haul', async () => {
    show(checked(saved));
    const source = screen.getByTestId('plan-cargo-source');
    expect(source).toHaveTextContent(
      /^Estimate\. Planned builds only: Haul has what the sites being built still need\.$/,
    );
    await fireEvent.click(
      within(source).getByRole('button', { name: 'Estimate' }),
    );
    expect(within(source).getByRole('tooltip')).toHaveTextContent(
      `${GLOSSARY.estimate.says} From Colonization Construction v3 (By DaftMav), version 3.4.`,
    );
    expect(within(source).getByRole('link', { name: 'Haul' })).toHaveAttribute(
      'href',
      `/build/haul?system=${model.system_id64}`,
    );
  });

  it('goes to Haul to shop: for the first port alone, and for everything planned', () => {
    vi.mocked(api.getHaul).mockResolvedValue(haulAt(null));
    // Haul is a member's own page.
    show(checked(beforeBuilding));
    expect(screen.queryByRole('link', { name: /^Shop/u })).toBeNull();
    cleanup();
    sign(true);
    show(checked(beforeBuilding));
    const haul = `/build/haul?system=${model.system_id64}&buy=plan`;
    expect(
      screen.getByRole('link', { name: 'Shop for this: the first port' }),
    ).toHaveAttribute('href', `${haul}%3A${sites[0].site_id}`);
    expect(
      screen.getByRole('link', { name: 'Shop for all of these' }),
    ).toHaveAttribute('href', `${haul}ned`);
  });

  it('counts no trips for a visitor, and does not ask Haul for them', () => {
    show(checked(saved));
    expect(screen.getByTestId('plan-cargo-no-hold')).toHaveTextContent(
      "Trips are counted once Haul knows your ship's hold size.",
    );
    expect(screen.getByTestId('plan-cargo-trips')).toHaveTextContent('');
    expect(api.getHaul).not.toHaveBeenCalled();
  });

  it("counts trips at the hold of the member's own ship, as Haul knows it", async () => {
    vi.mocked(api.getHaul).mockResolvedValue(haulAt(257));
    sign(true);
    show(checked(saved));
    // 353,544 t at 257 t a trip is 1,375 full loads and a part load.
    await vi.waitFor(() =>
      expect(screen.getByTestId('plan-cargo-trips')).toHaveTextContent(
        `About ${(1_376).toLocaleString()} trips at your hold of ${tonnes(257)}.`,
      ),
    );
    expect(screen.queryByTestId('plan-cargo-no-hold')).toBeNull();
    expect(api.getHaul).toHaveBeenCalledTimes(1);
  });

  it("counts trips at each commander's own hold when two of them have one", async () => {
    vi.mocked(api.getHaul).mockResolvedValue({
      ...haulAt(1_168),
      commanders: [
        {
          commander_name: 'Test Commander One',
          hold_size_t: 1_232,
          hold_size_at: '2026-12-14T10:00:00Z',
        },
        {
          commander_name: 'Test Commander Two',
          hold_size_t: 1_168,
          hold_size_at: '2026-12-14T11:00:00Z',
        },
      ],
    });
    sign(true);
    show(checked(saved));
    // 353,544 t: 287 trips at 1,232 t (286.97) or 303 at 1,168 t (302.7), or
    // both at once at 2,400 t (147.3).
    await vi.waitFor(() =>
      expect(screen.getByTestId('plan-cargo-trips')).toHaveTextContent(
        "About 287 trips at Test Commander One's hold of 1,232 t or 303 trips at Test Commander Two's hold of 1,168 t, or up to 148 trips each flying together.",
      ),
    );
    expect(screen.queryByTestId('plan-cargo-no-hold')).toBeNull();
  });

  it('counts no trips for a member whose hold Haul does not know yet', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(haulAt(null));
    sign(true);
    show(checked(saved));
    expect(await screen.findByTestId('plan-cargo-no-hold')).toBeInTheDocument();
    expect(api.getHaul).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('plan-cargo-trips')).toHaveTextContent('');
  });

  it('says nothing about trips while Haul has not answered yet', async () => {
    // A member's hold is usually known, so the page does not say for a moment
    // that it is not.
    vi.mocked(api.getHaul).mockReturnValue(new Promise(() => {}));
    sign(true);
    show(checked(saved));
    await vi.waitFor(() => expect(api.getHaul).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('plan-cargo-no-hold')).toBeNull();
    expect(screen.getByTestId('plan-cargo-trips')).toHaveTextContent('');
  });

  it('sets a planned first port apart, at the larger figure a first port takes', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(haulAt(257));
    sign(true);
    show(
      checked(beforeBuilding),
      // Before anything was built, every site of the plan was still planned.
      {
        model: {
          ...model,
          sites: sites.map((site) => ({ ...site, status: 'planned' })),
        },
      },
    );
    const first = screen.getByTestId('plan-cargo-first-port');
    expect(
      within(first).getByRole('heading', { name: 'The first port' }),
    ).toBeInTheDocument();
    // This system's first port is a Scientific outpost.
    expect(first).toHaveTextContent(
      `Scientific outpost, in orbit: ${tonnes(21_835)}.`,
    );
    expect(first).toHaveTextContent(
      `A system's first port takes more than the same port built later (${tonnes(18_473)}).`,
    );
    expect(
      await within(first).findByText(
        `About 85 trips at your hold of ${tonnes(257)}.`,
      ),
    ).toBeInTheDocument();
    const firstGoods = goodsOf(
      within(first).getByRole('list', {
        name: 'The first port, good by good',
        hidden: true,
      }),
    );
    expect(firstGoods).toHaveLength(19);
    expect(firstGoods[0]).toEqual(['Steel', tonnes(6_660)]);
    // The other 49 sites are counted without it, and then both together.
    const rest = screen.getByTestId('plan-cargo-rest');
    expect(
      within(rest).getByRole('heading', {
        name: 'The other 49 planned builds',
      }),
    ).toBeInTheDocument();
    expect(rest).toHaveTextContent(`${tonnes(544_872)}.`);
    expect(rest).toHaveTextContent(
      `About ${(2_121).toLocaleString()} trips at your hold of ${tonnes(257)}.`,
    );
    const all = screen.getByTestId('plan-cargo-all');
    expect(all).toHaveTextContent(
      `Everything planned, the first port included: ${tonnes(566_707)}.`,
    );
    expect(all).toHaveTextContent(
      `About ${(2_206).toLocaleString()} trips at your hold of ${tonnes(257)}.`,
    );
  });

  it("lists each planned build's own figure, and goes to its step when asked", async () => {
    const named = {
      ...model,
      sites: sites.map((site) =>
        site.site_id === 'site-12' ? { ...site, name: 'North mine' } : site,
      ),
    };
    const { onstep } = show(checked(saved), { model: named });
    const rest = screen.getByTestId('plan-cargo-rest');
    const listed = within(
      within(rest).getByRole('list', {
        name: "Each planned build's own figure",
        hidden: true,
      }),
    ).getAllByRole('listitem', { hidden: true });
    expect(listed).toHaveLength(39);
    // The plan's eleventh site is its first planned one: a large Extraction
    // settlement, 8,535 t. The twelfth has a name of the member's own.
    expect(listed[0]).toHaveTextContent('Step 11');
    expect(listed[0]).toHaveTextContent('Large extraction settlement');
    expect(listed[0]).toHaveTextContent(tonnes(8_535));
    expect(listed[1]).toHaveTextContent('Step 12');
    expect(listed[1]).toHaveTextContent('North mine');
    await fireEvent.click(
      within(listed[0]).getByRole('button', { name: 'Step 11', hidden: true }),
    );
    expect(onstep).toHaveBeenCalledExactlyOnceWith('site-11');
  });

  it('says so when no site is still to be started', () => {
    show(checked(allBuilt));
    const pane = screen.getByTestId('plan-cargo');
    expect(within(pane).getByTestId('plan-cargo-none')).toHaveTextContent(
      'No build in this plan is still waiting to be started, so there is no cargo to count.',
    );
    expect(within(pane).queryByRole('list')).toBeNull();
    expect(within(pane).queryByTestId('plan-cargo-source')).toBeNull();
    expect(within(pane).queryByTestId('plan-cargo-no-hold')).toBeNull();
  });

  it('shows nothing before the plan is checked, or when the answer has no cargo', () => {
    show(null);
    expect(screen.queryByTestId('plan-cargo')).toBeNull();
    cleanup();
    // An answer from a release that did not send cargo yet.
    show(checked());
    expect(screen.queryByTestId('plan-cargo')).toBeNull();
    cleanup();
    show(checked(null));
    expect(screen.queryByTestId('plan-cargo')).toBeNull();
  });

  it('says when the figures are from before the last change', () => {
    show(checked(saved), { stale: true });
    expect(screen.getByTestId('plan-cargo')).toHaveTextContent(
      'Showing the results from before your last change.',
    );
  });
});
