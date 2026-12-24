// The rules of "Start from what stands here": which kind of build each one is,
// where it is, what has to be asked, and the plan that comes of it. The colony
// is a real one (Spansh's record of the system of the real plan beside this
// file, with builds of that plan) as the site answers for it; the same file is
// checked against the site's code in tests/test_what_stands.py. The goods are
// the sheet's own, and EDDI's two real lists.
import { describe, expect, it } from 'vitest';
import type { PlanBodiesV1 } from '$lib/api';
import type { StandingBuild } from '$lib/api/client';
import {
  BODIES,
  cargoFigures,
  depotNeeds,
  FACILITIES,
  PLAN_SYSTEM,
  STEPS,
} from '$lib/features/haul/__fixtures__/plans';
import standing from '../../../../cypress/fixtures/journeys/haul/standing.json';
import { resolvePlanLocations } from './locations';
import { MAX_SITES, type PlannerModel, type PlannerSite } from './model';
import { askedFor } from './new-site';
import {
  bodiesForAll,
  bodyOf,
  countWords,
  facilityOf,
  firstPorts,
  goesIn,
  isAsked,
  newSince,
  putIn,
  rowsFor,
  sinceWords,
  startOf,
  type Answer,
  type StandingRow,
} from './what-stands';

const builds = standing.builds as StandingBuild[];
const figures = cargoFigures();
const locations = resolvePlanLocations(BODIES as PlanBodiesV1);
const named = (name: string) => builds.find((one) => one.name === name)!;
const empty: PlannerModel = { system_id64: PLAN_SYSTEM, sites: [], slots: {} };
const rowsOf = (model = empty, joined = {}, all = builds): StandingRow[] =>
  rowsFor({
    builds: all,
    model,
    joined,
    facilities: FACILITIES,
    locations,
    figures,
  });
const body = (short: string) =>
  locations.find((one) => one.name.endsWith(` b2-2 ${short}`))!.body_ref;
const nameOf = (short: string) =>
  locations.find((one) => one.name.endsWith(` b2-2 ${short}`))!.name;
const step = (id: string, facility_id: string, more = {}): PlannerSite => ({
  schema: 'cpe_site_v1',
  site_id: id,
  facility_id,
  body_ref: null,
  slot_kind: 'orbital',
  status: 'planned',
  name: '',
  ...more,
});

describe('which kind of build it is', () => {
  it("is told by the game's own list of goods, or asked with its look-alikes first", () => {
    for (const [name, at] of [
      ['Test Site 1', 0],
      ['Test Site 6', 5],
      ['Test Site 9', 8],
      ['Test Site 10', 9],
      ['Test Site 13', 12],
      ['Test Site 15', 14],
      ['Test Site 18', 17],
      ['Test Site 21', 20],
    ] as const) {
      const { known, likely } = facilityOf(named(name), FACILITIES, figures);
      expect([...likely, known], name).toContain(STEPS[at].facility_id);
      expect(known === null, name).toBe(likely.length > 1);
    }
  });

  it("knows EDDI's two real first ports, whose lists are not the sheet's to the tonne", () => {
    for (const which of [0, 1] as const) {
      const real = {
        ...named('Test Site 1'),
        asked: askedFor({ needs: depotNeeds(which) }),
      };
      const { known, likely } = facilityOf(real, FACILITIES, figures);
      expect(known ?? likely[0]).toMatch(/^orbital_outpost_/u);
    }
  });

  it('is told by the type where that is one kind, and asked within its family where not', () => {
    expect(facilityOf(named('Test Port 1'), FACILITIES, figures).known).toBe(
      'coriolis_station',
    );
    expect(facilityOf(named('Test Port 3'), FACILITIES, null).known).toBe(
      'dodecahedron_t3',
    );
    const settlement = facilityOf(named('Test Port 4'), FACILITIES, figures);
    expect(settlement.known).toBeNull();
    expect(settlement.likely).toHaveLength(18);
    // Its economy is Industrial: those three come first.
    for (const id of settlement.likely.slice(0, 3))
      expect(id).toMatch(/^surface_settlement_industrial_/u);
    expect(settlement.others).toEqual([]);
  });

  it('is never an installation for one that is a station, and always one for one that is not', () => {
    const port = facilityOf(named('Test Port 2'), FACILITIES, figures);
    expect(port.known).toBeNull();
    expect(port.likely).toEqual([]);
    expect(port.others).toContain('orbital_outpost_commercial');
    expect(port.others.join()).not.toContain('installation');
    const unseen = { ...named('Test Site 9'), asked: {} };
    const { others } = facilityOf(unseen, FACILITIES, figures);
    expect(others).toContain('orbital_installation_security_station');
    expect(others.every((id) => id.includes('installation'))).toBe(true);
  });
});

