/**
 * Draws a view's signs and names over the galaxy map, on a canvas of our own that
 * lies on the map's and takes no presses. The map library draws the galaxy, its
 * stars and the systems' own points under it.
 *
 * What is not obvious:
 *  - Signs of one kind that would lie on one another are put together, with how many
 *    they are ("12"), so that a few hundred can be read from far out.
 *  - A name is written only where there is room for it: the one that matters most is
 *    placed first, and one with no room is left out. It comes as they fly nearer or
 *    rest the mouse on the sign, and is always in the list beside the map.
 *  - Each sign stands over its star, so that the star keeps its own colour. From far
 *    out the signs of a way stand beside it: what was found over it, what is left to do
 *    under it, so that the way itself can be seen.
 *  - A nebula is named where the map draws it, in the room that is left.
 */
import type { MapView } from '@elite-dangerous-almanac/galaxy-map';
import {
  projector,
  type OnScreen,
  type Point,
  type Screen,
} from './projection';
import { filledFrom, SIGNS, type SignId } from './signs';

export type Mark = Readonly<{
  id64: string;
  at: Point;
  sign: SignId;
  /** In the sign: a target's place in the list. */
  number?: number;
  /** How far it is done, 0 to 1, for a sign that fills from its foot. */
  share?: number;
  name: string;
  /** Smaller, under the name. */
  more: string;
  /** The lowest is drawn last, and named first. */
  rank: number;
  /** Named wherever there is room; the others only under the mouse or picked. */
  named: boolean;
}>;
/** The way they flew, oldest first. */
export type Path = Readonly<{
  /** `age`: 0 is the newest of it, 1 the oldest. `joined`: the way from the one
   * before it is known. */
  points: readonly Readonly<{ at: Point; age: number; joined: boolean }>[];
  /** Where it began. */
  from: string | null;
  /** Which way it goes, halfway along each part that is long enough. */
  arrows?: boolean;
}>;
/** From one place to another, in dashes, with words beside its middle or none. */
export type Line = Readonly<{
  from: Point;
  to: Point;
  /** The name of its colour (app.css). */
  tone: string;
  words: string;
  /** Thinner: it is there, and not what was pressed. */
  quiet?: boolean;
}>;
/** All round a place as far as a claim reaches: a ball, seen as a disc. Those that
 * overlap are one ground with one edge. `soon`: not yet, and its edge is dashed. */
export type Reach = Readonly<{ at: Point; radius: number; soon: boolean }>;
/** A circle on the plane through its middle: so many jumps from here. */
export type Ring = Readonly<{ at: Point; radius: number; words: string }>;
/** The name of a nebula: where it is, and how large, in light years. */
export type Label = Readonly<{ at: Point; radius: number; words: string }>;
/** Something to be told of also where it is out of the picture. */
export type Pointer = Readonly<{ at: Point; sign: SignId; words: string }>;
export type Marks = Readonly<{
  marks: readonly Mark[];
  rings: readonly Ring[];
  /** Drawn under the signs. */
  path?: Path | null;
  /** Drawn over the path: what is pressed, and where it goes from. */
  lines?: readonly Line[];
  /** Drawn under everything. */
  reaches?: readonly Reach[];
  pointers: readonly Pointer[];
  labels?: readonly Label[];
  /** The height of the plane the signs stand over, or none for no stems. */
  plane: number | null;
}>;
/** Where a sign is on the screen, for the mouse. */
export type Drawn = Readonly<{ id64: string; x: number; y: number }>;
/** From the left, the top, to the right, the bottom. */
export type Box = readonly [number, number, number, number];

const clear = (one: Box, other: Box): boolean =>
  one[2] <= other[0] ||
  other[2] <= one[0] ||
  one[3] <= other[1] ||
  other[3] <= one[1];

