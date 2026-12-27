// Where they went, seen from above: the galaxy of My codex behind it
// ($lib/features/codex/galaxy-picture.ts), as near as the way they flew needs. One
// drawing for the page and for the picture to keep.
import { drawGalaxy, SIZE } from '$lib/features/codex/galaxy-picture';
import drawn from '$lib/features/codex/galaxy-regions.json';
import { figure } from '$lib/words/figures';

/** Where Sol is on the picture, whose units are 100 ly. */
const [SOL_X, SOL_Y] = drawn.sol;
const UNIT_LY = 100;
/** Never nearer than this: a few jumps would fill it. */
const NARROWEST_LY = 3_000;
const ROOM = 1.16;

type Line = readonly (readonly [number, number])[];

/** What is in view: the middle, and how wide it is, in light years from Sol. */
export type View = Readonly<{
  x: number;
  z: number;
  width: number;
  height: number;
}>;

/** All of the lines, in a picture so many times as wide as it is high. */
export function viewOf(lines: readonly Line[], shape: number): View {
  const points = lines.flat();
  const along = (axis: 0 | 1): [number, number] => {
    let [least, most] = [Infinity, -Infinity];
    for (const point of points) {
      least = Math.min(least, point[axis]);
      most = Math.max(most, point[axis]);
    }
    return points.length ? [least, most] : [0, 0];
  };
  const [west, east] = along(0);
  const [south, north] = along(1);
  const height = Math.max(
    ((east - west) / shape) * ROOM,
    (north - south) * ROOM,
    NARROWEST_LY,
  );
  return {
    x: (west + east) / 2,
    z: (south + north) / 2,
    width: height * shape,
    height,
  };
}

/** A round length for the scale, at most a quarter of the width. */
export function scaleOf(view: View): number {
  const most = view.width / 4;
  const step = 10 ** Math.floor(Math.log10(most));
  return ([5, 2, 1].find((one) => one * step <= most) ?? 1) * step;
}

export type Colours = Readonly<{
  core: string;
  arm: string;
  star: string;
  ground: string;
  line: string;
  text: string;
  quiet: string;
  /** One for each commander. */
  ways: readonly string[];
  font: string;
}>;

/** The colours of the look that is on. */
export function coloursNow(): Colours {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(`--${name}`).trim();
  return {
    core: token('galaxy-core'),
    arm: token('galaxy-arm'),
    star: token('galaxy-star'),
    ground: token('bg-void'),
    line: token('line-strong'),
    text: token('text'),
    quiet: token('text-muted'),
    ways: [token('neon-hi'), token('ok')],
    font: token('font-hud') || 'sans-serif',
  };
}

export interface Mark {
  x: number;
  z: number;
  text: string;
}

const SOL: Mark = { x: 0, z: 0, text: 'Sol' };
/** How fine the galaxy itself is drawn. */
const GALAXY_PIXELS = 1_600;

