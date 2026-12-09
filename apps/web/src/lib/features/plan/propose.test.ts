import { afterEach, describe, expect, it } from 'vitest';
import type {
  PlanBodiesV1,
  PlanFacilityV1,
  PlanProposalsV1,
  PlanProposeRequestV1,
} from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import { resolvePlanLocations } from './locations';
import { toPlanRequest, type PlannerModel, type PlannerSite } from './model';
import {
  CARRIER_TONNES,
  DEFAULT_SWITCHES,
  askBodies,
  carrierLoads,
  emptyAsk,
  isComplete,
  marketText,
  percent,
  predictedSurfaceRefs,
  remember,
  remembered,
  takeProposal,
  toProposeRequest,
  weakLinkNote,
  withoutOrbitalCount,
  type Ask,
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
      { fill: true, keepPlanned: true, usePredicted: false },
    );
    expect(some.targets).toEqual([sent.targets[0]]);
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
    expect(places.map((place) => place.body_ref)).toEqual(
      request.bodies?.map((body) => body.body_ref),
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

describe('how a stop reads', () => {
  it('counts whole carrier loads', () => {
    expect(CARRIER_TONNES).toBe(25_000);
    expect([0, 1, 25_000, 25_001, 478_086].map(carrierLoads)).toEqual([
      0, 1, 1, 2, 20,
    ]);
  });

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
      'Builds that add to the ports you asked about only by weak links: 79 of 79 (a weak link is 5%, whatever is built).',
    );
    // With every slot filled, some builds add nothing to the port at all.
    const filled = (real.left_out.answer as PlanProposalsV1).stops[0];
    expect(weakLinkNote(filled)).toBe(
      'Builds that add to the ports you asked about only by weak links: 77 of 81 (a weak link is 5%, whatever is built). ' +
        'Builds that add nothing to the ports you asked about: 4 of 81.',
    );
  });
});

describe('what was asked for last', () => {
  it('is kept for each system on this browser', () => {
    expect(remembered('1')).toEqual({
      asks: [emptyAsk()],
      switches: DEFAULT_SWITCHES,
    });
    remember('1', { asks, switches: off });
    remember('2', { asks: [asks[1]], switches: DEFAULT_SWITCHES });
    expect(remembered('1')).toEqual({ asks, switches: off });
    expect(remembered('2').asks).toEqual([asks[1]]);
    expect(remembered('3').asks).toEqual([emptyAsk()]);
  });

  it('keeps nothing for a system where nothing is asked', () => {
    remember('1', { asks, switches: off });
    // Only looked at: no market, and the usual switches.
    remember('2', { asks: [emptyAsk()], switches: DEFAULT_SWITCHES });
    const kept = () =>
      (
        JSON.parse(localStorage.getItem('ed-finder.plan-propose.v1')!) as {
          system: string;
        }[]
      ).map((entry) => entry.system);
    expect(kept()).toEqual(['1']);
    // A switch that is not the usual one is worth keeping by itself.
    remember('2', { asks: [emptyAsk()], switches: off });
    expect(kept()).toEqual(['1', '2']);
    // And what was asked is forgotten when it is all taken away again.
    remember('1', { asks: [emptyAsk()], switches: DEFAULT_SWITCHES });
    expect(kept()).toEqual(['2']);
  });

  it('starts from the usual when what is kept is not right', () => {
    for (const kept of [
      'not json',
      '{}',
      '[7, null, {"system": 1}]',
      '[{"system": "1", "asks": [{"body_ref": 4}], "switches": {"fill": "yes"}}]',
    ]) {
      localStorage.setItem('ed-finder.plan-propose.v1', kept);
      expect(remembered('1')).toEqual({
        asks: [emptyAsk()],
        switches: DEFAULT_SWITCHES,
      });
    }
  });

  it('keeps the fifty systems asked about last', () => {
    for (let system = 1; system <= 52; system += 1)
      remember(String(system), { asks, switches: off });
    remember('3', { asks, switches: off });
    const kept = JSON.parse(
      localStorage.getItem('ed-finder.plan-propose.v1')!,
    ) as unknown[];
    expect(kept).toHaveLength(50);
    // 1 and 2 went; 3 was asked about again, so it stays.
    expect(remembered('1').asks).toEqual([emptyAsk()]);
    expect(remembered('2').asks).toEqual([emptyAsk()]);
    expect(remembered('3').asks).toEqual(asks);
    expect(remembered('52').asks).toEqual(asks);
  });
});