const SIZE = 21;
/** So far over its star a sign stands. */
const LIFT = 17;
/** From further out it stands on it, and there are no stems. */
const NEAR_LY = 900;
/** Signs of a kind nearer than this, in pixels, are one with their number. */
const TOGETHER = { near: 13, far: 30, lane: 42 };
/** From far out, so many pixels under the way a sign stands, or over it. */
const LANE: Partial<Record<SignId, number>> = {
  first: -24,
  'map-it': 22,
  unfinished: 44,
  neutron: 0,
  'black-hole': 0,
  'white-dwarf': 0,
  'earth-like': 0,
};
/** And where it would lie on a sign of another kind there, so far further. */
const NUDGES = [
  [0, 0],
  [0, 23],
  [0, -23],
  [30, 0],
  [-30, 0],
  [30, 23],
  [-30, -23],
  [0, 46],
  [0, -46],
] as const;
/** So near, across and down, a sign or its number lies on another. */
const ON_IT = [29, 19];
/** From near by a number moves this far aside, where it lies on another system's
 * sign: no further than its own width, or it would stand over another star. */
const ASIDE = [
  [0, 0],
  [-12, 0],
  [12, 0],
  [-20, -4],
  [20, -4],
  [0, -18],
] as const;
/** So far from another sign a number can be read. */
const READABLE = 20;
/** So many times further off than what is looked at, a place is only a direction. */
const FAR_BEHIND = 5;
/** The map draws a nebula from this size on, in pixels from its middle to its edge, and
 * none from further out than that (NEBULA_MIN_PIXELS and NEBULA_ZOOM_FAR_ZERO in the
 * library's types). So many names of them at most are in the picture. */
const NEBULA = { pixels: 1.5, within: 20_000, most: 16 };
/** A ring narrower than this says nothing. */
const LEAST_RING = 90;
/** A picture narrower than this is a phone's. */
const NARROW = 600;
/** A line of dashes, and the gaps between them. */
const DASHES = [7, 8];
/** A part of the way shorter than this, in pixels, has no room for its arrow. */
const ARROW_FROM = 46;
/** The edge of a claim's reach is drawn in so many short lines. */
const EDGE_STEPS = 240;

/** Between two colours written "#rrggbb". */
function between(one: string, other: string, share: number): string {
  const part = (colour: string, n: number) =>
    parseInt(colour.slice(1 + 2 * n, 3 + 2 * n), 16);
  const mixed = [0, 1, 2].map((n) =>
    Math.round(part(one, n) + (part(other, n) - part(one, n)) * share),
  );
  return `rgb(${mixed.join(', ')})`;
}

const shapes = new Map<string, Path2D>();
const shape = (d: string): Path2D => {
  const held = shapes.get(d) ?? new Path2D(d);
  shapes.set(d, held);
  return held;
};

type Placed = {
  mark: Mark;
  x: number;
  y: number;
  /** Its star. */
  foot: OnScreen;
  /** How many others are in it. */
  more: number;
};

/** Which signs are drawn, and where: the ones that would lie on one another
 * together, and two of one system side by side. */
