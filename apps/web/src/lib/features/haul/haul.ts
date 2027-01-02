// Words and numbers for the Haul page ("Haul — design", step 4). The figures
// themselves come from the site: the game's own lists, never sums of
// deliveries.
import { figure, LANGUAGE } from '$lib/words/figures';
import { thisMinute } from '$lib/words/this-minute';
import type {
  CarrierFigure,
  HaulAnswer,
  HaulBuild,
  HaulCarrier,
  HaulCommanderHold,
  HaulGood,
  HaulSellersAnswer,
  HaulTable,
} from '$lib/api/client';
import { ago, daysBefore, daysOld, nearDay } from '$lib/words/ago';

const SITE_TYPES: Readonly<Record<string, string>> = {
  SpaceConstructionDepot: 'Orbital site',
  PlanetaryConstructionDepot: 'Surface site',
  // A system's first port is built at its colonisation ship.
  ColonisationShip: 'System Colonisation Ship',
};

/** "Orbital site", "Surface site" or "System Colonisation Ship", or null
 * when the game did not say. */
export function siteType(type: string | null | undefined): string | null {
  if (!type) return null;
  return SITE_TYPES[type] ?? type;
}

/** The game's share done, as a whole percentage, never rounded up: a site
 * at 99.6% is not finished. The game writes six decimals and the site keeps
 * them as a short number, so 29% comes back as 28.999999. */
export function percentDone(progress: number): number {
  if (progress >= 1) return 100;
  return Math.min(99, Math.floor(Math.max(0, progress) * 100 + 1e-5));
}

export function tonnes(amount: number): string {
  return `${figure(amount)} t`;
}

/** "1 trip" or "12 trips". */
export function tripsText(trips: number): string {
  return trips === 1 ? '1 trip' : `${figure(trips)} trips`;
}

export interface TimeOptions {
  timeZone?: string;
}

/** Whether the first time is after the second. False unless both are times. */
function isLater(
  first: string | null | undefined,
  second: string | null | undefined,
): boolean {
  if (!first || !second) return false;
  const a = new Date(first).valueOf();
  const b = new Date(second).valueOf();
  return !Number.isNaN(a) && !Number.isNaN(b) && a > b;
}

/** "14:02 today", "14:02 yesterday", or "3 Nov 2025, 14:02". Empty when the
 * time is not a time. */
