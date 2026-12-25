// Where the words stand on the picture of the galaxy, so that none lies on
// another: the figures of the regions, "Sol", and "You" with its mark. In the
// units of the outlines; `rem` is how many of them one line of text takes, which
// is more on a small picture and with larger text.
type Point = readonly [x: number, y: number];
type Box = readonly [left: number, top: number, right: number, bottom: number];
const SIDES = ['right', 'above', 'left', 'below'] as const;
export type Side = (typeof SIDES)[number];

const meet = (one: Box, other: Box): boolean =>
  one[0] < other[2] &&
  other[0] < one[2] &&
  one[1] < other[3] &&
  other[1] < one[3];
const round = ([x, y]: Point, wide: number, high = wide): Box => [
  x - wide,
  y - high,
  x + wide,
  y + high,
];
/** A word beside its mark: `from` the middle of the mark, and so wide. */
function beside(
  [x, y]: Point,
  side: Side,
  from: number,
  wide: number,
  high: number,
): Box {
  if (side === 'right') return [x + from, y - high, x + from + wide, y + high];
  if (side === 'left') return [x - from - wide, y - high, x - from, y + high];
  const middle = side === 'above' ? y - from - high : y + from + high;
  return [x - wide / 2, middle - high, x + wide / 2, middle + high];
}

export interface Places {
  /** Where each region's figure stands. One that no place is free for is left
   * out: its region is tinted all the same, and says it when it is pressed. */
  figures: ReadonlyMap<number, Point>;
  /** On which side of their marks the words stand. */
  sol: Side;
  you: Side;
}

export function placed(
  regions: readonly { id: number; spots: Point[]; letters: number }[],
  sol: Point,
  you: Point | null,
  rem: number,
): Places {
  let best: (Places & { met: number }) | null = null;
  for (const solSide of SIDES)
    for (const youSide of you ? SIDES : SIDES.slice(0, 1)) {
      const words = [
        beside(sol, solSide, rem * 0.4, rem * 1.4, rem * 0.5),
        ...(you
          ? [beside(you, youSide, rem * 0.75, rem * 1.6, rem * 0.5)]
          : []),
      ];
      const marks = [
        round(sol, rem * 0.25),
        ...(you ? [round(you, rem * 0.6)] : []),
      ];
      const taken = [...marks, ...words];
      // Each word against what is not its own.
      let met =
        100 *
        taken.filter((one, at) =>
          taken.some((other, against) => against > at && meet(one, other)),
        ).length;
      const figures = new Map<number, Point>();
      for (const { id, spots, letters } of regions) {
        const box = (spot: Point) =>
          round(spot, rem * (0.12 + letters * 0.3), rem * 0.5);
        const free = spots.find((spot) =>
          taken.every((other) => !meet(box(spot), other)),
        );
        if (free) {
          figures.set(id, free);
          taken.push(box(free));
        } else met += 1;
      }
      if (!best || met < best.met)
        best = { figures, sol: solSide, you: youSide, met };
      if (best.met === 0) return best;
    }
  return best!;
}
