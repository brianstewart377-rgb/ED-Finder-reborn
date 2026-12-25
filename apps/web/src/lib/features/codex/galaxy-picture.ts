// The galaxy behind the regions of My codex, seen from above with the core in
// the middle and Sol below it: a glow, a bar, and stars along the arms. It is
// drawn on the spot from a few figures, so there is no picture to fetch, and it
// takes the colours of the look that is on.
//
// The arms are where the Milky Way's are (Reid and others, "Trigonometric
// Parallaxes of High Mass Star Forming Regions", 2014, table 2), as the game
// has them: each a spiral through a known place, from there inwards and out.
import regions from './galaxy-regions.json';

export const SIZE = regions.size[0];
/** Where Sagittarius A* is, in the units of the outlines (100 ly). */
const CORE = [regions.sol[0], regions.sol[1] - 259] as const;
/** One kiloparsec in them. */
const KPC = 32.6;
/** Where each is (degrees round the core from Sol, and thousands of parsecs
 * from it), how steeply it winds, how far it goes, and how bright it is. */
const ARMS = [
  { at: 27.6, out: 4.8, pitch: 17, from: -330, to: 100, light: 1 },
  { at: 25.6, out: 6.3, pitch: 9, from: -300, to: 170, light: 0.75 },
  { at: 14.2, out: 9.4, pitch: 10, from: -250, to: 250, light: 1 },
  { at: 18.6, out: 12.4, pitch: 13, from: -110, to: 330, light: 0.7 },
  { at: 8.9, out: 8, pitch: 12, from: -35, to: 45, light: 0.55 },
] as const;
const REACH = 13.9;

/** The same stars each time. */
function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

/** A place, from the core: thousands of parsecs, and radians round from Sol the
 * way the galaxy turns. */
const placed = (out: number, round: number): [number, number] => [
  CORE[0] - out * KPC * Math.sin(round),
  CORE[1] + out * KPC * Math.cos(round),
];

/** Each as "#rrggbb". */
export interface Paint {
  core: string;
  arm: string;
  star: string;
}
const HEX = '0123456789abcdef';
/** The colour, let through so much. */
function thin(colour: string, strong: number): string {
  const part = Math.round(Math.max(0, Math.min(1, strong)) * 255);
  return colour + HEX[part >> 4] + HEX[part & 15];
}

export function drawGalaxy(
  canvas: HTMLCanvasElement,
  pixels: number,
  { core, arm, star }: Paint,
): void {
  canvas.width = canvas.height = pixels;
  const pen = canvas.getContext('2d');
  if (!pen) return;
  const scale = pixels / SIZE;
  pen.scale(scale, scale);
  pen.globalCompositeOperation = 'lighter';
  const roll = dice(42);
  /** Roughly as chance spreads things round a middle. */
  const spread = () => roll() + roll() + roll() - 1.5;
  const glow = (
    x: number,
    y: number,
    wide: number,
    colour: string,
    strong: number,
  ) => {
    const light = pen.createRadialGradient(x, y, 0, x, y, wide);
    light.addColorStop(0, thin(colour, strong));
    light.addColorStop(0.45, thin(colour, strong * 0.35));
    light.addColorStop(1, thin(colour, 0));
    pen.fillStyle = light;
    pen.fillRect(x - wide, y - wide, wide * 2, wide * 2);
  };
  const dot = (
    x: number,
    y: number,
    colour: string,
    strong: number,
    wide: number,
  ) => {
    pen.fillStyle = thin(colour, strong);
    pen.fillRect(x, y, wide, wide);
  };

  glow(CORE[0], CORE[1], 460, arm, 0.3);
  glow(CORE[0], CORE[1], 210, core, 0.34);
  // The bar, its near end a little ahead of Sol.
  for (let step = -10; step <= 10; step += 1) {
    const [x, y] = placed(Math.abs(step) * 0.36, step < 0 ? 3.61 : 0.47);
    glow(x, y, 62, core, 0.15 - Math.abs(step) * 0.009);
  }
  glow(CORE[0], CORE[1], 74, core, 0.5);

  for (const { at, out, pitch, from, to, light } of ARMS) {
    const steep = Math.tan((pitch * Math.PI) / 180);
    const along = (degrees: number) =>
      out * Math.exp((-(degrees - at) * Math.PI * steep) / 180);
    for (let turn = from; turn <= to; turn += 2.5) {
      const away = along(turn);
      if (away < 2.6 || away > REACH) continue;
      const fades = Math.min(1, (REACH - away) / 4) * light;
      const [x, y] = placed(
        away + spread() * 0.35,
        ((turn + spread() * 3) * Math.PI) / 180,
      );
      glow(x, y, 22 + roll() * 26, arm, 0.16 * fades);
      for (let one = 0; one < 34; one += 1) {
        const [starX, starY] = placed(
          away + spread() * 1.05,
          ((turn + spread() * 6) * Math.PI) / 180,
        );
        const bright = roll() ** 3;
        dot(
          starX,
          starY,
          star,
          (0.12 + bright * 0.75) * fades,
          0.9 + bright * 1.5,
        );
      }
    }
  }
  // And the stars between them, thinner towards the rim.
  for (let one = 0; one < 5200; one += 1) {
    const away = -Math.log(1 - roll() * 0.985) * 3.6;
    if (away > REACH + 1.5) continue;
    const [x, y] = placed(away, roll() * 2 * Math.PI);
    dot(x, y, away < 3 ? core : star, 0.1 + roll() ** 2 * 0.4, 1 + roll());
  }
}