export function clockAndDay(
  value: string | null | undefined,
  now: Date = thisMinute(),
  { timeZone }: TimeOptions = {},
): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '';
  const clock = new Intl.DateTimeFormat(LANGUAGE, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  const near = nearDay(daysBefore(date, now, timeZone));
  if (near) return `${clock} ${near}`;
  const when = new Intl.DateTimeFormat(LANGUAGE, {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
  return `${when}, ${clock}`;
}

/** The same after "as of". Empty when the time is not a time. */
export function asOf(
  value: string | null | undefined,
  now: Date = thisMinute(),
  options: TimeOptions = {},
): string {
  const when = clockAndDay(value, now, options);
  return when && `as of ${when}`;
}

/** Whether the carrier's column has anything to show: until its figures are
 * known, every good's is empty. */
export function showsCarrier(table: HaulTable): boolean {
  return table.goods.some(
    (good) => good.carrier !== null && good.carrier !== undefined,
  );
}

/** What the page says about how much of the carrier's cargo Haul has, good
 * by good, or null when there is nothing to say. The journal gives only the
 * carrier's total and each transfer, never what is on it good by good, and
 * adding transfers up wanders (a line the journal never showed moves a good),
 * so Haul counts a carrier only from a starting figure: the game's own list
 * (sent by the EDMC plugin when EDMC's fleet carrier option is on) or what
 * the member typed, with the transfers since. `counted` is null when there is
 * none. More counted than the game's total means one of the two is out of
 * date, and the page says so rather than leaving it unsaid, unless the list
 * (`countedAt`) was taken after the total was seen: then the total is the
 * older figure, and a newer list cannot be out of date because of it. */
export function carrierNote(
  total: number | null | undefined,
  counted: number | null | undefined,
  seenAt: string | null | undefined,
  now: Date = new Date(),
  countedAt?: string | null,
  name = 'Your carrier',
): string | null {
  if (total === null || total === undefined) return null;
  const known = counted ?? 0;
  if (known === total) return null;
  if (known > total && isLater(countedAt, seenAt)) return null;
  const when = asOf(seenAt, now);
  const first = `${name} holds ${tonnes(total)} in all${when ? `, ${when}` : ''}.`;
  if (counted === null || counted === undefined) {
    return `${first} Haul does not know which goods, so none are taken off.`;
  }
  if (known > total) {
    return `${first} Haul counts ${tonnes(known)} on it, which is more, so one of the two is out of date. Open Carrier Management in the game, or press Carrier above and type the figures.`;
  }
  return `${first} Haul only knows about ${tonnes(known)} of it, so "Still to buy" may be too high.`;
}

/** A fleet carrier's cargo space, in tonnes: the most a figure may be. */
export const CARRIER_CAPACITY_T = 25_000;

/** What the member typed for their carrier, as figures to keep. Only a good
 * whose box holds a whole number of tonnes from 0 to a carrier's space, and
 * that is not the figure already shown, is kept. `unreadable` names the
 * goods whose box holds something else, so the page can say so. */
export function typedFigures(
  goods: readonly HaulGood[],
  typed: Readonly<Record<string, string>>,
): { figures: CarrierFigure[]; unreadable: string[] } {
  const figures: CarrierFigure[] = [];
  const unreadable: string[] = [];
  for (const good of goods) {
    // The thousands' sign of any language the page can show figures in.
    const text = (typed[good.symbol] ?? '').replace(
      /\s|[.,'’](?=[0-9]{3}(?![0-9]))/g,
      '',
    );
    if (text === '') continue;
    const count = /^[0-9]{1,6}$/.test(text) ? Number(text) : NaN;
    if (!(count <= CARRIER_CAPACITY_T)) {
      unreadable.push(good.name ?? good.symbol);
    } else if (count !== (good.carrier ?? 0)) {
      figures.push({ symbol: good.symbol, tonnes: count });
    }
  }
  return { figures, unreadable };
}

/** Whether the member's carriers already hold all that is left of a good.
 * Never true before their figures are known, and never for a good with
 * nothing left (that one is delivered). */
export function isCovered(good: HaulGood): boolean {
  const known = good.carrier !== null && good.carrier !== undefined;
  return known && good.left > 0 && good.to_buy === 0;
}

/** How long the plugin has been quiet. Amber (`quiet`) from this many minutes. */
export const PLUGIN_QUIET_AFTER_MINUTES = 30;

/** How long ago the plugin reached the site. The site notes a key's use at most
 * every five minutes, so a recent time is only "in the last 5 minutes". */
export function heardAgo(date: Date, now: Date): string {
  const minutes = minutesSince(date, now);
  if (minutes < 5) return 'in the last 5 minutes';
  return ago(date.valueOf(), now.valueOf(), 24);
}
const minutesSince = (date: Date, now: Date): number =>
  Math.max(0, Math.floor((now.valueOf() - date.valueOf()) / 60_000));

/** What the page says after "Plugin:", which is when the plugin last reached
 * the site. The game or EDMC may simply be closed, so the amber line asks, and
 * does not say that anything is wrong.
 *
 * Never heard from (which goes by the keys they have now, so one who cancelled
 * every key is here too): `keys` says whether the member has a key. With none
 * there is no EDMC to ask about: `get` is then set, and the page links to Account,
 * where the plugin and its key are. While that is not known, nothing is asked. */
export function pluginLine(
  value: string | null | undefined,
  now: Date = new Date(),
  keys?: 'none' | 'some',
): { text: string; quiet: boolean; get?: true } {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.valueOf())) {
    if (keys === 'none')
      return { text: 'no key on this account.', quiet: false, get: true };
    return keys === 'some'
      ? {
          text: 'no key of yours has been used yet. Playing? Start EDMC.',
          quiet: true,
        }
      : { text: 'not heard from yet.', quiet: false };
  }
  const ago = heardAgo(date, now);
  const quiet = minutesSince(date, now) >= PLUGIN_QUIET_AFTER_MINUTES;
  return {
    text: quiet ? `last heard ${ago}. Playing? Start EDMC.` : ago,
    quiet,
  };
}

/** The carriers that get a column each: two or more, as the site lists them.
 * With one (or none) the page keeps its single "On your carrier" column. */
export function carrierColumns(
  carriers: readonly HaulCarrier[] | null | undefined,
): HaulCarrier[] {
  return carriers && carriers.length >= 2 ? [...carriers] : [];
}

/** The commanders to count trips for, one each: two or more that have a hold
 * size of their own, as the site lists them. With one (or none) the page
 * counts trips at the one hold size it has. */
export function commanderHolds(
  commanders: readonly HaulCommanderHold[] | null | undefined,
): HaulCommanderHold[] {
  return commanders && commanders.length >= 2 ? [...commanders] : [];
}

/** Who a hold size is for: the commander's name, or "A commander" when the
 * site does not have it. */
export function commanderName(one: HaulCommanderHold): string {
  return one.commander_name?.trim() || 'A commander';
}

/** Trips at a hold size, counted as the site counts them: the tonnes still to
 * deliver over the hold, rounded up. Null when there is no hold to count by. */
export function tripsAtHold(leftTonnes: number, hold: number): number | null {
  return hold > 0 ? Math.ceil(leftTonnes / hold) : null;
}

/** A ship with at least this much hold is a hauler. The site keeps a
 * commander's newest hauler before any smaller ship (one with less than half
 * the hold of the one before only once that was not flown for a fortnight), and
 * a smaller ship's size only while it has seen no hauler of theirs (HAULER_HOLD_T in
 * haul/readings.py; a test in tests/test_haul_page.py keeps the two the same). */
export const HAULER_HOLD_T = 100;

/** Whether a hold size is a hauler's: trips are counted at a hauler, never at
 * a small ship's few tonnes. */
export function isHauler(hold: number): boolean {
  return hold >= HAULER_HOLD_T;
}

/** Which of a commander's ships it is, in the explanation of the trips. */
const WHICH_SHIP =
  ' A ship with less than half the hold of the one before counts after two weeks.';

/** Whose the one hold is that trips are counted at, where the member has two
 * commanders and only one's ship has been seen. Null when that goes without
 * saying, and when nobody knows: the site keeps the newest hold also where no
 * line said whose it was. */
export function whoseHold(
  answer: Pick<HaulAnswer, 'commanders' | 'my_commanders' | 'hold_size_t'>,
): string | null {
  const [one, ...more] = answer.commanders ?? [];
  return one &&
    more.length === 0 &&
    (answer.my_commanders ?? []).length > 1 &&
    one.hold_size_t === answer.hold_size_t
    ? one.commander_name?.trim() || null
    : null;
}

/** How many trips each flies at most when all of them fly at the same time:
 * what is left over all their holds added up, rounded up. Where to buy shares
 * the stops out by the same figure (share-out.ts), so the two cannot disagree.
 * Null when there is no hold to count by. */
export function tripsTogether(
  leftTonnes: number,
  holds: readonly number[],
): number | null {
  const all = holds.reduce((sum, hold) => sum + Math.max(0, hold), 0);
  return all > 0 ? Math.ceil(leftTonnes / all) : null;
}

/** The trips of commanders who fly at the same time, where that is fewer for
 * each than the quickest of them flying alone: null for one hauler, and where
 * one trip of one ship does it. */
export function fewerTogether(
  leftTonnes: number,
  holds: readonly number[],
): number | null {
  const haulers = holds.filter(isHauler);
  if (haulers.length < 2) return null;
  const together = tripsTogether(leftTonnes, haulers)!;
  const alone = Math.min(
    ...haulers.map((hold) => tripsAtHold(leftTonnes, hold)!),
  );
  return together < alone ? together : null;
}

/** What stands after "Trips left:", a piece for each commander, and what is told
 * about it on asking: when each hold was seen, and what to do for one that is
 * not known. `trips` is the site's own count, at the one hold it has, and
 * `whose` is that hold's (`whoseHold`). Two commanders with a hauler each are
 * two ways to fly it, said with "alone" and joined with "or" (`either`), and
 * `together` is the third: both at the same time. One whose hold is not known
 * is no way to fly it, so beside two that are it stands after them
 * (`notKnown`). */
export function tripsLeft(
  leftTonnes: number,
  trips: number | null | undefined,
  size: number | null | undefined,
  seenAt: string | null | undefined,
  own: readonly HaulCommanderHold[],
  now: Date = new Date(),
  whose: string | null = null,
): {
  each: string[];
  either: boolean;
  together: string | null;
  notKnown: string[];
  help: string;
} {
  const seen = (at: string | null | undefined): string => {
    const when = asOf(at, now);
    return when ? `, ${when}` : '';
  };
  if (own.length > 0) {
    const ships = own
      .map(
        (one) =>
          `${commanderName(one)}: ${tonnes(one.hold_size_t)}${seen(one.hold_size_at)}.`,
      )
      .join(' ');
    const haulers = own.filter((one) => isHauler(one.hold_size_t));
    const either = haulers.length > 1;
    const together = fewerTogether(
      leftTonnes,
      own.map((one) => one.hold_size_t),
    );
    const said = (one: HaulCommanderHold): string => {
      const count = tripsAtHold(leftTonnes, one.hold_size_t);
      return isHauler(one.hold_size_t) && count !== null
        ? `${commanderName(one)} ${figure(count)}${either ? ' alone' : ''} (hold ${tonnes(one.hold_size_t)})`
        : `${commanderName(one)} not known (only a ${tonnes(one.hold_size_t)} ship seen so far)`;
    };
    return {
      each: (either ? haulers : own).map(said),
      notKnown: either
        ? own.filter((one) => !isHauler(one.hold_size_t)).map(said)
        : [],
      either,
      together:
        together === null
          ? null
          : `together, ${together === 1 ? '' : 'up to '}${figure(together)} each`,
      help: `Each of you carrying all of it alone, in your newest cargo ship${
        together === null
          ? ''
          : `, or ${haulers.length === 2 ? 'both' : 'all'} of you flying at the same time`
      }. ${ships}${WHICH_SHIP}${
        own.every((one) => isHauler(one.hold_size_t))
          ? ''
          : ` For one that is not known, press Send past journals in the plugin, or fly a ship with a hold of ${tonnes(HAULER_HOLD_T)} or more.`
      }`,
    };
  }
  if (size && trips !== null && trips !== undefined)
    return {
      each: [
        `${whose ? `${whose} ` : ''}${figure(trips)} (hold ${tonnes(size)})`,
      ],
      either: false,
      together: null,
      notKnown: [],
      help: whose
        ? `In ${whose}'s newest cargo ship${seen(seenAt)}.${WHICH_SHIP} No ship of your other commander has been seen yet: fly a cargo ship with EDMC running.`
        : `In your newest cargo ship${seen(seenAt)}.${WHICH_SHIP}`,
    };
  return {
    each: ['not known yet. Fly your cargo ship once with EDMC running'],
    either: false,
    together: null,
    notKnown: [],
    help: 'Haul learns how much your ship carries when you fly a cargo ship with EDMC running, and can then count trips.',
  };
}

/** What a column is headed with: the commander's name, else the carrier's
 * call sign (the commander is only known once the plugin has sent a status
 * line since the site learned to note it), else its place in the list. */
export function carrierLabel(carrier: HaulCarrier, index: number): string {
  return carrier.commander_name || carrier.callsign || `Carrier ${index + 1}`;
}

/** What each carrier holds of a good: "Test Commander One 300 t. …". */
export function eachHolds(
  good: HaulGood,
  carriers: readonly HaulCarrier[],
): string {
  return carriers
    .map(
      (one, index) =>
        `${carrierLabel(one, index)}: ${tonnes(onCarrier(good, one))}`,
    )
    .join('. ');
}

/** How much of a good one carrier holds. */
export function onCarrier(good: HaulGood, carrier: HaulCarrier): number {
  return good.by_carrier?.[carrier.carrier_id] ?? 0;
}

/** A good that is covered, but only by both carriers:
 * no one carrier holds all that is left of it, and more than one holds some.
 * The page tags it so a member knows it takes a stop at each carrier. */
export function isSplit(
  good: HaulGood,
  carriers: readonly HaulCarrier[],
): boolean {
  if (carriers.length < 2 || !isCovered(good)) return false;
  const held = carriers.map((carrier) => onCarrier(good, carrier));
  return (
    held.filter((tonnes) => tonnes > 0).length >= 2 &&
    Math.max(...held) < good.left
  );
}

/** "Site, System" once both are known; otherwise whichever is. */
export function buildTitle(build: HaulBuild): string {
  if (build.site_name && build.system_name)
    return `${build.site_name}, ${build.system_name}`;
  return build.site_name ?? build.system_name ?? 'A construction site';
}

/** The build's system and site, as the page names them. */
export function buildNames(build: HaulBuild): { system: string; site: string } {
  return {
    system: build.system_name ?? 'System not known yet',
    site: build.site_name ?? 'Site not named yet',
  };
}

/** "12.3 ly"; "0 ly" for a station in the build's own system. */
export function lightYears(distance: number): string {
  if (distance < 0.05) return '0 ly';
  return `${figure(distance, 1)} ly`;
}

/** "1,234 ls from the star", or that it is not known: a player must not take
 * a distance nobody has reported for a short one. */
export function fromArrival(distance: number | null | undefined): string {
  if (distance === null || distance === undefined)
    return 'distance from the star not known';
  return `${figure(Math.round(distance))} ls from the star`;
}

/** Further than this from the arrival star is a long flight in. The site uses
 * the same distance when it picks stops, and says there why it is this one and
 * why no time is given (LONG_FLIGHT_LS in edfinder_api/haul/sellers.py). */
export const LONG_FLIGHT_LS = 10_000;

/** Whether a station is a long flight from its star. One whose distance is not
 * known is not said to be, nor to be near. */
export function isLongFlight(distance: number | null | undefined): boolean {
  return (distance ?? 0) > LONG_FLIGHT_LS;
}

/** "1,234 ls" for a column of distances from the arrival star. */
export function lightSeconds(distance: number | null | undefined): string {
  if (distance === null || distance === undefined) return 'not known';
  return `${figure(Math.round(distance))} ls`;
}

const PAD_NAMES: Readonly<Record<string, string>> = {
  S: 'small pad',
  M: 'medium pad',
  L: 'large pad',
};

/** "large pad", or "pad not known". */
export function padText(pad: string | null | undefined): string {
  return (pad && PAD_NAMES[pad]) || 'pad not known';
}

/** The pads that were looked for: "a medium pad or larger", "a large pad". */
export function padOrLarger(pad: string): string {
  return `a ${padText(pad)}${pad === 'L' ? '' : ' or larger'}`;
}

const DAY = 24 * 60 * 60 * 1000;

/** The game says nothing when a site is finished unless the member is docked
 * there at the time, so a build last read this long ago is probably done
 * (`isForgotten` says of which builds that holds). */
export const STALE_AFTER_DAYS = 14;

/** Whether a build's newest reading is older than a fortnight. */
export function isStale(
  readAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!readAt) return false;
  const date = new Date(readAt);
  if (Number.isNaN(date.valueOf())) return false;
  return now.valueOf() - date.valueOf() > STALE_AFTER_DAYS * DAY;
}

