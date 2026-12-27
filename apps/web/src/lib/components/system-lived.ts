// What a system is where people live, or where the member has a colony: the
// people, its ports with their strongest economies, and what they sell for
// building. For the top of its Overview, in place of what an empty system could
// become. Every figure is the site's (apps/api/src/edfinder_api/ports_seen.py).
import type { SeenPort, SystemPorts } from '$lib/api/client';
import { securityWords } from '$lib/domain/game-words';
import { economyWords } from '$lib/features/plan/economy-presentation';
import { shareWords } from '$lib/features/ports/ports';
import { peopleWords } from '$lib/words/figures';

/** How many ports are named; the Stations tab has them all. */
export const PORTS_NAMED = 3;
const ECONOMIES_NAMED = 2;

export interface LivedPort {
  id: string;
  name: string;
  economies: readonly { name: string; words: string; share: string | null }[];
}

export interface Lived {
  /** "66 million people"; none while nobody has said. */
  people: string | null;
  security: string | null;
  finished: number;
  building: number;
  ports: readonly LivedPort[];
  /** The building goods any of its ports had in stock, of all there are. */
  sells: { goods: number; of: number } | null;
}

/** The strongest first, by the game's figures. Without figures only the order of
 * the first two is known for most ports: those, and no others. */
function strongest(port: SeenPort): LivedPort['economies'] {
  const share = (one: SeenPort['economies'][number]) => one.share ?? -1;
  return port.economies
    .filter((one) => typeof (one.share ?? one.rank) === 'number')
    .toSorted(
      (one, other) =>
        share(other) - share(one) || (one.rank ?? 9) - (other.rank ?? 9),
    )
    .slice(0, ECONOMIES_NAMED)
    .map((one) => ({
      name: one.name,
      words: economyWords(one.name),
      share:
        typeof one.share === 'number'
          ? shareWords(one.share)
          : one.rank === 1
            ? 'main'
            : null,
    }));
}

/** Null where nobody lives, but in the member's own colony. */
export function livedIn(
  seen: SystemPorts | null | undefined,
  colony: boolean,
): Lived | null {
  if (!seen || !(colony || (seen.population ?? 0) > 0)) return null;
  const finished = seen.ports.filter((port) => !port.building);
  const goods = new Set(
    finished.flatMap((port) => port.goods.map((good) => good.symbol)),
  );
  return {
    people:
      typeof seen.population !== 'number'
        ? null
        : seen.population > 0
          ? `${peopleWords(seen.population)} people`
          : 'Nobody lives here yet',
    security: seen.security
      ? securityWords(seen.security, (seen.population ?? 0) > 0)
      : null,
    finished: finished.length,
    building: seen.ports.length - finished.length,
    // The ones that sell most of what is built with, as that is what they are
    // flown to for.
    ports: finished
      .filter((port) => port.economies.length > 0)
      .toSorted(
        (one, other) =>
          other.goods.length - one.goods.length ||
          one.name.localeCompare(other.name),
      )
      .slice(0, PORTS_NAMED)
      .map((port) => ({
        id: port.market_id ?? port.name,
        name: port.name,
        economies: strongest(port),
      })),
    sells: seen.building_goods
      ? { goods: goods.size, of: seen.building_goods }
      : null,
  };
}
