import { afterEach, describe, expect, it } from 'vitest';
import type {
  PlanBodiesV1,
  PlanFacilityV1,
  PlanProposalsV1,
  PlanProposeRequestV1,
} from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import statGoals from './__fixtures__/plan-stat-goals-real.json';
import { resolvePlanLocations } from './locations';
import { toPlanRequest, type PlannerModel, type PlannerSite } from './model';
import {
  DEFAULT_SWITCHES,
  NOT_CHOSEN,
  STAT_SWITCHES,
  askBodies,
  earnsWords,
  emptyAsk,
  fallsShort,
  firstPortsFor,
  isComplete,
  lowStats,
  marketText,
  missedLines,
  percent,
  predictedSurfaceRefs,
  remember,
  remembered,
  stepUp,
  switchesFor,
  takeProposal,
  toProposeRequest,
  weakLinkNote,
  withoutOrbitalCount,
  type Ask,
  type Remembered,
} from './propose';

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
const request = toPlanRequest(model, bodies);
const [world7, world4] = asks.map((ask) => ask.body_ref);
const off = { ...DEFAULT_SWITCHES, fill: false };
/** What is kept of a request for markets. */
const kept = (value: Partial<Remembered> = {}): Remembered => ({
  asks,
  markets: true,
  goals: [],
  switches: NOT_CHOSEN,
  ...value,
});

afterEach(() => localStorage.clear());

describe('what the page asks of the route', () => {
  it('sends the plan exactly as it sends it to be checked', () => {
    // The route was asked with this plan; the page's own code builds the
    // same one from the system's bodies and the plan it keeps.
    expect(request).toEqual(sent.plan);
  });

  it('sends the markets asked for and the switches', () => {
    expect(
      toProposeRequest(
        request,
        predictedSurfaceRefs(model, bodies, request),
        asks,
        off,
      ),
    ).toEqual(sent);
    // A market with no body, no first economy, or the same economy twice
    // is not sent.
    const some = toProposeRequest(
      request,
      [],
      [
        asks[0],
        emptyAsk(),
        { ...asks[1], first: '' },
        { body_ref: world4, first: 'Tourism', second: 'Tourism' },
      ],
      {
        fill: true,
        keepPlanned: true,
        usePredicted: false,
        mayDemolish: false,
      },
    );
    expect(some.targets).toEqual([sent.targets![0]]);
    expect([some.fill, some.keep_planned, some.use_predicted_slots]).toEqual([
      true,
      true,
      false,
    ]);
    expect(asks.map(isComplete)).toEqual([true, true]);
    expect(isComplete(emptyAsk())).toBe(false);
  });

  it('names the bodies whose ground count is its own prediction', () => {
    // Every ground count in this plan was read in the game.
    expect(predictedSurfaceRefs(model, bodies, request)).toEqual([]);
    // Take one such count away and the page falls back on its prediction,
    // which the route is told is a guess.
    const predictable = bodies.bodies.find(
      (body) =>
        body.is_landable === true &&
        body.prediction_status === 'predicted' &&
        model.slots[body.body_id]?.surface_slots != null,
    )!;
    const guessing: PlannerModel = {
      ...model,
      slots: {
        ...model.slots,
        [predictable.body_id]: {
          ...model.slots[predictable.body_id],
          surface_slots: null,
        },
      },
    };
    const guessed = toPlanRequest(guessing, bodies);
    expect(predictedSurfaceRefs(guessing, bodies, guessed)).toEqual([
      predictable.body_id,
    ]);
    expect(
      guessed.bodies?.find((body) => body.body_ref === predictable.body_id)
        ?.surface_slots,
    ).toBe(predictable.predicted_surface_slots);
  });

  it('counts the bodies with no orbital count, and never a barycentre', () => {
    const locations = resolvePlanLocations(bodies);
    // The request carries six barycentres, which take no builds.
    expect(
      request.bodies?.filter((body) => body.orbital_slots == null).length,
    ).toBe(6);
    expect(withoutOrbitalCount(request, locations)).toBe(0);
    const unknown: PlannerModel = {
      ...model,
      slots: {
        ...model.slots,
        [world7]: { ...model.slots[world7], orbital_slots: null },
      },
    };
    expect(withoutOrbitalCount(toPlanRequest(unknown, bodies), locations)).toBe(
      1,
    );
  });
});

