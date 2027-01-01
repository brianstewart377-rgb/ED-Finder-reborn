// The two looks, held to what the site needs of them: the same names in both,
// and words that can be read on whatever they stand on. The figures are worked
// out from app.css itself, so a changed colour is measured, not trusted.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseCss, type AST } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
const sheet = parseCss(source);

function declared(selector: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const rule of sheet.children) {
    if (rule.type !== 'Rule') continue;
    if (source.slice(rule.prelude.start, rule.prelude.end).trim() !== selector)
      continue;
    for (const part of rule.block.children as AST.CSS.Declaration[])
      if (part.type === 'Declaration' && part.property.startsWith('--'))
        found.set(part.property, part.value);
  }
  return found;
}
const steel = declared(':root');
const hud = declared(":root[data-look='hud']");
const looks = {
  steel,
  hud: new Map([...steel, ...hud]),
};
type Look = keyof typeof looks;

function value(look: Look, name: string): string {
  const raw = looks[look].get(name);
  if (raw === undefined) throw new Error(`No token ${name}`);
  return raw.replace(/var\((--[\w-]+)\)/gu, (_, other: string) =>
    value(look, other),
  );
}

type Colour = [red: number, green: number, blue: number, alpha: number];
/** The brushed-metal picture is white, up to about this strong. */
const GRAIN = 'rgba(255,255,255,0.12)';

function colours(text: string): Colour[] {
  const found = text.match(/#[\da-f]{6}\b|rgba?\([^)]*\)|\btransparent\b/giu);
  return (found ?? []).map((one) => {
    if (one === 'transparent') return [0, 0, 0, 0];
    if (one.startsWith('#'))
      return [
        ...[1, 3, 5].map((at) => parseInt(one.slice(at, at + 2), 16)),
        1,
      ] as Colour;
    const [r, g, b, a = 1] = one.match(/[\d.]+/gu)!.map(Number);
    return [r, g, b, a];
  });
}
/** The layers of a background, the lowest first. */
function layers(face: string): string[] {
  const found: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at <= face.length; at += 1) {
    if (face[at] === '(') depth += 1;
    if (face[at] === ')') depth -= 1;
    if (at === face.length || (face[at] === ',' && depth === 0)) {
      found.push(face.slice(from, at).trim());
      from = at + 1;
    }
  }
  return found.reverse();
}
/**
 * Every colour that a background can come to anywhere on it: each stop of each
 * layer over each colour below it. More than it really shows, never less. Two
 * lights in opposite corners never lie over each other, so each is laid over
 * what is below them both. Hard
 * edges (a key's one-pixel light and shade) have no words on them and are left
 * out: layers that name a length of a pixel or two.
 */
