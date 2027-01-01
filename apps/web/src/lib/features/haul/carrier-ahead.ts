// "One carrier load finishes what is going on and brings the next": what the
// top of Haul says of it. A member who hauls with the carrier buys for the next
// planned build or two at the same time. Worked out as Fill a carrier does, so
// that the two say the same, and from what the page has already.
import type { HaulAnswer, HaulBuild } from '$lib/api/client';
import { fitSites, isUnfinished, nextOn, stockOn } from './carrier-fit';
import { buildNames, togetherTable, tonnes } from './haul';
import { carrierLoad, carrierWords, type TripWords } from './next-trip';
import type { PlannedBuild } from './planned';

export interface CarrierAhead {
  /** The carrier to load. */
  carrier_id: string;
  /** The first of the builds it finishes, by market number. */
  build: number;
  /** What the load does, where the top is about several builds together: null
   * where it is about one, which the page has its own words for. */
  words: TripWords | null;
  /** "There is room for your plan's next too: step 2, Mining installation,
   * 6,723 t more." Null where the next one does not fit whole. */
  room: string | null;
}

/** "1 planned build", "2 planned builds". */
export const plannedCount = (count: number): string =>
  count === 1 ? '1 planned build' : `${count} planned builds`;

/** What one load of a carrier does here. Null where it does not take all of
 * the ticked builds, or there is no more to say than the top says already. */
export function carrierAhead({
  sites,
  ticked,
  plan,
  known,
  owner = null,
  one = null,
}: {
  /** The real builds Fill a carrier is for, in one system. */
  sites: readonly HaulBuild[];
  /** The planned builds there that are ticked, in the plan's order. */
  ticked: readonly PlannedBuild[];
  /** Every step of the plan still to start, in its order. */
  plan: readonly PlannedBuild[];
  known: Pick<HaulAnswer, 'carriers'>;
  /** Whose the build is, where there is one. */
  owner?: string | null;
  /** The carrier the top has named for the one build it is about; of several,
   * the first, which has not the room for it alone. */
  one?: string | null;
}): CarrierAhead | null {
  const open = sites.filter(isUnfinished);
  if (open.length === 0) return null;
  const all = [...open, ...ticked];
  const load = carrierLoad(
    togetherTable(all),
    {
      carriers: known.carriers?.filter(
        ({ carrier_id }) => one === null || carrier_id === one,
      ),
    },
    owner,
  );
  // One load of each carrier is shared out, and leaves no room to speak of.
  if (load?.carriers.length !== 1) return null;
  const [{ carrier_id, room_t }] = load.carriers;
  const steps = plan.filter((step) => !ticked.includes(step));
  const next = nextOn(
    fitSites(all),
    fitSites(steps),
    stockOn([...all, ...plan], known.carriers ?? []),
    room_t - load.buy_t,
  ).fits.find(({ addsT }) => addsT > 0);
  const step = steps.find((each) => each.market_id === next?.id)?.planned;
  if (!step && ticked.length === 0) return null;
  /** The top is about one build, and the load is for the others too. */
  const others = one !== null && all.length > 1;
  const what =
    open.length === 1
      ? buildNames(open[0]).site
      : open.length === 2
        ? 'both builds'
        : `all ${open.length} builds`;
  return {
    carrier_id,
    build: open[0].market_id,
    words:
      one === null
        ? carrierWords(
            load,
            ticked.length > 0
              ? `${what} and brings ${plannedCount(ticked.length)}`
              : what,
          )
        : null,
    room:
      next && step
        ? `${
            others
              ? "With the other ticked builds on it there is still room for your plan's next"
              : "There is room for your plan's next too"
          }: step ${step.number}, ${step.label}, ${tonnes(next.addsT)} more.`
        : null,
  };
}