describe('which body it is at', () => {
  it('is the one the game names', () => {
    expect(bodyOf(named('Test Port 4'), undefined, locations).known).toBe(
      body('3'),
    );
  });

  it('is asked for one in orbit, those that ever are as far from the star first', () => {
    const { known, likely, others, guess } = bodyOf(
      named('Test Port 1'),
      FACILITIES.find((one) => one.id === 'coriolis_station'),
      locations,
    );
    expect(known).toBeNull();
    // The real plan has it at 7. 7 and 8 go round each other, and nothing
    // else ever is that far.
    expect(likely).toEqual([body('8'), body('7')]);
    expect(guess).toBeUndefined();
    expect(others).toContain(body('9'));
    expect(others).not.toContain(body('7'));
  });

  it('is chosen to start with, as likely and no more, where only one is left', () => {
    const at = bodyOf(named('Test Site 9'), undefined, locations);
    expect([at.known, at.guess]).toEqual([null, body('4')]);
    expect(at.others).toContain(body('7'));
    const [row] = rowsOf(empty, {}, [named('Test Site 9')]);
    expect(startOf(row).body).toBe(body('4'));
    expect(isAsked(row)).toBe(false);
    // Two are left, and only on one of them can a ship land.
    const both = bodyOf(
      { ...named('Test Site 6'), likely: ['3', '7'].map(nameOf) },
      undefined,
      locations,
    );
    expect(both.guess).toBe(body('3'));
  });

  it('is asked for an asteroid base, whose belt or ring no distance tells', () => {
    const base = { ...named('Test Site 9'), kind: 'AsteroidBase', asked: {} };
    const at = bodyOf(
      base,
      FACILITIES.find((one) => one.id === 'asteroid_base'),
      locations,
    );
    expect([at.known, at.guess]).toEqual([null, undefined]);
  });

  it('goes by the distance alone where the site has not worked it out', () => {
    const { likely } = bodyOf(
      { ...named('Test Port 1'), likely: [] },
      undefined,
      locations,
    );
    expect(likely).toEqual([body('7'), body('8')]);
  });

  it('is said once for several, of the bodies that all of them can be at', () => {
    const at = (name: string) => bodyOf(named(name), undefined, locations);
    const moons = bodiesForAll([at('Test Site 13'), at('Test Site 18')]);
    expect(moons.likely).toHaveLength(7);
    expect(moons.likely).toContain(body('10 a'));
    const mixed = bodiesForAll([at('Test Port 1'), at('Test Site 6')]);
    // One of them is on the ground, and the other's two are gas giants.
    expect(mixed.likely).toEqual([]);
    expect(mixed.others).toContain(body('14 b'));
    expect(mixed.others).not.toContain(body('7'));
    expect(bodiesForAll([])).toMatchObject({ likely: [], others: [] });
  });

  it('offers only ground a ship can land on for one on the ground', () => {
    const all = bodyOf(named('Test Site 6'), undefined, locations);
    expect(all.likely).toEqual([]);
    expect(all.others).toContain(body('14 b'));
    expect(all.others).not.toContain(body('15'));
  });
});

/** The answers a member gives: the first likely body, the first of the kinds. */
function answered(rows: readonly StandingRow[]): Record<string, Answer> {
  return Object.fromEntries(
    rows.map((row) => [
      row.id,
      {
        ...startOf(row),
        facility:
          row.facility.known ??
          row.facility.likely[0] ??
          row.facility.others[0],
        body: row.body.known ?? row.body.likely[0] ?? null,
        step: row.step,
      },
    ]),
  );
}

