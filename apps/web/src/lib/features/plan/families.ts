import type { PlannerLocation } from './locations';

export type BodyRow = PlannerLocation & { depth: number };

/** A star, planet or belt with everything that goes round it, moons of moons
 * too, in the system's own order: one card in Bodies, one place on the Line. */
export interface Family {
  head: BodyRow;
  /** Each one's own depth under the head, from 1. */
  moons: (BodyRow & { under: number })[];
}

function isStar(row: BodyRow | undefined): boolean {
  return row?.body?.body_type?.trim().toLowerCase() === 'star';
}

/**
 * The rows of the body tree, gathered under the bodies that go round a star.
 * A second star that goes round the first starts a family of its own, and so
 * does each of its planets: it is not a "moon" with the planets hung on it.
 * A list that a filter has made flat is all heads.
 */
export function families(rows: readonly BodyRow[]): Family[] {
  const found: Family[] = [];
  const byRef = new Map(rows.map((row) => [row.body_ref, row]));
  for (const row of rows) {
    const last = found.at(-1);
    if (
      row.depth === 0 ||
      !last ||
      row.depth <= last.head.depth ||
      isStar(row) ||
      isStar(byRef.get(row.parent_ref ?? ''))
    ) {
      found.push({ head: row, moons: [] });
    } else last.moons.push({ ...row, under: row.depth - last.head.depth });
  }
  return found;
}

/** How wide a body is drawn, in pixels: by its radius, on a scale that lets
 * no gas giant hide a moon. Only a hint of its real size. */
export function drawnSize(
  radius: number | null,
  small: number,
  large: number,
): number {
  if (radius === null) return Math.round(small * 1.2);
  // From 600 km, a small moon, to 72,000 km, about Jupiter.
  const share = Math.log10(Math.max(600, radius) / 600) / Math.log10(120);
  return Math.round(small + (large - small) * Math.min(1, share) ** 1.25);
}