function every(face: string): Colour[] {
  let under: Colour[] = [];
  let unlit: Colour[] | null = null;
  for (const layer of layers(face)) {
    if (/\b[12](?:\.5)?px\b/u.test(layer) && !layer.startsWith('radial'))
      continue;
    if (/\bborder-box\b/u.test(layer) && /\bpadding-box\b/u.test(face))
      continue;
    const stops = colours(layer.startsWith('url(') ? GRAIN : layer);
    if (stops.length === 0) continue;
    if (under.length === 0) {
      under = stops;
      continue;
    }
    const strongest = stops.reduce((a, b) => (b[3] > a[3] ? b : a));
    const light = layer.startsWith('radial');
    if (light) unlit ??= under;
    under = [
      ...under,
      ...(light ? unlit! : under).map(
        (below) =>
          [0, 1, 2]
            .map(
              (at) =>
                strongest[at] * strongest[3] + below[at] * (1 - strongest[3]),
            )
            .concat(1) as Colour,
      ),
    ];
  }
  return under;
}
function luminance([r, g, b]: Colour): number {
  const [x, y, z] = [r, g, b].map((part) => {
    const share = part / 255;
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * x + 0.7152 * y + 0.0722 * z;
}
function contrast(a: Colour, b: Colour): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
/** The least contrast a colour has with a background, anywhere on it. */
function least(look: Look, text: string, behind: string): number {
  const [ink] = colours(value(look, text));
  const faces = every(value(look, behind));
  if (faces.length === 0) throw new Error(`${behind} paints nothing`);
  return Math.min(...faces.map((face) => contrast(ink, face)));
}

const SCREENS = [
  '--bg-void',
  '--bg-deep',
  '--panel',
  '--panel-raised',
  '--panel-sunken',
  '--well-face',
  '--frame-face',
  '--float-face',
  '--row-face',
];
/** What is written on what: small text, so 4.5 to 1 (WCAG AA). */
const SMALL: Array<[text: string, behind: string]> = [
  ...SCREENS.flatMap((behind) =>
    [
      '--text',
      '--text-muted',
      '--text-dim',
      '--name',
      '--heading',
      '--neon-hi',
      '--ok',
      '--warn',
      '--danger',
    ].map((text): [string, string] => [text, behind]),
  ),
  ['--text-on-plate', '--plate-face'],
  ['--heading-on-plate', '--plate-face'],
  ['--text-on-plate', '--tile-face'],
  ['--name', '--tile-face'],
  ['--text-on-plate', '--side-face'],
  ['--key-text', '--key-face'],
  ['--key-text', '--key-face-lit'],
  ['--key-text-down', '--key-face-down'],
  ['--accent-text', '--main-face'],
  ['--accent-text', '--main-face-lit'],
  ['--danger-text', '--danger-face'],
  ['--danger-text', '--danger-face-lit'],
  ['--danger-text', '--key-face'],
  ['--pick-text', '--well-face'],
  ['--pick-on-text', '--pick-on-face'],
  ['--menu-text', '--well-face'],
  ['--text', '--menu-lit-face'],
  ['--menu-on-text', '--menu-on-face'],
  ['--badge-text', '--badge-face'],
  ['--badge-good-text', '--badge-good-face'],
  ['--badge-quiet-text', '--badge-quiet-face'],
  ['--badge-bad-text', '--badge-bad-face'],
  ['--text', '--hazard'],
  ['--text-muted', '--number-face'],
  // On the map: names and figures on their dark edge, and a target's number.
  ['--name', '--mark-halo'],
  ['--text-muted', '--mark-halo'],
  ['--mark-ring', '--mark-halo'],
  ['--mark-life', '--mark-halo'],
  ['--mark-sample', '--mark-halo'],
  ['--mark-lost', '--mark-halo'],
  ['--mark-done', '--mark-halo'],
  ['--mark-first', '--mark-halo'],
  ['--mark-map', '--mark-halo'],
  ['--mark-left', '--mark-halo'],
  ['--mark-rare', '--mark-halo'],
  ['--mark-earth', '--mark-halo'],
  ['--mark-nebula', '--mark-halo'],
  ['--mark-halo', '--mark-life'],
];
/** Large numerals, and marks that mean something: 3 to 1. */
const LARGE: Array<[text: string, behind: string]> = [
  ['--number', '--number-face'],
  ['--gauge-number', '--panel'],
  ['--gauge-number-good', '--panel'],
  ['--gauge-number-good', '--tile-face'],
  ['--heading-on-plate', '--tile-face'],
  ['--title', '--panel'],
  ['--gauge-low', '--panel'],
  ['--gauge-high', '--panel'],
  ['--accent', '--bar-rest'],
  ['--focus', '--panel'],
  ['--focus', '--key-face'],
  ['--focus', '--plate-face'],
  ['--focus', '--bg-void'],
  // The signs in the key beside the map.
  ['--mark-life', '--row-face'],
  ['--mark-sample', '--row-face'],
  ['--mark-lost', '--row-face'],
  ['--mark-done', '--row-face'],
  ['--mark-first', '--well-face'],
  ['--mark-map', '--well-face'],
  ['--mark-map', '--row-face'],
  ['--mark-first', '--row-face'],
  ['--mark-left', '--row-face'],
  ['--mark-rare', '--row-face'],
  ['--mark-rare', '--well-face'],
  ['--mark-earth', '--row-face'],
  ['--mark-earth', '--well-face'],
  ['--mark-nebula', '--row-face'],
  ['--mark-left', '--well-face'],
  ['--mark-path', '--row-face'],
  ['--mark-life', '--well-face'],
  ['--mark-sample', '--well-face'],
  ['--mark-lost', '--well-face'],
  ['--mark-ring', '--row-face'],
  ['--mark-me', '--well-face'],
  ['--mark-stop', '--mark-halo'],
  ['--mark-carrier', '--mark-halo'],
  ['--mark-stop', '--row-face'],
  ['--mark-carrier', '--row-face'],
  ['--mark-stop', '--well-face'],
  ['--mark-carrier', '--well-face'],
  ['--mark-home', '--mark-halo'],
  ['--mark-claim', '--mark-halo'],
  ['--mark-result', '--mark-halo'],
  ['--mark-home', '--row-face'],
  ['--mark-claim', '--row-face'],
  ['--mark-result', '--row-face'],
  ['--mark-home', '--well-face'],
  ['--mark-claim', '--well-face'],
  ['--mark-result', '--well-face'],
];

describe.each(['steel', 'hud'] as const)('the %s look', (look) => {
  it.each(SMALL)('keeps %s readable on %s', (text, behind) => {
    expect(least(look, text, behind)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(LARGE)('keeps %s plain to see on %s', (text, behind) => {
    expect(least(look, text, behind)).toBeGreaterThanOrEqual(3);
  });
});

describe('the two looks', () => {
  it('give the same names different values: HUD adds no name of its own', () => {
    expect([...hud.keys()].filter((name) => !steel.has(name))).toEqual([]);
    expect(hud.size).toBeGreaterThan(120);
  });

  it('share only what is not a matter of looks', () => {
    const shared = [...steel.keys()].filter((name) => !hud.has(name));
    expect(shared.sort()).toMatchInlineSnapshot(`
      [
        "--bezel",
        "--color-cyan",
        "--color-panel",
        "--ease",
        "--font-sans",
        "--grain",
        "--life-amethyst",
        "--life-aquamarine",
        "--life-blue",
        "--life-brown",
        "--life-cobalt",
        "--life-cyan",
        "--life-emerald",
        "--life-gold",
        "--life-green",
        "--life-grey",
        "--life-indigo",
        "--life-lime",
        "--life-magenta",
        "--life-maroon",
        "--life-mauve",
        "--life-mulberry",
        "--life-ocher",
        "--life-orange",
        "--life-peach",
        "--life-red",
        "--life-rose",
        "--life-sage",
        "--life-teal",
        "--life-turquoise",
        "--life-white",
        "--life-yellow",
        "--logo-steel-1",
        "--logo-steel-2",
        "--logo-steel-3",
        "--logo-steel-4",
        "--map-calm",
        "--mark-carrier",
        "--mark-claim",
        "--mark-done",
        "--mark-earth",
        "--mark-first",
        "--mark-halo",
        "--mark-home",
        "--mark-left",
        "--mark-life",
        "--mark-lost",
        "--mark-map",
        "--mark-me",
        "--mark-nebula",
        "--mark-path",
        "--mark-path-old",
        "--mark-rare",
        "--mark-result",
        "--mark-ring",
        "--mark-sample",
        "--mark-stop",
        "--muted",
        "--phone-foot",
        "--pick-line",
        "--pick-off",
      ]
    `);
  });

  it('take no more room in one look than in the other', () => {
    // A frame's metal is its border: as wide in both, so nothing moves.
    expect(hud.has('--bezel')).toBe(false);
    // The one height that differs is the lit line at the header's foot, which
    // lies over the edge and pushes nothing.
    for (const name of hud
      .keys()
      .filter((one) => !one.startsWith('--header-foot')))
      expect(name).not.toMatch(/(?:width|height|gap|padding|margin|size)$/u);
  });

  // Firefox drops a sum without a unit where an SVG property takes a length:
  // every gauge in Steel and HUD was drawn full there, whatever it said.
  it('give a drawing’s worked-out lengths a unit', () => {
    const files = import.meta.glob<string>('/src/**/*.{svelte,css}', {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    const sums = Object.entries(files).flatMap(([file, text]) =>
      [...text.matchAll(/stroke-(?:dash\w+|width):[^;]*calc\([^;]*;/gu)].map(
        ([rule]) => ({ file, rule }),
      ),
    );
    expect(sums.length).toBeGreaterThan(0);
    for (const { file, rule } of sums)
      expect(rule, file).toMatch(/calc\([^;]*\d(?:px|em|rem|%)[^;]*\)/u);
  });

  it('have their widths in rem, so that a page goes along with larger letters', () => {
    const files = import.meta.glob<string>(
      ['/src/**/*.{svelte,css,ts}', '!/src/**/*.test.ts'],
      { query: '?raw', import: 'default', eager: true },
    );
    const inPixels = Object.entries(files).flatMap(([file, text]) =>
      text
        .split('\n')
        // Which picture to fetch goes by the pixels it is shown on.
        .filter((line) => !line.trim().startsWith('media='))
        .filter((line) =>
          /\(\s*(min-|max-)?width\s*[:<>=]+\s*[\d.]+px/u.test(line),
        )
        .map((line) => `${file}: ${line.trim()}`),
    );
    expect(inPixels).toEqual([]);
  });

  it('use a colour in one place only: no name but a token is written in a rule', () => {
    for (const map of [steel, hud])
      for (const [, raw] of map)
        for (const [, name] of raw.matchAll(/var\((--[\w-]+)\)/gu))
          expect(steel.has(name), name).toBe(true);
  });
});
