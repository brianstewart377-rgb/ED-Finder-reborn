// What the drawing over the map means: which signs there are, where, and which names.
// A canvas that only writes down what it is told stands in for the real one.
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import type { MapView } from '@elite-dangerous-almanac/galaxy-map';
import { drawMarks, placeSigns, type Box, type Mark, type Marks } from './draw';
import { projector } from './projection';
import { filledFrom, SIGNS, type SignId } from './signs';

const SCREEN = { width: 1000, height: 700 };
const VIEW: MapView = { cursor: [0, 0, 0], distance: 200, yaw: 0, pitch: 45 };
const LETTER = 7;

beforeAll(() =>
  vi.stubGlobal(
    'Path2D',
    class {
      constructor(readonly d: string) {}
    },
  ),
);
afterAll(() => vi.unstubAllGlobals());

const mark = (
  id64: string,
  [x, z]: [number, number],
  sign: SignId = 'passed',
  more: Partial<Mark> = {},
): Mark => ({
  id64,
  at: [x, 0, z],
  sign,
  name: `System ${id64}`,
  more: '',
  rank: 1,
  named: false,
  ...more,
});
const only = (marks: readonly Mark[], more: Partial<Marks> = {}): Marks => ({
  marks,
  rings: [],
  pointers: [],
  plane: null,
  ...more,
});