export function placeSigns(
  marks: readonly Mark[],
  on: (point: Point) => OnScreen,
  { width, height }: Screen,
  near: boolean,
  picked: string | null,
): Placed[] {
  const placed: Placed[] = [];
  const gap = near ? TOGETHER.near : TOGETHER.far;
  const alone = (mark: Mark) =>
    mark.sign === 'me' || mark.number !== undefined || mark.id64 === picked;
  for (const mark of marks.toSorted((one, two) => one.rank - two.rank)) {
    const foot = on(mark.at);
    if (
      foot.depth <= 0 ||
      foot.x < -40 ||
      foot.y < -40 ||
      foot.x > width + 40 ||
      foot.y > height + 40
    )
      continue;
    let [x, y] = [
      foot.x,
      near ? foot.y - LIFT : foot.y + (LANE[mark.sign] ?? 0),
    ];
    if (near && mark.number !== undefined) {
      const [right, down] =
        ASIDE.find(([dx, dy]) =>
          placed.every(
            (one) =>
              one.mark.id64 === mark.id64 ||
              Math.hypot(one.x - x - dx, one.y - y - dy) > READABLE,
          ),
        ) ?? ASIDE[0];
      x += right;
      y += down;
    }
    const lane = near ? undefined : LANE[mark.sign];
    const same =
      !alone(mark) &&
      placed.find(
        (one) =>
          one.mark.sign === mark.sign &&
          !alone(one.mark) &&
          Math.hypot(one.x - x, one.y - y) <
            (lane === undefined ? gap : TOGETHER.lane),
      );
    if (same) {
      same.more += 1;
      continue;
    }
    if (lane !== undefined) {
      const [right, down] =
        NUDGES.find(([dx, dy]) =>
          placed.every(
            (one) =>
              Math.abs(one.x - x - dx) > ON_IT[0] ||
              Math.abs(one.y - y - dy) > ON_IT[1],
          ),
        ) ?? NUDGES[0];
      x += right;
      y += down;
    }
    placed.push({ mark, x, y, foot, more: 0 });
  }
  const beside = new Map<string, number>();
  for (const one of placed) {
    // In a lane of its own it is beside nothing.
    if (!near && LANE[one.mark.sign] !== undefined) continue;
    const before = beside.get(one.mark.id64) ?? 0;
    one.x += before * (SIZE + 2);
    beside.set(one.mark.id64, before + 1);
  }
  return placed;
}

