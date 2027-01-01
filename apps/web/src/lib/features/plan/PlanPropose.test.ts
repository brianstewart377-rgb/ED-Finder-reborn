import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { ApiError } from '@ed-finder/api-client/core';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import { ask } from '$lib/components/kit/ask';
import { tick } from 'svelte';
import * as api from '$lib/api/client';
import type {
  HaulAnswer,
  PlanBodiesV1,
  PlanCatalogueV1,
  PlanFacilityV1,
  PlanProposalV1,
  PlanProposalsV1,
  PlanProposeRequestV1,
} from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { cargoFigures } from '$lib/features/haul/__fixtures__/plans';
import { tonnes } from '$lib/features/haul/haul';
import axe from 'axe-core';
import catalogue from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import demolishing from './__fixtures__/plan-demolish-real.json';
import goodsFile from './__fixtures__/plan-goods-real.json';
import { GLOSSARY } from '$lib/words/glossary';
import real from './__fixtures__/plan-propose-real.json';
import { goodsTable, type GoodsTable } from './goods';
import placesReal from './__fixtures__/plan-second-place-real.json';
import statGoals from './__fixtures__/plan-stat-goals-real.json';
import PlanPropose from './PlanProposeTestHost.svelte';
import { resolvePlanLocations } from './locations';
import { toPlanRequest, type PlannerModel, type PlannerSite } from './model';
import { setKeptFree } from './kept-free';
import {
  NOT_CHOSEN,
  remember,
  remembered,
  type Ask,
  takeProposal,
  type ChosenSwitches,
} from './propose';
import type { PlanStats } from './stats-presentation';

vi.mock('$lib/components/kit/ask', () => ({ ask: vi.fn() }));
beforeEach(() => void vi.mocked(ask).mockReset());
vi.mock('$lib/api/client', async () => {
  const { ApiError } = await import('@ed-finder/api-client/core');
  return {
    ApiError,
    getHaul: vi.fn(),
    getPlanCargoFigures: vi.fn(),
    proposeV3Plan: vi.fn(),
  };
});
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

function sign(authenticated: boolean, error: string | null = null): void {
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated,
    loading: false,
    user: authenticated
      ? { account_id: 'account-one', commander_name: null, is_owner: false }
      : null,
    ownerClaimAvailable: false,
    error,
  });
}

// A real system and its plan, with Plan's own routes' answers for them (the
// fixture says how each was asked).
const bodies = real.bodies as PlanBodiesV1;
const facilities = real.facilities as PlanFacilityV1[];
const model: PlannerModel = {
  system_id64: real.bodies.system_id64,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};
const asks = real.asks as Ask[];
const sent = real.request as PlanProposeRequestV1;
const answer = real.answer as PlanProposalsV1;
const locations = resolvePlanLocations(bodies);
const PATH = '/api/v1/plan/propose';
// The whole plan's stats, weighted as the Summary shows them to start with,
// and what the route answered when stats were asked for.
const stats: PlanStats = statGoals.stats_weighted.after_plan;
const forSecurity = statGoals.security.answer as PlanProposalsV1;

function haulAt(hold: number | null): HaulAnswer {
  return {
    hold_size_t: hold,
    hold_size_at: hold === null ? null : '2026-06-04T18:54:51Z',
    carrier_at: null,
    builds: [],
    together: { goods: [], left_t: 0, to_buy_t: 0, trips: null },
  };
}

type Take = (setAside: string[], stop: PlanProposalV1) => boolean;

/** Gives the part that show() put there another plan, as an Undo does. */
let rerender: ReturnType<typeof render<typeof PlanPropose>>['rerender'];
function show(
  overrides: Partial<{
    model: PlannerModel;
    bodies: PlanBodiesV1;
    goods: GoodsTable | null;
    ontake: Mock<Take>;
    onfirst: Mock<(facility: PlanFacilityV1, ref: string) => boolean>;
  }> = {},
) {
  const plan = overrides.model ?? model;
  const data = overrides.bodies ?? bodies;
  const ontake = overrides.ontake ?? vi.fn<Take>(() => true);
  ({ rerender } = render(PlanPropose, {
    model: plan,
    bodies: data,
    facilities,
    locations,
    systemName: real.system_name,
    request: toPlanRequest(plan, data),
    stats: plan.sites.length ? stats : null,
    weighted: true,
    builtSoFar: statGoals.now,
    goods: overrides.goods ?? null,
    ontake,
    onfirst: overrides.onfirst ?? vi.fn(() => true),
  }));
  return ontake;
}

/** A member who asked for the fixture's two markets before, with Fill off. */
function asked(
  kept: Ask[] = asks,
  switches: Partial<ChosenSwitches> = {
    fill: false,
    keepPlanned: false,
    usePredicted: true,
  },
): void {
  remember(model.system_id64, {
    asks: kept,
    markets: true,
    goals: [],
    switches: { ...NOT_CHOSEN, ...switches },
  });
}

const go = () => screen.getByTestId('plan-propose-go');
const slider = () =>
  screen.getByTestId<HTMLInputElement>('plan-propose-slider');
const stopHeading = () =>
  within(screen.getByTestId('plan-propose-stop')).getByRole('heading');
const tile = (stat: string) =>
  document.querySelector<HTMLElement>(`[data-propose-stat=${stat}]`)!;
const wantMarkets = () =>
  fireEvent.click(screen.getByTestId('plan-propose-markets'));
const words = (element: Element) =>
  element.textContent?.replace(/\s+/g, ' ').trim();
/** What the answer's table says of each stat: its name with what was asked,
 * the plan as it is, and with the layout. */
const statTable = () =>
  within(screen.getByTestId('plan-propose-stats'))
    .getAllByRole('row')
    .slice(1)
    .map((row) => [...row.querySelectorAll('th, td')].map(words));

