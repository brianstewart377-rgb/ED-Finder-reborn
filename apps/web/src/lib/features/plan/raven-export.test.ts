// The plan as a file for Raven Colonial's Restore, read back each time by
// Import a Raven file's own steps. Real data only: the real fifty-site plan
// (plan-propose-real.json), Raven's own record of the same system
// (raven-system-real.json, with nothing in it that names a person; its
// `source` says what was taken out), and the build types counted in Raven's
// public data (raven-build-types-seen.json).
import { describe, expect, it } from 'vitest';
import type { PlanBodiesV1, PlanFacilityV1 } from '$lib/api';
import { parseId64 } from '$lib/domain/id64';
import catalogue from '../../../../../api/src/edfinder_api/domain/facility_catalogue_v1.json';
import real from './__fixtures__/plan-propose-real.json';
import ravenReal from './__fixtures__/raven-system-real.json';
import seen from './__fixtures__/raven-build-types-seen.json';
import type { PlannerModel, PlannerSite } from './model';
import { ravenToPlannerModel } from './raven-apply';
import {
  keepId64Digits,
  RAVEN_NO_PLAN,
  RAVEN_TOO_BIG,
  RAVEN_UNREACHABLE,
} from './raven-fetch';
import { BUILD_TYPES, parseRavenLayout, ravenBuild } from './raven-import';
import {
  planToRaven,
  RAVEN_DEFAULT_BUILD_TYPES,
  RAVEN_EXPORT_NO_SYSTEM,
  RAVEN_EXPORT_UNREACHABLE,
  RAVEN_EXPORT_UNREADABLE,
  ravenExportError,
  ravenExportNote,
  ravenFileName,
  readRavenRecord,
  type RavenExport,
} from './raven-export';

const bodies = real.bodies as PlanBodiesV1;
const facilities = real.facilities as PlanFacilityV1[];
const SYSTEM = parseId64(bodies.system_id64);
const plan: PlannerModel = {
  system_id64: SYSTEM,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};
/** The ids of builds new to Raven start here (the page passes the time). */
const STAMP = 1_800_000_000_000;

type RavenSite = (typeof ravenReal.sites)[number];
/** Raven's record as Raven's site sends it, through readRavenRecord as the
 * page reads it (fetchRavenLayout quotes the system's number first). */
const record = (change: Partial<typeof ravenReal> = {}) =>
  readRavenRecord(
    keepId64Digits(JSON.stringify({ ...ravenReal, ...change })),
    SYSTEM,
  );
/** The file as Raven reads it: plain JSON. */
const file = (result: RavenExport) =>
  JSON.parse(keepId64Digits(result.text)) as typeof ravenReal & {
    sites: RavenSite[];
  } & Record<string, unknown>;
/** The file, read back with Import a Raven file's own steps. */
function importBack(result: RavenExport): PlannerSite[] {
  const parsed = parseRavenLayout(file(result));
  expect(parsed.errors).toEqual([]);
  return ravenToPlannerModel(parsed, bodies, facilities).model.sites;
}
/** What a build is, without its id. */
const build = (site: PlannerSite) => ({
  facility_id: site.facility_id,
  slot_kind: site.slot_kind,
  status: site.status,
  body_ref: site.body_ref,
  name: site.name,
});
const notDemolished = plan.sites.filter((site) => site.status !== 'demolished');
// The real plan's one demolished build is Raven's seventh site.
const DEMOLISHED = 6;

