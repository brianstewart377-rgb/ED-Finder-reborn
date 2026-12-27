// The figures in Plan's title row, worked out from a real system and its real
// fifty-site plan (see the fixture's `source`).
import { describe, expect, it } from 'vitest';
import type { PlanBodiesV1 } from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import {
  signedPoints,
  slotTotalText,
  slotTotalHelp,
  slotTotals,
} from './header';
import { resolvePlanLocations } from './locations';
import {
  countLocationSlots,
  locationSlots,
  setSlotCount,
  updateSite,
  type PlannerModel,
  type PlannerSite,
} from './model';

const bodies = real.bodies as PlanBodiesV1;
const locations = resolvePlanLocations(bodies);
const model: PlannerModel = {
  system_id64: bodies.system_id64,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};

describe('the points balance', () => {
  it('has its sign, as the build order shows points', () => {
    expect(signedPoints(7)).toBe('+7');
    expect(signedPoints(0)).toBe('0');
    expect(signedPoints(-12)).toBe('−12');
  });
});

describe('the slot totals', () => {
  it('adds up every body as its own slot editors count it', () => {
    // What each body's slot editor shows: its builds (none demolished) and
    // its known count, entered or predicted.
    let used = 0;
    let total = 0;
    for (const location of locations) {
      used += countLocationSlots(
        model,
        bodies,
        location.body_ref,
      ).orbital_slots;
      total +=
        locationSlots(model, bodies, location.body_ref)?.orbital_slots ?? 0;
    }
    const sums = slotTotals(model, bodies, locations);
    expect(sums.orbital).toMatchObject({ used, total });
    // The real plan: 49 builds placed (one more is demolished), 34 orbital
    // and 15 on the ground, with every count known.
    expect(sums).toEqual({
      orbital: { used: 34, total: 64, free: 30, unknown: 0 },
      surface: { used: 15, total: 42, free: 27, unknown: 0 },
    });
    expect(slotTotalText('orbital', sums.orbital)).toBe('Orbital 34 / 64');
    expect(slotTotalText('surface', sums.surface)).toBe('Surface 15 / 42');
    expect(slotTotalHelp('orbital', sums.orbital)).toBe(
      'Of 64 here, 30 are free.',
    );
  });

  it('does not count a demolished build', () => {
    const demolished = model.sites.find(
      (site) => site.status === 'demolished',
    )!;
    const rebuilt = updateSite(model, demolished.site_id, {
      status: 'planned',
    });
    expect(slotTotals(rebuilt, bodies, locations).orbital.used).toBe(35);
  });

  it('counts a belt once, with its one orbital count', () => {
    // The system's two belts are one location each, each with one slot.
    const belts = locations.filter((location) => location.kind === 'belt');
    expect(belts.map((belt) => model.slots[belt.body_ref])).toEqual([
      { orbital_slots: 1, surface_slots: null },
      { orbital_slots: 1, surface_slots: null },
    ]);
    const withoutBelts = slotTotals(
      model,
      bodies,
      locations.filter((location) => location.kind !== 'belt'),
    );
    const sums = slotTotals(model, bodies, locations);
    expect(sums.orbital.total - withoutBelts.orbital.total).toBe(2);
    // A belt has no surface: its unknown surface count is not a "?".
    expect(sums.surface).toEqual(withoutBelts.surface);
    expect(sums.surface.unknown).toBe(0);
  });

  it('marks a total with "?" when a body with builds has no count', () => {
    // The body with three orbital builds (one demolished), its count made
    // unknown, as the slot editor's Unknown does.
    const ref = '396321843994895897';
    const known = model.slots[ref].orbital_slots!;
    const unknown = setSlotCount(model, ref, 'orbital', null);
    const sums = slotTotals(unknown, bodies, locations);
    expect(sums.orbital).toEqual({
      used: 34,
      total: 64 - known,
      free: 30 - (known - 2),
      unknown: 1,
    });
    expect(slotTotalText('orbital', sums.orbital)).toBe(
      `Orbital 34 / ${64 - known}?`,
    );
    expect(slotTotalHelp('orbital', sums.orbital)).toBe(
      `Of ${64 - known} here, ${30 - (known - 2)} are free. 1 body with builds has no orbital slot count yet, so there may be more.`,
    );
    // The surface total is untouched.
    expect(slotTotalText('surface', sums.surface)).toBe('Surface 15 / 42');
  });

  it('gives a "?" for the total, not a 0, before any orbital slot is counted', () => {
    const none = { ...model, sites: [], slots: {} };
    const sums = slotTotals(none, bodies, locations);
    expect(slotTotalText('orbital', sums.orbital)).toBe('Orbital 0 / ?');
    expect(slotTotalHelp('orbital', sums.orbital)).toBe(
      'None is counted here yet: type them in on each body.',
    );
    // Ground slots are predicted, so they have a total of their own.
    expect(slotTotalText('surface', sums.surface)).toMatch(/ \/ \d+$/u);
  });

  it('says one free slot as one', () => {
    const one = { used: 2, total: 3, free: 1, unknown: 0 };
    expect(slotTotalHelp('surface', one)).toBe('Of 3 here, 1 is free.');
  });

  it('gives no "?" for a body with no count and no builds there', () => {
    // The star has no surface count, and nothing is built on it.
    const star = bodies.system_id64;
    expect(model.slots[star].surface_slots).toBeNull();
    expect(slotTotals(model, bodies, locations).surface.unknown).toBe(0);
  });
});
