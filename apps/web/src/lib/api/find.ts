// Find: suggestions for a system's name, and what Find by economy
// (./find-economy) shares with the pages that list its results: a result's
// own facts, the page a list is shown in, and where a distance was measured
// from. Offered to the app through ./client, like everything in this folder.
//
// The old Find of colony types lived here until 5 December 2026 (ratings
// rebuild, step 8).
import type { Id64 } from '@ed-finder/api-client/id64';
import type {
  AutocompleteHit,
  AutocompleteResponse,
  CoordsModel,
} from './generated/types.gen';
import { autocompleteApiLocalAutocompleteGet } from './generated/sdk.gen';
import { SOL_ID64, SOL_NAME } from './sol';
import { losslessId64 } from './values';

export type AutocompleteSystem = Readonly<
  Pick<
    AutocompleteHit,
    'name' | 'x' | 'y' | 'z' | 'population' | 'primaryEconomy'
  > & { id64: Id64 }
>;

/** The committed anchor's identity, held by the caller alongside the request. */
export type DistanceAnchor = Readonly<{ id64: Id64; name: string }>;

/** Which origin a row's `distance` was measured from. */
export type DistanceReference = Readonly<{
  kind: 'anchor' | 'sol';
  id64: Id64;
  name: string;
}>;

/**
 * What a listed system says of itself, beside what Find works out for it
 * (./find-economy adds that). Every part may be missing.
 */
export type ExploreSystem = Readonly<{
  id64: Id64;
  name?: string;
  coords?: CoordsModel | null;
  distance?: number | null;
  population?: number | null;
  primaryEconomy?: string | null;
  secondaryEconomy?: string | null;
  security?: string | null;
  allegiance?: string | null;
  government?: string | null;
  is_colonised?: boolean | null;
  is_being_colonised?: boolean | null;
  main_star_type?: string | null;
  main_star_subtype?: string | null;
  body_count?: number | null;
  elw_count?: number | null;
  ww_count?: number | null;
  ammonia_count?: number | null;
  landable_count?: number | null;
  terraformable_count?: number | null;
  bio_signal_total?: number | null;
  geo_signal_total?: number | null;
  claim_status?:
    'free' | 'claim_ended_unknown' | 'inhabited' | 'being_claimed' | null;
  claim_station_seen_at?: string | null;
  distance_reference?: DistanceReference | null;
}>;

/**
 * Exclusive offset ceiling and navigable window applied to every mode: the
 * API counts and pages to 1,000 ("1,000+ found"), so the web app does too.
 */
export const FINDER_NAVIGATION_LIMIT = 1_000;
export const FINDER_PAGE_SIZE_MIN = 1;
export const FINDER_PAGE_SIZE_MAX = 50;
export const FINDER_PAGE_SIZE_DEFAULT = 50;

export type FinderPageTruncation = Readonly<{
  source: 'local-search';
  /** Sentinel-backed: true only when a 1,001st matching row existed. */
  total_is_capped: boolean;
  /**
   * False where the API answered the page before its matches were
   * counted (a slow count must not hold up the rows, nor fail them).
   * `total` is then only how many matches the page shows there to be:
   * its offset plus its rows. The count is asked for again with
   * `wait_for_count`. Absent or true: `total` is the count.
   */
  total_is_counted?: boolean;
}>;

/** One normalized page envelope; navigation copy derives only from this. */
export type FinderPageEnvelope = Readonly<{
  page_size: number;
  count: number;
  /** Raw response total (never above 1,000). */
  total: number;
  /**
   * `min(total, navigation_limit)`. For a full page whose matches were not
   * counted it is one more than the page reaches, so that the next page can
   * be asked for: whether there is one is not known.
   */
  navigable_total: number;
  offset: number;
  navigation_limit: number;
  truncation: FinderPageTruncation;
}>;

export type AutocompleteSystemsResponse = Omit<
  AutocompleteResponse,
  'results'
> & {
  readonly results: readonly AutocompleteSystem[];
};

export async function autocompleteSystems(
  query: string,
  signal?: AbortSignal,
): Promise<AutocompleteSystemsResponse> {
  const { data } = await autocompleteApiLocalAutocompleteGet({
    throwOnError: true,
    query: { q: query, limit: 10 },
    signal,
  });
  return {
    ...data,
    results: data.results.map((hit) => ({
      ...hit,
      id64: losslessId64(hit.id64),
    })),
  };
}

const nonNegativeInteger = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0;

/**
 * Copy the seven provenance fields from a response envelope. An envelope that
 * does not carry all seven yields `null`: a row without provenance is listed
 * but never enters a score comparison, which is the honest fallback.
 */

/** A search near Sol measures from Sol by name, whatever the anchor was called. */
export function distanceReferenceForAnchor(
  anchor: DistanceAnchor | null | undefined,
): DistanceReference | null {
  if (!anchor) return null;
  return anchor.id64 === SOL_ID64
    ? { kind: 'sol', id64: SOL_ID64, name: anchor.name || SOL_NAME }
    : { kind: 'anchor', id64: anchor.id64, name: anchor.name };
}

export function finderPageSize(
  value: number | undefined,
  fallback: number,
): number {
  return Number.isInteger(value) ? (value as number) : fallback;
}

export function pageEnvelope(
  pageSize: number,
  offset: number,
  count: number,
  total: number | undefined,
  truncation: FinderPageTruncation,
  /** An uncounted page that came back full: more may follow it. */
  moreMayFollow = false,
): FinderPageEnvelope {
  const rawTotal = nonNegativeInteger(total) ? total : count;
  return {
    page_size: pageSize,
    count,
    total: rawTotal,
    navigable_total: Math.min(
      moreMayFollow ? Math.max(rawTotal, offset + count) + 1 : rawTotal,
      FINDER_NAVIGATION_LIMIT,
    ),
    offset,
    navigation_limit: FINDER_NAVIGATION_LIMIT,
    truncation,
  };
}

/** True where a page's matches were not counted: its total is no count. */
export function pageIsUncounted(page: FinderPageEnvelope): boolean {
  return (
    page.truncation.source === 'local-search' &&
    page.truncation.total_is_counted === false
  );
}