describe('the file, on the real plan and Raven’s own record of it', () => {
  it('writes each build back over Raven’s own site for it, leaving the demolished one at the end', () => {
    const result = planToRaven(plan, bodies, record(), STAMP);
    expect(result).toMatchObject({
      written: 49,
      leftOut: { no_body: 0, no_raven_type: 0, demolished: 1 },
      kept: 1,
    });
    const written = file(result);
    // The plan is the plan Raven has, so Raven's sites come back as they
    // were: ids, layouts (dec_truss, quad_truss…), names and market ids. The
    // demolished build is Raven's own, kept after the plan's.
    expect(written.sites).toEqual([
      ...ravenReal.sites.filter((_, index) => index !== DEMOLISHED),
      ravenReal.sites[DEMOLISHED],
    ]);
    // Bodies and slot counts are Raven's; the plan's counts agree with them.
    expect(written.bodies).toEqual(ravenReal.bodies);
    expect(written.slots).toEqual(ravenReal.slots);
    expect(written.name).toBe(ravenReal.name);
    expect(written.idxCalcLimit).toBe(49);
    expect(written.deleteIDs).toEqual([]);
    expect(written.updateIDs).toEqual([]);
    // As Raven's own Download writes it: the system's number is a number.
    expect(result.text).toContain('"id64": 5076786292249,');
  });

  it('does not bring back a planned build that was removed here', () => {
    // Brought in from Raven, one planned build removed, downloaded, restored
    // on Raven and brought in again.
    const [gone] = plan.sites.filter((site) => site.status === 'planned');
    const without = {
      ...plan,
      sites: plan.sites.filter((site) => site !== gone),
    };
    const result = planToRaven(without, bodies, record(), STAMP);
    expect(result).toMatchObject({ written: 48, kept: 2 });
    const back = importBack(result);
    const planned = (sites: PlannerSite[]) =>
      sites.filter((site) => site.status === 'planned').length;
    expect(planned(back)).toBe(planned(without.sites));
    // The demolished build below the line is still known as demolished.
    expect(back).toHaveLength(49);
    expect(
      parseRavenLayout(file(result)).warnings.filter(
        ({ code }) => code === 'below_cut_line',
      ),
    ).toEqual([
      {
        code: 'below_cut_line',
        detail:
          '1 planned build below Raven’s cut line was left out: Raven does not count it. To bring it in, move it above the line on Raven.',
      },
    ]);
  });

  it('reads back onto the same bodies, in plan order, with Raven’s names for builds unnamed here', () => {
    const back = importBack(planToRaven(plan, bodies, record(), STAMP));
    expect(back).toHaveLength(50);
    expect(
      back.slice(0, 49).map((site) => ({ ...build(site), name: '' })),
    ).toEqual(notDemolished.map(build));
    expect(back.slice(0, 49).map((site) => site.name)).toEqual(
      ravenReal.sites
        .filter((_, index) => index !== DEMOLISHED)
        .map((site) => site.name),
    );
    expect(back[49]).toMatchObject({
      name: ravenReal.sites[DEMOLISHED].name,
      status: 'demolished',
    });
  });

  it('brings a plan imported from Raven back to Raven as the same sites', () => {
    const imported = ravenToPlannerModel(
      parseRavenLayout(record()),
      bodies,
      facilities,
    ).model;
    const result = planToRaven(imported, bodies, record(), STAMP);
    expect(file(result).sites.map((site) => site.id)).toEqual([
      ...ravenReal.sites
        .filter((_, index) => index !== DEMOLISHED)
        .map((site) => site.id),
      ravenReal.sites[DEMOLISHED].id,
    ]);
    const back = importBack(result);
    expect(back).toEqual([
      ...imported.sites.filter((_, index) => index !== DEMOLISHED),
      imported.sites[DEMOLISHED],
    ]);
    // Layouts included: Raven's quad_truss Coriolis and dec_truss
    // Dodecahedrons, not each facility's most common.
    expect(back.map((site) => site.layout)).toEqual([
      ...imported.sites
        .filter((_, index) => index !== DEMOLISHED)
        .map((site) => site.layout),
      'demeter',
    ]);
    expect(back[3].layout).toBe('quad_truss');
    expect(back.filter((site) => site.layout === 'dec_truss')).toHaveLength(3);
  });
});

describe('each build’s own layout', () => {
  const imported = () =>
    ravenToPlannerModel(parseRavenLayout(record()), bodies, facilities).model;

  it('is written over Raven’s own site, which keeps its id and the rest', () => {
    const model = imported();
    // Raven's fourth site, a complete quad_truss Coriolis, made dual_truss
    // here; its 49th, a planned euthenia Mining installation, phorcys.
    const changed: PlannerModel = {
      ...model,
      sites: model.sites.map((site, index) =>
        index === 3
          ? { ...site, layout: 'dual_truss' }
          : index === 48
            ? { ...site, layout: 'phorcys' }
            : site,
      ),
    };
    const sites = file(planToRaven(changed, bodies, record(), STAMP)).sites;
    expect(sites[3]).toEqual({
      ...ravenReal.sites[3],
      buildType: 'dual_truss',
    });
    // After the demolished one, which is kept at the end.
    expect(sites[47]).toEqual({ ...ravenReal.sites[48], buildType: 'phorcys' });
  });

  it('comes back from Raven for a plan made here, where the default was written before', () => {
    // Raven knows the system but has no plan: the builds carry the layouts
    // Raven's own record gives the same sites.
    const chosen: PlannerModel = {
      ...plan,
      sites: imported().sites.map((site, index) => ({
        ...plan.sites[index],
        ...(site.layout ? { layout: site.layout } : {}),
      })),
    };
    const result = planToRaven(chosen, bodies, record({ sites: [] }), STAMP);
    const types = file(result).sites.map((site) => site.buildType);
    expect(types).toContain('dec_truss');
    expect(types).toContain('quad_truss');
    expect(types).not.toContain('dodec');
    expect(importBack(result).map((site) => site.layout)).toEqual(
      chosen.sites
        .filter((site) => site.status !== 'demolished')
        .map((site) => site.layout),
    );
  });

  it('is not written where it is not one of the facility’s layouts', () => {
    // A refinery said to be a quad_truss (no page makes one): Raven's own
    // silenus stays, and a new build gets the most common.
    const refinery = { ...plan.sites[5], layout: 'quad_truss' };
    const own = file(
      planToRaven({ ...plan, sites: [refinery] }, bodies, record(), STAMP),
    ).sites;
    expect(own[0]).toEqual(ravenReal.sites[5]);
    const made = file(
      planToRaven(
        { ...plan, sites: [refinery] },
        bodies,
        record({ sites: [] }),
        STAMP,
      ),
    ).sites;
    expect(made[0].buildType).toBe('silenus');
  });
});

