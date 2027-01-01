// "784 t brought, 21:40": what a newer list of a site has more of than the one
// before it. The page has both when it is open beside the game, so that a
// member sees that a load was counted. By whom is not said: the list is the
// site's, whoever brought it. Kept in the page alone, and nothing is asked for.
import { LANGUAGE } from '$lib/words/figures';
import type { HaulAnswer, HaulBuild } from '$lib/api/client';

export interface BroughtGood {
  symbol: string;
  name: string;
  tonnes: number;
}

/** What came in at one site at last. */
export interface Brought {
  market_id: number;
  /** When the list was read that has it. */
  at: string;
  goods: BroughtGood[];
}

/** The game writes a new list for each good that is handed over: those of one
 * visit are one delivery. From a carrier close by the next load is there in
 * five minutes, and is told by itself. */
const ONE_VISIT_MS = 3 * 60_000;
/** For so long it is told. */
const TOLD_MS = 30 * 60_000;

type Lists = Pick<HaulAnswer, 'builds' | 'shared'>;
const every = (answer: Lists): readonly HaulBuild[] => [
  ...answer.builds,
  ...(answer.shared ?? []),
];

/** What each good of a build has had delivered to it so far. */
const providedOf = ({ needs }: HaulBuild) =>
  new Map(
    [...needs.goods, ...(needs.delivered ?? [])].map((good) => [
      good.symbol,
      good,
    ]),
  );

/** The most that was ever seen delivered of each good at each site, while the
 * page is open. What a site has had never goes down, but the list of it can:
 * a second commander's game goes on writing the list from before for some
 * seconds after he docks. A load is counted only above this, so that the same
 * load is not said again when the right list comes back. */
export type Most = ReadonlyMap<string, number>;
const key = (market_id: number, symbol: string) => `${market_id} ${symbol}`;
/** Before the first answer. */
export const NOTHING_SEEN: Most = new Map();

/** `most`, with what this answer has more of. */
export function mostSeen(most: Most, answer: Lists | null): Most {
  if (!answer) return most;
  const next = new Map(most);
  for (const build of every(answer))
    for (const good of providedOf(build).values()) {
      const at = key(build.market_id, good.symbol);
      next.set(at, Math.max(next.get(at) ?? 0, good.provided));
    }
  return next;
}

/** `told`, brought up to date by an answer that takes the place of `was`.
 * `most`: of every answer before `next`; left out, `was` is all there was. */
export function withBrought(
  told: readonly Brought[],
  was: Lists | null,
  next: Lists,
  most: Most = mostSeen(NOTHING_SEEN, was),
): readonly Brought[] {
  if (!was) return told;
  const before = new Map(every(was).map((build) => [build.market_id, build]));
  const news = every(next).flatMap((build): Brought[] => {
    const old = before.get(build.market_id);
    if (!old || !(Date.parse(build.read_at) > Date.parse(old.read_at)))
      return [];
    const goods = [...providedOf(build).values()].flatMap((good) => {
      const more =
        good.provided -
        (most.get(key(build.market_id, good.symbol)) ?? Infinity);
      return more > 0
        ? [
            {
              symbol: good.symbol,
              name: good.name ?? good.symbol,
              tonnes: more,
            },
          ]
        : [];
    });
    if (goods.length === 0) return [];
    const { market_id, read_at: at } = build;
    const last = told.find((one) => one.market_id === market_id);
    return [
      {
        market_id,
        at,
        goods:
          last && Date.parse(at) - Date.parse(last.at) <= ONE_VISIT_MS
            ? addedUp([...last.goods, ...goods])
            : goods,
      },
    ];
  });
  if (news.length === 0) return told;
  return [
    ...told.filter(
      (one) => !news.some(({ market_id }) => market_id === one.market_id),
    ),
    ...news,
  ];
}

/** Good by good, most first. */
function addedUp(goods: readonly BroughtGood[]): BroughtGood[] {
  const sums = new Map<string, BroughtGood>();
  for (const good of goods) {
    const before = sums.get(good.symbol);
    sums.set(good.symbol, {
      ...good,
      tonnes: good.tonnes + (before?.tonnes ?? 0),
    });
  }
  return [...sums.values()].sort(
    (a, b) => b.tonnes - a.tonnes || a.name.localeCompare(b.name),
  );
}

export interface BroughtNow {
  tonnes: number;
  /** "21:40", by the member's own clock. */
  time: string;
  /** Most first. */
  goods: BroughtGood[];
}

/** What was brought to these builds in the last half hour; null when nothing
 * was, or nobody was looking. */
export function broughtTo(
  told: readonly Brought[],
  markets: readonly number[],
  now: Date,
): BroughtNow | null {
  const fresh = told.filter(
    (one) =>
      markets.includes(one.market_id) &&
      now.valueOf() - Date.parse(one.at) < TOLD_MS,
  );
  if (fresh.length === 0) return null;
  const goods = addedUp(fresh.flatMap((one) => one.goods));
  const at = Math.max(...fresh.map((one) => Date.parse(one.at)));
  return {
    goods,
    tonnes: goods.reduce((sum, good) => sum + good.tonnes, 0),
    time: new Intl.DateTimeFormat(LANGUAGE, {
      hour: '2-digit',
      minute: '2-digit',
    }).format(at),
  };
}
