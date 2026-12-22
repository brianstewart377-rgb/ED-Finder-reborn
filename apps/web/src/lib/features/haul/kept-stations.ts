/**
 * Haul's answer to "Where to buy", handed to the Map page when the member
 * presses Show on map, as Find hands over its results
 * (`../explore/kept-results.ts`): nothing is asked for a second time.
 *
 * It is not in the address, because it is too long for one. It is held in
 * memory, and in the tab's own session storage so that the Map page can be
 * reloaded. It is the member's own, so it carries whose it is, and the map
 * shows it to nobody else.
 */
import type { WhereToBuy } from '$lib/galaxy-map/where-to-buy';
import type { SearchMemory } from './haul';

export type KeptStations = Readonly<{
  /** The account that asked. */
  account: string;
  /** Which search of Haul's it is: a build's market number, or the builds
   *  counted together, or a carrier load. */
  search: string;
  buying: WhereToBuy;
}>;

const STORED_AS = 'ed-finder:stations-for-map:v1';

let kept: KeptStations | null = null;
let readFromTab = false;
/** Show on map was pressed, and the map has not opened since. */
let justHanded = false;

export function keepStations(
  account: string,
  search: SearchMemory,
  buying: WhereToBuy,
): void {
  kept = { account, search: String(search), buying };
  readFromTab = true;
  justHanded = true;
  try {
    sessionStorage.setItem(STORED_AS, JSON.stringify(kept));
  } catch {
    // Storage is blocked or full: it is still held in memory.
  }
}

type Fields = Record<string, unknown>;
const fields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value);
const text = (value: unknown): boolean => typeof value === 'string';
const orNull =
  (is: (value: unknown) => boolean) =>
  (value: unknown): boolean =>
    value === null || is(value);
const all = (value: unknown, is: (one: Fields) => boolean): boolean =>
  Array.isArray(value) && value.every((one) => fields(one) && is(one));
const system = orNull(
  (value) => fields(value) && text(value.id64) && text(value.name),
);

/** Whether what the tab holds is what this version of the site put there. */
function isKept(value: unknown): value is KeptStations {
  if (!fields(value) || !text(value.account) || !text(value.search))
    return false;
  const { buying } = value;
  return (
    fields(buying) &&
    text(buying.searchedAt) &&
    typeof buying.changed === 'boolean' &&
    orNull(text)(buying.marketsAsOf) &&
    finite(buying.withinLy) &&
    finite(buying.goods) &&
    system(buying.build) &&
    system(buying.from) &&
    all(buying.left, (one) => text(one.name) && finite(one.tonnes)) &&
    fields(buying.places) &&
    all(
      Object.values(buying.places),
      (one) => finite(one.x) && finite(one.y) && finite(one.z),
    ) &&
    all(
      buying.stations,
      (one) =>
        finite(one.market) &&
        text(one.name) &&
        text(one.id64) &&
        text(one.system) &&
        finite(one.distanceLy) &&
        orNull(finite)(one.arrivalLs) &&
        orNull(text)(one.pad) &&
        text(one.updatedAt) &&
        orNull(finite)(one.stop) &&
        orNull(finite)(one.enoughOf) &&
        all(one.goods, (good) => text(good.name) && finite(good.tonnes)),
    )
  );
}

/** The last answer handed over in this tab. */
export function keptStations(): KeptStations | null {
  if (!readFromTab) {
    readFromTab = true;
    try {
      const value: unknown = JSON.parse(
        sessionStorage.getItem(STORED_AS) ?? 'null',
      );
      if (isKept(value)) kept = value;
    } catch {
      // Blocked or garbled: there is nothing from before.
    }
  }
  return kept;
}

/** Whether it was handed over just now; true once for each time. */
export function takeHandedOver(): boolean {
  const now = justHanded;
  justHanded = false;
  return now;
}

/** Forget it, here and in the tab: another account has signed in, or a test
 *  starts as a new visit. */
export function forgetStations(): void {
  kept = null;
  justHanded = false;
  try {
    sessionStorage.removeItem(STORED_AS);
  } catch {
    // Blocked: nothing was kept there.
  }
}

/** For the tests: as after a reload of the page. */
export function reloadStations(): void {
  kept = null;
  justHanded = false;
  readFromTab = false;
}
