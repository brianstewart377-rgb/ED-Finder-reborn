// Find by economy: the systems in order for one economy, a pair or none,
// each with its card (the body to build on, and the numbers the game's rules
// give it). The API's POST /api/find/economy; and one system's economies,
// GET /api/find/economy/system/{id64}, for Inspect and Compare. Offered to the
// app through ./client, like everything in this folder.
import type {
  BuildBody,
  BuildEconomy,
  BuildPlace,
  CardBody,
  CardItem,
  CardNumbers,
  CardOtherEconomy,
  CardPick,
  CardRoom,
  CardWay,
  EconomyCard,
  EconomySearchRequest,
  EconomySearchResponse,
  EconomySearchRow,
  EconomySystemResponse,
  RuleExplanation,
  WhereToBuild,
} from './generated/types.gen';
import {
  findByEconomyApiFindEconomyPost,
  findEconomySystemApiFindEconomySystemId64Get,
  findEconomySystemByCountsApiFindEconomySystemId64Post,
} from './generated/sdk.gen';
import { parseId64, type Id64 } from '@ed-finder/api-client/id64';
import {
  distanceReferenceForAnchor,
  finderPageSize,
  FINDER_PAGE_SIZE_DEFAULT,
  FINDER_PAGE_SIZE_MAX,
  FINDER_PAGE_SIZE_MIN,
  pageEnvelope,
  type DistanceAnchor,
  type ExploreSystem,
  type FinderPageEnvelope,
} from './find';
import { losslessId64 } from './values';

export type EconomyFindRequest = EconomySearchRequest;
export type EconomyName = EconomySearchRequest['economies'][number];
/** The order an answer is in: for one economy, a pair, or none. */
export type EconomyFindOrder = EconomySearchResponse['order'];
export type {
  CardBody as EconomyCardBody,
  CardItem as EconomyCardItem,
  CardNumbers as EconomyCardNumbers,
  CardOtherEconomy as EconomyCardOtherEconomy,
  CardPick as EconomyCardPick,
  CardRoom as EconomyCardRoom,
  CardWay as EconomyCardWay,
  BuildBody,
  BuildEconomy,
  BuildPlace,
  EconomyCard,
  RuleExplanation as EconomyRule,
  WhereToBuild,
};

/** What put a system below the one before it, where the rules call them equal. */
export type EconomyLevel = NonNullable<EconomySearchRow['level_with_previous']>;

/**
 * One system of an answer: a row the page can list, select and show on the
 * map like any other, with what the new search adds to it.
 */
export type EconomySystem = ExploreSystem &
  Readonly<{
    /** Its stars, planets and moons that are known. */
    bodies_known: number;
    /** Predicted ground slots, all its bodies together. */
    ground_slots: number;
    /** Across the band: its place in the ranked list, 1 for the best. */
    place: number | null;
    level_with_previous: EconomyLevel | null;
    /** None on a page too big for cards; the page never asks for one. */
    card: EconomyCard | null;
  }>;

/** What an answer was asked for and read from, kept beside its rows. */
export type EconomyFindContext = Readonly<{
  scope: EconomySearchResponse['scope'];
  economies: readonly EconomyName[];
  order: EconomyFindOrder;
  radius_ly: number | null;
  reach_ly: EconomySearchResponse['reach_ly'];
  facts: EconomySearchResponse['facts'];
  /** Across the band: how deep the ranked list goes. */
  lists: EconomySearchResponse['lists'] | null;
  /** Only what can be claimed now: when that was worked out. None for a
   *  search of every system. */
  claimable: EconomySearchResponse['claimable'] | null;
  /** Each rule the cards cite, in words. */
  rules: Readonly<Record<string, RuleExplanation>>;
  /** The guide's pages for what a card says beside its numbers. */
  guide_pages: Readonly<Record<string, readonly number[]>>;
}>;

export type EconomyFindResponse = Readonly<{
  results: readonly EconomySystem[];
  page: FinderPageEnvelope;
  economy: EconomyFindContext;
}>;

const CLAIM_STATES = [
  'free',
  'claim_ended_unknown',
  'inhabited',
  'being_claimed',
] as const;
type ClaimState = (typeof CLAIM_STATES)[number];
const claimState = (value: unknown): ClaimState | null =>
  CLAIM_STATES.find((state) => state === value) ?? null;

function facadePageSize(
  request: EconomyFindRequest,
  pageSize: number | undefined,
): number {
  if (pageSize === undefined)
    return finderPageSize(request.size, FINDER_PAGE_SIZE_DEFAULT);
  if (
    !Number.isInteger(pageSize) ||
    pageSize < FINDER_PAGE_SIZE_MIN ||
    pageSize > FINDER_PAGE_SIZE_MAX
  )
    throw new RangeError(
      `page_size must be an integer from ${FINDER_PAGE_SIZE_MIN} to ${FINDER_PAGE_SIZE_MAX}`,
    );
  return pageSize;
}

/**
 * Put an answer of the economy search into the shape the Find page lists.
 * `reference` is the system searched near, where there is one; `pageSize`
 * the page size of the address, where the size asked of the API was cut
 * short near the 1,000th result.
 */