export function drawMarks(
  ctx: CanvasRenderingContext2D,
  screen: Screen,
  view: MapView,
  what: Marks,
  {
    picked,
    hover,
    over,
    token,
  }: {
    picked: string | null;
    hover: string | null;
    /** What the page lays over the map: no name goes under it. */
    over: readonly Box[];
    /** A colour or a letter of the look (app.css). */
    token: (name: string) => string;
  },
): Drawn[] {
  const { width, height } = screen;
  const on = projector(view, screen);
  const near = view.distance < NEAR_LY;
  const halo = token('--mark-halo');
  const [letters, heading] = [token('--font-sans'), token('--font-hud')];
  ctx.clearRect(0, 0, width, height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left';

  const taken: Box[] = [...over];
  /** Small signs and lines: a name keeps clear of them if it can. */
  const soft: Box[] = [];
  const alongLine = (from: OnScreen, to: OnScreen): void => {
    const long = Math.hypot(to.x - from.x, to.y - from.y);
    for (let far = 6; far < Math.min(long, 1_500); far += 12) {
      const [x, y] = [
        from.x + ((to.x - from.x) * far) / long,
        from.y + ((to.y - from.y) * far) / long,
      ];
      soft.push([x - 3, y - 3, x + 3, y + 3]);
    }
  };
  const free = (box: Box, also: readonly Box[] = []): boolean =>
    box[0] > 3 &&
    box[1] > 6 &&
    box[2] < width - 3 &&
    box[3] < height - 6 &&
    taken.every((one) => clear(one, box)) &&
    also.every((one) => clear(one, box));
  const wide = (text: string, font: string): number => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
  const write = (
    text: string,
    x: number,
    y: number,
    font: string,
    tone: string,
  ): void => {
    ctx.font = font;
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = halo;
    ctx.lineWidth = 4;
    ctx.strokeText(text, x, y);
    ctx.globalAlpha = 1;
    ctx.fillStyle = token(tone);
    ctx.fillText(text, x, y);
  };

  drawReaches(ctx, screen, on, what.reaches ?? [], token('--mark-home'));

  /** Halfway from one to the other, in the colour the line has. */
  const arrow = (from: OnScreen, to: OnScreen): void => {
    const [across, down] = [to.x - from.x, to.y - from.y];
    if (Math.hypot(across, down) < ARROW_FROM) return;
    ctx.save();
    ctx.translate((from.x + to.x) / 2, (from.y + to.y) / 2);
    ctx.rotate(Math.atan2(down, across));
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-6, -6);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fillStyle = ctx.strokeStyle;
    ctx.strokeStyle = halo;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 1;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  };

  // -- how far a jump goes -------------------------------------------------
  const ringWords: [string, OnScreen[]][] = [];
  for (const { at, radius, words } of what.rings) {
    const round = Array.from({ length: 121 }, (_, step) => {
      const turn = (step * Math.PI) / 60;
      return on([
        at[0] + radius * Math.cos(turn),
        at[1],
        at[2] + radius * Math.sin(turn),
      ]);
    });
    const along = round.map(({ x }) => x);
    if (
      // The camera stands in it: there is no circle to see.
      round.some(({ depth }) => depth <= 0) ||
      Math.max(...along) - Math.min(...along) < LEAST_RING
    )
      continue;
    ctx.beginPath();
    round.forEach(({ x, y }, step) =>
      step === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y),
    );
    ctx.strokeStyle = ctx.fillStyle = token('--mark-ring');
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.globalAlpha = 0.035;
    ctx.fill();
    ctx.globalAlpha = 1;
    // In front, or else a little to its side, or at the back.
    const front = round.reduce(
      (low, one, step) => (one.y > round[low].y ? step : low),
      0,
    );
    ringWords.push([
      words,
      [0, 7, -7, 14, -14, 60].map((turn) => round[(front + turn + 120) % 120]),
    ]);
  }

  // -- the way they flew -----------------------------------------------------
  const points = what.path?.points ?? [];
  if (points.length) {
    const at = points.map((one) => on(one.at));
    const seen = ({ x, y, depth }: OnScreen) =>
      depth > 0 && x > -400 && y > -400 && x < width + 400 && y < height + 400;
    const [old, fresh] = [token('--mark-path-old'), token('--mark-path')];
    for (const dark of [true, false])
      for (let n = 1; n < points.length; n += 1) {
        const [from, to] = [at[n - 1], at[n]];
        if (!points[n].joined || from.depth <= 0 || to.depth <= 0) continue;
        if (!seen(from) && !seen(to)) continue;
        const young = 1 - points[n].age;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.strokeStyle = dark ? halo : between(old, fresh, young ** 1.5);
        ctx.lineWidth = (dark ? 4 : 0) + 1.8 + 2.2 * young;
        ctx.globalAlpha = dark ? 0.5 : 0.4 + 0.6 * young ** 1.3;
        ctx.stroke();
        if (dark && near) alongLine(from, to);
        if (!dark && what.path!.arrows) arrow(from, to);
      }
    ctx.globalAlpha = 1;
  }

  // -- from one place to another ----------------------------------------------
  const lineWords: [string, string, number, number][] = [];
  for (const { from, to, tone, words, quiet } of what.lines ?? []) {
    const [start, end] = [on(from), on(to)];
    if (start.depth <= 0 || end.depth <= 0) continue;
    ctx.setLineDash(DASHES);
    for (const dark of [true, false]) {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.strokeStyle = dark ? halo : token(tone);
      ctx.lineWidth = (dark ? 4 : 0) + (quiet ? 2.3 : 3.4);
      ctx.globalAlpha = dark ? 0.5 : quiet ? 0.8 : 1;
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    alongLine(start, end);
    if (words)
      lineWords.push([
        words,
        tone,
        (start.x + end.x) / 2,
        (start.y + end.y) / 2,
      ]);
  }

  // -- what is out of the picture --------------------------------------------
  // Its board comes before the names, which keep clear of it. Within the picture its
  // own sign shows it, unless it is so far behind what is looked at that only its
  // direction can be told.
  const away = what.pointers.filter((pointer) => {
    const { x, y, depth } = on(pointer.at);
    return !(
      depth > 0 &&
      depth <= FAR_BEHIND * view.distance &&
      x > 30 &&
      y > 30 &&
      x < width - 30 &&
      y < height - 30
    );
  });
  const boards = away.map((pointer) =>
    placeBoard(screen, on(pointer.at), taken, wide, pointer.words, letters),
  );

  // -- the signs -----------------------------------------------------------
  const placed = placeSigns(
    what.marks.filter(
      // What stands there has the board as well, and is not drawn behind it.
      ({ sign, id64, at }) =>
        id64 === picked ||
        sign === 'me' ||
        away.every((pointer) =>
          pointer.at.some((one, axis) => one !== at[axis]),
        ),
    ),
    on,
    screen,
    near,
    picked,
  );
  /** One ring and one name for a system, however many signs it has. */
  const lead = new Map<string, Placed>();
  const beside = new Map<string, number>();
  for (const one of placed) {
    const { id64 } = one.mark;
    if (!lead.has(id64)) lead.set(id64, one);
    beside.set(id64, (beside.get(id64) ?? 0) + 1);
  }
  for (const one of placed.toReversed()) {
    const { mark, x, y, foot } = one;
    const sign = SIGNS[mark.sign];
    const tone = token(sign.tone);
    const size =
      (sign.small ? 13 : SIZE) *
      (mark.id64 === picked ? 1.3 : 1) *
      (near ? 1 : 0.86);
    if (
      near &&
      what.plane !== null &&
      mark.sign !== 'me' &&
      mark.sign !== 'sell' &&
      lead.get(mark.id64) === one &&
      (mark.named || mark.id64 === picked)
    ) {
      // Down or up to their own height: how far over them or under them it is.
      const ground = on([mark.at[0], what.plane, mark.at[2]]);
      if (ground.depth > 0) {
        ctx.beginPath();
        ctx.moveTo(foot.x, foot.y);
        ctx.lineTo(ground.x, ground.y);
        ctx.strokeStyle = ctx.fillStyle = tone;
        ctx.globalAlpha = 0.4;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(ground.x, ground.y, 3, 1.6, 0, 0, 2 * Math.PI);
        ctx.fill();
        ctx.globalAlpha = 1;
        alongLine(foot, ground);
      }
    }
    ctx.save();
    ctx.translate(x - size / 2, y - size / 2);
    ctx.scale(size / 24, size / 24);
    ctx.strokeStyle = halo;
    ctx.lineWidth = 5;
    ctx.globalAlpha = 0.85;
    ctx.stroke(shape(sign.body ?? sign.fill ?? sign.line ?? ''));
    ctx.globalAlpha = sign.small ? 0.75 : 1;
    if (sign.body) {
      ctx.fillStyle = halo;
      ctx.fill(shape(sign.body));
    }
    if (sign.fill) {
      ctx.fillStyle = tone;
      ctx.fill(shape(sign.fill));
    }
    if (sign.fills && mark.share) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, filledFrom(mark.share), 24, 24);
      ctx.clip();
      ctx.fillStyle = tone;
      ctx.fill(shape(sign.fills));
      ctx.restore();
    }
    if (sign.line) {
      ctx.strokeStyle = tone;
      ctx.lineWidth = sign.small ? 3.4 : 2.3;
      ctx.stroke(shape(sign.line));
    }
    if (sign.cut) {
      ctx.strokeStyle = halo;
      ctx.lineWidth = 1.9;
      ctx.stroke(shape(sign.cut));
    }
    if (mark.number !== undefined) {
      ctx.fillStyle = sign.fill ? halo : tone;
      ctx.font = `700 ${mark.number > 9 ? 13 : 15}px ${heading}`;
      ctx.textAlign = 'center';
      ctx.fillText(String(mark.number), 12, mark.number > 9 ? 16.7 : 17.3);
    }
    ctx.restore();
    (sign.small ? soft : taken).push([
      x - size / 2 - 2,
      y - size / 2 - 2,
      x + size / 2 + 2,
      y + size / 2 + (near ? 9 : 2),
    ]);
    if (mark.id64 === picked && lead.get(picked) === one) {
      ctx.beginPath();
      ctx.arc(x, y, size * 0.86, 0, 2 * Math.PI);
      ctx.strokeStyle = token('--focus');
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  // -- how many are in a sign, and the names, the one that matters most first
  for (const { mark, x, y, more } of placed) {
    if (more === 0) continue;
    const font = `700 13.5px ${heading}`;
    const left = x + SIZE / 2 + 1;
    const many = String(more + 1);
    write(many, left, y + 5, font, SIGNS[mark.sign].tone);
    taken.push([left, y - 8, left + wide(many, font), y + 8]);
  }
  const wanted = ({ mark }: Placed): boolean =>
    mark.id64 === picked || mark.id64 === hover;
  for (const one of [
    ...placed.filter(wanted),
    ...placed.filter((each) => !wanted(each)),
  ]) {
    const { mark, x, y, more } = one;
    const asked = wanted(one);
    if (lead.get(mark.id64) !== one || more > 0 || !(mark.named || asked))
      continue;
    const font = `600 ${asked || mark.sign === 'me' ? 14 : 12.5}px ${letters}`;
    const small = `500 11.5px ${letters}`;
    const out = (SIZE / 2) * (mark.id64 === picked ? 1.75 : 1) + 5;
    // What stands to the right of the first sign is passed over.
    const right = ((beside.get(mark.id64) ?? 1) - 1) * (SIZE + 2);
    /** Where it would go with these lines: beside the sign, over or under it, or
     * with no room there at one of its corners. */
    const room = (more: string) => {
      const broad = Math.max(
        wide(mark.name, font),
        more ? wide(more, small) : 0,
      );
      const tall = more ? 29 : 15;
      const ways: [number, number][] = [
        [x + out + right, y - tall / 2],
        [x - out - broad, y - tall / 2],
        [x - broad / 2, y + out + (near ? 8 : 0)],
        [x - broad / 2, y - out - tall],
        [x + out * 0.6 + right, y - out - tall],
        [x - out * 0.6 - broad, y - out - tall],
        [x + out * 0.6 + right, y + out + (near ? 8 : 0)],
        [x - out * 0.6 - broad, y + out + (near ? 8 : 0)],
      ];
      const boxOf = ([left, top]: readonly [number, number]): Box => [
        left - 3,
        top,
        left + broad + 3,
        top + tall,
      ];
      const at =
        ways.find((way) => free(boxOf(way), soft)) ??
        ways.find((way) => free(boxOf(way)));
      return { more, broad, ways, boxOf, at };
    };
    let name = room(mark.more);
    // No room for two lines: the name alone.
    if (!name.at && mark.more && !asked) name = room('');
    const at =
      name.at ??
      // The one under the mouse is named all the same, with all there is to say.
      (asked
        ? ([
            Math.min(Math.max(name.ways[0][0], 6), width - name.broad - 6),
            name.ways[0][1],
          ] as const)
        : null);
    if (!at) continue;
    taken.push(name.boxOf(at));
    write(mark.name, at[0], at[1] + 12, font, '--name');
    if (name.more) write(name.more, at[0], at[1] + 26, small, '--text-muted');
  }

  for (const [words, tone, x, y] of lineWords) {
    const font = `600 12.5px ${heading}`;
    const half = wide(words, font) / 2;
    const box: Box = [x - half - 3, y - 22, x + half + 3, y - 6];
    if (!free(box)) continue;
    taken.push(box);
    write(words, x - half, y - 9, font, tone);
  }

  // Where the way began, if that is in the picture and there is room.
  const began = what.path?.from && points[0] ? on(points[0].at) : null;
  if (began && began.depth > 0) {
    const font = `600 12.5px ${letters}`;
    const text = what.path!.from!;
    const broad = wide(text, font);
    const box = ([left, top]: readonly [number, number]): Box => [
      left - 3,
      top,
      left + broad + 3,
      top + 15,
    ];
    const places: [number, number][] = [
      [began.x - broad / 2, began.y + 8],
      [began.x - broad / 2, began.y - 24],
      [began.x - broad - 10, began.y - 7],
      [began.x + 10, began.y - 7],
      // At the edge of the picture.
      [6, began.y + 10],
    ];
    const at = places.find((one) => free(box(one)));
    if (at) {
      taken.push(box(at));
      write(text, at[0], at[1] + 12, font, '--name');
    }
  }

  for (const [words, places] of ringWords) {
    const font = `600 12px ${heading}`;
    const half = wide(words, font) / 2;
    const boxAt = ({ x, y }: OnScreen): Box => [
      x - half,
      y + 4,
      x + half,
      y + 18,
    ];
    const at = places.find((place) => free(boxAt(place)));
    if (!at) continue;
    taken.push(boxAt(at));
    write(words, at.x - half, at.y + 15, font, '--mark-ring');
  }

  // -- the nebulae, the largest first --------------------------------------------
  const focal = height / 2 / Math.tan(Math.PI / 6);
  const clouds =
    view.distance > NEBULA.within
      ? []
      : (what.labels ?? [])
          .map((label) => ({ label, ...on(label.at) }))
          .map((one) => ({
            ...one,
            size: (focal * one.label.radius) / Math.max(one.depth, 1),
          }))
          .filter(
            ({ x, y, depth, size }) =>
              depth > 0 &&
              size >= NEBULA.pixels &&
              x > 0 &&
              y > 0 &&
              x < width &&
              y < height,
          )
          .toSorted((one, other) => other.size - one.size);
  let named = 0;
  for (const { label, x, y, size } of clouds) {
    if (named >= NEBULA.most) break;
    const font = `italic 500 12.5px ${letters}`;
    const half = wide(label.words, font) / 2;
    const down = Math.min(size, 40);
    const at = [y - 8, y + down + 2, y - down - 18].find((top) =>
      free([x - half - 3, top, x + half + 3, top + 15], soft),
    );
    if (at === undefined) continue;
    named += 1;
    taken.push([x - half - 3, at, x + half + 3, at + 15]);
    write(label.words, x - half, at + 12, font, '--mark-nebula');
  }

  away.forEach((pointer, n) =>
    drawBoard(ctx, pointer, boards[n], letters, token),
  );

  return placed.map(({ mark, x, y }) => ({ id64: mark.id64, x, y }));
}