type Said = { text: string; box: Box; tone: string };
function draw(
  what: Marks,
  {
    view = VIEW,
    picked = null,
    hover = null,
    over = [],
    screen = SCREEN,
  }: {
    view?: MapView;
    picked?: string | null;
    hover?: string | null;
    over?: Box[];
    screen?: typeof SCREEN;
  } = {},
) {
  const said: Said[] = [];
  const shapes: string[] = [];
  const filled: string[] = [];
  let circles = 0;
  let font = '';
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (held, name) => {
      if (name === 'measureText')
        return (text: string) => ({ width: text.length * LETTER });
      if (name === 'fillText')
        return (text: string, x: number, y: number) =>
          said.push({
            text,
            box: [x, y - 10, x + text.length * LETTER, y + 2],
            tone: String(held.fillStyle),
          });
      if (name === 'fill' || name === 'stroke')
        return (path?: { d: string }) => {
          if (!path) return;
          shapes.push(path.d);
          if (name === 'fill' && held.fillStyle !== '--mark-halo')
            filled.push(path.d);
        };
      if (name === 'lineTo') return () => (circles += 1);
      if (name === 'font') return font;
      return held[name as string] ?? (() => {});
    },
    set: (held, name, value) => {
      if (name === 'font') font = value;
      held[name as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  const drawn = drawMarks(ctx, screen, view, what, {
    picked,
    hover,
    over,
    token: (name) => name,
  });
  return {
    drawn,
    said,
    /** Names and figures on the map itself; a target's number is in its sign. */
    words: said.map(({ text }) => text),
    has: (sign: SignId) =>
      shapes.includes(SIGNS[sign].fill ?? SIGNS[sign].line ?? ''),
    /** What is filled with its own colour. */
    filled,
    circles,
  };
}
const apart = (one: Box, other: Box) =>
  one[2] <= other[0] ||
  other[2] <= one[0] ||
  one[3] <= other[1] ||
  other[3] <= one[1];

describe('where a place is on the screen', () => {
  const on = projector(VIEW, SCREEN);
  it('has what is looked at in the middle, as far off as the camera is', () => {
    const middle = on([0, 0, 0]);
    expect(middle.x).toBeCloseTo(500);
    expect(middle.y).toBeCloseTo(350);
    expect(middle.depth).toBeCloseTo(200);
  });
  it('has east to the right, up above and further off higher up', () => {
    expect(on([50, 0, 0]).x).toBeGreaterThan(500);
    expect(on([0, 50, 0]).y).toBeLessThan(350);
    expect(on([0, 0, 50]).y).toBeLessThan(350);
    expect(on([0, 0, 50]).depth).toBeGreaterThan(200);
    // Turned a quarter round, north is where east was.
    expect(
      projector({ ...VIEW, yaw: 90 }, SCREEN)([0, 0, -50]).x,
    ).toBeGreaterThan(500);
  });
  it('knows what is behind the camera', () => {
    expect(on([0, 0, -2_000]).depth).toBeLessThan(0);
  });
});

describe('the signs', () => {
  const on = projector(VIEW, SCREEN);
  const placed = (marks: readonly Mark[], picked: string | null = null) =>
    placeSigns(marks, on, SCREEN, true, picked).map(({ mark: one, more }) => [
      one.id64,
      more,
    ]);

  it('puts those of a kind that would lie on one another together, with how many', () => {
    const close = [
      mark('1', [0, 0]),
      mark('2', [1, 0]),
      mark('3', [0, 1]),
      mark('4', [60, 0]),
    ];
    expect(placed(close)).toEqual([
      ['1', 2],
      ['4', 0],
    ]);
    expect(draw(only(close)).words).toEqual(['3']);
    // The one whose card is open stands by itself.
    expect(placed(close, '2')).toContainEqual(['2', 0]);
  });

  it('never hides one kind in another, nor a target with its number', () => {
    expect(
      placed([
        mark('1', [0, 0], 'passed'),
        mark('2', [1, 0], 'sold'),
        mark('3', [0, 1], 'target', { number: 1 }),
        mark('4', [1, 1], 'target', { number: 2 }),
      ]),
    ).toHaveLength(4);
  });

  it('moves a number aside that lies on the sign of another system, and no further', () => {
    const signs = (number?: number) =>
      placeSigns(
        [
          mark('1', [0, 0], 'aboard', { rank: 1 }),
          mark('2', [2, 0], 'target', { rank: 2, number }),
        ],
        on,
        SCREEN,
        true,
        null,
      ).map(({ x }) => x);
    const [there, beside] = signs(7);
    expect(Math.abs(beside - there)).toBeGreaterThan(20);
    expect(Math.abs(beside - on([2, 0, 0]).x)).toBeLessThanOrEqual(21);
    // A sign with no number is still told by its edge.
    expect(signs()[1]).toBe(on([2, 0, 0]).x);
    // Two signs of one system stand side by side as they did.
    const same = placeSigns(
      [mark('1', [0, 0], 'aboard'), mark('1', [0, 0], 'target', { number: 1 })],
      on,
      SCREEN,
      true,
      null,
    ).map(({ x }) => x);
    expect(same[1] - same[0]).toBe(23);
  });

  it('stands two of one system side by side', () => {
    const { drawn } = draw(
      only([mark('1', [0, 0], 'target'), mark('1', [0, 0], 'aboard')]),
    );
    expect(drawn).toHaveLength(2);
    expect(drawn[1].x - drawn[0].x).toBeGreaterThan(20);
    expect(drawn[1].y).toBe(drawn[0].y);
  });

  it('leaves out what is behind the camera or out of the picture', () => {
    expect(
      draw(only([mark('1', [0, -2_000]), mark('2', [5_000, 0])])).drawn,
    ).toEqual([]);
  });

  it('each has a shape of its own, so that no colour is needed to tell them', () => {
    // A stop to buy at and a result of Find's are both a disc with its number in a
    // list: they are in two views, and never on the map together.
    const shapes = Object.entries(SIGNS)
      .filter(([id]) => id !== 'stop')
      .map(([, { body, fill, line, cut }]) =>
        [body, fill, line, cut].join('|'),
      );
    expect(new Set(shapes).size).toBe(shapes.length);
  });
});

describe('the names', () => {
  it('never lie over one another, over a sign or under what the page lays on the map', () => {
    // Forty named ones in a small part of the sky: there is no room for all.
    const marks = Array.from({ length: 40 }, (_, n) =>
      mark(
        String(n + 1),
        [(n % 8) * 14 - 50, Math.floor(n / 8) * 14 - 30],
        'target',
        { named: true, rank: 1 + n / 100, number: n + 1, more: 'Planet 1' },
      ),
    );
    const card: Box = [640, 0, 1000, 400];
    const { said, drawn } = draw(only(marks), { over: [card] });
    const names = said.filter(({ text }) => text.startsWith('System'));
    expect(names.length).toBeGreaterThan(3);
    expect(names.length).toBeLessThan(40);
    for (const [n, one] of names.entries()) {
      for (const other of names.slice(n + 1))
        expect(apart(one.box, other.box)).toBe(true);
      for (const { x, y } of drawn)
        expect(apart(one.box, [x - 9, y - 9, x + 9, y + 9])).toBe(true);
      expect(apart(one.box, card)).toBe(true);
    }
    // The one that matters most has its name before the others.
    expect(names[0].text).toBe('System 1');
  });

  const named = (
    id64: string,
    at: [number, number],
    more: Partial<Mark> = {},
  ) => mark(id64, at, 'target', { named: true, ...more });
  const boxOf = (said: Said[], text: string) =>
    said.find((one) => one.text === text)?.box;
  const on = projector(VIEW, SCREEN);
  /** Where a name of one line stands beside, over and under a sign. */
  const wall = (x: number, y: number): Box[] => [
    [x + 12, y - 9, x + 200, y + 9],
    [x - 200, y - 9, x - 12, y + 9],
    [x - 5, y + 12, x + 5, y + 60],
    [x - 5, y - 60, x + 5, y - 12],
  ];

  it('keep clear of the line that goes down from a sign, where they can', () => {
    // The line goes through the place to the right, where a name goes first.
    const tall = { ...named('1', [0, 0]), at: [0, 60, 0] as const };
    const other = named('2', [-22, 0]);
    const { said } = draw(only([other, tall], { plane: -60 }));
    const line = on([0, 0, 0]).x;
    const box = boxOf(said, 'System 2')!;
    expect(box[0] > line + 3 || box[2] < line - 3).toBe(true);
    // Without the line there is nothing in its way.
    const free = boxOf(draw(only([other, tall])).said, 'System 2')!;
    expect(free[0] < line && free[2] > line).toBe(true);
  });

  it('go to a corner where there is no room beside, over or under', () => {
    const { x, y } = on([0, 0, 0]);
    const { said } = draw(only([named('1', [0, 0])]), {
      over: wall(x, y - 17),
    });
    const box = boxOf(said, 'System 1');
    expect(box).toBeDefined();
    for (const one of wall(x, y - 17)) expect(apart(box!, one)).toBe(true);
  });

  it('stand alone in one line where there is no room for two', () => {
    const marks = [named('1', [0, 0], { more: 'Planet 1' })];
    expect(draw(only(marks)).words).toEqual(['System 1', 'Planet 1']);
    // A strip as high as one line, and as broad as the picture.
    const y = on([0, 0, 0]).y - 17;
    const over: Box[] = [
      [0, 0, 1000, y - 12],
      [0, y + 12, 1000, 700],
    ];
    expect(draw(only(marks), { over }).words).toEqual(['System 1']);
    // The one under the mouse says all of it, wherever that is.
    expect(draw(only(marks), { over, hover: '1' }).words).toEqual([
      'System 1',
      'Planet 1',
    ]);
  });

  it('are of targets and lost ones; the others under the mouse, or picked', () => {
    const marks = [
      mark('1', [-40, 0], 'target', { named: true }),
      mark('2', [40, 0], 'passed'),
    ];
    expect(draw(only(marks)).words).toEqual(['System 1']);
    expect(draw(only(marks), { hover: '2' }).words).toContain('System 2');
    expect(draw(only(marks), { picked: '2' }).words).toContain('System 2');
  });
});

describe('the way they flew', () => {
  const OUT: MapView = { ...VIEW, distance: 4_000 };
  const points = [-1_200, -400, 400, 1_200].map((x, n) => ({
    at: [x, 0, 0] as const,
    age: 1 - n / 3,
    joined: n > 0,
  }));
  const path = { points, from: 'Where it began' };
  const on = projector(OUT, SCREEN);
  const at = (marks: readonly Mark[], view = OUT) =>
    placeSigns(
      marks,
      projector(view, SCREEN),
      SCREEN,
      view.distance < 900,
      null,
    );

  it('is a line from place to place, and none across a gap', () => {
    const lines = (joined: boolean) =>
      draw(
        only([], {
          path: {
            from: null,
            points: points.map((one, n) =>
              n === 2 ? { ...one, joined } : one,
            ),
          },
        }),
        { view: OUT },
      ).circles;
    // Each part has its dark edge.
    expect(lines(true)).toBe(6);
    expect(lines(false)).toBe(4);
  });

  it('says where it began', () => {
    expect(draw(only([], { path }), { view: OUT }).words).toEqual([
      'Where it began',
    ]);
  });

  it('from far out has what was found over it and what is left to do under it', () => {
    const here = on([0, 0, 0]).y;
    const [first, worth, left] = (
      ['first', 'map-it', 'unfinished'] as const
    ).map((sign) => at([mark('1', [0, 0], sign)])[0].y);
    expect(first).toBeLessThan(here - 15);
    expect(worth).toBeGreaterThan(here + 15);
    expect(left).toBeGreaterThan(worth + 15);
    // From near by each stands over its star, side by side.
    const near = at(
      [mark('1', [0, 0], 'first'), mark('1', [0, 0], 'unfinished')],
      VIEW,
    );
    expect(near[0].y).toBe(near[1].y);
    expect(near[1].x - near[0].x).toBe(23);
  });

  it('keeps signs of two kinds off one another where it goes up steeply', () => {
    // The second one's lane is where the first one stands.
    const placed = at([
      mark('1', [0, 0], 'map-it', { rank: 1 }),
      mark('2', [0, 145], 'unfinished', { rank: 2 }),
    ]);
    expect(placed).toHaveLength(2);
    const [one, other] = placed;
    expect(
      Math.abs(one.x - other.x) > 29 || Math.abs(one.y - other.y) > 19,
    ).toBe(true);
  });
});

describe('the circles', () => {
  const ring = { at: [0, 0, 0] as const, radius: 40, words: '1 jump · 40 ly' };
  it('say how far they are', () => {
    const { words, circles } = draw(only([], { rings: [ring] }));
    expect(words).toEqual(['1 jump · 40 ly']);
    expect(circles).toBeGreaterThan(100);
  });
  it('are not drawn where they are too small to read, or the camera is in them', () => {
    expect(
      draw(only([], { rings: [ring] }), { view: { ...VIEW, distance: 9_000 } })
        .circles,
    ).toBe(0);
    expect(draw(only([], { rings: [{ ...ring, radius: 400 }] })).circles).toBe(
      0,
    );
  });
});

describe('the board that points to the nearest buyer', () => {
  const buyer = (x: number, z: number) =>
    only([mark('9', [x, z], 'sell', { name: 'The Pipework', named: true })], {
      pointers: [
        { at: [x, 0, z], sign: 'sell', words: 'Sell at The Pipework · 9 ly' },
      ],
    });
  it('is there while that is out of the picture, at the side it is on', () => {
    const { said, drawn } = draw(buyer(5_000, 0));
    expect(said.map(({ text }) => text)).toEqual([
      'Sell at The Pipework · 9 ly',
    ]);
    expect(said[0].box[0]).toBeGreaterThan(600);
    expect(drawn).toEqual([]);
  });
  it('is not where its own sign shows it, and never both', () => {
    expect(draw(buyer(40, 0)).words).toEqual(['The Pipework']);
    // So far behind that it is a point on the horizon: only the board.
    const far = draw(buyer(0, 9_000), { view: { ...VIEW, pitch: 20 } });
    expect(far.words).toEqual(['Sell at The Pipework · 9 ly']);
    expect(far.drawn).toEqual([]);
  });
  it('keeps clear of the keys over the map', () => {
    const keys: Box = [0, 0, 1000, 60];
    const view = { ...VIEW, pitch: 20 };
    const [one] = draw(buyer(0, 9_000), { view, over: [keys] }).said;
    expect(one.box[1]).toBeGreaterThan(60);
  });
});

describe('the names of nebulae', () => {
  const nebula = (words: string, [x, z]: [number, number], radius: number) => ({
    words,
    radius,
    at: [x, 0, z] as const,
  });
  const ORION = nebula('Orion Nebula', [-60, 0], 30);
  it('are where the map draws one, and not where it draws none', () => {
    expect(draw(only([], { labels: [ORION] })).words).toEqual(['Orion Nebula']);
    // Too small for the map to draw it from here.
    expect(
      draw(only([], { labels: [{ ...ORION, radius: 0.3 }] })).words,
    ).toEqual([]);
    // From further out the map draws no nebula at all.
    const far = { ...VIEW, distance: 21_000 };
    const huge = { ...ORION, radius: 200 };
    expect(draw(only([], { labels: [huge] }), { view: far }).words).toEqual([]);
    expect(
      draw(only([], { labels: [huge] }), { view: { ...far, distance: 19_000 } })
        .words,
    ).toEqual(['Orion Nebula']);
  });
  it('give way to the names of systems, and to one another, the largest first', () => {
    const here = only([mark('1', [-60, 0], 'target', { named: true })], {
      labels: [nebula('Small', [-60, 0], 5), ORION],
    });
    const { said } = draw(here);
    expect(said.map(({ text }) => text)).toEqual(
      expect.arrayContaining(['System 1', 'Orion Nebula']),
    );
    for (const [n, one] of said.entries())
      for (const other of said.slice(n + 1))
        expect(apart(one.box, other.box), `${one.text} ${other.text}`).toBe(
          true,
        );
    const both = draw(
      only([], { labels: [nebula('Small', [-60, 0], 5), ORION] }),
    );
    expect(both.words[0]).toBe('Orion Nebula');
  });
  it('are not more than can be read', () => {
    const many = Array.from({ length: 40 }, (_, n) =>
      nebula(`N${n}`, [(n % 8) * 40 - 140, Math.floor(n / 8) * 40 - 80], 20),
    );
    expect(draw(only([], { labels: many })).words).toHaveLength(16);
  });
});

it('rare stars stand on the way, and beside another sign that is there', () => {
  const far = { ...VIEW, distance: 5_000 };
  const on = projector(far, SCREEN);
  const at = placeSigns(
    [
      mark('1', [0, 0], 'neutron'),
      mark('2', [0, 0], 'white-dwarf', { rank: 2 }),
      mark('3', [900, 0], 'black-hole', { rank: 3 }),
    ],
    on,
    SCREEN,
    false,
    null,
  );
  expect(at.map(({ x, y }) => [x, y])[0]).toEqual([500, 350]);
  expect(at[2].y).toBeCloseTo(at[2].foot.y);
  expect(Math.hypot(at[1].x - at[0].x, at[1].y - at[0].y)).toBeGreaterThan(18);
});

describe('the ground round the places that sell a claim', () => {
  const reach = (x: number, soon = false) => ({
    at: [x, 0, 0] as const,
    radius: 15,
    soon,
  });
  const edge = (...reaches: ReturnType<typeof reach>[]) =>
    draw(only([], { reaches })).circles;

  it('has one edge round all of it, and none where one ball lies over another', () => {
    const alone = edge(reach(0));
    expect(edge(reach(0), reach(100))).toBe(2 * alone);
    const joined = edge(reach(0), reach(15));
    expect(joined).toBeLessThan(1.6 * alone);
    expect(joined).toBeGreaterThan(alone);
  });

  it('is dashed where it is not yet, and ends at the edge of what is open today', () => {
    const today = edge(reach(0));
    expect(edge(reach(0, true))).toBeLessThan(0.7 * today);
    // What is open today keeps its whole edge.
    const both = edge(reach(0), reach(15, true));
    expect(both).toBeGreaterThan(today);
    expect(both - today).toBeLessThan(edge(reach(15, true)));
  });

  it('is left out round a camera that stands in it', () => {
    expect(
      draw(only([], { reaches: [reach(0)] }), {
        view: { ...VIEW, distance: 16 },
      }).circles,
    ).toBe(0);
  });
});

describe('a claim on the map', () => {
  it('has the way from where it is sold, with how far, and a name keeps clear of it', () => {
    const line = {
      from: [-40, 0, 0] as const,
      to: [40, 0, 40] as const,
      tone: '--mark-claim',
      words: '12.2 ly',
    };
    expect(draw(only([], { lines: [line] })).words).toEqual(['12.2 ly']);
    expect(
      draw(only([], { lines: [{ ...line, from: [0, 0, -2_000] }] })).words,
    ).toEqual([]);
    const name = (lines: (typeof line)[]) =>
      draw(
        only([mark('1', [-40, 0], 'flag', { named: true })], { lines }),
      ).said.find(({ text }) => text === 'System 1')!.box;
    expect(name([line])[0]).not.toBe(name([])[0]);
  });

  it('fills a house as far as its port is built, and writes a number that is hollow in its colour', () => {
    const fills = (share: number) =>
      draw(only([mark('1', [0, 0], 'building', { share })])).filled;
    expect(fills(0)).not.toContain(SIGNS.building.fills);
    expect(fills(0.5)).toContain(SIGNS.building.fills);
    expect([0, 0.5, 1, 7].map(filledFrom)).toEqual([22, 12, 2, 2]);
    const tone = (sign: SignId) =>
      draw(only([mark('1', [0, 0], sign, { number: 4 })])).said.find(
        ({ text }) => text === '4',
      )!.tone;
    expect(tone('result')).toBe('--mark-halo');
    expect(tone('result-not-yet')).toBe('--mark-result');
  });
});

describe('hauling on the map', () => {
  const way = (arrows: boolean, x = 60) => ({
    points: [-x, x].map((at, n) => ({
      at: [at, 0, 0] as const,
      age: 0.45,
      joined: n > 0,
    })),
    from: null,
    arrows,
  });

  it('has an arrow on each part of the way that is long enough for one', () => {
    // An arrow is three short lines more.
    const lines = (arrows: boolean, x?: number) =>
      draw(only([], { path: way(arrows, x) })).circles;
    expect(lines(true) - lines(false)).toBe(3);
    expect(lines(true, 2)).toBe(lines(false, 2));
  });

  const build = (x: number) => ({
    at: [x, 0, 0] as const,
    sign: 'building' as const,
    words: `Board ${x}`,
  });

  it('hides only what the board stands for, and a second build of its kind stays', () => {
    const { drawn, words } = draw(
      only(
        [
          mark('1', [0, 0], 'building', { named: true }),
          mark('2', [5_000, 0], 'building', { named: true }),
          mark('2', [5_000, 0], 'carrier', { named: true }),
        ],
        { pointers: [build(0), build(5_000)] },
      ),
    );
    expect(drawn.map(({ id64 }) => id64)).toEqual(['1']);
    expect(words).toEqual(expect.arrayContaining(['System 1', 'Board 5000']));
    expect(words).not.toContain('Board 0');
  });

  it('has its boards at the top on a phone, one under the other', () => {
    const narrow = { width: 360, height: 500 };
    const said = draw(only([], { pointers: [build(5_000), build(6_000)] }), {
      screen: narrow,
    }).said;
    const tops = said.map(({ box }) => box[1]).toSorted((a, b) => a - b);
    expect(tops[0]).toBeLessThan(60);
    expect(tops[1] - tops[0]).toBeGreaterThanOrEqual(30);
    expect(tops[1]).toBeLessThan(120);
    // At a desk they are at the side the thing is on.
    expect(
      draw(only([], { pointers: [build(5_000)] })).said[0].box[1],
    ).toBeGreaterThan(150);
  });
});