describe('an empty plan', () => {
  it('gets every build once: the first port first, the finished ones in order, then those being built', () => {
    const rows = rowsOf();
    expect(rows).toHaveLength(builds.length);
    // The journals said the hub's body, and one is alone on its distance.
    expect(
      rows.filter((row) => !isAsked(row)).map((row) => row.build.name),
    ).toEqual(['Test Site 9', 'Test Site 10']);
    expect(rows[0].facility.likely).toContain('orbital_outpost_industrial');
    const { model, links, added, matched } = putIn(
      empty,
      rows,
      answered(rows),
      FACILITIES,
    );
    expect([added, matched]).toEqual([14, 0]);
    expect(model.sites.map((one) => one.name)).toEqual(
      builds.map((one) => one.name),
    );
    expect(model.sites[0]).toMatchObject({
      // One of the outposts whose lists are the same: the member says which.
      facility_id: rows[0].facility.likely[0],
      status: 'complete',
      name: 'Test Site 1',
    });
    expect(model.sites.map((one) => one.status)).toEqual([
      ...Array(12).fill('complete'),
      'building',
      'building',
    ]);
    // Each real site is linked to its step.
    expect(links).toHaveLength(8);
    for (const { marketId, stepId } of links)
      expect(model.sites.find((one) => one.site_id === stepId)?.name).toBe(
        builds.find((one) => one.site_id === marketId)?.name,
      );
    // Nothing is left to ask: the links, the names and the ids all say so.
    const joined = Object.fromEntries(
      links.map(({ marketId, stepId }) => [marketId, stepId]),
    );
    expect(rowsOf(model, joined)).toEqual([]);
    expect(rowsOf(model)).toEqual([]);
    const renamed = model.sites.map((one) => ({ ...one, name: 'Mine' }));
    expect(rowsOf({ ...model, sites: renamed })).toEqual([]);
  });

  it('puts nothing in that the member has not said, and leaves an unknown body empty', () => {
    const rows = rowsOf();
    const { model } = putIn(empty, rows, {}, FACILITIES);
    const known = rows.filter((row) => row.facility.known !== null);
    expect(model.sites).toHaveLength(known.length);
    expect(
      model.sites.find((one) => one.name === 'Test Port 1')?.body_ref,
    ).toBeNull();
    const out = rows[0];
    expect(goesIn({ ...startOf(out), facility: 'refinery', out: true })).toBe(
      false,
    );
  });

  it('asks which the first port was where the game has not said, the oldest first', () => {
    const whole = rowsOf();
    expect(firstPorts(whole, answered(whole), FACILITIES)).toEqual({
      known: true,
      ports: [whole[0]],
    });
    const rows = rowsOf(empty, {}, builds.slice(1));
    const answers = answered(rows);
    const { known, ports } = firstPorts(rows, answers, FACILITIES);
    expect(known).toBe(false);
    expect(ports[0].build.name).toBe('Test Port 1');
    const first = (said?: string) =>
      putIn(empty, rows, answers, FACILITIES, said).model.sites[0].name;
    expect(first()).toBe('Test Port 1');
    expect(first(ports[1].id)).toBe(ports[1].build.name);
  });
});