it('keeps Raven’s own site for a build of Raven’s that was changed here', () => {
  const imported = ravenToPlannerModel(
    parseRavenLayout(record()),
    bodies,
    facilities,
  ).model;
  // Raven's first site, a complete Vulcan (an industrial outpost), made a
  // commercial outpost here; its 17th, a planned tourist settlement, building.
  const changed: PlannerModel = {
    ...imported,
    sites: imported.sites.map((site, index) =>
      index === 0
        ? { ...site, facility_id: 'orbital_outpost_commercial' }
        : index === 16
          ? { ...site, status: 'building' }
          : site,
    ),
  };
  const sites = file(planToRaven(changed, bodies, record(), STAMP)).sites;
  expect(sites[0]).toEqual({
    ...ravenReal.sites[0],
    buildType: 'plutus',
  });
  expect(sites[15]).toEqual({ ...ravenReal.sites[16], status: 'build' });
});

describe('the round trip of a plan made here', () => {
  // Raven knows the system (its bodies) but has no plan for it; the builds
  // carry Raven's own names for them.
  const named: PlannerModel = {
    ...plan,
    sites: plan.sites.map((site, index) => ({
      ...site,
      name: ravenReal.sites[index].name,
    })),
  };

  it('brings every build written back the same: facility, body, status, name and order', () => {
    const result = planToRaven(named, bodies, record({ sites: [] }), STAMP);
    expect(result).toMatchObject({ written: 49, kept: 0 });
    expect(importBack(result).map(build)).toEqual(
      named.sites.filter((site) => site.status !== 'demolished').map(build),
    );
  });

  it('writes Raven’s own site shape, with new ids and each facility’s default layout', () => {
    const written = file(
      planToRaven(named, bodies, record({ sites: [] }), STAMP),
    );
    expect(written.sites[0]).toEqual({
      id: `x${STAMP}`,
      name: 'Raven site 1',
      bodyNum: 16,
      buildType: 'vulcan',
      status: 'complete',
    });
    expect(new Set(written.sites.map((site) => site.id)).size).toBe(49);
    for (const site of written.sites)
      expect(Object.keys(site).sort()).toEqual(
        ['bodyNum', 'buildType', 'id', 'name', 'status'].sort(),
      );
    // Raven's own layouts for these were dec_truss and quad_truss: with no
    // Raven site to keep them from, the defaults are written.
    const types = written.sites.map((site) => site.buildType);
    expect(types).toContain('dodec');
    expect(types).not.toContain('dec_truss');
    expect(types).toContain('no_truss');
    // Statuses in Raven's words.
    expect(new Set(written.sites.map((site) => site.status))).toEqual(
      new Set(['plan', 'build', 'complete']),
    );
  });

  it('follows the plan’s order, with its Primary Port first', () => {
    const [first, second, ...rest] = named.sites;
    const reordered = { ...named, sites: [second, first, ...rest.reverse()] };
    const result = planToRaven(reordered, bodies, record(), STAMP);
    expect(importBack(result).slice(0, 49).map(build)).toEqual(
      reordered.sites.filter((site) => site.status !== 'demolished').map(build),
    );
    // Raven's primary port is the first site in its list.
    expect(file(result).sites[0].id).toBe(ravenReal.sites[1].id);
  });

  it('writes a build on a belt to Raven’s number for that belt', () => {
    const belt = bodies.belts.find((item) => item.name.endsWith('A Belt'))!;
    const onBelt: PlannerSite = {
      schema: 'cpe_site_v1',
      site_id: 'belt-base',
      facility_id: 'asteroid_base',
      slot_kind: 'orbital',
      status: 'planned',
      name: '',
      body_ref: `belt:${belt.belt_id}`,
    };
    const result = planToRaven(
      { ...plan, sites: [onBelt] },
      bodies,
      record({ sites: [] }),
      STAMP,
    );
    const number = ravenReal.bodies.find(
      (body) => body.name === belt.name,
    )!.num;
    expect(file(result).sites).toEqual([
      expect.objectContaining({ bodyNum: number, buildType: 'asteroid' }),
    ]);
    expect(importBack(result).map(build)).toEqual([build(onBelt)]);
  });

  it('writes the slot counts the plan knows, and keeps Raven’s where it knows none', () => {
    const ref = '1188955378412103193'; // 10 c
    const number = Number(BigInt(ref) >> 55n);
    const result = planToRaven(
      {
        ...plan,
        slots: {
          ...plan.slots,
          [ref]: { orbital_slots: 3, surface_slots: null },
        },
      },
      bodies,
      record(),
      STAMP,
    );
    const before: Record<string, number[]> = ravenReal.slots;
    expect(before[number]).toEqual([1, 2]);
    expect(file(result).slots).toEqual({ ...before, [number]: [3, 2] });
  });
});

