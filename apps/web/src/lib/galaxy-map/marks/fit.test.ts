// The closest look that has all of some places in the picture.
import { describe, expect, it } from 'vitest';
import { fitted } from './fit';
import { projector, type Point, type Screen } from './projection';

const WIDE: Screen = { width: 1136, height: 740 };
const PHONE: Screen = { width: 346, height: 506 };
/** A long way from near the eye to far off, and a little up and down: a year of flying. */
const WAY: Point[] = [...Array(60).keys()].map((n) => [
  n * 400,
  Math.sin(n) * 300,
  n * 900 - 3_000,
]);
const LOOKS = [
  { yaw: 0, pitch: 62 },
  { yaw: 0, pitch: 35 },
  { yaw: 140, pitch: 50 },
];

/** Where the outermost of them are in the picture it gives. */
function edges(
  places: readonly Point[],
  view: (typeof LOOKS)[number],
  screen: Screen,
) {
  const fit = fitted(places, view, screen, 70)!;
  const put = projector({ ...view, ...fit } as never, screen);
  const at = places.map(put);
  return {
    left: Math.min(...at.map(({ x }) => x)),
    right: screen.width - Math.max(...at.map(({ x }) => x)),
    top: Math.min(...at.map(({ y }) => y)),
    bottom: screen.height - Math.max(...at.map(({ y }) => y)),
    nearest: Math.min(...at.map(({ depth }) => depth)),
  };
}

describe('fitting places to the picture', () => {
  it.each(LOOKS)(
    'has all of a long way inside, on a screen and on a phone, seen %o',
    (view) => {
      for (const [screen, room] of [
        [WIDE, { top: 56, bottom: 48, side: 110 }],
        [PHONE, { top: 116, bottom: 96, side: 36 }],
      ] as const) {
        const free = edges(WAY, view, screen);
        expect(free.nearest).toBeGreaterThan(0);
        expect(free.top).toBeGreaterThan(room.top - 1);
        expect(free.bottom).toBeGreaterThan(room.bottom - 1);
        expect(free.left).toBeGreaterThan(room.side - 1);
        expect(free.right).toBeGreaterThan(room.side - 1);
        // No further off than it has to be: it goes from edge to edge one way.
        const [over, beside] = [
          free.top + free.bottom - room.top - room.bottom,
          free.left + free.right - 2 * room.side,
        ];
        expect(Math.min(over, beside)).toBeLessThan(1);
      }
    },
  );

  it('has as much free on the one side as on the other', () => {
    for (const view of LOOKS) {
      const free = edges(WAY, view, WIDE);
      expect(free.left).toBeCloseTo(free.right, 0);
      expect(free.top - 56).toBeCloseTo(free.bottom - 48, 0);
    }
  });

  it('comes no nearer than it is told, with one place in the middle', () => {
    const fit = fitted([[10, 20, 30]], LOOKS[1], WIDE, 70)!;
    expect(fit.distance).toBeCloseTo(70);
    const free = edges([[10, 20, 30]], LOOKS[1], WIDE);
    expect(free.left).toBeCloseTo(free.right);
  });

  it('gives nothing for nothing, and for a picture that has no size yet', () => {
    expect(fitted([], LOOKS[0], WIDE, 70)).toBeNull();
    expect(fitted(WAY, LOOKS[0], { width: 0, height: 0 }, 70)).toBeNull();
  });
});