async function proposed(): Promise<void> {
  await fireEvent.click(go());
  await screen.findByTestId('plan-propose-result');
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(api.getHaul).mockReset().mockResolvedValue(haulAt(257));
  vi.mocked(api.proposeV3Plan).mockReset().mockResolvedValue(answer);
  sign(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('asking', () => {
  it('asks a visitor to sign in, and asks the route nothing', async () => {
    sign(false);
    asked();
    show();
    expect(screen.getByTestId('plan-propose-sign-in')).toHaveTextContent(
      'Sign in, with the button above, and it can be worked out.',
    );
    expect(go()).toBeDisabled();
    await fireEvent.click(go());
    expect(api.proposeV3Plan).not.toHaveBeenCalled();
    expect(api.getHaul).not.toHaveBeenCalled();
    // While the site does not say who is there, no button is pointed at.
    sign(false, 'HTTP 502');
    await tick();
    expect(screen.queryByTestId('plan-propose-sign-in')).toBeNull();
    expect(screen.getByText(/does not answer just now/u)).toBeVisible();
    expect(go()).toBeDisabled();
  });

  it('waits for a market before it can be pressed', async () => {
    show();
    expect(
      screen.getByRole('region', { name: 'Work it out for me' }),
    ).toBeInTheDocument();
    // Nothing is asked for yet, and no market is spoken of until it is wanted.
    expect(go()).toBeDisabled();
    expect(screen.getByText('Choose something above first.')).toBeVisible();
    expect(screen.queryByTestId('plan-propose-ask')).toBeNull();
    await wantMarkets();
    expect(go()).toBeDisabled();
    // The bodies to choose from say what port stands there.
    const port = screen.getByLabelText('Market 1: the port');
    expect(
      within(port).getByRole('option', {
        name: '7: Coriolis and Commercial outpost',
      }),
    ).toBeInTheDocument();
    expect(
      within(port).getByRole('option', { name: '4: Scientific outpost' }),
    ).toBeInTheDocument();
    // A body with no free slot and no port is not offered.
    expect(within(port).queryByRole('option', { name: /^14:/ })).toBeNull();
    await fireEvent.change(port, { target: { value: asks[0].body_ref } });
    expect(go()).toBeDisabled();
    await fireEvent.change(screen.getByLabelText('Market 1: first economy'), {
      target: { value: 'Tourism' },
    });
    expect(go()).toBeEnabled();
    // The second economy cannot be the first again.
    const second = screen.getByLabelText('Market 1: second economy');
    expect(
      within(second).queryByRole('option', { name: 'Tourism' }),
    ).toBeNull();
    expect(
      within(second).getByRole('option', { name: 'High Tech' }),
    ).toBeInTheDocument();
  });

  it('sends the plan, the markets and the switches, as the route was really asked', async () => {
    show();
    await wantMarkets();
    await fireEvent.change(screen.getByLabelText('Market 1: the port'), {
      target: { value: asks[0].body_ref },
    });
    await fireEvent.change(screen.getByLabelText('Market 1: first economy'), {
      target: { value: 'Tourism' },
    });
    await fireEvent.change(screen.getByLabelText('Market 1: second economy'), {
      target: { value: 'Agriculture' },
    });
    await fireEvent.click(screen.getByTestId('plan-propose-add-ask'));
    await fireEvent.change(screen.getByLabelText('Market 2: the port'), {
      target: { value: asks[1].body_ref },
    });
    await fireEvent.change(screen.getByLabelText('Market 2: first economy'), {
      target: { value: 'HighTech' },
    });
    // Fill every free slot is on to begin with, as the owner builds.
    const fill = screen.getByRole('checkbox', {
      name: 'Fill every free slot',
    });
    expect(fill).toBeChecked();
    await fireEvent.click(fill);
    await proposed();
    expect(api.proposeV3Plan).toHaveBeenCalledTimes(1);
    // Its stats stand beside the Summary's, which are weighted: so are they.
    expect(vi.mocked(api.proposeV3Plan).mock.calls[0][0]).toEqual({
      ...sent,
      weighted_stats: true,
    });
    // And what was asked is kept for next time.
    expect(remembered(model.system_id64)).toEqual({
      asks,
      markets: true,
      goals: [],
      switches: { ...NOT_CHOSEN, fill: false },
    });
  });

  it('shows again what was asked for this system last', () => {
    asked();
    show();
    expect(screen.getAllByTestId('plan-propose-ask')).toHaveLength(2);
    expect(screen.getByLabelText('Market 1: the port')).toHaveValue(
      asks[0].body_ref,
    );
    expect(screen.getByLabelText('Market 2: first economy')).toHaveValue(
      'HighTech',
    );
    expect(
      screen.getByRole('checkbox', { name: 'Fill every free slot' }),
    ).not.toBeChecked();
    expect(go()).toBeEnabled();
  });

  it('asks what becomes of the planned builds', async () => {
    asked();
    show();
    // For markets alone they are planned again, as the owner builds.
    const planned = screen.getByTestId('plan-propose-planned');
    expect(planned).toHaveTextContent('And your 24 planned builds?');
    const keep = within(planned).getByRole('radio', { name: /^Keep and add/ });
    const again = within(planned).getByRole('radio', { name: /^Plan them/ });
    expect(
      [keep, again].map((one) => (one as HTMLInputElement).checked),
    ).toEqual([false, true]);
    await fireEvent.click(keep);
    await proposed();
    expect(vi.mocked(api.proposeV3Plan).mock.calls[0][0]).toEqual({
      ...sent,
      keep_planned: true,
      weighted_stats: true,
    });
  });

  it('says how many bodies have no orbital count', () => {
    const unknown: PlannerModel = {
      ...model,
      slots: {
        ...model.slots,
        [asks[0].body_ref]: {
          ...model.slots[asks[0].body_ref],
          orbital_slots: null,
        },
      },
    };
    show({ model: unknown });
    expect(screen.getByTestId('plan-propose-no-orbital')).toHaveTextContent(
      'Nothing will go in orbit at 1 body: no orbital count yet.',
    );
  });

  it('works nothing out for a system with no economy data', () => {
    show({ bodies: { ...bodies, economy_facts_generation_id: null } });
    expect(screen.getByTestId('plan-propose-no-facts')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-propose-go')).toBeNull();
  });

  it('asks an empty plan for its first port, and puts it in the plan', async () => {
    const onfirst = vi.fn(() => true);
    vi.mocked(api.getPlanCargoFigures).mockResolvedValue(cargoFigures());
    vi.mocked(api.getHaul).mockResolvedValue(haulAt(784));
    show({ model: { ...model, sites: [] }, onfirst });
    const first = screen.getByTestId('plan-propose-first');
    expect(first).toHaveTextContent('First, which port starts the system?');
    expect(screen.queryByTestId('plan-propose-go')).toBeNull();
    const kind = screen.getByLabelText('What kind of port?');
    const next = screen.getByRole('button', { name: 'Next' });
    expect(kind).toBeDisabled();
    const where = screen.getByLabelText('Where is it?');
    // A star takes no port on the ground.
    const star = locations.find((one) => one.body?.is_main_star)!;
    await fireEvent.change(where, { target: { value: star.body_ref } });
    const kinds = () =>
      within(kind)
        .getAllByRole('option')
        .slice(1)
        .map((one) => one.textContent?.trim());
    expect(kinds().length).toBeGreaterThan(5);
    expect(kinds().some((name) => name?.endsWith('on the ground'))).toBe(false);
    // Another body can: the ports on offer follow it.
    const world = locations.find((one) => one.is_landable)!;
    await fireEvent.change(where, { target: { value: world.body_ref } });
    expect(kinds()).toContain('Civilian outpost, on the ground');
    // What each takes as a system's first port, and the trips that is.
    const toBring = (id: string) =>
      Object.values(
        cargoFigures().facilities[id].first_port as Record<string, number>,
      ).reduce((sum, amount) => sum + amount, 0);
    await vi.waitFor(() =>
      expect(kinds()).toEqual(
        expect.arrayContaining([
          expect.stringMatching(
            new RegExp(
              `Civilian outpost, in orbit, ${tonnes(toBring('orbital_outpost_civilian'))}`,
              'u',
            ),
          ),
          expect.stringMatching(
            new RegExp(
              `Coriolis.*, in orbit, ${tonnes(toBring('coriolis_station'))}`,
              'u',
            ),
          ),
        ]),
      ),
    );
    await fireEvent.change(kind, {
      target: { value: 'orbital_outpost_civilian' },
    });
    await vi.waitFor(() =>
      expect(first).toHaveTextContent(
        /21,835 t is 28 trips at your hold of 784 t\./u,
      ),
    );
    expect(first).toHaveTextContent('look for the flag in its system map');
    await fireEvent.click(next);
    expect(onfirst).toHaveBeenCalledWith(
      facilities.find((one) => one.id === 'orbital_outpost_civilian'),
      world.body_ref,
    );
  });
});

describe('asking for a stat', () => {
  beforeEach(() => vi.mocked(api.proposeV3Plan).mockResolvedValue(forSecurity));

  it('shows each stat as the Summary has it, and starts a step up from there', async () => {
    show();
    expect(tile('security')).toHaveTextContent('Security \u22125.4');
    expect(tile('standard_of_living')).toHaveTextContent('+76');
    await fireEvent.click(tile('security'));
    expect(tile('security')).toHaveAttribute('aria-pressed', 'true');
    const figure = screen.getByLabelText('Security: at least');
    expect(figure).toHaveValue(5);
    const more = screen.getByRole('group', { name: 'Security: how much more' });
    await fireEvent.click(within(more).getByRole('button', { name: '+25' }));
    expect(figure).toHaveValue(20);
    // No source says which figure is "medium security": the glossary says so.
    await fireEvent.click(
      within(screen.getByRole('group', { name: 'Security' })).getByRole(
        'button',
        { name: 'Security' },
      ),
    );
    expect(document.body).toHaveTextContent(GLOSSARY.security.says);
    // An empty box asks for nothing.
    await fireEvent.input(figure, { target: { value: '' } });
    expect(go()).toBeDisabled();
    await fireEvent.click(tile('security'));
    expect(screen.queryByLabelText('Security: at least')).toBeNull();
  });

  it('asks for it as the route was really asked: added to the plan, and no more than it takes', async () => {
    show();
    await fireEvent.click(tile('security'));
    await proposed();
    expect(vi.mocked(api.proposeV3Plan).mock.calls[0][0]).toEqual({
      ...statGoals.security.request,
      plan: sent.plan,
    });
    expect(remembered(model.system_id64)).toEqual({
      asks: [{ body_ref: '', first: '', second: '' }],
      markets: false,
      goals: [{ stat: 'security', at_least: 5 }],
      switches: NOT_CHOSEN,
    });
  });

  it('opens at the cheapest layout that does it, with every stat before and after', async () => {
    show();
    await fireEvent.click(tile('security'));
    await proposed();
    expect(screen.getByTestId('plan-propose-announcement')).toHaveTextContent(
      '6 layouts worked out. The cheapest is shown.',
    );
    expect(words(screen.getByTestId('plan-propose-asked'))).toBe(
      'Security: at least +5',
    );
    // The questions are out of the way while the answer is on show.
    expect(screen.queryByTestId('plan-propose-go')).toBeNull();
    expect(slider()).toHaveValue('0');
    expect(stopHeading()).toHaveTextContent(
      'Layout 1 of 6, the cheapest: 3 new builds',
    );
    expect(statTable()).toEqual([
      ['Securityyou asked for +5', '\u22125.4', '+6.3'],
      ['Tech level', '+101.1', '+103.35'],
      ['Wealth', '+87.75', '+87.75'],
      ['Standard of living', '+76', '+78.4'],
      ['Development level', '+74.4', '+78'],
    ]);
    // Its builds say what they do for it, or why they are there.
    const steps = within(screen.getByTestId('plan-propose-steps'))
      .getAllByRole('listitem')
      .map(words);
    expect(steps).toEqual([
      `Medium military settlement at 2 (ground) Security +3.6. ${tonnes(5_684)}.`,
      `Security station at 1 (orbit) Security +8.1. ${tonnes(10_082)}.`,
      `Small bio research settlement at 3 (ground) Helps keep High Tech ahead at Scientific outpost in orbit at 3. ${tonnes(2_841)}.`,
    ]);
    // No port was asked about, so nothing is said of ports or weak links.
    expect(screen.queryByTestId('plan-propose-weak')).toBeNull();
    expect(
      screen.queryByRole('list', { name: 'The ports you asked about' }),
    ).toBeNull();
    // The far end is the most there can be.
    await fireEvent.input(slider(), { target: { value: '5' } });
    expect(stopHeading()).toHaveTextContent(
      'Layout 6 of 6, the most there can be: 55 new builds',
    );
    expect(statTable()[0]).toEqual([
      'Securityyou asked for +5',
      '\u22125.4',
      '+169.2',
    ]);
  });

  it('says plainly when no layout gets there, and by how much', async () => {
    vi.mocked(api.proposeV3Plan).mockResolvedValue(
      statGoals.missed.answer as PlanProposalsV1,
    );
    show();
    await fireEvent.click(tile('security'));
    await fireEvent.input(screen.getByLabelText('Security: at least'), {
      target: { value: '5000' },
    });
    await proposed();
    expect(screen.getByTestId('plan-propose-missed-stats')).toHaveTextContent(
      'No layout gets there. These come as near as any can.',
    );
    expect(statTable()[0]).toEqual([
      'Security4830.8 short of +5000',
      '\u22125.4',
      '+169.2',
    ]);
    expect(screen.queryByTestId('plan-propose-missed')).toBeNull();
  });

  it('takes a stat and a market together', async () => {
    vi.mocked(api.proposeV3Plan).mockResolvedValue(
      statGoals.both.answer as PlanProposalsV1,
    );
    show();
    await fireEvent.click(tile('standard_of_living'));
    await fireEvent.click(screen.getByRole('button', { name: '+25' }));
    await wantMarkets();
    await fireEvent.change(screen.getByLabelText('Market 1: the port'), {
      target: { value: asks[1].body_ref },
    });
    await fireEvent.change(screen.getByLabelText('Market 1: first economy'), {
      target: { value: 'HighTech' },
    });
    await proposed();
    expect(vi.mocked(api.proposeV3Plan).mock.calls[0][0]).toEqual({
      ...statGoals.both.request,
      plan: sent.plan,
    });
    expect(
      within(screen.getByTestId('plan-propose-asked'))
        .getAllByRole('listitem')
        .map(words),
    ).toEqual(['Standard of living: at least +101', 'High Tech at 4']);
    expect(statTable()[0]).toEqual([
      'Standard of livingyou asked for +101',
      '+76',
      '+101.6',
    ]);
    expect(
      screen.getByRole('list', { name: 'The ports you asked about' }),
    ).toHaveTextContent('Scientific outpost in orbit at 4: High Tech');
    // A build that is there for the stat is not called one that does nothing.
    expect(screen.queryByText(/do(es)? nothing for them/)).toBeNull();
  });
});

describe('the layouts', () => {
  beforeEach(() => asked());

  it('opens at the strongest, with builds first and trips and carrier loads after', async () => {
    show();
    await proposed();
    expect(screen.getByTestId('plan-propose-announcement')).toHaveTextContent(
      '5 layouts worked out. The strongest is shown.',
    );
    // Five layouts, cheapest first; the slider is at its right-hand end.
    expect(slider()).toHaveAttribute('max', '4');
    expect(slider()).toHaveValue('4');
    expect(stopHeading()).toHaveTextContent(
      'Layout 5 of 5, the strongest: 79 new builds',
    );
    expect(slider()).toHaveAttribute(
      'aria-valuetext',
      'Layout 5 of 5, the strongest: 79 new builds',
    );
    // 478,086 t at 257 t a trip, and at 25,000 t a carrier load.
    await vi.waitFor(() =>
      expect(screen.getByTestId('plan-propose-haul')).toHaveTextContent(
        `About ${(1_861).toLocaleString()} trips at your hold of ${tonnes(257)}, or 20 loads of a fleet carrier (25,000 t): ${tonnes(478_086)} of cargo.`,
      ),
    );
    const markets = within(
      screen.getByRole('list', { name: 'The ports you asked about' }),
    ).getAllByRole('listitem');
    expect(
      markets.map((item) => item.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual([
      'Coriolis at 7: Tourism 330% (weak links 110%), Agriculture 245% (weak links 105%), High Tech 85% (weak links 85%)',
      'Scientific outpost in orbit at 4: High Tech 410% (weak links 70%), Tourism 115% (weak links 115%), Agriculture 110% (weak links 110%)',
    ]);
    // Both ports' own worlds are full: every build is a weak link, and the
    // layout says so before it is taken.
    expect(screen.getByTestId('plan-propose-weak')).toHaveTextContent(
      '79 of 79 builds help the ports you asked about only by weak links (5% each).',
    );
    // The points in the Summary's words: what is built, and with all of it.
    expect(
      [...screen.getByTestId('plan-propose-points').children].map(words),
    ).toEqual([
      'Built so far T2 +1 T3 \u221212',
      'Whole plan built, with these builds T2 +18 T3 +23',
    ]);
    expect(
      within(screen.getByTestId('plan-propose-steps')).getAllByRole('listitem'),
    ).toHaveLength(79);
    expect(screen.getByTestId('plan-propose-small-print')).toHaveTextContent(
      `Worked out in ${answer.seconds.toFixed(1)} s`,
    );
    expect(screen.queryByTestId('plan-propose-missed')).toBeNull();
    expect(screen.queryByTestId('plan-propose-incomplete')).toBeNull();
  });

  it('lists every layout in a table, what each gives the ports asked about', async () => {
    show();
    await proposed();
    const table = screen.getByTestId('plan-propose-stops');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual([
      'Layout',
      'New builds',
      'Tourism at 7',
      'High Tech at 4',
      'Trips',
      'Carrier loads',
      'Cargo',
    ]);
    await vi.waitFor(() =>
      expect(within(table).getAllByRole('row')[5]).toHaveTextContent('1,861'),
    );
    const rows = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) =>
        [...row.querySelectorAll('th, td')].map((cell) =>
          cell.textContent?.replace(/\s+/g, ' ').trim(),
        ),
      );
    expect(rows).toEqual([
      ['1 (the cheapest)', '0', '220%', '345%', '0 trips', '0', tonnes(0)],
      ['2', '3', '235%', '345%', '34 trips', '1', tonnes(8_538)],
      ['3', '15', '265%', '345%', '166 trips', '2', tonnes(42_648)],
      ['4', '35', '285%', '365%', '388 trips', '4', tonnes(99_494)],
      [
        '5 (the strongest)',
        '79',
        '330%',
        '410%',
        '1,861 trips',
        '20',
        tonnes(478_086),
      ],
    ]);
    // The row of the layout shown is marked.
    expect(within(table).getAllByRole('row')[5]).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('moves between the layouts by the slider and by the table', async () => {
    show();
    await proposed();
    await fireEvent.input(slider(), { target: { value: '0' } });
    expect(stopHeading()).toHaveTextContent(
      'Layout 1 of 5, the cheapest: 0 new builds',
    );
    // Both ports already sell what was asked for.
    expect(screen.getByTestId('plan-propose-nothing')).toHaveTextContent(
      'Nothing more needs building: your plan already has what you asked for.',
    );
    expect(screen.queryByTestId('plan-propose-take')).toBeNull();
    expect(screen.queryByTestId('plan-propose-weak')).toBeNull();

    await fireEvent.click(
      within(screen.getByTestId('plan-propose-stops')).getByRole('button', {
        name: '2',
      }),
    );
    expect(stopHeading()).toHaveTextContent('Layout 2 of 5: 3 new builds');
    expect(slider()).toHaveValue('1');
    const steps = within(screen.getByTestId('plan-propose-steps')).getAllByRole(
      'listitem',
    );
    // Three small tourism settlements on world 2. Each reaches both ports
    // asked about by a weak link, and the step says what that carries.
    expect(
      steps.map((step) => step.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual(
      Array(3).fill(
        `Small tourism settlement at 2 (ground) Tourism +5% by weak link at Coriolis at 7 and Scientific outpost in orbit at 4. ${tonnes(2_846)}.`,
      ),
    );
    expect(screen.getByTestId('plan-propose-take')).toHaveTextContent(
      'Add these 3 builds to my plan',
    );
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
    show();
    await proposed();
    // 478,086 t: 389 trips at 1,232 t (388.06) or 410 at 1,168 t (409.3), or
    // both at once at 2,400 t (199.2).
    await vi.waitFor(() =>
      expect(screen.getByTestId('plan-propose-haul')).toHaveTextContent(
        `About 389 trips at Test Commander One's hold of 1,232 t or 410 trips at Test Commander Two's hold of 1,168 t, or up to 200 trips each flying together; or 20 loads of a fleet carrier (25,000 t): ${tonnes(478_086)} of cargo.`,
      ),
    );
    // The table's cell has both counts, without the names.
    const table = screen.getByRole('table', { name: /layouts/i });
    expect(within(table).getAllByRole('row')[5]).toHaveTextContent(
      '389 or 410 trips',
    );
  });

  it('counts no trips until Haul knows the hold, and says so', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(haulAt(null));
    show();
    await proposed();
    await vi.waitFor(() =>
      expect(screen.getByTestId('plan-propose-haul')).toHaveTextContent(
        `About 20 loads of a fleet carrier (25,000 t): ${tonnes(478_086)} of cargo. Trips are counted once Haul knows your ship's hold size.`,
      ),
    );
    expect(
      within(screen.getByTestId('plan-propose-stops')).getAllByRole('row')[5],
    ).toHaveTextContent('79330%410%not known20');
  });

  it('says which market no layout reaches, and by how much', async () => {
    // What the route really answered for Agriculture first at world 7,
    // with the planned sites kept: its Tourism stays ahead whatever is built.
    const missed = real.missed.answer as PlanProposalsV1;
    asked(real.missed.asks as Ask[], real.missed.switches);
    vi.mocked(api.proposeV3Plan).mockResolvedValue(missed);
    show();
    await proposed();
    expect(screen.getByTestId('plan-propose-missed')).toHaveTextContent(
      'No layout gives every port the economy you asked for. These come as near as any can.',
    );
    expect(stopHeading()).toHaveTextContent(
      'Layout 3 of 3, the strongest: 20 new builds',
    );
    const stop = screen.getByTestId('plan-propose-stop');
    expect(stop).toHaveTextContent(
      'Coriolis at 7: Tourism 305% (weak links 85%), Agriculture 200% (weak links 60%), High Tech 40% (weak links 40%)',
    );
    expect(stop).toHaveTextContent(
      'Not reached: Agriculture over Tourism, short by 155%.',
    );
    // Nothing of the member's is set aside, so taking it asks nothing first.
    const confirm = vi.mocked(ask);
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.queryByTestId('plan-propose-incomplete')).toBeNull();
  });

  it('does not say the plan has it where nothing can be built for it', async () => {
    const [{ body_ref, first }] = placesReal.full.request.targets;
    asked([{ body_ref, first, second: '' }]);
    vi.mocked(api.proposeV3Plan).mockResolvedValue(
      placesReal.full.answer as PlanProposalsV1,
    );
    show();
    await proposed();
    expect(stopHeading()).toHaveTextContent('0 new builds');
    expect(screen.getByTestId('plan-propose-missed')).toHaveTextContent(
      'No layout gives every port the economy you asked for.',
    );
    expect(screen.getByTestId('plan-propose-stop')).toHaveTextContent(
      'Not reached: Military over Agriculture',
    );
    const nothing = screen.getByTestId('plan-propose-nothing');
    expect(nothing).toHaveTextContent('This layout adds nothing to your plan.');
    expect(nothing).not.toHaveClass('done');
  });

  it('says of each layout what is so in that layout: second, first or level', async () => {
    const [{ body_ref, first }] = placesReal.demolish.request.targets;
    asked([{ body_ref, first, second: '' }]);
    vi.mocked(api.proposeV3Plan).mockResolvedValue(
      placesReal.demolish.answer as PlanProposalsV1,
    );
    show();
    await proposed();
    const said: (string | null)[] = [];
    for (const at of ['0', '1', '2', '3']) {
      await fireEvent.input(slider(), { target: { value: at } });
      const line = document.querySelector('[data-propose-second]');
      said.push(line && words(line as HTMLElement).split('.')[0]);
    }
    expect(said).toEqual([
      'Agriculture comes second here, behind Industrial',
      'Agriculture comes second here, behind Industrial',
      // Agriculture 120%, Industrial 90%.
      null,
      'Agriculture is level with Industrial here',
    ]);
  });

  it('says when an economy is second there, and that second is enough', async () => {
    const request = statGoals.second_place.request;
    const [{ body_ref, first }] = request.targets;
    asked([{ body_ref, first, second: '' }]);
    vi.mocked(api.proposeV3Plan).mockResolvedValue(
      statGoals.second_place.answer as PlanProposalsV1,
    );
    show();
    await proposed();
    expect(vi.mocked(api.proposeV3Plan).mock.lastCall![0]).toEqual({
      ...request,
      plan: sent.plan,
      weighted_stats: true,
    });
    const port = screen.getByRole('list', {
      name: 'The ports you asked about',
    });
    expect(port).toHaveTextContent(
      'Tourism comes second here, behind High Tech. That is enough: a port sells what its two strongest economies make.',
    );
    expect(port).not.toHaveTextContent('Not reached');
    expect(screen.queryByTestId('plan-propose-missed')).toBeNull();
  });

  it('says when the time ran out before every layout was worked out', async () => {
    // The same asking, really answered with too little time for more than
    // the strongest layout.
    const cutShort = real.missed.out_of_time as PlanProposalsV1;
    asked(real.missed.asks as Ask[], real.missed.switches);
    vi.mocked(api.proposeV3Plan).mockResolvedValue(cutShort);
    show();
    await proposed();
    expect(screen.getByTestId('plan-propose-incomplete')).toHaveTextContent(
      'The time ran out before every layout was worked out. These are the ones that were.',
    );
    // One layout: nothing to slide between.
    expect(screen.queryByTestId('plan-propose-slider')).toBeNull();
    expect(stopHeading()).toHaveTextContent(
      'Layout 1 of 1, the strongest: 20 new builds',
    );
    // Nor anything to compare.
    expect(screen.queryByTestId('plan-propose-compare')).toBeNull();
    expect(screen.getByTestId('plan-propose-stop')).not.toHaveTextContent(
      'not proven the best',
    );
    expect(screen.queryByTestId('plan-propose-left-out')).toBeNull();
  });

  it('says when a cheaper layout is not shown because it saves next to nothing', async () => {
    // What the route really answered for mined goods first at world 14 b
    // with every slot filled: the cheapest way to fill the system saves 4 t
    // of the strongest's 498,359 t, so only the strongest is given.
    const answer = real.left_out.answer as PlanProposalsV1;
    asked(real.left_out.asks as Ask[], real.left_out.switches);
    vi.mocked(api.proposeV3Plan).mockResolvedValue(answer);
    show();
    await proposed();
    expect(screen.getByTestId('plan-propose-left-out')).toHaveTextContent(
      'One cheaper layout is not shown: it saves under 1% of the cargo of the next one.',
    );
    expect(screen.queryByTestId('plan-propose-slider')).toBeNull();
    expect(stopHeading()).toHaveTextContent(
      'Layout 1 of 1, the strongest: 81 new builds',
    );
    // Nor anything to compare.
    expect(screen.queryByTestId('plan-propose-compare')).toBeNull();
    expect(screen.getByTestId('plan-propose-stop')).toHaveTextContent(
      '498,359 t of cargo',
    );
    expect(screen.getByTestId('plan-propose-weak')).toHaveTextContent(
      '77 of 81 builds help the ports you asked about only by weak links (5% each). 4 of 81 only earn points.',
    );
  });

  it('says when a layout is the best found so far, not proven the best', async () => {
    // The one thing in these tests that is not as the route gave it: the
    // real answer above with its layout marked unproven. The route marks a
    // layout so when the time runs out in the middle of working it out,
    // which could not be made to happen for a real answer here.
    const cutShort = real.missed.out_of_time as PlanProposalsV1;
    asked(real.missed.asks as Ask[], real.missed.switches);
    vi.mocked(api.proposeV3Plan).mockResolvedValue({
      ...cutShort,
      stops: cutShort.stops.map((stop) => ({ ...stop, proven: false })),
    });
    show();
    await proposed();
    expect(screen.getByTestId('plan-propose-stop')).toHaveTextContent(
      'The time ran out on this layout: it is the best found so far, not proven the best.',
    );
    // Nor does it say that no layout does better.
    expect(screen.getByTestId('plan-propose-missed')).toHaveTextContent(
      'The time ran out before a layout was found that gives every port the economy you asked for. These came nearest.',
    );
  });
});

describe('taking a layout', () => {
  beforeEach(() => asked());

  it('asks first, because the planned builds are replaced, then hands the layout over', async () => {
    const confirm = vi.mocked(ask).mockResolvedValue(false);
    const ontake = show();
    await proposed();
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Add these 79 builds to the plan?',
        words:
          'They will replace your 24 planned builds. Builds that are finished or being built stay.',
      }),
    );
    expect(ontake).not.toHaveBeenCalled();
    expect(screen.queryByTestId('plan-propose-taken')).toBeNull();

    confirm.mockResolvedValue(true);
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    expect(ontake).toHaveBeenCalledTimes(1);
    expect(ontake).toHaveBeenCalledWith(answer.set_aside, answer.stops[4]);
    expect(screen.getByTestId('plan-propose-taken')).toHaveTextContent(
      'Done. The 79 builds are in your plan, at the end of the build order. Undo takes them out again.',
    );
  });

  it('takes nothing when the plan has changed by the time of the yes', async () => {
    let answered!: (yes: boolean) => void;
    vi.mocked(ask).mockReturnValue(new Promise((done) => (answered = done)));
    const ontake = show();
    await proposed();
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    // The page goes on living under the question: another device has saved.
    const later = { ...model, sites: model.sites.slice(0, -1) };
    await rerender({ model: later, request: toPlanRequest(later, bodies) });
    expect(screen.getByTestId('plan-propose-stale')).toBeInTheDocument();
    answered(true);
    await new Promise((done) => setTimeout(done));
    expect(ontake).not.toHaveBeenCalled();
    expect(screen.queryByTestId('plan-propose-taken')).toBeNull();
  });

  it('hands over the layout the slider is on', async () => {
    vi.mocked(ask).mockResolvedValue(true);
    const ontake = show();
    await proposed();
    await fireEvent.input(slider(), { target: { value: '2' } });
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    expect(ontake).toHaveBeenCalledWith(answer.set_aside, answer.stops[2]);
  });

  it('does not ask where nothing is replaced, and says nothing was taken if the plan could not be changed', async () => {
    const confirm = vi.mocked(ask);
    vi.mocked(api.proposeV3Plan).mockResolvedValue({
      ...answer,
      set_aside: [],
    });
    const ontake = show({ ontake: vi.fn<Take>(() => false) });
    await proposed();
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    expect(confirm).not.toHaveBeenCalled();
    expect(ontake).toHaveBeenCalledWith([], answer.stops[4]);
    expect(screen.queryByTestId('plan-propose-taken')).toBeNull();
  });

  it('goes back to the questions as they were, and asks again', async () => {
    show();
    await proposed();
    await fireEvent.click(screen.getByTestId('plan-propose-change'));
    expect(screen.queryByTestId('plan-propose-result')).toBeNull();
    expect(screen.getAllByTestId('plan-propose-ask')).toHaveLength(2);
    await fireEvent.click(
      screen.getByRole('checkbox', { name: 'Fill every free slot' }),
    );
    await proposed();
    expect(vi.mocked(api.proposeV3Plan).mock.calls[1][0]).toEqual({
      ...sent,
      weighted_stats: true,
      fill: true,
    });
    expect(screen.getByTestId('plan-propose-take')).toBeEnabled();
  });
});

describe('when the route refuses', () => {
  it("gives the solver's own words, with the body by its name", async () => {
    // What the route really answered when asked for a market at world 14,
    // which has no free slot.
    asked(real.refused.asks as Ask[]);
    vi.mocked(api.proposeV3Plan).mockRejectedValue(
      new ApiError(real.refused.status, PATH, real.refused.body),
    );
    show();
    await fireEvent.click(go());
    expect(await screen.findByTestId('plan-propose-error')).toHaveTextContent(
      'No port can be built at body 14 for a target: it has no free slot of a known count that a port may take.',
    );
    expect(screen.queryByTestId('plan-propose-result')).toBeNull();
    expect(go()).toBeEnabled();
  });

  it('says so when it is busy, switched off, or the sign-in has gone', async () => {
    asked();
    show();
    for (const [status, body, words] of [
      [
        503,
        {
          detail: 'Another layout is being worked out. Try again in a moment.',
        },
        'Another layout is being worked out. Try again in a moment.',
      ],
      [
        503,
        { detail: "Plan's solver is switched off on this machine." },
        "Plan's solver is switched off on this machine.",
      ],
      [
        401,
        { detail: 'Sign-in required' },
        'Sign in, with the button above, and it can be worked out.',
      ],
      [
        429,
        { error: 'Rate limit exceeded' },
        'That is too many requests in a minute. Wait a little, then try again.',
      ],
      [502, null, 'This could not be worked out just now. Try again shortly.'],
    ] as const) {
      vi.mocked(api.proposeV3Plan).mockRejectedValue(
        new ApiError(status, PATH, body),
      );
      await fireEvent.click(go());
      await vi.waitFor(() =>
        expect(screen.getByTestId('plan-propose-error')).toHaveTextContent(
          words,
        ),
      );
    }
    vi.mocked(api.proposeV3Plan).mockRejectedValue(new Error('offline'));
    await fireEvent.click(go());
    await vi.waitFor(() =>
      expect(screen.getByTestId('plan-propose-error')).toHaveTextContent(
        'This could not be worked out just now. Try again shortly.',
      ),
    );
  });

  it('clears the refusal when the next asking works', async () => {
    asked();
    show();
    vi.mocked(api.proposeV3Plan).mockRejectedValueOnce(
      new ApiError(503, PATH, { detail: 'Server busy, try again shortly' }),
    );
    await fireEvent.click(go());
    expect(await screen.findByTestId('plan-propose-error')).toHaveTextContent(
      'Server busy, try again shortly',
    );
    await proposed();
    expect(screen.queryByTestId('plan-propose-error')).toBeNull();
  });
});

describe('slots left empty, and the port on the ground', () => {
  const at = (short: string) =>
    bodies.bodies.find((body) => body.name === `${real.system_name} ${short}`)!
      .body_id;

  it('sends the marks with the question, and says how many slots stay empty', async () => {
    asked();
    vi.mocked(api.proposeV3Plan).mockResolvedValue(answer);
    show({
      model: setKeptFree(model, bodies, at('11 c'), {
        orbital: 64,
        surface: 64,
      }),
    });
    expect(screen.getByTestId('plan-propose-kept-empty')).toHaveTextContent(
      /^3 slots stay empty on 1 body, as you marked them/,
    );
    await fireEvent.click(go());
    expect(vi.mocked(api.proposeV3Plan).mock.lastCall![0]).toEqual({
      ...sent,
      weighted_stats: true,
      fill: false,
      keep_free: [{ body_ref: at('11 c'), orbital: 64, surface: 64 }],
    });
  });

  it('offers the port on the ground under one in orbit, and asks for that one', async () => {
    asked([{ body_ref: '', first: 'Refinery', second: '' }]);
    vi.mocked(api.proposeV3Plan).mockResolvedValue(answer);
    show();
    expect(screen.queryByTestId('plan-propose-kept-empty')).toBeNull();
    const port = screen.getByLabelText<HTMLSelectElement>('Market 1: the port');
    const options = [...port.options];
    const ground = options.find((one) => one.text.includes(', on the ground'))!;
    expect(ground).toBeDefined();
    // The same body is there for its port in orbit too.
    const [ref] = ground.value.split(' ');
    expect(options.filter((one) => one.value === ref)).toHaveLength(1);
    await fireEvent.change(port, { target: { value: ground.value } });
    await fireEvent.click(go());
    expect(vi.mocked(api.proposeV3Plan).mock.lastCall![0].targets).toEqual([
      { body_ref: ref, port: 'surface', first: 'Refinery' },
    ]);
    expect(remembered(model.system_id64).asks[0].ground).toBe(true);
  });
});

describe('may demolish', () => {
  const recorded = demolishing.answer as unknown as PlanProposalsV1;
  const table = goodsTable({
    ...catalogue,
    ...goodsFile.catalogue,
  } as unknown as PlanCatalogueV1);
  const box = () =>
    screen.getByRole('checkbox', { name: /May demolish builds that stand/ });

  async function worked(ontake = vi.fn<Take>(() => true)) {
    asked([
      {
        body_ref: demolishing.request.targets[0].body_ref,
        first: 'Military',
        second: '',
      },
    ]);
    vi.mocked(api.proposeV3Plan).mockResolvedValue(recorded);
    show({ goods: table, ontake });
    await fireEvent.click(screen.getByText('More choices'));
    await fireEvent.click(box());
    await fireEvent.click(go());
    await screen.findByTestId('plan-propose-result');
    // The cheapest: one build, and one to go first.
    await fireEvent.input(slider(), { target: { value: '0' } });
    return ontake;
  }

  it('is off, takes a tick each time, and is sent only then', async () => {
    asked();
    vi.mocked(api.proposeV3Plan).mockResolvedValue(answer);
    show();
    await fireEvent.click(screen.getByText('More choices'));
    expect(box()).not.toBeChecked();
    await fireEvent.click(go());
    expect(vi.mocked(api.proposeV3Plan).mock.lastCall![0]).not.toHaveProperty(
      'may_demolish',
    );
    cleanup();
    await worked();
    expect(vi.mocked(api.proposeV3Plan).mock.lastCall![0]).toMatchObject({
      may_demolish: true,
    });
    expect(remembered(model.system_id64).switches.mayDemolish).toBeNull();
  });

  it('names what goes and what is lost with it, before anything is taken', async () => {
    await worked();
    const part = screen.getByTestId('plan-propose-taken-down');
    const [gone, ...none] = part.querySelectorAll('[data-taken-down]');
    expect(none).toEqual([]);
    expect(gone).toHaveTextContent(/^Refinery hub at 14 b/);
    expect(gone).toHaveTextContent(
      'You lose 9,919 t of goods hauled into it, 1 T3 in points, Refinery 120% at',
    );
    expect(gone).toHaveTextContent('5% at 9 ports');
    expect(part).toHaveTextContent('7 ports no longer sure of some goods');
    // The port it fed no longer sells steel: said in words.
    expect(part).toHaveTextContent(/14 b:.*Steel/);
    expect(part.textContent).not.toMatch(/[–—]/);
    const { violations } = await axe.run(part);
    expect(violations).toEqual([]);
  });

  it('asks once more by name, and marks it as demolished with the new build', async () => {
    const confirm = vi.mocked(ask).mockResolvedValueOnce(false);
    const ontake = await worked();
    const button = screen.getByRole('button', {
      name: 'Demolish 1 and add this build to my plan',
    });
    await fireEvent.click(button);
    expect(ontake).not.toHaveBeenCalled();
    expect(confirm.mock.calls[0][0].words).toContain(
      'Marked as demolished: Refinery hub at 14 b.',
    );
    confirm.mockResolvedValueOnce(true);
    await fireEvent.click(button);
    const [setAside, stop] = ontake.mock.lastCall!;
    const after = takeProposal(model, setAside, stop, () => 'new');
    const [{ site_id }] = stop.taken_down!;
    expect(after.sites.find((site) => site.site_id === site_id)).toEqual({
      ...model.sites.find((site) => site.site_id === site_id),
      status: 'demolished',
    });
    expect(
      after.sites.filter((site) => site.status === 'demolished'),
    ).toHaveLength(
      1 + model.sites.filter((site) => site.status === 'demolished').length,
    );
    expect(screen.getByTestId('plan-propose-taken')).toHaveTextContent(
      'The build is in your plan, and 1 is marked as demolished. Undo puts it all back.',
    );
  });
});
