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
import * as api from '$lib/api/client';
import type {
  HaulAnswer,
  PlanBodiesV1,
  PlanFacilityV1,
  PlanProposalV1,
  PlanProposalsV1,
  PlanProposeRequestV1,
} from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { tonnes } from '$lib/features/haul/haul';
import realEvaluation from './__fixtures__/plan-evaluate-real.json';
import real from './__fixtures__/plan-propose-real.json';
import PlanPropose from './PlanProposeTestHost.svelte';
import { resolvePlanLocations } from './locations';
import { toPlanRequest, type PlannerModel, type PlannerSite } from './model';
import { remember, remembered, type Ask } from './propose';

vi.mock('$lib/api/client', async () => {
  const { ApiError } = await import('@ed-finder/api-client/core');
  return { ApiError, getHaul: vi.fn(), proposeV3Plan: vi.fn() };
});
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

function show(
  overrides: Partial<{
    model: PlannerModel;
    bodies: PlanBodiesV1;
    builtSoFar: { t2: number; t3: number };
    ontake: Mock<Take>;
  }> = {},
) {
  const plan = overrides.model ?? model;
  const data = overrides.bodies ?? bodies;
  const ontake = overrides.ontake ?? vi.fn<Take>(() => true);
  render(PlanPropose, {
    model: plan,
    bodies: data,
    facilities,
    locations,
    systemName: real.system_name,
    request: toPlanRequest(plan, data),
    builtSoFar: overrides.builtSoFar ?? null,
    ontake,
  });
  return ontake;
}

/** A member who asked for the fixture's two markets before, with Fill off. */
function asked(
  kept: Ask[] = asks,
  switches = { fill: false, keepPlanned: false, usePredicted: true },
): void {
  remember(model.system_id64, { asks: kept, switches });
}

const go = () => screen.getByTestId('plan-propose-go');
const slider = () =>
  screen.getByTestId<HTMLInputElement>('plan-propose-slider');
const stopHeading = () =>
  within(screen.getByTestId('plan-propose-stop')).getByRole('heading');

