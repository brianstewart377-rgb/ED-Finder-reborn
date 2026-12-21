// "Filter bodies", on a real system's bodies (plan-propose-real.json).
import { describe, expect, it } from 'vitest';
import type { PlanBodiesV1 } from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import {
  BODY_FEATURES,
  filterBodyTree,
  hasBodyFeature,
  matchesFeatures,
  NO_BODY_FILTER,
} from './body-filter';
import { buildBodyTree, flattenBodyTree } from './locations';

const tree = flattenBodyTree(buildBodyTree(real.bodies as PlanBodiesV1));
const built = new Set(real.sites.map((site) => site.body_ref));
const hasBuilds = (ref: string) => built.has(ref);
const named = (short: string) =>
  tree.find((location) => location.name === `${real.system_name} ${short}`)!;

describe('body features', () => {
  it('gives a belt none of the features, rings included', () => {
    const belts = tree.filter((location) => location.kind === 'belt');
    expect(belts).toHaveLength(2);
    for (const belt of belts)
      for (const feature of BODY_FEATURES)
        expect(hasBodyFeature(belt, feature.key)).toBe(false);
  });

  it("reads a body's own facts: none or 'No …' is not the feature", () => {
    // Planet 5: not landable, Major Rocky Magma, a Hot thick Argon-rich
    // atmosphere, not terraformable, not tidally locked.
    const five = named('5');
    expect(hasBodyFeature(five, 'volcanism')).toBe(true);
    expect(hasBodyFeature(five, 'atmosphere')).toBe(true);
    expect(hasBodyFeature(five, 'landable')).toBe(false);
    expect(hasBodyFeature(five, 'terraformable')).toBe(false);
    expect(hasBodyFeature(five, 'tidally_locked')).toBe(false);
    // Moon 12 a: landable, two geological signals, "No atmosphere".
    const moon = named('12 a');
    expect(hasBodyFeature(moon, 'landable')).toBe(true);
    expect(hasBodyFeature(moon, 'geological')).toBe(true);
    expect(hasBodyFeature(moon, 'biological')).toBe(false);
    expect(hasBodyFeature(moon, 'atmosphere')).toBe(false);
    expect(hasBodyFeature(named('12'), 'rings')).toBe(true);
  });

  it('with nothing ticked, every body matches either way', () => {
    for (const location of tree) {
      expect(matchesFeatures(location, [], 'including')).toBe(true);
      expect(matchesFeatures(location, [], 'excluding')).toBe(true);
    }
  });
});

describe('filterBodyTree', () => {
  it('keeps the whole tree, unchanged, with no filter', () => {
    expect(filterBodyTree(tree, NO_BODY_FILTER, hasBuilds)).toEqual(tree);
  });

  it('keeps an empty body that a build hangs from, in its place in the tree', () => {
    const shown = filterBodyTree(
      tree,
      { ...NO_BODY_FILTER, hideEmpty: true },
      hasBuilds,
    );
    expect(built.has(named('14').body_ref)).toBe(false);
    expect(shown).toContainEqual(named('14'));
    expect(shown).toContainEqual(named('14 b'));
    expect(shown).not.toContainEqual(named('14 a'));
    // Depths are kept: the tree keeps its shape.
    expect(shown.find((row) => row === named('14 b'))?.depth).toBe(
      named('14 b').depth,
    );
  });

  it('lists the matching bodies flat while a feature is ticked', () => {
    const shown = filterBodyTree(
      tree,
      { features: ['geological'], match: 'including', hideEmpty: false },
      hasBuilds,
    );
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((row) => row.depth === 0)).toBe(true);
    expect(shown.map((row) => row.body_ref)).toContain(named('12 a').body_ref);
    // Planet 12 has no geological signals itself: its moons still show.
    expect(shown.map((row) => row.body_ref)).not.toContain(
      named('12').body_ref,
    );
  });
});
