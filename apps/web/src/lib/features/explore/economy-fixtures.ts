// Test support: answers the live site gave a signed-out visitor to Find by
// economy on 3 December 2026 (cypress/fixtures/journeys/economy-*.json),
// each with the request that got it, read the way the page's own API helper
// reads an answer; and one system's economies, as it answered on 5 December
// (GET /api/find/economy/system/{id64}). The browser journeys play some of
// the same files back.
//
// The files are the answers as sent, re-indented by Prettier: no value in
// them was changed. Where a test needs something no recorded answer holds,
// it says beside the change what it changed and why.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseLosslessJson } from '@ed-finder/api-client/lossless-json';
import { parseId64 } from '$lib/domain/id64';
import {
  normalizeEconomyResponse,
  normalizeSystemEconomies,
  SOL_ID64,
  type DistanceAnchor,
  type EconomyFindRequest,
  type EconomyFindResponse,
  type SystemEconomies,
} from '$lib/api/client';
import type { EconomySystemResponse } from '$lib/api/generated/types.gen';

// Tests run from the web app's folder, as the design kit's test relies on.
const ANSWERS = resolve(process.cwd(), 'cypress/fixtures/journeys');

export const SOL: DistanceAnchor = { id64: SOL_ID64, name: 'Sol' };
// Colonia, 22,000 LY from Sol: the systems around it are less explored, so
// an answer there has a system only some of whose bodies are known.
export const COLONIA: DistanceAnchor = {
  id64: parseId64('3238296097059'),
  name: 'Colonia',
};
const AT_COLONIA = { x: -9530.5, y: -910.28125, z: 19808.125 } as const;
const NEAR_SOL = {
  scope: 'near',
  reference_coords: { x: 0, y: 0, z: 0 },
  radius_ly: 250,
  reach_ly: 250,
  size: 10,
  from: 0,
} as const satisfies Partial<EconomyFindRequest>;

/** Each recorded answer's request: what the page sends for that search. */
export const RECORDED = {
  'refinery-near-sol': {
    ...NEAR_SOL,
    economies: ['Refinery'],
    order: 'strongest',
  },
  'refinery-purest-near-sol': {
    ...NEAR_SOL,
    economies: ['Refinery'],
    order: 'purest',
  },
  'agriculture-near-sol': {
    ...NEAR_SOL,
    economies: ['Agriculture'],
    order: 'strongest',
  },
  'industrial-refinery-near-sol': {
    ...NEAR_SOL,
    economies: ['Industrial', 'Refinery'],
  },
  'none-near-sol': { ...NEAR_SOL, economies: [] },
  'none-band': {
    scope: 'band',
    economies: [],
    reach_ly: 250,
    size: 10,
    from: 0,
  },
  'refinery-band': {
    scope: 'band',
    economies: ['Refinery'],
    order: 'strongest',
    reach_ly: 250,
    size: 10,
    from: 0,
  },
  // Five systems each: kinds of body and of card the ones above do not hold.
  // Ammonia worlds: a pure pair with nothing to land on.
  'hightech-tourism-band': {
    scope: 'band',
    economies: ['HighTech', 'Tourism'],
    reach_ly: 250,
    size: 5,
    from: 0,
  },
  // Water worlds, with the guide's measured populations, and a black hole.
  'tourism-purest-band': {
    scope: 'band',
    economies: ['Tourism'],
    order: 'purest',
    reach_ly: 250,
    size: 5,
    from: 0,
  },
  // One of its five systems has bodies nobody has found yet.
  'agriculture-near-colonia': {
    scope: 'near',
    reference_coords: AT_COLONIA,
    radius_ly: 250,
    reach_ly: 250,
    economies: ['Agriculture'],
    order: 'strongest',
    size: 5,
    from: 0,
  },
} as const satisfies Record<string, EconomyFindRequest>;
export type RecordedName = keyof typeof RECORDED;
export const RECORDED_NAMES = Object.keys(RECORDED) as RecordedName[];

/** A search the live site found nothing for: nine Earth-like worlds. */
export const NOTHING_FOUND = {
  name: 'refinery-near-sol-nine-earth-likes',
  request: {
    ...NEAR_SOL,
    economies: ['Refinery'],
    order: 'strongest',
    body_filters: { elw_count: { min: 9 } },
  },
} as const satisfies { name: string; request: EconomyFindRequest };

/** A recorded answer as the site sent it. */
export const recordedText = (
  name: RecordedName | typeof NOTHING_FOUND.name,
): string => readFileSync(resolve(ANSWERS, `economy-${name}.json`), 'utf8');

type Answer = Parameters<typeof normalizeEconomyResponse>[0];

/** The system a recorded search was near, if it was near one. */
const nearOf = (request: EconomyFindRequest): DistanceAnchor | null =>
  request.scope !== 'near'
    ? null
    : request.reference_coords?.x === AT_COLONIA.x
      ? COLONIA
      : SOL;

function read(
  name: RecordedName | typeof NOTHING_FOUND.name,
  request: EconomyFindRequest,
): EconomyFindResponse {
  return normalizeEconomyResponse(
    parseLosslessJson(recordedText(name)) as Answer,
    request,
    nearOf(request),
  );
}

/** A recorded answer as the page's API helper hands it to the page. */
export const recorded = (name: RecordedName): EconomyFindResponse =>
  read(name, RECORDED[name]);

/**
 * A recorded answer as the API sends a page before its matches are counted,
 * which it does when the count takes too long: the same rows, the total
 * only how far this page reaches, and marked as not counted. The live site
 * counted every search recorded here, so this one is made from a recording.
 */
export function recordedBeforeItsCount(
  name: RecordedName,
): EconomyFindResponse {
  const request: EconomyFindRequest = RECORDED[name];
  const answer = parseLosslessJson(recordedText(name)) as Answer;
  return normalizeEconomyResponse(
    {
      ...answer,
      total: (request.from ?? 0) + answer.results.length,
      total_is_capped: false,
      total_is_counted: false,
    },
    request,
    nearOf(request),
  );
}

/** The answer with no systems in it, the same way. */
export const recordedNothing = (): EconomyFindResponse =>
  read(NOTHING_FOUND.name, NOTHING_FOUND.request);

/**
 * The recorded answer to a request, as the live site would answer the page:
 * a search nothing was recorded for is an error in the test that made it.
 */
export function answerTo(request: EconomyFindRequest): EconomyFindResponse {
  const same = (other: EconomyFindRequest) =>
    JSON.stringify(sorted(other)) === JSON.stringify(sorted(request));
  if (same(NOTHING_FOUND.request)) return recordedNothing();
  const name = RECORDED_NAMES.find((candidate) => same(RECORDED[candidate]));
  if (!name)
    throw new Error(
      `No recorded answer for this search: ${JSON.stringify(request)}`,
    );
  return recorded(name);
}

/** An object with its keys in order, all the way down, for comparing. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, inner]) => [key, sorted(inner)]),
    );
  return value;
}

/**
 * One system's economies as the live site answered on 5 December 2026,
 * recorded under cypress/fixtures/journeys (`sol-economies.json`,
 * `lp-634-1/economies.json` and the like), read the way the page's own API
 * helper reads it.
 */
export const recordedSystemEconomies = (file: string): SystemEconomies =>
  normalizeSystemEconomies(
    parseLosslessJson(
      readFileSync(resolve(ANSWERS, file), 'utf8'),
    ) as EconomySystemResponse,
  );