export function normalizeEconomyResponse(
  data: EconomySearchResponse,
  request: EconomyFindRequest,
  reference: DistanceAnchor | null = null,
  pageSize?: number,
): EconomyFindResponse {
  const size = facadePageSize(request, pageSize);
  const distanceReference = request.reference_coords
    ? distanceReferenceForAnchor(reference)
    : null;
  const results = data.results.map((row): EconomySystem => ({
    id64: losslessId64(row.id64),
    name: row.name,
    coords: row.coords,
    distance: row.distance ?? undefined,
    main_star_type: row.main_star ?? null,
    claim_status: claimState(row.claim_status),
    claim_station_seen_at: row.claim_station_seen_at ?? null,
    body_count: row.body_count ?? undefined,
    elw_count: row.elw_count ?? undefined,
    ww_count: row.ww_count ?? undefined,
    ammonia_count: row.ammonia_count ?? undefined,
    landable_count: row.landable_count ?? undefined,
    terraformable_count: row.terraformable_count ?? undefined,
    bio_signal_total: row.bio_signal_total ?? undefined,
    geo_signal_total: row.geo_signal_total ?? undefined,
    distance_reference:
      typeof row.distance === 'number' ? distanceReference : null,
    bodies_known: row.bodies_known,
    ground_slots: row.ground_slots,
    place: row.place ?? null,
    level_with_previous: row.level_with_previous ?? null,
    card: row.card ?? null,
  }));
  // The API answered the page before its matches were counted.
  const uncounted = data.total_is_counted === false;
  return {
    results,
    page: pageEnvelope(
      size,
      finderPageSize(request.from, 0),
      results.length,
      data.total,
      {
        source: 'local-search',
        total_is_capped: data.total_is_capped === true,
        ...(uncounted ? { total_is_counted: false } : {}),
      },
      uncounted &&
        results.length > 0 &&
        results.length >= finderPageSize(request.size, size),
    ),
    economy: {
      scope: data.scope,
      economies: data.economies,
      order: data.order,
      radius_ly: data.radius_ly ?? null,
      reach_ly: data.reach_ly,
      facts: data.facts,
      lists: data.lists ?? null,
      claimable: data.claimable ?? null,
      rules: data.rules ?? {},
      guide_pages: data.guide_pages ?? {},
    },
  };
}

export async function findByEconomy(
  request: EconomyFindRequest,
  signal?: AbortSignal,
  reference: DistanceAnchor | null = null,
  pageSize?: number,
): Promise<EconomyFindResponse> {
  // Checked before it is sent, so a bad page size never reaches the API.
  const size = facadePageSize(request, pageSize);
  const { data } = await findByEconomyApiFindEconomyPost({
    throwOnError: true,
    body: request,
    signal,
  });
  return normalizeEconomyResponse(data, request, reference, size);
}

/**
 * One system's economies, for its own page (Inspect) and for Compare: every
 * economy a body of it suits, strongest first, each with its best body and
 * numbers, as a card has them. `context` is what "Why here?" and the words
 * need, as a search's answer gives them, with no economy asked for.
 */
export type SystemEconomies = Readonly<{
  id64: Id64;
  card: EconomyCard;
  /** Find's own card of the system for the economies and the order asked for:
   *  what a search for them shows. None where they were not asked for. */
  asked: EconomyCard | null;
  /** Where to build each economy: another order than the card's, which goes by
   *  the biggest number. */
  where: WhereToBuild;
  context: Pick<
    EconomyFindContext,
    'economies' | 'facts' | 'rules' | 'guide_pages'
  >;
}>;

export function normalizeSystemEconomies(
  data: EconomySystemResponse,
): SystemEconomies {
  return {
    id64: losslessId64(data.id64),
    card: data.card,
    asked: data.asked ?? null,
    where: data.where_to_build,
    context: {
      economies: [],
      facts: data.facts,
      rules: data.rules ?? {},
      guide_pages: data.guide_pages ?? {},
    },
  };
}

/** What can be asked of one system beside its seven economies. */
export type EconomiesQuestion = Readonly<{
  /** One with its order, or a pair: Find's own card for them. */
  economies?: readonly EconomyName[];
  order?: 'strongest' | 'purest';
  /** The ground slots the member counted in the game, by the body's id: every
   *  number then goes by those. */
  ground_slots?: Readonly<Record<string, number>>;
}>;

/**
 * `GET /api/find/economy/system/{id64}` (or `POST`, with counts), through the configured generated
 * client so the id64 stays a lossless decimal string. A system Find keeps no
 * facts for (beyond 500 ly of inhabited space) answers 404.
 */
export async function getSystemEconomies(
  id64: Id64,
  signal?: AbortSignal,
  { economies = [], order, ground_slots }: EconomiesQuestion = {},
): Promise<SystemEconomies> {
  const path = { id64: parseId64(id64) as unknown as number };
  const asked = { economies: [...economies], ...(order ? { order } : {}) };
  const { data } = ground_slots
    ? await findEconomySystemByCountsApiFindEconomySystemId64Post({
        path,
        body: { ...asked, ground_slots },
        throwOnError: true,
        signal,
      })
    : await findEconomySystemApiFindEconomySystemId64Get({
        path,
        ...(economies.length ? { query: asked } : {}),
        throwOnError: true,
        signal,
      });
  if (!data) throw new Error('Empty system economies response');
  const answer = normalizeSystemEconomies(data);
  if (answer.id64 !== id64)
    throw new Error('System economies identity mismatch');
  return answer;
}