describe('where a market can be asked for', () => {
  it('lists each body with the ports that stand there', () => {
    const places = askBodies(model, facilities, request, false);
    // Its star has a port, so the star's two belts are no places to ask at.
    expect(places.map((place) => place.body_ref)).toEqual(
      request.bodies
        ?.filter((body) => !body.is_belt)
        .map((body) => body.body_ref),
    );
    const at = (ref: string) => places.find((place) => place.body_ref === ref)!;
    // World 7: a Coriolis, and a commercial outpost being built beside it.
    expect(at(world7).orbital.map((site) => site.site_id)).toEqual([
      'site-04',
      'site-27',
    ]);
    // World 4: its Scientific outpost. The security station and the three
    // research settlements there are not ports.
    expect(at(world4).orbital.map((site) => site.site_id)).toEqual(['site-29']);
    expect(at(world4).surface).toEqual([]);
  });

  it("takes a base in a star's belt for a port of the star", () => {
    const star = real.bodies.belts[0].parent_body_id;
    const belts = request
      .bodies!.filter((body) => body.is_belt)
      .map((body) => body.body_ref);
    expect(belts).toHaveLength(2);
    const at = (sites: PlannerSite[]) => {
      const plan = { ...model, sites };
      const places = askBodies(
        plan,
        facilities,
        toPlanRequest(plan, bodies),
        false,
      );
      return {
        star: places
          .find((place) => place.body_ref === star)!
          .orbital.map((site) => site.site_id),
        belts: places.filter((place) => belts.includes(place.body_ref)).length,
      };
    };
    const elsewhere = model.sites.filter((site) => site.body_ref !== star);
    // Nothing there: a port could be founded at the star or in either belt.
    expect(at(elsewhere)).toEqual({ star: [], belts: 2 });
    const base: PlannerSite = {
      ...model.sites[0],
      site_id: 'base',
      facility_id: 'asteroid_base',
      body_ref: belts[0],
      status: 'complete',
    };
    expect(at([...elsewhere, base])).toEqual({ star: ['base'], belts: 0 });
  });

  it('counts a planned port only when the planned sites are kept', () => {
    const count = (keepPlanned: boolean) =>
      askBodies(model, facilities, request, keepPlanned).reduce(
        (total, place) => total + place.orbital.length + place.surface.length,
        0,
      );
    // Eight of the plan's ports are still only planned.
    expect(count(true) - count(false)).toBe(8);
  });
});

describe('taking a layout into the plan', () => {
  it('replaces the planned sites that were set aside with the new ones', () => {
    const strongest = answer.stops.at(-1)!;
    let made = 0;
    const taken = takeProposal(
      model,
      answer.set_aside,
      strongest,
      () => `new-${++made}`,
    );
    // 50 sites, less the 24 planned ones, and the layout's 79.
    expect(answer.set_aside).toHaveLength(24);
    expect(taken.sites).toHaveLength(50 - 24 + 79);
    const kept = model.sites.filter(
      (site) => !answer.set_aside.includes(site.site_id),
    );
    expect(taken.sites.slice(0, kept.length)).toEqual(kept);
    expect(
      kept.every((site, index) => index === 0 || site.status !== 'planned'),
    ).toBe(true);
    // The new sites follow in the order to build them, as planned sites.
    expect(taken.sites.slice(kept.length)).toEqual(
      strongest.new_sites.map((site, index) => ({
        schema: 'cpe_site_v1',
        site_id: `new-${index + 1}`,
        facility_id: site.facility_id,
        body_ref: site.body_ref,
        slot_kind: site.slot_kind,
        status: 'planned',
        name: '',
      })),
    );
    expect(taken.slots).toBe(model.slots);
    expect(taken.system_id64).toBe(model.system_id64);
    // The page can check the taken plan as it checks any other.
    expect(toPlanRequest(taken, bodies).sites).toHaveLength(105);
  });

  it('gives every new site an id of its own', () => {
    const taken = takeProposal(model, answer.set_aside, answer.stops.at(-1)!);
    expect(new Set(taken.sites.map((site) => site.site_id)).size).toBe(
      taken.sites.length,
    );
  });

  it('changes nothing for a layout that builds nothing', () => {
    // The cheapest here: both ports already sell what was asked for.
    const cheapest = answer.stops[0];
    expect(cheapest.new_sites).toEqual([]);
    expect(takeProposal(model, [], cheapest).sites).toEqual(model.sites);
  });
});