/** Whether a build has been left so long that it no longer counts by itself. A
 * port they were at shortly before they last hauled anything is not
 * (`still_on`, which the site works out: haul/becomes.py): it waits for a
 * member who is away, and once it stands and anybody has docked there it leaves
 * the list. Nobody docks at an installation, so one not read for a fortnight
 * may well be finished. */
export const isForgotten = (
  build: Pick<HaulBuild, 'read_at' | 'still_on'>,
  now: Date = new Date(),
): boolean => !build.still_on && isStale(build.read_at, now);

/** What the member has ticked or unticked, by market id. A build with no entry
 * counts unless it is forgotten. */
export type CountChoices = Record<string, boolean>;

/** What says whether a build counts: a site has it as well. */
type MayCount = Pick<HaulBuild, 'market_id' | 'read_at' | 'still_on'>;

/** The market ids of the builds that count: the member's own tick where there
 * is one, otherwise every build that is not forgotten. (The site lists only the
 * builds in systems the member has claimed, once it knows any claim.) */
export function countedIds(
  builds: readonly MayCount[],
  choices: CountChoices,
  now: Date = new Date(),
): number[] {
  return builds
    .filter(
      (build) => choices[String(build.market_id)] ?? !isForgotten(build, now),
    )
    .map((build) => build.market_id);
}

