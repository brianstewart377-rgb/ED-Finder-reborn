/**
 * Find by economy: what the address says is asked for, and the request it
 * adds up to. Pure: nothing here reads the page or sends anything.
 *
 * The address carries three things for it:
 *
 *   by=economy            Find by economy, the only Find since the colony
 *                         types' Find was retired (ratings rebuild, step 8);
 *                         an address without it is an older one, and is
 *                         given it;
 *   economy=Refinery      one economy, or two for a pair, written
 *                         economy=HighTech+Tourism, in the order of
 *                         `ECONOMY_NAMES`; left out for none;
 *   order=purest          for one economy only; Strongest is left out.
 *
 * Where to look comes from what the address already had: the system searched
 * near (with its radius), or none (across the whole band); how far from
 * inhabited space; the body filters; the page.
 */
import type { EconomyFindRequest, EconomyName } from '$lib/api/client';
import type { BodyFilterValues } from './body-filters';
import {
  normalizeRankingState,
  rankingWireWindow,
  type AnchorCoordinates,
  type FinderRankingState,
} from './ranking-state';
import {
  normalizeReach,
  normalizeSearchRadius,
  type Reach,
  type SearchRadius,
} from './search-state';

export const FIND_BY_URL_PARAMETER = 'by';
export const FIND_BY_ECONOMY = 'economy';
export const ECONOMY_URL_PARAMETER = 'economy';
export const ECONOMY_ORDER_URL_PARAMETER = 'order';
export const ECONOMY_URL_PARAMETERS = [
  FIND_BY_URL_PARAMETER,
  ECONOMY_URL_PARAMETER,
  ECONOMY_ORDER_URL_PARAMETER,
] as const;

/** The seven economies a player builds for, in the API's own order. */
export const ECONOMY_NAMES = [
  'Agriculture',
  'Extraction',
  'HighTech',
  'Industrial',
  'Military',
  'Refinery',
  'Tourism',
] as const satisfies readonly EconomyName[];
/** For one economy: its strongest body first, or its purest market first. */
export const ECONOMY_ORDERS = ['strongest', 'purest'] as const;
export type EconomyOrder = (typeof ECONOMY_ORDERS)[number];
export const DEFAULT_ECONOMY_ORDER: EconomyOrder = 'strongest';
/** The API looks no further than this from a system. */
export const ECONOMY_SEARCH_RADIUS_CAP_LY = 250;

export type EconomyFindState = Readonly<{
  /** The new Find is the one shown. */
  on: boolean;
  /** None, one, or two (a pair), in the order of `ECONOMY_NAMES`. */
  economies: readonly EconomyName[];
  /** Kept as Strongest unless exactly one economy is asked for. */
  order: EconomyOrder;
}>;

export const NO_ECONOMY_FIND: EconomyFindState = {
  on: false,
  economies: [],
  order: DEFAULT_ECONOMY_ORDER,
};

export const isEconomyName = (value: unknown): value is EconomyName =>
  ECONOMY_NAMES.some((name) => name === value);

const isEconomyOrder = (value: unknown): value is EconomyOrder =>
  ECONOMY_ORDERS.some((order) => order === value);

/** At most two different economies, in the order of `ECONOMY_NAMES`. */
export function normalizeEconomies(
  values: readonly unknown[],
): readonly EconomyName[] {
  return ECONOMY_NAMES.filter((name) => values.includes(name)).slice(0, 2);
}

export function normalizeEconomyState(
  input: Partial<EconomyFindState> | null | undefined,
): EconomyFindState {
  const on = input?.on === true;
  if (!on) return NO_ECONOMY_FIND;
  const economies = normalizeEconomies(input?.economies ?? []);
  return {
    on,
    economies,
    order:
      economies.length === 1 && isEconomyOrder(input?.order)
        ? input.order
        : DEFAULT_ECONOMY_ORDER,
  };
}

export type ParsedEconomySearch = Readonly<{
  state: EconomyFindState;
  /** What the address said that could not be kept. */
  issues: readonly string[];
}>;

