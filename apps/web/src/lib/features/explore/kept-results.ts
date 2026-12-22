/**
 * Find's page of results, kept while the visitor is on the Map tab.
 *
 * Find keeps here what it has on screen; the Map page draws it and says what
 * was searched for; and Find, opened again from there, takes it back: the
 * same search, rows, place in the list and chosen system, with nothing asked
 * for a second time.
 *
 * It is not in the address, because a page of results is too long for one. It
 * is held in memory, and in the tab's own session storage so that the Map
 * page can be reloaded. Nothing here is about the visitor's account.
 */
import type { QueryKey } from '@tanstack/svelte-query';
import { parseId64, type Id64 } from '$lib/domain/id64';
import type { ExploreAnchor } from './navigation';
import type { MapSystem } from '$lib/galaxy-map/map-content';

export type KeptResults = Readonly<{
  /** Find's own address, to go back to. */
  pathname: string;
  search: string;
  /** What the address cannot say, kept beside it in the browser's history. */
  anchor: ExploreAnchor | null;
  finderRequested: boolean;
  /** What was searched for, in words. */
  title: string;
  /** The rows whose place is known, in Find's order. */
  systems: readonly MapSystem[];
  /** The rows opened under their line. */
  openDetails: readonly string[];
}>;

/** How far down the list and the page were scrolled. */
export type KeptPlace = Readonly<{ list: number; page: number }>;

/** The answer itself, so that coming back asks for nothing. Memory only. */
export type KeptAnswer = Readonly<{
  key: QueryKey;
  data: unknown;
  at: number;
}>;

const STORED_AS = 'ed-finder:results-for-map:v1';
const NO_PLACE: KeptPlace = { list: 0, page: 0 };

let kept: KeptResults | null = null;
let place: KeptPlace = NO_PLACE;
let answer: KeptAnswer | null = null;
let askedFor: MapSystem | null = null;
let readFromTab = false;
/** The map was opened since Find last took its results back. */
let onTheMap = false;

function store(): void {
  try {
    if (kept)
      sessionStorage.setItem(STORED_AS, JSON.stringify({ ...kept, place }));
    else sessionStorage.removeItem(STORED_AS);
  } catch {
    // Storage is blocked or full: the results are still held in memory.
  }
}

/** Find has these results on screen now. */
export function keepResults(next: KeptResults, from: KeptAnswer): void {
  kept = next;
  answer = from;
  readFromTab = true;
  store();
}

/**
 * The system Show on map was pressed for. A row pressed while the next search
 * is loading may be on no page of results by the time the map opens, so where
 * it is goes along by itself.
 */
export function askForOnMap(system: MapSystem | null): void {
  askedFor = system;
}

export function askedForOnMap(): MapSystem | null {
  return askedFor;
}

/** Where the list and the page stood as Find was left. */
export function keepPlace(next: KeptPlace): void {
  place = next;
  if (kept) store();
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const text = (value: unknown): value is string => typeof value === 'string';

function readSystem(value: unknown): (MapSystem & { id64: Id64 }) | null {
  const one = value as Partial<MapSystem> | null;
  if (!one || !text(one.name) || !text(one.id64)) return null;
  if (!finite(one.x) || !finite(one.y) || !finite(one.z)) return null;
  try {
    return {
      id64: parseId64(one.id64),
      name: one.name,
      x: one.x,
      y: one.y,
      z: one.z,
      star: text(one.star) ? one.star : null,
    };
  } catch {
    return null;
  }
}

/** What the tab still holds from before a reload, if it can be read. */
function read(
  raw: string | null,
): { kept: KeptResults; place: KeptPlace } | null {
  if (!raw) return null;
  let value: Record<string, unknown> | null;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    !value ||
    !text(value.pathname) ||
    // An address of this site's own, and nothing a browser would take for
    // another site's.
    !/^\/[a-z]/u.test(value.pathname) ||
    !text(value.search) ||
    !text(value.title) ||
    !Array.isArray(value.systems)
  )
    return null;
  const systems = value.systems.map(readSystem);
  if (systems.some((system) => system === null)) return null;
  const near = value.anchor ? readSystem(value.anchor) : null;
  const at = value.place as Partial<KeptPlace> | undefined;
  return {
    kept: {
      pathname: value.pathname,
      search: value.search,
      anchor: near && {
        id64: near.id64,
        name: near.name,
        x: near.x,
        y: near.y,
        z: near.z,
      },
      finderRequested: value.finderRequested === true,
      title: value.title,
      systems: systems as MapSystem[],
      openDetails: Array.isArray(value.openDetails)
        ? value.openDetails.filter(text)
        : [],
    },
    place: {
      list: finite(at?.list) ? at.list : 0,
      page: finite(at?.page) ? at.page : 0,
    },
  };
}

/** The results Find last had on screen, in this tab. */
export function keptResults(): KeptResults | null {
  if (!readFromTab) {
    readFromTab = true;
    try {
      const found = read(sessionStorage.getItem(STORED_AS));
      if (found) ({ kept, place } = found);
    } catch {
      // Storage is blocked: there is nothing from before.
    }
  }
  return kept;
}

/** The Map page is open: Find's next opening may be a coming back. */
export function mapOpened(): void {
  onTheMap = true;
}

/**
 * What Find is to take back as it opens at this address, or null when it is
 * not the search the map was opened from.
 */
export function comingBackTo(
  url: URL,
  finderRequested: boolean,
): {
  place: KeptPlace;
  openDetails: readonly string[];
  answer: KeptAnswer | null;
} | null {
  const back = onTheMap;
  onTheMap = false;
  const held = keptResults();
  if (!back || !held) return null;
  if (
    held.pathname !== url.pathname ||
    held.search !== url.search ||
    // Two searches can share an address: Find as it opens, and the systems
    // with the most room. This tells them apart.
    held.finderRequested !== finderRequested
  )
    return null;
  return { place, openDetails: held.openDetails, answer };
}

/** Forget it all: for the tests, which each start as a new visit. */
export function forgetKeptResults(): void {
  kept = null;
  askedFor = null;
  answer = null;
  place = NO_PLACE;
  readFromTab = false;
  onTheMap = false;
}
