export type Place = Readonly<{ x: number; y: number; z: number }>;

/** How far two places in the galaxy are from one another, in light years. */
export const apart = (one: Place, other: Place): number =>
  Math.hypot(one.x - other.x, one.y - other.y, one.z - other.z);
