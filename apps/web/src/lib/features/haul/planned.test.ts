import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HaulTable } from '$lib/api/client';
import { facilityName } from '$lib/features/plan/facility-names';
import type { PlannerSite } from '$lib/features/plan/model';
import { FACILITY_NAMES } from '$lib/words/facilities';
import CASES from './__fixtures__/planned-steps.json';
import evaluated from '../plan/__fixtures__/plan-evaluate-real.json';
import {
  FACILITIES,
  PLAN_SYSTEM,
  STEPS,
  cargoFigures,
  depotNeeds,
  planRecord,
  untouched,
} from './__fixtures__/plans';
import { togetherTable } from './haul';
import {
  aboardCountsTwice,
  allAboard,
  firstGroup,
  loadTicks,
  saveTicks,
  systemPlans,
  withPlanned,
  withPlans,
  type SystemPlan,
} from './planned';

const figures = cargoFigures();
const cargo = evaluated.answer.cargo;
type Plans = Parameters<typeof systemPlans>;

function plansOf({
  records = [planRecord()],
  sites = [],
  joined = {},
  aboard = null,
}: {
  records?: ReturnType<typeof planRecord>[];
  sites?: Plans[1];
  joined?: Plans[2];
  aboard?: Plans[5];
} = {}): SystemPlan[] {
  return systemPlans(
    Object.fromEntries(records.map((record) => [record.id, record])),
    sites,
    joined,
    FACILITIES,
    figures,
    aboard,
  );
}
const amounts = (table: HaulTable) =>
  Object.fromEntries(table.goods.map((good) => [good.symbol, good.left]));

describe('the steps of a plan as builds', () => {
  it('are the ones not started, each with the tonnes Plan counts for it', () => {
    const [{ key, planned }] = plansOf();
    expect(key).toBe(PLAN_SYSTEM);
    // Plan's own check of the same real plan, step by step and good by good.
    expect(
      planned.map(({ planned: { id }, needs }) => [id, needs.left_t]),
    ).toEqual(cargo.sites.map((site) => [site.site_id, site.tonnes]));
    expect(amounts(togetherTable(planned))).toEqual(
      Object.fromEntries(cargo.goods.map((good) => [good.symbol, good.tonnes])),
    );
    // Named by their place in the whole plan and by what they are.
    const last = STEPS.length;
    expect(planned.at(-1)).toMatchObject({
      site_name: `Step ${last}: ${FACILITIES.find(({ id }) => id === STEPS[last - 1].facility_id)!.name}`,
      progress: 0,
      planned: { number: last, body: STEPS[last - 1].body_ref },
    });
    expect(planned.every((build) => build.market_id < 0)).toBe(true);
  });

  it("count a plan's first step as the system's first port, which takes more", () => {
    const [{ planned }] = plansOf({ records: [planRecord(untouched())] });
    const { goods, first_port } =
      figures.facilities[STEPS[0].facility_id] ?? {};
    expect(amounts(planned[0].needs)).toEqual(first_port);
    expect(planned[0].needs.left_t).toBeGreaterThan(
      Object.values(goods).reduce((sum, amount) => sum + amount, 0),
    );
    const again = planned.findIndex(
      (build, index) =>
        index > 0 && build.planned.facility === STEPS[0].facility_id,
    );
    if (again > 0) expect(amounts(planned[again].needs)).toEqual(goods);
  });

  it('go once a real site is the step: by its name, or by what the member said', () => {
    const [{ planned }] = plansOf();
    const [one, two] = planned;
    const named = STEPS.map((step) =>
      step.site_id === two.planned.id
        ? { ...step, name: 'Judson Depot' }
        : step,
    );
    const site = { system_id64: PLAN_SYSTEM, site_name: 'Womack Landing' };
    const left = (options: Parameters<typeof plansOf>[0]) =>
      plansOf(options)[0].planned.map((build) => build.planned.id);
    const all = planned.map((build) => build.planned.id);

    // A site nobody has said anything about takes no step's place.
    expect(left({ sites: [{ ...site, market_id: 7 }] })).toEqual(all);
    expect(
      left({
        sites: [{ ...site, market_id: 7 }],
        joined: { '7': one.planned.id },
      }),
    ).toEqual(all.slice(1));
    expect(
      left({
        records: [planRecord(named)],
        sites: [{ ...site, market_id: 8, site_name: 'JUDSON  depot' }],
      }),
    ).toEqual(all.filter((id) => id !== two.planned.id));
    // The same name in another system is another site.
    expect(
      left({
        records: [planRecord(named)],
        sites: [
          {
            market_id: 8,
            site_name: 'Judson Depot',
            system_id64: '10477373803',
          },
        ],
      }),
    ).toEqual(all);
  });

  it('take off what is on the carriers, and only once it is known', () => {
    const [{ planned: unknown }] = plansOf();
    expect(unknown[0].needs.goods.every((good) => good.carrier === null)).toBe(
      true,
    );
    expect(unknown[0].needs.to_buy_t).toBe(unknown[0].needs.left_t);

    const [{ planned }] = plansOf({
      aboard: [
        { carrier_id: '1', goods: { steel: 300 } },
        { carrier_id: '2', goods: { steel: 50, nosuchgood: 9 } },
      ],
    });
    const steel = planned[0].needs.goods.find(
      ({ symbol }) => symbol === 'steel',
    )!;
    expect(steel).toMatchObject({
      carrier: 350,
      by_carrier: { '1': 300, '2': 50 },
      to_buy: steel.left - 350,
    });
    expect(planned[0].needs.to_buy_t).toBe(planned[0].needs.left_t - 350);
  });

  it('say when everything is aboard, and when it would be counted twice', () => {
    const [{ planned: none }] = plansOf();
    expect(none.some(allAboard)).toBe(false);
    expect(aboardCountsTwice(none)).toBe(false);

    const needs = amounts(none[0].needs);
    const [{ planned }] = plansOf({
      aboard: [{ carrier_id: '1', goods: needs }],
    });
    expect(allAboard(planned[0])).toBe(true);
    // One step by itself uses it once; the next one wants the same steel.
    expect(aboardCountsTwice([planned[0]])).toBe(false);
    expect(aboardCountsTwice(planned)).toBe(true);
    // With enough of everything for all of them there is nothing to say.
    const [{ planned: plenty }] = plansOf({
      aboard: [{ carrier_id: '1', goods: amounts(togetherTable(none)) }],
    });
    expect(plenty.every(allAboard)).toBe(true);
    expect(aboardCountsTwice(plenty)).toBe(false);
    // The last tonne of it gone, and it does not go round.
    const [good, tonnes] = Object.entries(amounts(togetherTable(none)))[0];
    const [{ planned: nearly }] = plansOf({
      aboard: [
        {
          carrier_id: '1',
          goods: { ...amounts(togetherTable(none)), [good]: tonnes - 1 },
        },
      ],
    });
    expect(aboardCountsTwice(nearly)).toBe(true);
  });
});