/** Draws the view into a box of the picture. */
export function drawWay(
  pen: CanvasRenderingContext2D,
  box: Readonly<{ x: number; y: number; width: number; height: number }>,
  view: View,
  ways: readonly (readonly Line[])[],
  colours: Colours,
  marks: readonly Mark[] = [],
): void {
  const perLy = box.width / view.width;
  const across = (x: number) => box.x + box.width / 2 + (x - view.x) * perLy;
  const down = (z: number) => box.y + box.height / 2 - (z - view.z) * perLy;
  /** So that a line is as thick on a small screen as on a large one. */
  const thick = Math.max(0.8, box.width / 1_000);

  pen.save();
  pen.beginPath();
  pen.rect(box.x, box.y, box.width, box.height);
  pen.clip();
  pen.fillStyle = colours.ground;
  pen.fillRect(box.x, box.y, box.width, box.height);

  const galaxy = document.createElement('canvas');
  drawGalaxy(galaxy, GALAXY_PIXELS, colours);
  const unit = perLy * UNIT_LY;
  const [left, top] = [across(-SOL_X * UNIT_LY), down(SOL_Y * UNIT_LY)];
  // Near by, its stars are large and dull: then sharp ones do more of it.
  const near = SIZE * unit > GALAXY_PIXELS * 1.5;
  pen.globalAlpha = near ? 0.6 : 1;
  pen.drawImage(galaxy, left, top, SIZE * unit, SIZE * unit);
  pen.globalAlpha = 1;
  sprinkle(pen, box, colours.star, thick, near ? 1_600 : 420);

  // The borders of the galaxy's regions.
  pen.save();
  pen.translate(left, top);
  pen.scale(unit, unit);
  pen.strokeStyle = colours.line;
  pen.globalAlpha = 0.32;
  pen.lineWidth = thick / unit;
  for (const { path } of drawn.regions) pen.stroke(new Path2D(path));
  pen.restore();

  // A little darker, so that the way they flew is the brightest thing on it.
  pen.globalAlpha = 0.15;
  pen.fillStyle = colours.ground;
  pen.fillRect(box.x, box.y, box.width, box.height);

  pen.lineCap = pen.lineJoin = 'round';
  ways.forEach((lines, whose) => {
    const way = new Path2D();
    for (const [start, ...rest] of lines) {
      way.moveTo(across(start[0]), down(start[1]));
      // A place they were at with no way there: a dot.
      if (!rest.length) way.lineTo(across(start[0]) + 0.01, down(start[1]));
      for (const [x, z] of rest) way.lineTo(across(x), down(z));
    }
    const colour = colours.ways[whose % colours.ways.length];
    // A glow, a dark edge that parts it from any stars, and the line.
    for (const [paint, wide, strong] of [
      [colour, 14, 0.12],
      [colours.ground, 6.5, 0.85],
      [colour, 2.6, 1],
    ] as const) {
      pen.strokeStyle = paint;
      pen.lineWidth = wide * thick;
      pen.globalAlpha = strong;
      pen.stroke(way);
    }
  });
  pen.globalAlpha = 1;

  const size = Math.max(12, 17 * thick);
  pen.font = `600 ${size}px ${colours.font}`;
  pen.textBaseline = 'middle';
  for (const mark of [SOL, ...marks]) {
    const [x, y] = [across(mark.x), down(mark.z)];
    if (
      x < box.x ||
      y < box.y ||
      x > box.x + box.width ||
      y > box.y + box.height
    )
      continue;
    pen.fillStyle = colours.text;
    pen.beginPath();
    pen.arc(x, y, size / 4, 0, 2 * Math.PI);
    pen.fill();
    const wide = pen.measureText(mark.text).width;
    const right = x + size * 0.6 + wide < box.x + box.width - size;
    words(
      pen,
      mark.text,
      right ? x + size * 0.6 : x - size * 0.6 - wide,
      y,
      colours.ground,
    );
  }

  // How long a light year is here.
  const scale = scaleOf(view);
  const from = box.x + box.width - size - scale * perLy;
  const low = box.y + box.height - size * 1.1;
  pen.strokeStyle = pen.fillStyle = colours.quiet;
  pen.lineWidth = 2 * thick;
  pen.beginPath();
  pen.moveTo(from, low - size * 0.3);
  pen.lineTo(from, low);
  pen.lineTo(from + scale * perLy, low);
  pen.lineTo(from + scale * perLy, low - size * 0.3);
  pen.stroke();
  words(
    pen,
    `${figure(scale)} ly`,
    from + size * 0.4,
    low - size * 0.75,
    colours.ground,
  );
  pen.restore();
}

/** Words with the ground round them, to be read over anything. */
function words(
  pen: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  ground: string,
): void {
  pen.save();
  pen.strokeStyle = ground;
  pen.lineWidth = 5;
  pen.lineJoin = 'round';
  pen.strokeText(text, x, y);
  pen.restore();
  pen.fillText(text, x, y);
}

/** Stars that stay sharp however near the view is; the same ones each time. */
function sprinkle(
  pen: CanvasRenderingContext2D,
  box: Readonly<{ x: number; y: number; width: number; height: number }>,
  colour: string,
  thick: number,
  many: number,
): void {
  let state = 7;
  const roll = () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
  pen.fillStyle = colour;
  for (let one = 0; one < many; one += 1) {
    const [x, y, bright] = [roll(), roll(), roll() ** 3];
    pen.globalAlpha = 0.12 + bright * 0.6;
    const wide = (0.8 + bright * 1.4) * thick;
    pen.fillRect(box.x + x * box.width, box.y + y * box.height, wide, wide);
  }
  pen.globalAlpha = 1;
}