describe('builds left out, and Raven’s builds kept', () => {
  const colonyShip: PlannerSite = {
    ...plan.sites[1],
    site_id: 'colony-ship',
    facility_id: 'colony_ship',
  };

  it('counts builds with no body, no Raven type, or demolished, and writes the rest', () => {
    const unplaced = { ...plan.sites[1], body_ref: null };
    // A body Raven's record does not have: world 7 (plan site 4 is there).
    const missing = 'Praea Euq WV-W b2-2 7';
    const result = planToRaven(
      {
        ...plan,
        sites: [plan.sites[0], unplaced, colonyShip, ...plan.sites.slice(2)],
      },
      bodies,
      record({
        bodies: ravenReal.bodies.filter((body) => body.name !== missing),
      }),
      STAMP,
    );
    const onMissing = plan.sites.filter(
      (site) =>
        bodies.bodies.find((body) => body.body_id === site.body_ref)?.name ===
        missing,
    );
    expect(onMissing.length).toBeGreaterThan(0);
    expect(result.leftOut).toEqual({
      no_body: 1 + onMissing.length,
      no_raven_type: 1,
      demolished: 1,
    });
    expect(result.written).toBe(plan.sites.length + 1 - 3 - onMissing.length);
    // Nothing of Raven's is lost: the sites of the builds left out (and the
    // demolished one) are Raven's own, kept at the end and not counted.
    expect(result.kept).toBe(2 + onMissing.length);
    const written = file(result);
    expect(written.sites).toHaveLength(ravenReal.sites.length);
    expect(written.idxCalcLimit).toBe(result.written);
    expect(written.sites.slice(result.written).map((site) => site.id)).toEqual(
      ravenReal.sites
        .filter(
          (site, index) =>
            index === 1 ||
            index === DEMOLISHED ||
            onMissing.some((left) => plan.sites.indexOf(left) === index),
        )
        .map((site) => site.id),
    );
    expect(ravenExportNote(result)).toContain(
      `${result.leftOut.no_body + 2} builds left out: ${result.leftOut.no_body} no body, 1 no Raven type, 1 demolished. ${result.kept} builds Raven already has are kept as they are there, at the end of its list.`,
    );
  });

  it('never asks Raven to delete a site', () => {
    const result = planToRaven(
      { ...plan, sites: plan.sites.slice(0, 1) },
      bodies,
      record({ deleteIDs: ravenReal.sites.map((site) => site.id) as never[] }),
      STAMP,
    );
    expect(file(result).deleteIDs).toEqual([]);
    expect(file(result).sites).toHaveLength(ravenReal.sites.length);
    expect(result).toMatchObject({ written: 1, kept: 49 });
  });

  it('says what was saved, what was left out and why, and what was kept', () => {
    const one = planToRaven(
      { ...plan, sites: [plan.sites[0], { ...plan.sites[1], body_ref: null }] },
      bodies,
      record({ sites: [] }),
      STAMP,
    );
    expect(ravenExportNote(one)).toBe(
      'Saved for Raven Colonial: 1 build. On Raven Colonial open the system, press the pencil (“Edit system data”), then Restore, and Save there once it looks right. 1 build left out: no body.',
    );
    const kept = planToRaven(plan, bodies, record(), STAMP);
    expect(ravenExportNote(kept)).toContain(
      '1 build left out: demolished. 1 build Raven already has is kept as it is there, at the end of its list.',
    );
    const none = planToRaven(
      { ...plan, sites: [colonyShip] },
      bodies,
      record(),
      STAMP,
    );
    expect(none.written).toBe(0);
    expect(ravenExportNote(none)).toBe(
      'Nothing to save for Raven Colonial. 1 build left out: no Raven type.',
    );
  });
});

