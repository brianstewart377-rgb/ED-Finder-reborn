// A trip's systems in an order that wastes few jumps. Up to ten it is the best
// order there is ($lib/features/exobiology/good-order.ts); a longer list gets a
// good one, which is then made better by turning round and moving parts of it
// for as long as that helps. All of it in the browser.
import {
  bestOrder,
  cost,
  IN_ORDER,
  jumpsInAll,
  leg,
  type Leg,
  type Point,
} from '$lib/features/exobiology/good-order';

/** Parts of up to this many stops are moved as one. */
const PART = 3;

/** The order, as places in `points`, from the start (or from the first of them,
 *  where there is no start) through all, with the last staying last if it is
 *  the end. */
export function tripOrder(
  start: Point | null,
  points: readonly Point[],
  rangeLy: number,
  endsThere: boolean,
): number[] {
  const all = points.map((_, at) => at);
  const first = start ? [] : all.slice(0, 1);
  const last = endsThere && all.length > first.length ? all.slice(-1) : [];
  const between = all.slice(first.length, all.length - last.length);
  const from = start ?? points[0];
  if (between.length < 2 || !from) return all;
  const end = last.length ? points[last[0]] : null;
  const order =
    between.length <= IN_ORDER
      ? bestOrder(
          from,
          between.map((at) => points[at]),
          rangeLy,
          end,
        )
      : longOrder(
          from,
          between.map((at) => points[at]),
          rangeLy,
          end,
        );
  return [...first, ...order.map((at) => between[at]), ...last];
}

function longOrder(
  start: Point,
  points: readonly Point[],
  rangeLy: number,
  end: Point | null,
): number[] {
  const many = points.length;
  // The start is one more place at the end of the table; there is no way on
  // from the last stop where nothing is the end.
  const places = [...points, start];
  const way = places.map((from) =>
    places.map((to) => cost(leg(from, to, rangeLy))),
  );
  const home = points.map((from) => (end ? cost(leg(from, end, rangeLy)) : 0));
  const to = (from: number, next: number | undefined): number =>
    next === undefined ? home[from] : way[from][next];
  const sum = (order: readonly number[]): number =>
    order.reduce(
      (whole, at, i) => whole + way[order[i - 1] ?? many][at],
      home[order[many - 1]],
    );

  /** Better for as long as something helps: a part turned round, or moved. */
  function better(order: number[]): number[] {
    let now = order;
    for (let again = true, rounds = 0; again && rounds < 200; rounds += 1) {
      again = false;
      for (let i = 0; i < many - 1; i += 1)
        for (let j = i + 1; j < many; j += 1) {
          const before = now[i - 1] ?? many;
          const after = now[j + 1];
          if (
            way[before][now[j]] + to(now[i], after) <
            way[before][now[i]] + to(now[j], after) - 1e-9
          ) {
            now = [
              ...now.slice(0, i),
              ...now.slice(i, j + 1).reverse(),
              ...now.slice(j + 1),
            ];
            again = true;
          }
        }
      const whole = sum(now);
      search: for (let size = 1; size <= PART; size += 1)
        for (let i = 0; i + size <= many; i += 1) {
          const part = now.slice(i, i + size);
          const rest = [...now.slice(0, i), ...now.slice(i + size)];
          const freed =
            way[now[i - 1] ?? many][part[0]] +
            to(part[size - 1], now[i + size]) -
            (rest.length > i || i > 0
              ? i === 0
                ? way[many][rest[0]]
                : to(rest[i - 1], rest[i])
              : 0);
          for (let k = 0; k <= rest.length; k += 1) {
            if (k === i) continue;
            const before = rest[k - 1] ?? many;
            const taken =
              way[before][part[0]] +
              to(part[size - 1], rest[k]) -
              (k === 0 ? way[many][rest[0]] : to(rest[k - 1], rest[k]));
            if (taken < freed - 1e-9) {
              const next = [...rest.slice(0, k), ...part, ...rest.slice(k)];
              // The sums above are of the joints alone; this is of the whole.
              if (sum(next) < whole - 1e-9) {
                now = next;
                again = true;
                break search;
              }
            }
          }
        }
    }
    return now;
  }

  const nearest: number[] = [];
  const left = new Set(points.keys());
  for (let at = many; left.size; ) {
    const from = at;
    at = [...left].reduce((a, b) => (way[from][b] < way[from][a] ? b : a));
    nearest.push(at);
    left.delete(at);
  }
  // From the order it is in as well: a good one is not made worse.
  return [better([...points.keys()]), better(nearest)].reduce((a, b) =>
    sum(b) < sum(a) ? b : a,
  );
}

export type Way = Readonly<{ jumps: number; ly: number }>;

/** The whole way, from the start where there is one. */
export function wholeWay(
  start: Point | null,
  points: readonly Point[],
  rangeLy: number,
): Way {
  const from = start ?? points[0];
  const legs = legsFrom(start, points, rangeLy);
  return {
    jumps: from ? jumpsInAll(from, points, rangeLy) : 0,
    ly: legs.reduce((sum, one) => sum + (one?.ly ?? 0), 0),
  };
}

/** The way to each from the one before it; none to the first without a start. */
export const legsFrom = (
  start: Point | null,
  points: readonly Point[],
  rangeLy: number,
): (Leg | null)[] =>
  points.map((point, at) => {
    const from = points[at - 1] ?? start;
    return from ? leg(from, point, rangeLy) : null;
  });