/** The ground of all places a claim can be bought at, under everything else. The edge
 * is left out where another ball lies over it, so that it is one line round all. */
function drawReaches(
  ctx: CanvasRenderingContext2D,
  { height }: Screen,
  on: (point: Point) => OnScreen,
  reaches: readonly Reach[],
  tone: string,
): void {
  const focal = height / 2 / Math.tan(Math.PI / 6);
  const discs = reaches.flatMap(({ at, radius, soon }) => {
    const { x, y, depth } = on(at);
    // The camera stands in it, or nearly: there is no edge to see.
    if (depth <= radius * 1.2) return [];
    const r = (radius * focal) / Math.sqrt(depth ** 2 - radius ** 2);
    return [{ x, y, r, soon }];
  });
  for (const soon of [true, false]) {
    const these = discs.filter((one) => one.soon === soon);
    if (!these.length) continue;
    ctx.beginPath();
    for (const { x, y, r } of these) {
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, 2 * Math.PI);
    }
    ctx.fillStyle = ctx.strokeStyle = tone;
    ctx.globalAlpha = soon ? 0.045 : 0.1;
    ctx.fill();
    ctx.beginPath();
    for (const one of these) {
      // What is open today has the last word: the dashes end at its edge.
      const over = (soon ? discs : these).filter(
        (other) =>
          other !== one &&
          Math.hypot(other.x - one.x, other.y - one.y) < other.r + one.r,
      );
      let down = false;
      for (let step = 0; step <= EDGE_STEPS; step += 1) {
        const turn = (step * 2 * Math.PI) / EDGE_STEPS;
        const [x, y] = [
          one.x + one.r * Math.cos(turn),
          one.y + one.r * Math.sin(turn),
        ];
        const bare =
          (!soon || step % 6 < 3) &&
          over.every(
            (other) => Math.hypot(other.x - x, other.y - y) >= other.r,
          );
        if (bare && down) ctx.lineTo(x, y);
        else if (bare) ctx.moveTo(x, y);
        down = bare;
      }
    }
    ctx.globalAlpha = soon ? 0.75 : 0.6;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** Where a board is, how wide, and which way its arrow points. */
type Board = Readonly<{ x: number; y: number; broad: number; turn: number }>;

/** A small board at the edge of the picture, the way the thing is from the middle.
 * It takes its room. */
function placeBoard(
  { width, height }: Screen,
  here: OnScreen,
  taken: Box[],
  wide: (text: string, font: string) => number,
  words: string,
  letters: string,
): Board {
  const side = here.depth > 0 ? 1 : -1;
  const turn = Math.atan2(
    (here.y - height / 2) * side,
    (here.x - width / 2) * side,
  );
  const broad = Math.min(wide(words, boardFont(letters)) + 72, width - 16);
  const reach = Math.min(
    width / 2 / Math.max(Math.abs(Math.cos(turn)), 1e-6),
    height / 2 / Math.max(Math.abs(Math.sin(turn)), 1e-6),
  );
  const hold = (value: number, low: number, high: number) =>
    Math.min(Math.max(value, low), Math.max(low, high));
  const x = hold(
    width / 2 + Math.cos(turn) * reach,
    broad / 2 + 8,
    width - broad / 2 - 8,
  );
  const boxAt = (middle: number): Box => [
    x - broad / 2,
    middle - 15,
    x + broad / 2,
    middle + 15,
  ];
  // On a phone they stand at the top, out of the way of the signs.
  let y =
    width < NARROW
      ? 27
      : hold(height / 2 + Math.sin(turn) * reach, 27, height - 27);
  // Clear of what the page lays over the map, towards the middle.
  const step = y < height / 2 ? 6 : -6;
  while (
    y > 20 &&
    y < height - 20 &&
    taken.some((one) => !clear(one, boxAt(y)))
  )
    y += step;
  taken.push(boxAt(y));
  return { x, y, broad, turn };
}

const boardFont = (letters: string): string => `600 12.5px ${letters}`;

function drawBoard(
  ctx: CanvasRenderingContext2D,
  { sign, words }: Pointer,
  { x, y, broad, turn }: Board,
  letters: string,
  token: (name: string) => string,
): void {
  const halo = token('--mark-halo');
  const tone = token(SIGNS[sign].tone);
  ctx.beginPath();
  ctx.roundRect(x - broad / 2, y - 15, broad, 30, 9);
  ctx.fillStyle = halo;
  ctx.globalAlpha = 0.86;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = tone;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  const leftwards = Math.cos(turn) < 0;
  const from = x - broad / 2 + (leftwards ? 24 : 0);
  ctx.save();
  ctx.translate(from + 10, y - 9);
  ctx.scale(18 / 24, 18 / 24);
  ctx.fillStyle = tone;
  ctx.fill(shape(SIGNS[sign].fill ?? SIGNS[sign].body ?? ''));
  ctx.strokeStyle = halo;
  ctx.lineWidth = 2;
  if (SIGNS[sign].cut) ctx.stroke(shape(SIGNS[sign].cut));
  ctx.restore();
  ctx.fillStyle = token('--name');
  ctx.font = boardFont(letters);
  ctx.fillText(words, from + 35, y + 4.5, broad - 66);
  ctx.save();
  ctx.translate(leftwards ? x - broad / 2 + 17 : x + broad / 2 - 15, y);
  ctx.rotate(turn);
  ctx.beginPath();
  ctx.moveTo(8, 0);
  ctx.lineTo(-5, -5);
  ctx.lineTo(-2, 0);
  ctx.lineTo(-5, 5);
  ctx.closePath();
  ctx.fillStyle = tone;
  ctx.fill();
  ctx.restore();
}
