/**
 * The closest look that has all of some places in the picture, for a camera that is
 * turned and raised as it is, in a picture of this size.
 *
 * In the camera's own directions a place is so far to the side, so far up and so far
 * ahead. That it stands inside the right edge is one line in where the camera is and how
 * far back; the same for the other three edges. So the nearest stand that has all of them
 * inside can be worked out at once, and then the middle between the edges is taken. What is
 * near the camera takes more of the picture than what is far off: a ball round the places,
 * which knows nothing of that, leaves one half empty and cuts the other off.
 */
import { axesOf, dot, focalOf, type Point, type Screen } from './projection';

/** So many pixels stay free at each edge, for the signs and the names. */
export type Edges = Readonly<{
  top: number;
  bottom: number;
  side: number;
}>;
/** The signs stand over their places, so there is more at the top. On a phone the page's
 * keys lie over the map's head and foot. */
const WIDE: Edges = { top: 56, bottom: 48, side: 110 };
const NARROW: Edges = { top: 116, bottom: 96, side: 36 };
const NARROW_PX = 600;
/** The edges never take more of the picture than this, each. */
const MOST = 0.25;
/** Nothing is nearer to the camera than this. */
const NEAREST_LY = 5;

export function fitted(
  places: readonly Point[],
  view: Readonly<{ yaw: number; pitch: number }>,
  screen: Screen,
  /** It looks from no nearer than this. */
  nearest: number,
): { cursor: Point; distance: number } | null {
  const { width, height } = screen;
  if (!places.length || !(width > 0 && height > 0)) return null;
  const edges = width < NARROW_PX ? NARROW : WIDE;
  const side = Math.min(edges.side, width * MOST);
  const top = Math.min(edges.top, height * MOST);
  const bottom = Math.min(edges.bottom, height * MOST);
  const { ahead, right, up } = axesOf(view);
  const focal = focalOf(screen);
  const all = places.map((one) => ({
    right: dot(one, right),
    up: dot(one, up),
    ahead: dot(one, ahead),
  }));
  const far = all.map((one) => one.ahead);
  const middle = (Math.min(...far) + Math.max(...far)) / 2;

  /** One way across the picture: `low` and `high` are how far its edges are from the
   * middle, for each light year ahead. */
  const across = (way: 'right' | 'up', low: number, high: number) => {
    /** Between which two the camera can stand for all of them to be inside, from so far
     * ahead, with the edges so much further in. */
    const between = (stand: number, inward: number) =>
      [
        Math.max(
          ...all.map((one) => one[way] - (high - inward) * (one.ahead - stand)),
        ),
        Math.min(
          ...all.map((one) => one[way] + (low - inward) * (one.ahead - stand)),
        ),
      ] as const;
    const [least, most] = between(0, 0);
    return {
      /** The camera can stand no further ahead than this. */
      ahead: (most - least) / (low + high),
      /** As much is free then on the one side as on the other: the edges are moved in
       * until they touch on both. */
      at: (stand: number): number => {
        let [no, yes] = [(low + high) / 2, 0];
        for (let n = 0; n < 40; n += 1) {
          const half = (no + yes) / 2;
          const [from, to] = between(stand, half);
          if (from <= to) yes = half;
          else no = half;
        }
        const [from, to] = between(stand, yes);
        return (from + to) / 2;
      },
    };
  };
  const level = across(
    'right',
    (width / 2 - side) / focal,
    (width / 2 - side) / focal,
  );
  const upright = across(
    'up',
    (height / 2 - bottom) / focal,
    (height / 2 - top) / focal,
  );
  const stand = Math.min(
    level.ahead,
    upright.ahead,
    middle - nearest,
    Math.min(...far) - NEAREST_LY,
  );
  const [r, u] = [level.at(stand), upright.at(stand)];
  return {
    cursor: [0, 1, 2].map(
      (axis) => right[axis] * r + up[axis] * u + ahead[axis] * middle,
    ) as unknown as Point,
    distance: middle - stand,
  };
}
