/**
 * The page of Find's results, and its part of the address.
 *
 * The address is the source of truth for the page shown: `page_size` and
 * `offset`. This module is pure: it parses and canonicalizes them, and
 * applies the one exclusive 1,000 navigation ceiling *from the address
 * alone, before any request is issued*.
 *
 * The colony types' Find (retired in step 8 of the ratings rebuild) also
 * kept `archetype`, `min-tier` and `weight` here. An address that still has
 * them is an old one: they are removed, and the page says so.
 */
import type { FinderPageEnvelope } from '$lib/api/client';

export type FinderRankingState = Readonly<{
  /** Facade `page_size`, integer 1..50; default 50. */
  pageSize: number;
  /** Non-negative integer below `NAVIGATION_LIMIT`. */
  offset: number;
}>;

export const PAGE_SIZE_MIN = 1;
export const PAGE_SIZE_MAX = 50;
export const DEFAULT_PAGE_SIZE = 50;
/**
 * Exclusive offset ceiling and navigable window, the same as the API
 * client's `FINDER_NAVIGATION_LIMIT`: Find counts and pages to 1,000.
 */
export const NAVIGATION_LIMIT = 1_000;

/** The page's own options. */
export const PAGE_URL_PARAMETERS = ['page_size', 'offset'] as const;
/** The colony types' Find's options: an old address may still have them. */
export const OLD_RANKING_URL_PARAMETERS = [
  'archetype',
  'min-tier',
  'weight',
] as const;
export const RANKING_URL_PARAMETERS = [
  ...OLD_RANKING_URL_PARAMETERS,
  ...PAGE_URL_PARAMETERS,
] as const;
export type RankingUrlParameter = (typeof RANKING_URL_PARAMETERS)[number];

/** Passive selection and detail-overlay parameters are independent of ranking. */
export const SELECTION_URL_PARAMETER = 'selected';
export const DETAIL_URL_PARAMETER = 'system';

export const DEFAULT_RANKING_STATE: FinderRankingState = Object.freeze({
  pageSize: DEFAULT_PAGE_SIZE,
  offset: 0,
});

const isInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value);

export function isValidPageSize(value: unknown): value is number {
  return isInteger(value) && value >= PAGE_SIZE_MIN && value <= PAGE_SIZE_MAX;
}

/** The last page-aligned offset that still addresses a row of `navigableTotal`. */
export function lastValidOffset(
  navigableTotal: number,
  pageSize: number,
): number {
  const size = isValidPageSize(pageSize) ? pageSize : DEFAULT_PAGE_SIZE;
  const total = Math.min(
    NAVIGATION_LIMIT,
    isInteger(navigableTotal) ? navigableTotal : 0,
  );
  if (total <= 0) return 0;
  return Math.floor((total - 1) / size) * size;
}

/**
 * A positive result set can shrink underneath a shared or restored page URL.
 * Return its last valid page, or null when no replacement is necessary. Zero
 * results are a genuine empty state, even when the requested offset is nonzero.
 *
 * Call only for the fresh envelope belonging to the active query; retained
 * placeholder rows must never replace the URL of a different request.
 */
export function lastPageCorrection(
  page: Pick<
    FinderPageEnvelope,
    'total' | 'navigable_total' | 'navigation_limit' | 'page_size' | 'offset'
  >,
): number | null {
  if (page.total <= 0) return null;
  const limit = Math.min(page.navigation_limit, NAVIGATION_LIMIT);
  const total = Math.min(page.total, page.navigable_total, limit);
  if (total <= 0) return null;
  const crossesWindow = total === limit && page.offset + page.page_size > limit;
  if (page.offset < total && !crossesWindow) return null;
  const offset = lastValidOffset(total, page.page_size);
  return offset === page.offset ? null : offset;
}

/**
 * Page size is 1..50 (default 50); offset is a non-negative integer below
 * the ceiling (an address at or beyond it canonicalizes to the last valid
 * page of the 1,000-row window before any request).
 */
export function normalizeRankingState(
  input: Partial<FinderRankingState> | null | undefined,
): FinderRankingState {
  const pageSize = isValidPageSize(input?.pageSize)
    ? input.pageSize
    : DEFAULT_PAGE_SIZE;
  const rawOffset = input?.offset;
  const offset =
    isInteger(rawOffset) && rawOffset >= 0
      ? rawOffset >= NAVIGATION_LIMIT
        ? lastValidOffset(NAVIGATION_LIMIT, pageSize)
        : rawOffset
      : 0;
  return { pageSize, offset };
}

// ---------------------------------------------------------------------------
// URL parsing
// ---------------------------------------------------------------------------

export type RankingUrlIssueReason =
  'unsupported' | 'duplicate' | 'invalid' | 'out-of-range';

export type RankingUrlIssue = Readonly<{
  parameter: RankingUrlParameter;
  reason: RankingUrlIssueReason;
  value: string;
}>;

export type ParsedRankingUrl = Readonly<{
  state: FinderRankingState;
  /** Non-blocking "unsupported link option" notices for the status region. */
  issues: readonly RankingUrlIssue[];
  /** True when serializing `state` reproduces the given parameters exactly. */
  canonical: boolean;
}>;

