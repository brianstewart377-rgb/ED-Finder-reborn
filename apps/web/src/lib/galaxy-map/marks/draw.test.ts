// What the drawing over the map means: which signs there are, where, and which names.
// A canvas that only writes down what it is told stands in for the real one.
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import type { MapView } from '@elite-dangerous-almanac/galaxy-map';
import { drawMarks, placeSigns, type Box, type Mark, type Marks } from './draw';
import { projector } from './projection';
import { SIGNS, type SignId } from './signs';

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

type Said = { text: string; box: Box };
function draw(
  what: Marks,
  {
    view = VIEW,
    picked = null,
    hover = null,
    over = [],
  }: {
    view?: MapView;
    picked?: string | null;
    hover?: string | null;
    over?: Box[];
  } = {},
) {
  const said: Said[] = [];
  const shapes: string[] = [];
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
          });
      if (name === 'fill' || name === 'stroke')
        return (path?: { d: string }) => void (path && shapes.push(path.d));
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
  const drawn = drawMarks(ctx, SCREEN, view, what, {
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
    const shapes = Object.values(SIGNS).map(({ body, fill, line, cut }) =>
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