/** Sites still being built, as Haul counts them: those that count, and how many
 * do not because they may be finished by now, or because the member has
 * unticked them. The site says the same of a colony (haul/colonies.py). */
export function asCounted<Site extends MayCount>(
  sites: readonly Site[],
  choices: CountChoices,
  now: Date = new Date(),
): { counted: Site[]; mayBeFinished: number; unticked: number } {
  const on = new Set(countedIds(sites, choices, now));
  const off = sites.filter((site) => !on.has(site.market_id));
  const mayBeFinished = off.filter((site) => isForgotten(site, now)).length;
  return {
    counted: sites.filter((site) => on.has(site.market_id)),
    mayBeFinished,
    unticked: off.length - mayBeFinished,
  };
}

/** Whether a total that was asked for with these builds (all of them, where none
 * were named) adds up just the wanted ones of the builds that came back. */
export function addsUpWanted(
  builds: readonly HaulBuild[],
  asked: readonly number[] | undefined,
  wanted: readonly number[],
): boolean {
  const added = asked
    ? builds.filter((build) => asked.includes(build.market_id))
    : builds;
  return (
    added.length === wanted.length &&
    added.every((build) => wanted.includes(build.market_id))
  );
}

/** The builds in one system, as the page groups them. */
export interface SystemGroup {
  key: string;
  name: string;
  builds: HaulBuild[];
}

