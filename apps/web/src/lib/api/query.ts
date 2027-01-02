import { QueryClient } from '@tanstack/svelte-query';
import type { Id64 } from '$lib/domain/id64';
import type {
  CatalogueViewportRequest,
  DistanceAnchor,
  EconomyFindRequest,
  EconomiesQuestion,
  MiningQuestion,
} from './client';

/**
 * Stable fingerprint of the committed anchor's identity. Two anchors with the
 * same coordinates but different identities (a renamed system, or two
 * catalogue entries at one position) must never share cached normalized rows,
 * because the facade stamps every row's `distance_reference` from it.
 */
const anchorIdentity = (anchor: DistanceAnchor | null | undefined): string =>
  anchor ? `${anchor.id64}:${anchor.name}` : '';

export const queryKeys = {
  all: ['ed-finder'] as const,
  auth: () => [...queryKeys.all, 'auth'] as const,
  /** What has changed of the account's: the beat. */
  changes: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'changes'] as const,
  /** Where the account was last seen, by its plugin or its journals. */
  lastSeen: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'last-seen'] as const,
  /** The systems the account has claimed; `planned` are the browser's plans. */
  colonies: (accountId: string, planned: readonly string[]) =>
    [...queryKeys.auth(), accountId, 'colonies', planned.join(',')] as const,
  /** The trips the account is planning. */
  tripsAhead: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'trips-ahead'] as const,
  /** The stops the account has sent to EDMC. */
  myRoute: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'route'] as const,
  /** Where the account's own fleet carriers are. */
  carriers: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'carriers'] as const,
  /** The account's builds and claims, for the front page. */
  haulNow: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'haul-now'] as const,
  /** The deliveries to one build, as they stood at its newest reading. */
  haulPace: (accountId: string, marketId: number, readAt: string) =>
    [...queryKeys.auth(), accountId, 'haul-pace', marketId, readAt] as const,
  /** What is new since the account was last on the front page. */
  lastVisit: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'last-visit'] as const,
  /** The places to mine for merits near a system, for a power. */
  mining: (
    accountId: string,
    { power, near, reach, pad, hold, how, goal }: MiningQuestion,
  ) =>
    [
      ...queryKeys.auth(),
      accountId,
      'mining',
      power,
      near,
      reach,
      pad,
      hold,
      how,
      goal,
    ] as const,
  /** What the account's own mining runs gave, and its own rates. */
  myMining: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'my-mining'] as const,
  myMiningRuns: (accountId: string) =>
    [...queryKeys.myMining(accountId), 'runs'] as const,
  myMiningRates: (accountId: string) =>
    [...queryKeys.myMining(accountId), 'rates'] as const,
  /** What the account has not sold yet, by its journals. */
  mySamples: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'my-samples'] as const,
  /** Where it can be sold, from where the commander who carries it was last
   * seen: that system, so that it is asked again once they are elsewhere. */
  whereToSell: (
    accountId: string,
    commander: string | null,
    from: string | null,
  ) =>
    [...queryKeys.auth(), accountId, 'where-to-sell', commander, from] as const,
  /** What the account has done in each of some systems, by its journals. */
  systemsHistory: (accountId: string, systems: readonly string[]) =>
    [
      ...queryKeys.auth(),
      accountId,
      'systems-history',
      systems.join(','),
    ] as const,
  /** The days of the account's flight log. */
  flightDays: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'flight-days'] as const,
  /** The named trips of one of the account's commanders, or of all of them;
   *  and one trip. */
  trips: (accountId: string, commanderId: string | null) =>
    [...queryKeys.auth(), accountId, 'trips', commanderId] as const,
  trip: (accountId: string, tripId: string, timeZone: string) =>
    [...queryKeys.auth(), accountId, 'trip', tripId, timeZone] as const,
  flightDay: (
    accountId: string,
    commanderId: string | null,
    day: string,
    timeZone: string,
  ) =>
    [
      ...queryKeys.auth(),
      accountId,
      'flight-day',
      commanderId,
      day,
      timeZone,
    ] as const,
  /** One system by the account's journals: the visits, and body by body. */
  journalFirsts: (accountId: string, id64: Id64) =>
    [...queryKeys.auth(), accountId, 'journal-firsts', id64] as const,
  /** What lives in one system, less what the account has sampled there. */
  systemLife: (accountId: string, id64: string) =>
    [...queryKeys.auth(), accountId, 'system-life', id64] as const,
  /** All of the account's own notes and bookmarks on systems. */
  systemNotes: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'system-notes'] as const,
  /** The account's own systems with their factions. */
  myFactions: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'factions'] as const,
  /** The last weeks of one of them. */
  factionHistory: (accountId: string, id64: Id64) =>
    [...queryKeys.auth(), accountId, 'factions', id64] as const,
  /** How many people live in one of them, and since when that is counted. */
  populationSince: (accountId: string, id64: Id64) =>
    [...queryKeys.auth(), accountId, 'population-since', id64] as const,
  /** The same of all of them, for Build's list. */
  myPopulation: (accountId: string) =>
    [...queryKeys.auth(), accountId, 'population-since'] as const,
  /** What the ports of one system really are: the System page and Plan. */
  systemPorts: (id64: Id64) =>
    [...queryKeys.all, 'system', id64, 'ports'] as const,
  health: () => [...queryKeys.all, 'health'] as const,
  system: (id64: Id64) => [...queryKeys.all, 'system', id64] as const,
  /** Who runs the system, and its other factions. */
  systemFactions: (id64: Id64) =>
    [...queryKeys.all, 'system', id64, 'factions'] as const,
  /**
   * The builder's list of one system's bodies (temperatures, predicted ground
   * slots), shared by the Colony Planner and Inspect's System Map.
   */
  planBodies: (systemId: string) =>
    [...queryKeys.all, 'plan-bodies', systemId] as const,
  /** The system route alone: its name and body counts. */
  systemSummary: (id64: Id64 | null) =>
    [...queryKeys.all, 'system-summary', id64] as const,
  /** Whether each of some systems can be claimed, and from where. */
  canClaim: (systems: readonly string[]) =>
    [...queryKeys.all, 'can-claim', systems.join(',')] as const,
  /** The places in reach that sell a claim on one system. */
  claimPlaces: (id64: string) =>
    [...queryKeys.all, 'can-claim', 'places', id64] as const,
  /** What a claim on one system opens. */
  claimOpens: (id64: string) =>
    [...queryKeys.all, 'can-claim', 'opens', id64] as const,
  /** Every economy a body of one system suits (Find's facts), with what is asked
   *  for beside them; the member's own counts last. */
  systemEconomies: (
    id64: Id64,
    { economies = [], order, ground_slots }: EconomiesQuestion = {},
  ) =>
    [
      ...queryKeys.all,
      'system',
      id64,
      'economies',
      economies.join('+'),
      order ?? null,
      ground_slots ?? null,
    ] as const,
  autocomplete: (query: string) =>
    [...queryKeys.all, 'explore', 'autocomplete', query] as const,
  /**
   * Find by economy: the request as sent, the system searched near (its
   * rows' distances are from it), and the page size of the address.
   */
  findByEconomy: (
    request: EconomyFindRequest,
    anchor: DistanceAnchor | null = null,
    pageSize: number | null = null,
  ) =>
    [
      ...queryKeys.all,
      'explore',
      'by-economy',
      JSON.stringify(request),
      anchorIdentity(anchor),
      pageSize ?? request.size ?? null,
    ] as const,
  catalogueViewport: (request: CatalogueViewportRequest) =>
    [
      ...queryKeys.all,
      'map',
      'catalogue-stars',
      JSON.stringify(request),
    ] as const,
  commanderTravel: (accountId: string, request: CatalogueViewportRequest) =>
    [
      ...queryKeys.all,
      'map',
      'commander-history',
      accountId,
      JSON.stringify(request),
    ] as const,
  compare: (id64s: readonly Id64[]) =>
    [...queryKeys.all, 'compare', ...id64s] as const,
};

/** The one application query client; feature providers should reuse this root. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 300_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
    mutations: { retry: 0 },
  },
});