describe('planned builds beside the real ones', () => {
  const [{ planned }] = plansOf({
    aboard: [{ carrier_id: '1', goods: { steel: 300 } }],
  });

  it('add to the total, with the carrier counted once', () => {
    const [one] = planned;
    const also = one.needs.goods.find(
      ({ symbol }) => symbol !== 'steel',
    )!.symbol;
    const real: HaulTable = {
      goods: [
        {
          symbol: 'steel',
          name: 'Steel',
          required: 1000,
          provided: 400,
          left: 600,
          carrier: 300,
          to_buy: 300,
          by_carrier: { '1': 300 },
        },
      ],
      left_t: 600,
      to_buy_t: 300,
      trips: 1,
      delivered: [
        {
          symbol: also,
          name: null,
          required: 80,
          provided: 80,
          left: 0,
          to_buy: 0,
        },
        {
          symbol: 'nosuchgood',
          name: 'Something else',
          required: 5,
          provided: 5,
          left: 0,
          to_buy: 0,
        },
      ],
    };
    const of = (table: HaulTable, symbol: string) =>
      table.goods.find((good) => good.symbol === symbol)!;
    const sum = withPlanned(real, [one], 784);
    expect(of(sum, 'steel').left).toBe(600 + of(one.needs, 'steel').left);
    expect(of(sum, 'steel').to_buy).toBe(of(sum, 'steel').left - 300);
    expect(sum.left_t).toBe(600 + one.needs.left_t);
    expect(sum.trips).toBe(Math.ceil(sum.left_t / 784));
    // What the real sites had of a good the planned one asks for still counts
    // as delivered; a good nobody asks for any more stays struck through.
    expect(of(sum, also)).toMatchObject({
      required: 80 + of(one.needs, also).required,
      provided: 80,
    });
    expect(sum.delivered?.map(({ symbol }) => symbol)).toEqual(['nosuchgood']);
    // And with none ticked the site's own total is left alone.
    expect(withPlanned(real, [], 784)).toBe(real);
  });

  it('stand under their system, and a system asked for is there with nothing in it', () => {
    const plans = plansOf();
    const real = {
      key: '10477373803',
      name: 'Sol',
      builds: [{ market_id: 1, read_at: '2026-12-01T12:00:00Z' }],
    } as unknown as Parameters<typeof withPlans>[0][number];
    const groups = withPlans([real], plans, null);
    expect(
      groups.map(({ key, builds, planned }) => [
        key,
        builds.length,
        planned.length,
      ]),
    ).toEqual([
      ['10477373803', 1, 0],
      [PLAN_SYSTEM, 0, planned.length],
    ]);
    // The page opens where the member docked last, not on a plan.
    expect(firstGroup(groups.toReversed())?.key).toBe('10477373803');
    expect(firstGroup(withPlans([], plans, null))?.key).toBe(PLAN_SYSTEM);
    expect(
      withPlans([real], plans, { key: '42', name: 'this system' }).at(-1),
    ).toEqual({ key: '42', name: 'this system', builds: [], planned: [] });
    expect(
      withPlans([real], plans, { key: PLAN_SYSTEM, name: 'x' }),
    ).toHaveLength(2);
  });
});