describe('a colonisation ship with no name of its own', () => {
  // The real first port, as the site answers where the game gave its ship no
  // name: the ship and the port it became, apart.
  const whole = named('Test Site 1');
  const ship = { ...whole, name: null } as StandingBuild;
  const port = (number: number, name: string, more = {}): StandingBuild => ({
    ...named('Test Port 1'),
    port_id: number,
    name,
    kind: 'Outpost',
    economies: ['Industrial'],
    ...more,
  });
  const alone = port(4200000001, 'Its Port', {
    finished_at: '2026-03-02T00:00:00Z',
  });
  const ground = named('Test Port 4');
  const asked = (
    builds: StandingBuild[],
    became = {},
    model = empty,
    joined = {},
  ) =>
    rowsFor({
      builds,
      model,
      joined,
      facilities: FACILITIES,
      locations,
      figures,
      became,
    });
  const linked = (links: { marketId: number; stepId: string }[]) =>
    Object.fromEntries(links.map(({ marketId, stepId }) => [marketId, stepId]));

  it('is one build with the only port left over, linked to both, and is asked about', () => {
    const rows = asked([ship, alone, ground]);
    expect(rows.map((row) => row.build.name)).toEqual([
      'Its Port',
      ground.name,
    ]);
    expect(rows[0].ship).toEqual({ ports: [alone], port: 4200000001 });
    expect(isAsked(rows[0])).toBe(true);
    expect(rows[0].build).toMatchObject({
      site_id: whole.site_id,
      port_id: 4200000001,
      first: true,
      asked: whole.asked,
      finished_at: '2026-03-02T00:00:00Z',
    });
    const { model, links } = putIn(empty, rows, answered(rows), FACILITIES);
    expect(model.sites.map((one) => one.name)).toEqual([
      'Its Port',
      ground.name,
    ]);
    const step = model.sites[0].site_id;
    expect(links).toEqual([
      { marketId: whole.site_id, stepId: step },
      { marketId: 4200000001, stepId: step },
    ]);
    // Neither is offered again, whatever the step is called by then.
    const later = {
      ...model,
      sites: model.sites.map((one) => ({ ...one, name: 'Mine' })),
    };
    expect(asked([ship, alone, ground], {}, later, linked(links))).toEqual([]);
  });

  it('is a build of its own when it is none of them, and still the only first port', () => {
    const rows = asked([ship, alone], { [`${whole.site_id}`]: null });
    expect(rows.map((row) => [row.build.name, row.build.first])).toEqual([
      [null, true],
      ['Its Port', false],
    ]);
    const { model, links } = putIn(empty, rows, answered(rows), FACILITIES);
    expect(model.sites).toHaveLength(2);
    expect(asked([ship, alone], {}, model, linked(links))).toEqual([]);
  });

  it('waits for the member where two are left over, or the goods say another kind', () => {
    const other = port(4200000002, 'Another');
    const rows = asked([ship, alone, other]);
    expect(rows).toHaveLength(3);
    expect(rows[0].ship?.port).toBeUndefined();
    expect(goesIn(startOf(rows[0]))).toBe(false);
    const [said, left] = asked([ship, alone, other], {
      [`${whole.site_id}`]: 4200000002,
    });
    expect([said.build.name, left.build.name]).toEqual(['Another', 'Its Port']);
    // The ship's goods are an outpost's.
    const [odd] = asked([
      ship,
      port(4200000003, 'Too large', { kind: 'Coriolis' }),
    ]);
    expect(odd.ship?.ports).toHaveLength(1);
    expect(odd.ship?.port).toBeUndefined();
  });

  it('is never a second first port in a plan that has the port or the ship already', () => {
    const has = (more: object) => ({
      ...empty,
      sites: [
        step('mine', 'orbital_outpost_industrial', {
          status: 'complete',
          ...more,
        }),
      ],
    });
    // The plan has the port: the ship is that step.
    const withPort = has({ name: 'Its Port' });
    const [row] = asked([ship, alone], {}, withPort);
    expect([row.step, row.ship?.port]).toEqual(['mine', 4200000001]);
    const put = putIn(withPort, [row], {}, FACILITIES);
    expect([put.added, put.matched]).toEqual([0, 1]);
    expect(put.links.map(({ stepId }) => stepId)).toEqual(['mine', 'mine']);
    expect(asked([ship, alone], {}, put.model, linked(put.links))).toEqual([]);
    // The plan has the ship: the port may be that step, and it is asked.
    const withShip = has({ name: '' });
    const joined = { [`${whole.site_id}`]: 'mine' };
    const [open] = asked([ship, alone], {}, withShip, joined);
    expect([open.build.name, open.step, open.steps]).toEqual([
      'Its Port',
      null,
      ['mine'],
    ]);
    expect(goesIn(startOf(open))).toBe(false);
    const said = putIn(
      withShip,
      [open],
      { [open.id]: { ...startOf(open), step: 'mine' } },
      FACILITIES,
    );
    expect(said.links).toEqual([{ marketId: 4200000001, stepId: 'mine' }]);
    expect(
      asked([ship, alone], {}, said.model, {
        ...joined,
        ...linked(said.links),
      }),
    ).toEqual([]);
    // One the plan has as demolished is not what it became.
    const gone = has({ name: 'Its Port', status: 'demolished' });
    expect(asked([ship, alone], {}, gone)[0].ship).toBeNull();
  });
});