describe('asking for a stat', () => {
  const goals = [{ stat: 'security', at_least: 5 }] as const;

  it('sends what it should come to, and how the stats are counted', () => {
    // As the route was really asked (the fixture leaves out the plan).
    expect(
      toProposeRequest(request, [], [], STAT_SWITCHES, goals, true),
    ).toEqual({ ...statGoals.security.request, plan: request });
    // An empty box asks for nothing. The answer's stats still stand beside the
    // Summary's, so they are counted as those are.
    const empty = [{ stat: 'security', at_least: null }] as const;
    expect(toProposeRequest(request, [], asks, off, empty, true)).toEqual({
      ...sent,
      weighted_stats: true,
    });
    expect(toProposeRequest(request, [], asks, off, empty, false)).toEqual(
      sent,
    );
  });

  it('adds to the plan there is, unless the member says otherwise', () => {
    expect(switchesFor(NOT_CHOSEN, goals)).toEqual({
      fill: false,
      keepPlanned: true,
      usePredicted: true,
      mayDemolish: false,
    });
    expect(switchesFor(NOT_CHOSEN, [])).toEqual(DEFAULT_SWITCHES);
    expect(
      switchesFor({ ...NOT_CHOSEN, fill: true, keepPlanned: false }, goals),
    ).toEqual({
      fill: true,
      keepPlanned: false,
      usePredicted: true,
      mayDemolish: false,
    });
  });

  it('steps up to a whole figure, never short of the step', () => {
    expect([stepUp(76, 10), stepUp(-39.2, 10), stepUp(87.75, 25)]).toEqual([
      86, -29, 113,
    ]);
    // 0.1 + 0.2 is not quite 0.3 to a computer: that is no reason to go one up.
    expect(stepUp(0.1 + 0.2 - 0.3, 10)).toBe(10);
  });

  it('knows which stats are low: any below nothing, or else the lowest', () => {
    expect(lowStats(statGoals.stats_weighted.after_plan)).toEqual(['security']);
    expect(
      lowStats({ ...statGoals.stats_weighted.after_plan, wealth: -1 }),
    ).toEqual(['security', 'wealth']);
    expect(
      lowStats({ ...statGoals.stats_weighted.after_plan, security: 12 }),
    ).toEqual(['security']);
  });
});

describe("a system's first port", () => {
  it('is offered only where it fits, the small ones first', () => {
    const locations = resolvePlanLocations(bodies);
    const at = (found: (one: (typeof locations)[number]) => boolean) =>
      firstPortsFor(facilities, locations.find(found)!);
    const star = at((one) => one.body?.is_main_star === true);
    expect(star.every((port) => port.is_port)).toBe(true);
    expect(star.some((port) => port.allowed_location.includes('surface'))).toBe(
      false,
    );
    expect(star.map((port) => port.tier)).toEqual(
      star.map((port) => port.tier).sort(),
    );
    const world = at((one) => one.is_landable === true && !one.has_rings);
    expect(world.length).toBeGreaterThan(star.length);
    expect(world.some((port) => port.id === 'asteroid_base')).toBe(false);
  });
});