const points = () =>
  [...screen.getByTestId('plan-propose-points').children].map((row) =>
    row.textContent?.replace(/\s+/g, ' ').trim(),
  );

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
      'Sign in, with the button above, to have Plan propose builds.',
    );
    expect(go()).toBeDisabled();
    await fireEvent.click(go());
    expect(api.proposeV3Plan).not.toHaveBeenCalled();
    expect(api.getHaul).not.toHaveBeenCalled();
  });

  it('waits for a market before it can be pressed', async () => {
    show();
    expect(
      screen.getByRole('region', { name: 'Have Plan propose builds' }),
    ).toBeInTheDocument();
    expect(go()).toBeDisabled();
    // The bodies to choose from say what port stands there.
    const port = screen.getByLabelText('Market 1: the port');
    expect(
      within(port).getByRole('option', {
        name: '7: Coriolis and Commercial',
      }),
    ).toBeInTheDocument();
    expect(
      within(port).getByRole('option', { name: '4: Scientific' }),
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
    expect(vi.mocked(api.proposeV3Plan).mock.calls[0][0]).toEqual(sent);
    // And what was asked is kept for next time.
    expect(remembered(model.system_id64)).toEqual({
      asks,
      switches: { fill: false, keepPlanned: false, usePredicted: true },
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

  it('says that the planned builds are set aside unless they are kept', async () => {
    asked();
    show();
    expect(screen.getByTestId('plan-propose-set-aside')).toHaveTextContent(
      'Your 24 planned builds are set aside: each layout starts from what is built or being built.',
    );
    await fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Keep my planned builds and work around them',
      }),
    );
    expect(screen.queryByTestId('plan-propose-set-aside')).toBeNull();
    // Every orbital count of this system is known.
    expect(screen.queryByTestId('plan-propose-no-orbital')).toBeNull();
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
      'Orbital slots are never guessed. 1 body has no orbital count yet, so nothing is proposed in orbit there.',
    );
  });

  it('proposes nothing for a system with no economy data or no plan yet', () => {
    show({ bodies: { ...bodies, economy_facts_generation_id: null } });
    expect(screen.getByTestId('plan-propose-no-facts')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-propose-go')).toBeNull();
    cleanup();
    show({ model: { ...model, sites: [] } });
    expect(screen.getByTestId('plan-propose-no-plan')).toHaveTextContent(
      "Add the system's first port to the plan, and Plan can propose the rest.",
    );
    expect(screen.queryByTestId('plan-propose-go')).toBeNull();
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
        `About ${(1_861).toLocaleString()} trips at your hold of ${tonnes(257)}, or about 20 carrier loads at a carrier's full ${tonnes(25_000)}: ${tonnes(478_086)} of cargo in all.`,
      ),
    );
    const markets = within(
      screen.getByRole('list', { name: 'The ports you asked about' }),
    ).getAllByRole('listitem');
    expect(
      markets.map((item) => item.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual([
      'Coriolis at 7: Tourism 330% (weak links 110%), Agriculture 245% (weak links 105%), High Tech 85% (weak links 85%)',
      'Scientific at 4: High Tech 410% (weak links 70%), Tourism 115% (weak links 115%), Agriculture 110% (weak links 110%)',
    ]);
    // Both ports' own worlds are full: every build is a weak link, and the
    // layout says so before it is taken.
    expect(screen.getByTestId('plan-propose-weak')).toHaveTextContent(
      'Builds that add to the ports you asked about only by weak links: 79 of 79 (a weak link is 5%, whatever is built).',
    );
    // The Summary's words for the same thing, and what it will show once these
    // builds are taken into the plan.
    expect(points()).toEqual([
      'Whole plan built, with these builds T2 +18 T3 +23',
    ]);
    expect(
      within(screen.getByTestId('plan-propose-steps')).getAllByRole('listitem'),
    ).toHaveLength(79);
    expect(screen.getByTestId('plan-propose-small-print')).toHaveTextContent(
      `Worked out in ${answer.seconds.toFixed(1)} s. Every layout passed Plan's own check.`,
    );
    expect(screen.queryByTestId('plan-propose-missed')).toBeNull();
    expect(screen.queryByTestId('plan-propose-incomplete')).toBeNull();
  });

  it('says what is built so far as the Summary does, and not with what is still being built', async () => {
    // The same plan's own answer: five of its builds are still going up, so
    // the solver starts from T2 3 and T3 -9, and the Summary says less.
    expect(answer.points_before).toEqual({ t2: 3, t3: -9 });
    show({ builtSoFar: realEvaluation.answer.now });
    await proposed();
    expect(points()).toEqual([
      'Built so far T2 +1 T3 −12',
      'Whole plan built, with these builds T2 +18 T3 +23',
    ]);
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
      'Nothing more needs building: the ports already sell what you asked for.',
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
        `Tourism T1 S at 2 (ground) Tourism +5% by weak link at Coriolis at 7 and Scientific at 4. ${tonnes(2_846)}.`,
      ),
    );
    expect(screen.getByTestId('plan-propose-take')).toHaveTextContent(
      'Take these 3 steps into my plan',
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
    // 478,086 t: 389 trips at 1,232 t (388.06) and 410 at 1,168 t (409.3).
    await vi.waitFor(() =>
      expect(screen.getByTestId('plan-propose-haul')).toHaveTextContent(
        `About 389 trips at Test Commander One's hold of 1,232 t and 410 trips at Test Commander Two's hold of 1,168 t, or about 20 carrier loads at a carrier's full ${tonnes(25_000)}: ${tonnes(478_086)} of cargo in all.`,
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
        `About 20 carrier loads at a carrier's full ${tonnes(25_000)}: ${tonnes(478_086)} of cargo in all. Trips are counted once Haul knows your ship's hold size.`,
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
      'No layout gives every port the market you asked for. Each one comes as near as it can; what is missed is shown below.',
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
    const confirm = vi.spyOn(window, 'confirm');
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.queryByTestId('plan-propose-incomplete')).toBeNull();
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
    expect(
      within(screen.getByTestId('plan-propose-stops')).getByText(
        'The one layout shown',
      ),
    ).toBeInTheDocument();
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
    expect(
      within(screen.getByTestId('plan-propose-stops')).getByText(
        'The one layout shown',
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId('plan-propose-stop')).toHaveTextContent(
      '498,359 t of cargo in all',
    );
    expect(screen.getByTestId('plan-propose-weak')).toHaveTextContent(
      'Builds that add to the ports you asked about only by weak links: 77 of 81 (a weak link is 5%, whatever is built). Builds that add nothing to the ports you asked about: 4 of 81.',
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
  });
});

describe('taking a layout', () => {
  beforeEach(() => asked());

  it('asks first, because the planned builds are replaced, then hands the layout over', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const ontake = show();
    await proposed();
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    expect(confirm).toHaveBeenCalledWith(
      'Take these 79 steps into the plan? Your 24 planned builds will be replaced by them. Builds that are finished or being built stay.',
    );
    expect(ontake).not.toHaveBeenCalled();
    expect(screen.queryByTestId('plan-propose-taken')).toBeNull();

    confirm.mockReturnValue(true);
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    expect(ontake).toHaveBeenCalledTimes(1);
    expect(ontake).toHaveBeenCalledWith(answer.set_aside, answer.stops[4]);
    expect(screen.getByTestId('plan-propose-taken')).toHaveTextContent(
      '79 new builds taken into the plan. They are at the end of the build order.',
    );
  });

  it('hands over the layout the slider is on', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const ontake = show();
    await proposed();
    await fireEvent.input(slider(), { target: { value: '2' } });
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    expect(ontake).toHaveBeenCalledWith(answer.set_aside, answer.stops[2]);
  });

  it('does not ask where nothing is replaced, and says nothing was taken if the plan could not be changed', async () => {
    const confirm = vi.spyOn(window, 'confirm');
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

  it('will not take a layout worked out before the last change', async () => {
    const ontake = show();
    await proposed();
    expect(screen.queryByTestId('plan-propose-stale')).toBeNull();
    await fireEvent.click(
      screen.getByRole('checkbox', { name: 'Fill every free slot' }),
    );
    expect(screen.getByTestId('plan-propose-stale')).toHaveTextContent(
      'These layouts were worked out before your last change. Press Propose builds to work them out again.',
    );
    expect(screen.getByTestId('plan-propose-take')).toBeDisabled();
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    expect(ontake).not.toHaveBeenCalled();
    // Asked again, it is up to date again.
    await fireEvent.click(go());
    await vi.waitFor(() =>
      expect(screen.queryByTestId('plan-propose-stale')).toBeNull(),
    );
    expect(api.proposeV3Plan).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.proposeV3Plan).mock.calls[1][0]).toEqual({
      ...sent,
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
        'Sign in, with the button above, to have Plan propose builds.',
      ],
      [
        429,
        { error: 'Rate limit exceeded' },
        'That is too many requests in a minute. Wait a little, then try again.',
      ],
      [502, null, 'Plan could not work this out just now. Try again shortly.'],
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
        'Plan could not work this out just now. Try again shortly.',
      ),
    );
  });

  it('keeps the layouts it had, and clears the refusal when the next asking works', async () => {
    asked();
    show();
    await proposed();
    vi.mocked(api.proposeV3Plan).mockRejectedValueOnce(
      new ApiError(503, PATH, { detail: 'Server busy, try again shortly' }),
    );
    await fireEvent.click(go());
    expect(await screen.findByTestId('plan-propose-error')).toHaveTextContent(
      'Server busy, try again shortly',
    );
    expect(screen.getByTestId('plan-propose-result')).toBeInTheDocument();
    await fireEvent.click(go());
    await vi.waitFor(() =>
      expect(screen.queryByTestId('plan-propose-error')).toBeNull(),
    );
  });
});