/** The builds grouped by system, the systems in the order their first build
 * appears. A build whose system is not known yet stands alone. */
export function systemGroups(builds: readonly HaulBuild[]): SystemGroup[] {
  const groups: SystemGroup[] = [];
  const known = new Map<string, SystemGroup>();
  for (const build of builds) {
    const key = build.system_id64 ?? build.system_name ?? null;
    const found = key === null ? undefined : known.get(key);
    if (found) {
      found.builds.push(build);
      continue;
    }
    const group = {
      key: key ?? `site-${build.market_id}`,
      name: buildNames(build).system,
      builds: [build],
    };
    groups.push(group);
    if (key !== null) known.set(key, group);
  }
  return groups;
}

/** The system whose newest reading is the newest, which is where the member
 * last docked: the one the page opens on. Null when there are no systems. */
export function newestGroup(
  groups: readonly SystemGroup[],
): SystemGroup | null {
  let best: SystemGroup | null = null;
  let bestTime = -Infinity;
  for (const group of groups) {
    for (const build of group.builds) {
      const time = new Date(build.read_at ?? '').valueOf();
      if (!Number.isNaN(time) && time > bestTime) {
        best = group;
        bestTime = time;
      }
    }
  }
  return best ?? groups[0] ?? null;
}

/** Whether all, some or none of a system's builds are counted. */
export function groupTick(
  group: SystemGroup,
  counted: readonly number[],
): 'all' | 'some' | 'none' {
  const on = group.builds.filter((build) =>
    counted.includes(build.market_id),
  ).length;
  if (on === 0) return 'none';
  return on === group.builds.length ? 'all' : 'some';
}

const CHOICES_KEY = 'edfinder.haul.counted';
const SYSTEM_KEY = 'edfinder.haul.system';

/** The system the member last looked at, kept in this browser; null when none
 * or when it cannot be read. */
export function loadSystemKey(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): string | null {
  try {
    return storage?.getItem(SYSTEM_KEY) || null;
  } catch {
    return null;
  }
}

/** Keeps the system the member is looking at. Does nothing when it cannot. */
export function saveSystemKey(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  key: string,
): void {
  try {
    storage?.setItem(SYSTEM_KEY, key);
  } catch {
    // Private windows and full storage: it lasts until the page closes.
  }
}

/** The ticks kept in this browser until the member's account has them
 * (build-marks.ts); empty when none, or when what is kept cannot be read. */