describe('a plan that has some of them', () => {
  const real: PlannerModel = { ...empty, sites: STEPS };

  it('asks whether each is a step no real site is yet, and knows it where kind and body say so', () => {
    const refinery = named('Test Site 6');
    const [open] = rowsOf(real, {}, [refinery]);
    // Its body is not known, so it is asked.
    expect(open.step).toBeNull();
    expect(open.steps).toContain(STEPS[5].site_id);
    expect(isAsked(open)).toBe(true);
    // Until the member says, it is neither that step nor a new one.
    expect(goesIn(startOf(open))).toBe(false);
    expect(putIn(real, [open], {}, FACILITIES).model.sites).toEqual(STEPS);
    const placed = {
      ...refinery,
      body: locations.find((one) => one.body_ref === body('14 b'))!.name,
    };
    const [sure] = rowsOf(real, {}, [placed]);
    expect(sure.step).toBe(STEPS[5].site_id);
    expect(isAsked(sure)).toBe(false);
    const { model, links, added, matched } = putIn(
      real,
      [sure],
      {},
      FACILITIES,
    );
    expect([added, matched]).toEqual([0, 1]);
    expect(model.sites).toHaveLength(STEPS.length);
    expect(model.sites[5]).toEqual({ ...STEPS[5], name: 'Test Site 6' });
    expect(links).toEqual([
      { marketId: refinery.site_id, stepId: STEPS[5].site_id },
    ]);
  });

  it('never gives one step to two builds', () => {
    const where = locations.find((one) => one.body_ref === body('14 b'))!.name;
    const twins = [1, 2].map((number) => ({
      ...named('Test Site 6'),
      site_id: number,
      name: `Twin ${number}`,
      body: where,
    }));
    const [first, second] = rowsOf(
      { ...real, sites: STEPS.slice(0, 6) },
      {},
      twins,
    );
    expect(first.step).toBe(STEPS[5].site_id);
    expect(second.step).toBeNull();
    expect(second.steps).toEqual([]);
  });

  it('puts the missing ones after what is finished and before what is planned, never before the first port', () => {
    const plan = {
      ...empty,
      sites: [
        step('port', 'orbital_outpost_civilian'),
        step('done', 'refinery', { status: 'complete', slot_kind: 'surface' }),
        step('later', 'orbis_t3'),
      ],
    };
    const some = [
      named('Test Site 9'),
      named('Test Port 1'),
      named('Test Site 13'),
    ];
    const rows = rowsOf(plan, {}, some);
    const { model } = putIn(plan, rows, answered(rows), FACILITIES);
    expect(model.sites.map((one) => one.name || one.site_id)).toEqual([
      'port',
      'done',
      'Test Site 9',
      'Test Port 1',
      'Test Site 13',
      'later',
    ]);
    const none = { ...plan, sites: [plan.sites[0], plan.sites[2]] };
    const again = putIn(none, rows, answered(rows), FACILITIES).model.sites;
    expect(again[0].site_id).toBe('port');
    expect(again.at(-1)?.site_id).toBe('later');
  });

  it('does not offer one again that the plan has as demolished', () => {
    const gone = step('gone', 'coriolis_station', {
      status: 'demolished',
      name: 'test port 1',
    });
    expect(
      rowsOf({ ...empty, sites: [gone] }, {}, [named('Test Port 1')]),
    ).toEqual([]);
  });

  it('says so when there is no room', () => {
    const full = {
      ...empty,
      sites: Array.from({ length: MAX_SITES }, (_, place) =>
        step(`${place}`, 'orbis_t3', { status: 'complete', name: `${place}` }),
      ),
    };
    const rows = rowsOf(full);
    expect(() => putIn(full, rows, answered(rows), FACILITIES)).toThrow(
      /at most/u,
    );
  });
});

it('counts them in words', () => {
  const some = (done: number, going: number) => [
    ...Array(done).fill({ finished: true }),
    ...Array(going).fill({ finished: false }),
  ];
  expect(countWords(some(17, 5))).toBe('17 finished builds and 5 being built');
  expect(countWords(some(1, 0))).toBe('1 finished build');
  expect(countWords(some(0, 1))).toBe('1 build being built');
});

it('tells what has been built since from what has only got another number', () => {
  const before = rowsOf();
  const since = (all: StandingBuild[]) =>
    newSince(before, rowsOf(empty, {}, all)).map(({ build }) => build.name);
  expect(since(builds)).toEqual([]);
  const other = { ...named('Test Port 1'), port_id: 1, site_id: 2 };
  expect(
    since(builds.map((one) => (one.name === other.name ? other : one))),
  ).toEqual([]);
  const finished = { ...named('Test Site 13'), finished: true };
  expect(
    since([
      ...builds.filter(({ name }) => name !== finished.name),
      finished,
      { ...named('Test Site 15'), site_id: 5, name: 'Test Site 99' },
    ]),
  ).toEqual(['Test Site 13', 'Test Site 99']);
  const said = (...done: boolean[]) =>
    sinceWords(done.map((one) => ({ finished: one })));
  expect(said(true, true)).toBe('2 more have been built since');
  expect(said(true, false)).toBe('1 more has been built since, and 1 started');
  expect(said(false)).toBe('1 more has been started since');
});
