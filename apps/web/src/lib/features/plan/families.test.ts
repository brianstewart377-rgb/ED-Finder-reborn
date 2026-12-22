// The families of real systems: a plan's own (one star, planets, moons and a
// moon of a moon), and one with a second star that has planets.
import { describe, expect, it } from 'vitest';
import type { PlanBodiesV1 } from '$lib/api';
import { planOf } from '$lib/system-map/recorded-systems';
import real from './__fixtures__/plan-propose-real.json';
import { drawnSize, families } from './families';
import { buildBodyTree, flattenBodyTree, shortBodyName } from './locations';

const rowsOf = (bodies: PlanBodiesV1) => flattenBodyTree(buildBodyTree(bodies));

describe('families', () => {
  const rows = rowsOf(real.bodies as unknown as PlanBodiesV1);
  const found = families(rows);
  const name = (row: { name: string }) =>
    shortBodyName(row.name, real.system_name);

  it('puts each moon under its planet, a moon of a moon a step further in, and every body once', () => {
    expect(
      found.flatMap(({ head, moons }) => [head, ...moons]).map(name),
    ).toEqual(rows.map(name));
    const fourteen = found.find(({ head }) => name(head) === '14')!;
    expect(fourteen.moons.map((moon) => [name(moon), moon.under])).toEqual([
      ['14 a', 1],
      ['14 b', 1],
      ['14 c', 1],
      ['14 c a', 2],
      ['14 d', 1],
      ['14 e', 1],
    ]);
    // The star is a family of its own: its planets do not hang from it.
    expect(name(found[0].head)).toBe(real.system_name);
    expect(found[0].moons).toEqual([]);
  });

  it('starts a family for a second star, and for each of its planets', () => {
    const maia = rowsOf(planOf('maia')!);
    const isStar = (row: (typeof maia)[number]) =>
      row.body?.body_type?.toLowerCase() === 'star';
    const heads = new Set(families(maia).map(({ head }) => head.body_ref));
    const stars = maia.filter(isStar);
    expect(stars.length).toBeGreaterThan(1);
    const byRef = new Map(maia.map((row) => [row.body_ref, row]));
    for (const row of maia) {
      const parent = byRef.get(row.parent_ref ?? '');
      expect(heads.has(row.body_ref), row.name).toBe(
        isStar(row) || !parent || isStar(parent),
      );
    }
  });

  it('takes a list a filter has made flat as heads only', () => {
    const flat = rows.slice(5, 30).map((row) => ({ ...row, depth: 0 }));
    expect(families(flat).map(({ head }) => head.body_ref)).toEqual(
      flat.map((row) => row.body_ref),
    );
  });
});

describe('drawnSize', () => {
  it('grows with the radius, between the two sizes it is given', () => {
    // 14 c a, the smallest body here, is under 600 km: still a whole size.
    const sizes = [525.6, 600, 2_000, 6_371, 25_000, 71_535, 900_000].map(
      (radius) => drawnSize(radius, 14, 50),
    );
    expect(sizes[0]).toBe(14);
    expect(sizes.at(-1)).toBe(50);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(drawnSize(null, 14, 50)).toBeGreaterThan(14);
  });
});