export function loadChoices(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): CountChoices {
  try {
    const raw = storage?.getItem(CHOICES_KEY);
    if (!raw) return {};
    const found: unknown = JSON.parse(raw);
    if (!found || typeof found !== 'object' || Array.isArray(found)) return {};
    return Object.fromEntries(
      Object.entries(found).filter(
        (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
      ),
    );
  } catch {
    return {};
  }
}

/** Keeps the ticks in this browser. Does nothing when it cannot. */
export function saveChoices(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  choices: CountChoices,
): void {
  try {
    storage?.setItem(CHOICES_KEY, JSON.stringify(choices));
  } catch {
    // Private windows and full storage: the ticks last until the page closes.
  }
}

/** When a market was last seen: "seen 12 minutes ago" by a player since the
 * night's markets came in, and otherwise by the day, as those have it. */
export const marketText = (
  market: { market_updated_at: string; live?: boolean },
  now: Date = thisMinute(),
): string =>
  market.live
    ? `seen ${ago(market.market_updated_at, now.valueOf())}`
    : daysOld(market.market_updated_at, now);

/** How the stations are listed: the ones with the most of the goods first
 * (the order the site sends them in), or the nearest first. */
export type StationOrder = 'goods' | 'near';

interface Placed {
  matches: number;
  station: {
    market_id: number;
    distance_ly: number;
    distance_to_arrival_ls?: number | null;
  };
}

/** The stations in the order asked for. Nearest first is the distance in
 * light years, then the distance from the arrival star, then the most
 * goods. */
export function orderedStations<T extends Placed>(
  stations: readonly T[],
  order: StationOrder,
): T[] {
  if (order === 'goods') return [...stations];
  const far = (value: number | null | undefined) =>
    value === null || value === undefined ? Infinity : value;
  return [...stations].sort(
    (a, b) =>
      a.station.distance_ly - b.station.distance_ly ||
      far(a.station.distance_to_arrival_ls) -
        far(b.station.distance_to_arrival_ls) ||
      b.matches - a.matches ||
      a.station.market_id - b.station.market_id,
  );
}

/** "13 of 18", the goods a station has enough of out of all still to buy. */
export function matchesText(matches: number, goods: number): string {
  return `${figure(matches)} of ${figure(goods)}`;
}

/** What a station can supply of one good: "all 1,200 t" when it has enough,
 * else "only 300 of 1,200 t". */
export function coverText(good: {
  enough: boolean;
  supply: number;
  to_buy: number;
}): string {
  return good.enough
    ? `all ${tonnes(good.to_buy)}`
    : `only ${figure(good.supply)} of ${tonnes(good.to_buy)}`;
}

/** "5,000 cr". */
export function credits(price: number): string {
  return `${figure(price)} cr`;
}

/** The search options a member picks, other than the system to search
 * near, which belongs to one build. */
export interface SearchOptions {
  pad: 'S' | 'M' | 'L';
  reach: 50 | 150;
  cheapestFirst: boolean;
  hideOld: boolean;
  onlyEnough: boolean;
  noSurface: boolean;
  maxArrivalLs: number | null;
}

export const DEFAULT_OPTIONS: Readonly<SearchOptions> = {
  pad: 'L',
  reach: 50,
  cheapestFirst: false,
  hideOld: false,
  onlyEnough: false,
  noSurface: false,
  maxArrivalLs: null,
};

/** The choices offered for the furthest from the arrival star. */
export const ARRIVAL_CHOICES: readonly (number | null)[] = [
  null,
  1_000,
  5_000,
  10_000,
  50_000,
];

const OPTIONS_KEY = 'edfinder.haul.options';
const FOUND_KEY = 'edfinder.haul.found';
const SHARE_OUT_KEY = 'edfinder.haul.share-out';
// The last search of this many builds is kept on the browser.
const FOUND_KEEP = 10;

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The options the member picked last, on this browser; the defaults
 * otherwise, or for any that are not right. */
export function rememberedOptions(): SearchOptions {
  let saved: Record<string, unknown> = {};
  try {
    const text = storage()?.getItem(OPTIONS_KEY);
    const parsed: unknown = text ? JSON.parse(text) : null;
    if (parsed && typeof parsed === 'object')
      saved = parsed as Record<string, unknown>;
  } catch {
    // Storage can be missing, refused or garbled: the defaults then.
  }
  const flag = (key: keyof SearchOptions): boolean =>
    typeof saved[key] === 'boolean'
      ? (saved[key] as boolean)
      : (DEFAULT_OPTIONS[key] as boolean);
  return {
    pad:
      saved.pad === 'S' || saved.pad === 'M' || saved.pad === 'L'
        ? saved.pad
        : DEFAULT_OPTIONS.pad,
    reach: saved.reach === 150 ? 150 : 50,
    cheapestFirst: flag('cheapestFirst'),
    hideOld: flag('hideOld'),
    onlyEnough: flag('onlyEnough'),
    noSurface: flag('noSurface'),
    maxArrivalLs: ARRIVAL_CHOICES.includes(saved.maxArrivalLs as number)
      ? (saved.maxArrivalLs as number)
      : null,
  };
}

export function rememberOptions(options: SearchOptions): void {
  try {
    storage()?.setItem(OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // Not remembered, which only means picking again.
  }
}

/** Whether the member shares the shopping out between their two commanders. */
export function sharesItOut(): boolean {
  try {
    return storage()?.getItem(SHARE_OUT_KEY) === 'yes';
  } catch {
    return false;
  }
}

export function rememberSharing(shared: boolean): void {
  try {
    storage()?.setItem(SHARE_OUT_KEY, shared ? 'yes' : 'no');
  } catch {
    // Not remembered, which only means pressing it again.
  }
}

/** A build's last search on this browser (or the last for the ticked builds
 * together): the answer and when it was asked. */
export interface FoundSearch<Answer> {
  answer: Answer;
  searchedAt: string;
}

function foundAll<Answer>(): Record<string, FoundSearch<Answer>> {
  try {
    const text = storage()?.getItem(FOUND_KEY);
    const parsed: unknown = text ? JSON.parse(text) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed as Record<string, FoundSearch<Answer>>;
  } catch {
    // Garbled or refused: as if nothing was kept.
  }
  return {};
}

export function rememberedSearch<Answer>(
  marketId: SearchMemory,
): FoundSearch<Answer> | null {
  const found = foundAll<Answer>()[String(marketId)];
  if (!found || typeof found.searchedAt !== 'string' || !found.answer)
    return null;
  return found;
}

/** Keeps a build's last search, and only the newest searches of
 * FOUND_KEEP builds. */
export function rememberSearch<Answer>(
  marketId: SearchMemory,
  found: FoundSearch<Answer>,
): void {
  const all = { ...foundAll<Answer>(), [String(marketId)]: found };
  const newest = Object.entries(all)
    .sort(([, a], [, b]) => b.searchedAt.localeCompare(a.searchedAt))
    .slice(0, FOUND_KEEP);
  try {
    storage()?.setItem(FOUND_KEY, JSON.stringify(Object.fromEntries(newest)));
  } catch {
    // Full or refused: the search is simply not kept.
  }
}

/** What a kept search was for: one build (its market number), the builds
 * being counted together, those of them in one system (its key on the page),
 * the sites of a carrier load, one planned build (its
 * step's id in the plan) or all that are planned in a system. */
export type SearchMemory =
  | number
  | 'together'
  | 'load'
  | `here:${string}`
  | `plan:${string}`
  | `planned:${string}`;

/** Which ticked builds the page adds up and shops for: the ones in the system
 * it is on, or every one in any system. */
export type TickedSide = 'here' | 'all';

/** The system a kept search for one system's ticked builds was for; null for
 * any other search. */
export const searchedHere = (buy: string | null | undefined): string | null =>
  /^here:(.+)$/su.exec(buy ?? '')?.[1] ?? null;

/** The side the page opens on: this system's where the address names one, and
 * otherwise, as from the menu, every ticked build (the owner's choice of 13
 * December 2026). An address can say "all" beside its system, and the way back
 * from the map is to the side it was sent from. */
export function sideToOpenOn(address: {
  system?: string | null;
  buy?: string | null;
  ticked?: string | null;
}): TickedSide {
  if (searchedHere(address.buy)) return 'here';
  return /^[1-9][0-9]{0,19}$/u.test(address.system ?? '') &&
    address.ticked !== 'all' &&
    address.buy !== 'together'
    ? 'here'
    : 'all';
}

/** What some builds still need, added up good by good as the site adds up
 * the builds being counted: what is left of a good is the sum of what is
 * left at each build, and what the carriers already have of it is taken off
 * once. Used for the sites of a carrier load, which the page
 * picks itself. */
export function togetherTable(
  builds: readonly Pick<HaulBuild, 'needs'>[],
): HaulTable {
  const goods = new Map<string, HaulGood>();
  for (const build of builds) {
    for (const good of build.needs.goods) {
      const sum = goods.get(good.symbol);
      if (!sum) {
        goods.set(good.symbol, { ...good });
        continue;
      }
      sum.required += good.required;
      sum.provided += good.provided;
      sum.left += good.left;
    }
  }
  const list = [...goods.values()].map((good) => ({
    ...good,
    to_buy: Math.max(0, good.left - (good.carrier ?? 0)),
  }));
  list.sort(
    (a, b) =>
      b.left - a.left || (a.name ?? a.symbol).localeCompare(b.name ?? b.symbol),
  );
  return {
    goods: list,
    left_t: list.reduce((sum, good) => sum + good.left, 0),
    to_buy_t: list.reduce((sum, good) => sum + good.to_buy, 0),
    trips: null,
  };
}

/** What some of the ticked builds still need, just as the site adds up all of
 * them: with the trips, and with what each has had all of already, which says
 * how far along they are together. */
export function tableFor(
  builds: readonly Pick<HaulBuild, 'needs'>[],
  hold: number | null | undefined,
): HaulTable {
  const sum = togetherTable(builds);
  const asked = new Map(sum.goods.map((good) => [good.symbol, good]));
  const delivered = new Map<string, HaulGood>();
  for (const good of builds.flatMap((build) => build.needs.delivered ?? [])) {
    const provided = Math.min(good.provided, good.required);
    const also = asked.get(good.symbol) ?? delivered.get(good.symbol);
    if (also) {
      also.required += good.required;
      also.provided += provided;
    } else delivered.set(good.symbol, { ...good, provided });
  }
  return {
    ...sum,
    trips: hold ? tripsAtHold(sum.left_t, hold) : null,
    ...(builds.every((build) => build.needs.delivered)
      ? {
          delivered: [...delivered.values()].sort((a, b) =>
            (a.name ?? a.symbol).localeCompare(b.name ?? b.symbol),
          ),
        }
      : {}),
  };
}

/** The share of all that a table's builds ask for that has been delivered, as a
 * whole percentage, never rounded up; null when the site did not say which
 * goods are finished, or when nothing is asked for. */
export function shareDelivered(table: HaulTable): number | null {
  if (!table.delivered) return null;
  const goods = [...table.goods, ...table.delivered];
  const asked = goods.reduce((sum, good) => sum + good.required, 0);
  if (asked === 0) return null;
  return percentDone(
    goods.reduce((sum, good) => sum + good.provided, 0) / asked,
  );
}

/** Whether what a build still needs has changed since a search: a good
 * added or gone, or a different amount still to buy. */
export function needsChanged(
  searched: readonly { symbol: string; to_buy: number }[],
  now: readonly { symbol: string; to_buy: number }[],
): boolean {
  const then = new Map(searched.map((good) => [good.symbol, good.to_buy]));
  const current = now.filter((good) => good.to_buy > 0);
  if (current.length !== then.size) return true;
  return current.some((good) => then.get(good.symbol) !== good.to_buy);
}

/** What other stops would do about a very long flight in, when the site found
 * some: "One more stop would avoid the 124,855 ls flight in, and all of them
 * would be in Sol." Null when it found none. */
export function shorterFlightsText(answer: HaulSellersAnswer): string | null {
  const { shorter_flights: other, stops } = answer;
  if (!other) return null;
  const long = stops
    .map(({ station }) => station.distance_to_arrival_ls ?? 0)
    .filter((distance) => distance > other.max_arrival_ls);
  const how =
    other.stops > stops.length
      ? 'One more stop'
      : other.stops === stops.length
        ? 'As many stops elsewhere'
        : 'Fewer stops elsewhere';
  const flights =
    long.length === 1
      ? `the ${lightSeconds(long[0])} flight in`
      : `the ${long.length} long flights in`;
  const middle = answer.near_name ?? answer.system_name;
  const where =
    other.furthest_ly < 0.05 && middle
      ? `all of them would be in ${middle}`
      : `the furthest would be ${lightYears(other.furthest_ly)} ${middle ? `from ${middle}` : 'away'}`;
  return `${how} would avoid ${flights}, and ${where}.`;
}

/** What stands over the stations further out that sell a good nothing in reach
 * has: "None within 50 ly. The nearest with enough:". They are in the order the
 * member asked for, those with enough of it first. */
export function furtherOutText(
  { within_ly, sellers }: NonNullable<HaulSellersAnswer['elsewhere']>[number],
  searchedLy: number,
  cheapestFirst: boolean,
): string {
  const enough = sellers[0]?.enough ? ' with enough' : '';
  return `None within ${searchedLy} ly. The ${
    cheapestFirst
      ? `cheapest${enough} within ${within_ly} ly`
      : `nearest${enough}`
  }:`;
}

/** Why fewer stops are not the ones given: for one of them, and for more. */
const WHY_NOT = {
  further: ['further away', 'further away'],
  flight: ['with a longer flight in', 'with longer flights in'],
  old: ['with an older market', 'with older markets'],
} as const;

/** What the member could do in fewer stops, when the site found some and did
 * not give those: "One stop would do, but further away: Port (37 ly)." or
 * "2 stops would do, but further away: Port (17 ly) and Base (37 ly)." Null
 * when it found none. */
export function fewerStopsText(
  answer: Pick<HaulSellersAnswer, 'fewer_stops' | 'near_name' | 'system_name'>,
): string | null {
  const fewer = answer.fewer_stops;
  if (!fewer?.stations.length) return null;
  // Not the way from stop to stop: how far off they are at all.
  const middle = answer.near_name ?? answer.system_name;
  const names = fewer.stations.map((station) => {
    const about = [
      `${lightYears(station.distance_ly)}${middle ? ` from ${middle}` : ''}`,
      ...(isLongFlight(station.distance_to_arrival_ls)
        ? [fromArrival(station.distance_to_arrival_ls)]
        : []),
      ...(station.old ? ['market may be out of date'] : []),
    ];
    return `${station.station_name} (${about.join(', ')})`;
  });
  const [why, whyMore] = WHY_NOT[fewer.but];
  return names.length === 1
    ? `One stop would do, but ${why}: ${names[0]}.`
    : `${names.length} stops would do, but ${whyMore}: ${names.slice(0, -1).join(', ')} and ${names.at(-1)}.`;
}

/** "within 1,000 ls of the star", or empty for no limit. */
export function arrivalText(limit: number | null): string {
  return limit === null ? '' : `within ${figure(limit)} ls of the star`;
}