describe('each facility’s Raven build type', () => {
  const counts: Record<string, number> = seen.build_types;
  // Every name the importer reads, from its table and from real Raven data.
  const names = [
    ...new Set([...BUILD_TYPES.keys(), ...Object.keys(counts)]),
  ].filter((name) => !name.endsWith('?') && ravenBuild(name));

  it('has one for every facility the importer knows, which reads back as that facility', () => {
    const known = new Set([...BUILD_TYPES.values()].map(([id]) => id));
    expect(new Set(RAVEN_DEFAULT_BUILD_TYPES.keys())).toEqual(known);
    for (const [facility, name] of RAVEN_DEFAULT_BUILD_TYPES)
      expect(ravenBuild(name)?.[0], name).toBe(facility);
  });

  it('is the layout Raven’s members chose most often for it', () => {
    for (const [facility, name] of RAVEN_DEFAULT_BUILD_TYPES) {
      const choices = names.filter(
        (other) => ravenBuild(other)![0] === facility,
      );
      const most = Math.max(...choices.map((other) => counts[other] ?? 0));
      expect(counts[name], `${facility}: ${name}`).toBe(most);
      expect(most, facility).toBeGreaterThan(0);
    }
  });

  it('leaves only the colony ship without one, of the catalogue’s facilities', () => {
    expect(
      catalogue.templates
        .map((template) => template.id)
        .filter((id) => !RAVEN_DEFAULT_BUILD_TYPES.has(id)),
    ).toEqual(['colony_ship']);
  });
});

describe('reading Raven’s record, and the file', () => {
  it('keeps every digit of a system number past what a browser can hold', () => {
    const big = '9007199254740993';
    const result = planToRaven(plan, bodies, { ...record(), id64: big }, STAMP);
    expect(result.text).toContain(`"id64": ${big},`);
    expect(parseRavenLayout(file(result)).system?.id64).toBe(big);
  });

  it('refuses an answer for another system, a number it would round, or no layout', () => {
    expect(() =>
      readRavenRecord(
        keepId64Digits(JSON.stringify(ravenReal)),
        parseId64('42'),
      ),
    ).toThrow(
      'Raven Colonial answered for another system (5076786292249), so no file was saved.',
    );
    const rounded = JSON.stringify(ravenReal).replace(
      '"marketId":3958577922',
      '"marketId":9007199254740993',
    );
    expect(rounded).not.toBe(JSON.stringify(ravenReal));
    expect(() => readRavenRecord(keepId64Digits(rounded), SYSTEM)).toThrow(
      RAVEN_EXPORT_UNREADABLE,
    );
    expect(() => readRavenRecord('<html>', SYSTEM)).toThrow(
      RAVEN_EXPORT_UNREADABLE,
    );
    expect(() =>
      readRavenRecord(JSON.stringify({ ...ravenReal, v: 5 }), SYSTEM),
    ).toThrow(RAVEN_EXPORT_UNREADABLE);
  });

  it('says plainly why no file was made', () => {
    expect(ravenExportError(new Error(RAVEN_NO_PLAN))).toBe(
      RAVEN_EXPORT_NO_SYSTEM,
    );
    expect(ravenExportError(new Error(RAVEN_UNREACHABLE))).toBe(
      RAVEN_EXPORT_UNREACHABLE,
    );
    expect(ravenExportError(new Error(RAVEN_TOO_BIG))).toBe(RAVEN_TOO_BIG);
  });

  it('names the file after the system', () => {
    expect(ravenFileName(real.system_name)).toBe(
      'ed-finder_Praea Euq WV-W b2-2_plan.json',
    );
    expect(ravenFileName(' A/B: C ')).toBe('ed-finder_A_B_ C_plan.json');
  });
});