describe('how a stop reads', () => {
  it('shows a strength as the page shows economies', () => {
    expect([0.05, 1, 3.3, 18.55].map(percent)).toEqual([
      '5%',
      '100%',
      '330%',
      '1,855%',
    ]);
    // Each economy says what weak links give of it: at world 7, 110 of
    // Tourism's 330, and all of High Tech's 85.
    const strongest = answer.stops.at(-1)!;
    expect(marketText(strongest.targets[0].economies)).toBe(
      'Tourism 330% (weak links 110%), Agriculture 245% (weak links 105%), High Tech 85% (weak links 85%)',
    );
    expect(marketText(strongest.targets[1].economies, 1)).toBe(
      'High Tech 410% (weak links 70%)',
    );
    // An economy that owes weak links nothing says nothing of them: the
    // Refinery of world 14 b's port, third there.
    const filled = (real.left_out.answer as PlanProposalsV1).stops[0];
    expect(marketText(filled.targets[0].economies)).toBe(
      'Extraction 165% (weak links 165%), Industrial 165% (weak links 115%), Refinery 120%',
    );
  });

  it('says when a layout leans on weak links, from the counts the route gives', () => {
    // Nothing built: nothing to say.
    expect(weakLinkNote(answer.stops[0])).toBeNull();
    // Both ports' own worlds are full, so every one of the strongest
    // layout's 79 builds reaches them by weak links alone.
    expect(answer.stops.at(-1)!.links).toEqual({
      ports: 0,
      strong: 0,
      weak_only: 79,
      none: 0,
    });
    expect(weakLinkNote(answer.stops.at(-1)!)).toBe(
      '79 of 79 builds help the ports you asked about only by weak links (5% each).',
    );
    // With every slot filled, some builds add nothing to the port at all.
    const filled = (real.left_out.answer as PlanProposalsV1).stops[0];
    expect(weakLinkNote(filled)).toBe(
      '77 of 81 builds help the ports you asked about only by weak links (5% each). 4 of 81 only earn points.',
    );
    const one = {
      ...answer.stops.at(-1)!,
      new_sites: answer.stops.at(-1)!.new_sites.slice(0, 1),
      links: { ports: 0, strong: 0, weak_only: 1, none: 0 },
    };
    expect(weakLinkNote(one)).toBe(
      '1 of 1 build helps the ports you asked about only by weak links (5% each).',
    );
  });
});

describe('what is said of an answer that falls short', () => {
  const missed = real.missed.answer as PlanProposalsV1;
  const stat = statGoals.missed.answer as PlanProposalsV1;

  it('is only said where it is so, and "no layout" only where that is proven', () => {
    expect(missedLines(answer, false)).toEqual({ stats: null, markets: null });
    expect(fallsShort(answer.stops[0])).toBe(false);
    expect(fallsShort(missed.stops[0])).toBe(true);
    expect(fallsShort(stat.stops[0])).toBe(true);
    expect(missedLines(missed, false)).toEqual({
      stats: null,
      markets:
        'No layout gives every port the economy you asked for. These come as near as any can.',
    });
    expect(missedLines(stat, true)).toEqual({
      stats:
        'No layout gets there without demolishing more than it is worth. These come nearest.',
      markets: null,
    });
    const cutShort = {
      ...stat,
      stops: stat.stops.map((stop) => ({ ...stop, proven: false })),
    };
    expect(missedLines(cutShort, true).stats).toBe(
      'The time ran out before a layout was found that gets there. These came nearest.',
    );
  });

  it('is said too where the answer itself counts no miss', () => {
    // A lead no build can change was not counted, until 28 December 2026.
    expect(missedLines({ ...missed, missed: 0 }, false).markets).toBe(
      missedLines(missed, false).markets,
    );
  });

  it('says what a step earns in the right number, whatever it costs', () => {
    // A Refinery hub costs a Tier 2 point and earns a Tier 3 one.
    expect(earnsWords({ t2: -1, t3: 1 })).toBe('Earns 1 Tier 3 point.');
    expect(earnsWords({ t2: -1, t3: 2 })).toBe('Earns 2 Tier 3 points.');
    expect(earnsWords({ t2: 1, t3: 1 })).toBe(
      'Earns 1 Tier 2 and 1 Tier 3 points.',
    );
    expect(earnsWords({ t2: -3, t3: 0 })).toBeNull();
  });
});