describe('the same steps and sums as in EDMC’s tracker', () => {
  // The site works them out for the plugin: its own test reads the same file
  // (tests/test_haul_planned.py).
  const { system_id64, system_name, steps, which, sums } = CASES;
  const record = planRecord(
    steps.map((step) => ({ schema: 'cpe_site_v1', ...step }) as PlannerSite),
    system_id64,
    system_name,
  );
  type Counted = Pick<(typeof which)[number], 'ticked'> &
    Partial<Pick<(typeof which)[number], 'sites' | 'links'>>;
  const counted = (
    { ticked, sites = [], links = {} }: Counted,
    aboard: Plans[5] = null,
  ) =>
    plansOf({
      records: [record],
      sites,
      joined: links as Plans[2],
      aboard,
    })
      .flatMap(({ planned }) => planned)
      .filter(({ planned }) => ticked.includes(planned.id));

  it.each(which)('counts the same steps: $case', (one) => {
    expect(
      counted(one).map(({ planned, site_name, needs }) => ({
        id: planned.id,
        name: site_name,
        tonnes: needs.left_t,
      })),
    ).toEqual(one.counted);
  });

  it.each(sums)('adds them up alike: $case', (one) => {
    const carriers =
      one.carriers &&
      Object.entries(one.carriers).map(([carrier_id, goods]) => ({
        carrier_id,
        goods: goods as Record<string, number>,
      }));
    const held = (symbol: string) =>
      carriers &&
      carriers.reduce((sum, { goods }) => sum + (goods[symbol] ?? 0), 0);
    // A real site as the site answers for it, its carriers' goods taken off.
    const { goods, ...rest } =
      one.real === null
        ? { goods: [], left_t: 0, to_buy_t: 0, delivered: [] }
        : depotNeeds(one.real as 0 | 1);
    const real = goods.map((good) => ({
      ...good,
      carrier: held(good.symbol),
      to_buy: Math.max(0, good.left - (held(good.symbol) ?? 0)),
    }));
    const sum = withPlanned(
      {
        ...rest,
        goods: real,
        to_buy_t: real.reduce((n, g) => n + g.to_buy, 0),
      },
      counted(one, carriers),
      784,
    );
    expect(
      Object.fromEntries(
        sum.goods.map(({ symbol, left, carrier, to_buy }) => [
          symbol,
          { left, carrier, to_buy },
        ]),
      ),
    ).toEqual(one.goods);
    expect([sum.left_t, sum.to_buy_t]).toEqual([one.left_t, one.to_buy_t]);
    expect(sum.delivered?.map(({ symbol }) => symbol).toSorted()).toEqual(
      one.delivered,
    );
    if (one.ticked.length) expect(sum.trips).toBe(one.trips);
  });

  it('calls each facility what this page calls it', () => {
    const names = JSON.parse(
      readFileSync(
        resolve(
          process.cwd(),
          '../api/src/edfinder_api/cpe/data/facility_names.json',
        ),
        'utf8',
      ),
    ) as Record<string, string>;
    expect(names).toEqual(
      Object.fromEntries(
        FACILITIES.map((one) => [one.id, facilityName(one, FACILITIES)]),
      ),
    );
    expect(Object.keys(names).toSorted()).toEqual(
      Object.keys(FACILITY_NAMES).toSorted(),
    );
  });
});

describe('the ticks of planned builds', () => {
  it('are kept in the browser, and none is ticked to begin with', () => {
    localStorage.clear();
    expect(loadTicks(localStorage)).toEqual([]);
    saveTicks(localStorage, ['step-1']);
    expect(loadTicks(localStorage)).toEqual(['step-1']);
    localStorage.setItem('edfinder.haul.planned', '{"a":1}');
    expect(loadTicks(localStorage)).toEqual([]);
    localStorage.setItem('edfinder.haul.planned', 'not json');
    expect(loadTicks(localStorage)).toEqual([]);
    expect(loadTicks(null)).toEqual([]);
  });
});