const INTEGER_TEXT = /^(0|[1-9]\d*)$/;

function single(
  params: URLSearchParams,
  name: RankingUrlParameter,
  issues: RankingUrlIssue[],
): string | null {
  const values = params.getAll(name);
  if (values.length === 0) return null;
  if (values.length > 1) {
    issues.push({
      parameter: name,
      reason: 'duplicate',
      value: values.join(','),
    });
    return null;
  }
  return values[0];
}

function parseIntegerParameter(
  params: URLSearchParams,
  name: RankingUrlParameter,
  issues: RankingUrlIssue[],
): { value: number; raw: string } | null {
  const raw = single(params, name, issues);
  if (raw === null) return null;
  if (!INTEGER_TEXT.test(raw)) {
    issues.push({ parameter: name, reason: 'invalid', value: raw });
    return null;
  }
  const value = Number(raw);
  // A decimal literal too large for a safe integer is simply "too large":
  // the caller applies its own out-of-range rule (page size → default,
  // offset → last valid page of the navigation window).
  return {
    value: Number.isSafeInteger(value) ? value : Number.POSITIVE_INFINITY,
    raw,
  };
}

export function parseRankingSearchParams(
  params: URLSearchParams,
): ParsedRankingUrl {
  const issues: RankingUrlIssue[] = [];

  // The colony types' Find's options are not kept.
  for (const parameter of OLD_RANKING_URL_PARAMETERS) {
    for (const value of params.getAll(parameter))
      issues.push({ parameter, reason: 'unsupported', value });
  }

  const pageSizeRaw = parseIntegerParameter(params, 'page_size', issues);
  let pageSize = DEFAULT_PAGE_SIZE;
  if (pageSizeRaw !== null) {
    if (isValidPageSize(pageSizeRaw.value)) pageSize = pageSizeRaw.value;
    else
      issues.push({
        parameter: 'page_size',
        reason: 'out-of-range',
        value: pageSizeRaw.raw,
      });
  }

  const offsetRaw = parseIntegerParameter(params, 'offset', issues);
  let offset = 0;
  if (offsetRaw !== null) {
    if (offsetRaw.value >= NAVIGATION_LIMIT) {
      issues.push({
        parameter: 'offset',
        reason: 'out-of-range',
        value: offsetRaw.raw,
      });
      offset = lastValidOffset(NAVIGATION_LIMIT, pageSize);
    } else {
      offset = offsetRaw.value;
    }
  }

  const state = normalizeRankingState({ pageSize, offset });
  const canonical =
    serializeRankingSearchParams(state, params).toString() ===
    params.toString();
  return { state, issues, canonical };
}

// ---------------------------------------------------------------------------
// URL serialization
// ---------------------------------------------------------------------------

function isRankingParameter(name: string): name is RankingUrlParameter {
  return (RANKING_URL_PARAMETERS as readonly string[]).includes(name);
}

/**
 * Serialize the page in canonical order (page_size, offset), then
 * `selected`, then `system`, then every unrelated parameter in its original
 * order. Defaults are omitted so one state always yields one URL; the
 * colony types' old options are left out.
 */
export function serializeRankingSearchParams(
  input: Partial<FinderRankingState>,
  base: URLSearchParams = new URLSearchParams(),
): URLSearchParams {
  const state = normalizeRankingState(input);
  const output = new URLSearchParams();
  if (state.pageSize !== DEFAULT_PAGE_SIZE)
    output.set('page_size', String(state.pageSize));
  if (state.offset !== 0) output.set('offset', String(state.offset));
  for (const passive of [SELECTION_URL_PARAMETER, DETAIL_URL_PARAMETER]) {
    for (const value of base.getAll(passive)) output.append(passive, value);
  }
  for (const [name, value] of base.entries()) {
    if (
      isRankingParameter(name) ||
      name === SELECTION_URL_PARAMETER ||
      name === DETAIL_URL_PARAMETER
    )
      continue;
    output.append(name, value);
  }
  return output;
}

/** Whether the address asks for a page of results. */
export function hasRankingSearchParams(params: URLSearchParams): boolean {
  return PAGE_URL_PARAMETERS.some((name) => params.has(name));
}

/**
 * Every ranking parameter removed; `selected`, `system` and unrelated
 * parameters preserved in their original order.
 */
export function stripRankingSearchParams(
  params: URLSearchParams,
): URLSearchParams {
  const output = new URLSearchParams();
  for (const [name, value] of params.entries()) {
    if (!isRankingParameter(name)) output.append(name, value);
  }
  return output;
}

// ---------------------------------------------------------------------------
// The page as the API is asked for it
// ---------------------------------------------------------------------------

export type AnchorCoordinates = Readonly<{
  x: number | null | undefined;
  y: number | null | undefined;
  z: number | null | undefined;
}>;

/** Wire window for one page: `limit` never crosses the navigation ceiling. */
export function rankingWireWindow(
  state: Pick<FinderRankingState, 'pageSize' | 'offset'>,
): { limit: number; offset: number } {
  const { pageSize, offset } = normalizeRankingState(state);
  return { limit: Math.min(pageSize, NAVIGATION_LIMIT - offset), offset };
}