describe('what was asked for last', () => {
  const nothing = kept({ asks: [emptyAsk()], markets: false });
  const systems = () =>
    (
      JSON.parse(localStorage.getItem('ed-finder.plan-propose.v1')!) as {
        system: string;
      }[]
    ).map((entry) => entry.system);

  it('is kept for each system on this browser', () => {
    expect(remembered('1')).toEqual(nothing);
    const one = kept({ switches: { ...NOT_CHOSEN, fill: false } });
    const two = kept({
      asks: [emptyAsk()],
      markets: false,
      goals: [
        { stat: 'standard_of_living', at_least: -29 },
        { stat: 'wealth', at_least: null },
      ],
      switches: {
        fill: true,
        keepPlanned: false,
        usePredicted: true,
        mayDemolish: null,
      },
    });
    remember('1', one);
    remember('2', two);
    expect(remembered('1')).toEqual(one);
    expect(remembered('2')).toEqual(two);
    expect(remembered('3')).toEqual(nothing);
    // Markets that were put aside are still there, and still aside.
    remember('1', { ...one, markets: false });
    expect(remembered('1')).toEqual({ ...one, markets: false });
  });

  it('reads what was kept before a stat could be asked for', () => {
    // All three switches were kept then, whether set or not: only one that is
    // not as it starts was chosen.
    localStorage.setItem(
      'ed-finder.plan-propose.v1',
      JSON.stringify([{ system: '1', asks, switches: off }]),
    );
    expect(remembered('1')).toEqual(
      kept({ switches: { ...NOT_CHOSEN, fill: false } }),
    );
  });

  it('keeps nothing for a system where nothing is asked', () => {
    remember('1', kept());
    // Only looked at: nothing asked for, and no switch set.
    remember('2', nothing);
    expect(systems()).toEqual(['1']);
    // A switch that was set is worth keeping by itself, and so is a stat.
    remember('2', { ...nothing, switches: { ...NOT_CHOSEN, fill: false } });
    remember('3', { ...nothing, goals: [{ stat: 'wealth', at_least: 1 }] });
    expect(systems()).toEqual(['1', '2', '3']);
    // And what was asked is forgotten when it is all taken away again.
    remember('1', nothing);
    expect(systems()).toEqual(['2', '3']);
  });

  it('starts afresh when what is kept is not right', () => {
    for (const wrong of [
      'not json',
      '{}',
      '[7, null, {"system": 1}]',
      '[{"system": "1", "asks": [{"body_ref": 4}], "switches": {"fill": "yes"}, "goals": [{"stat": "happiness", "at_least": 1}, {"stat": "wealth", "at_least": "lots"}, 4], "markets": 1}]',
    ]) {
      localStorage.setItem('ed-finder.plan-propose.v1', wrong);
      expect(remembered('1')).toEqual(nothing);
    }
  });

  it('keeps the fifty systems asked about last', () => {
    for (let system = 1; system <= 52; system += 1)
      remember(String(system), kept());
    remember('3', kept());
    expect(systems()).toHaveLength(50);
    // 1 and 2 went; 3 was asked about again, so it stays.
    expect(remembered('1')).toEqual(nothing);
    expect(remembered('2')).toEqual(nothing);
    expect(remembered('3').asks).toEqual(asks);
    expect(remembered('52').asks).toEqual(asks);
  });
});
