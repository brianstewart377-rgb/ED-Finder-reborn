/**
 * Where a point of the galaxy is on the screen, by the map library's own public
 * view (`getView()`): the camera stands `distance` from the cursor, turned by
 * `yaw` and raised by `pitch`, with an upright field of view of 60 degrees.
 * Worked out here because the library gives no public way to ask for it.
 */
import type { MapView } from '@elite-dangerous-almanac/galaxy-map';

export type Point = readonly [number, number, number];
export type Screen = Readonly<{ width: number; height: number }>;
/** `depth`: light years in front of the camera; below 0 it is behind it. */
export type OnScreen = Readonly<{ x: number; y: number; depth: number }>;

const RAD = Math.PI / 180;
const dot = (one: Point, other: Point) =>
  one[0] * other[0] + one[1] * other[1] + one[2] * other[2];

export function projector(
  view: MapView,
  { width, height }: Screen,
): (point: Point) => OnScreen {
  const yaw = view.yaw * RAD;
  const pitch = view.pitch * RAD;
  const [sy, cy, sp, cp] = [
    Math.sin(yaw),
    Math.cos(yaw),
    Math.sin(pitch),
    Math.cos(pitch),
  ];
  const ahead: Point = [sy * cp, -sp, cy * cp];
  const right: Point = [cy, 0, -sy];
  const up: Point = [sy * sp, cp, cy * sp];
  const camera = view.cursor.map(
    (at, axis) => at - ahead[axis] * view.distance,
  ) as unknown as Point;
  const focal = height / 2 / Math.tan(30 * RAD);
  return (point) => {
    const from: Point = [
      point[0] - camera[0],
      point[1] - camera[1],
      point[2] - camera[2],
    ];
    const depth = dot(from, ahead);
    const scale = focal / Math.max(Math.abs(depth), 1e-6);
    const way = depth < 0 ? -1 : 1;
    return {
      x: width / 2 + way * dot(from, right) * scale,
      y: height / 2 - way * dot(from, up) * scale,
      depth,
    };
  };
}