export function parseEconomySearchParams(
  params: URLSearchParams,
): ParsedEconomySearch {
  const issues: string[] = [];
  const by = params.getAll(FIND_BY_URL_PARAMETER);
  if (by.length && !(by.length === 1 && by[0] === FIND_BY_ECONOMY))
    issues.push('The "by" link option was not understood.');
  // Find by economy is the only Find: an address without "by=economy" (one
  // saved before step 8 of the ratings rebuild) opens it too.
  const on = true;
  const named = params.getAll(ECONOMY_URL_PARAMETER);
  const orders = params.getAll(ECONOMY_ORDER_URL_PARAMETER);
  // A pair is two names with a plus between them, which an address reads
  // as a space. A comma is taken too, and written back as the plus; so is
  // more than one of either between the names.
  const asked =
    named.length === 1 ? named[0].split(/[ ,]+/u).filter(Boolean) : [];
  const economies = normalizeEconomies(asked);
  // A name that is not an economy, one given twice, or more than two. Two in
  // another order than a pair's one address has are put right without a word.
  const understood =
    named.length === 1 &&
    asked.length >= 1 &&
    asked.length <= 2 &&
    asked.every(isEconomyName) &&
    new Set(asked).size === asked.length;
  if (named.length && !understood)
    issues.push('The economy link option was not understood.');
  let order = DEFAULT_ECONOMY_ORDER;
  if (orders.length) {
    if (
      orders.length === 1 &&
      isEconomyOrder(orders[0]) &&
      economies.length === 1
    )
      order = orders[0];
    else issues.push('The order link option does not go with this search.');
  }
  return { state: { on, economies, order }, issues };
}

/**
 * The address for a state: its three options first (those that are not the
 * default), then every other option in the order it had. One state, one
 * address.
 */
export function serializeEconomySearchParams(
  input: Partial<EconomyFindState> | null | undefined,
  base: URLSearchParams = new URLSearchParams(),
): URLSearchParams {
  const state = normalizeEconomyState(input);
  const output = new URLSearchParams();
  if (state.on) {
    output.set(FIND_BY_URL_PARAMETER, FIND_BY_ECONOMY);
    if (state.economies.length)
      output.set(ECONOMY_URL_PARAMETER, state.economies.join(' '));
    if (state.order !== DEFAULT_ECONOMY_ORDER)
      output.set(ECONOMY_ORDER_URL_PARAMETER, state.order);
  }
  for (const [name, value] of base.entries()) {
    if (ECONOMY_URL_PARAMETERS.some((own) => own === name)) continue;
    output.append(name, value);
  }
  return output;
}

/** The radius a search near a system is made with: the API's limit at most. */
export function economySearchRadius(radius: SearchRadius): SearchRadius {
  return normalizeSearchRadius(
    Math.min(normalizeSearchRadius(radius), ECONOMY_SEARCH_RADIUS_CAP_LY),
  );
}

export type EconomyFinderRequest = Readonly<{
  kind: 'economy';
  request: EconomyFindRequest;
  /**
   * The page size of the address. Near the 1,000th result the size asked of
   * the API is cut short; Previous and Next keep stepping by this.
   */
  pageSize: number;
}>;

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * The request a state adds up to. Near a system where there is one with
 * usable coordinates; across the band where there is none.
 */
export function selectEconomyRequest(
  input: Partial<EconomyFindState>,
  paging: Pick<FinderRankingState, 'pageSize' | 'offset'>,
  anchor: AnchorCoordinates | null | undefined,
  options: {
    radius?: SearchRadius;
    reach?: Reach;
    bodyFilters?: BodyFilterValues;
    /** Only the systems that can be claimed now. */
    claimable?: boolean;
  } = {},
): EconomyFinderRequest {
  const state = normalizeEconomyState({ ...input, on: true });
  const window = rankingWireWindow(paging);
  const near =
    anchor && finite(anchor.x) && finite(anchor.y) && finite(anchor.z)
      ? { x: anchor.x, y: anchor.y, z: anchor.z }
      : null;
  const filters = options.bodyFilters ?? {};
  const request: EconomyFindRequest = {
    scope: near ? 'near' : 'band',
    economies: [...state.economies],
    ...(state.economies.length === 1 ? { order: state.order } : {}),
    ...(near
      ? {
          reference_coords: near,
          radius_ly: economySearchRadius(
            options.radius ?? normalizeSearchRadius(undefined),
          ),
        }
      : {}),
    reach_ly: normalizeReach(options.reach),
    ...(options.claimable ? { claimable: true } : {}),
    ...(Object.keys(filters).length ? { body_filters: filters } : {}),
    size: window.limit,
    from: window.offset,
  };
  return {
    kind: 'economy',
    request,
    pageSize: normalizeRankingState(paging).pageSize,
  };
}
