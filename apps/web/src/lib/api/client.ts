/**
 * Application API facade.
 *
 * V3 boundary (issue #579, docs/development/v3-application-stack-decision.md):
 *   FastAPI/OpenAPI
 *     -> generated Hey API SDK operations   (authoritative transport for ordinary ops)
 *       -> this handwritten facade          (application normalization)
 *         -> Svelte components               (import ONLY this facade)
 *
 * Ordinary API operations delegate to the generated Hey API SDK. The generated
 * `client` is configured here (once) so every operation carries the application
 * normalization the raw SDK does not:
 *   - same-origin `credentials: 'include'`;
 *   - lossless Id64 preservation BEFORE the SDK's `JSON.parse` can round a token;
 *   - structured `ApiError` on any non-2xx / transport failure.
 * Application-shaped concerns (system-envelope unwrapping) stay here in the
 * facade.
 *
 * Components never import generated modules directly
 * (tests/test_svelte_generated_client_boundary.py).
 */
import { ApiError } from '@ed-finder/api-client/core';
import { parseLosslessJson } from '@ed-finder/api-client/lossless-json';

import { client } from './generated/client.gen';
import { hear, sayWhose } from './shown-for';

export type {
  BodyFilters,
  BodyV1,
  RingV1,
  StationV1,
  SystemV1,
  VerifiedCommanderResponse,
  V3JournalImportRequest,
  V3VerifiedImportReceipt,
  EconomyItemV1,
  EconomyNoteV1,
  EconomyV1,
  JournalBodyFact,
  JournalBodyDone,
  JournalBodyFirsts,
  JournalFlightDay,
  JournalFlightDays,
  JournalFlightDeath,
  JournalFlightHole,
  JournalFlightStop,
  JournalTrip,
  JournalTripDays,
  JournalTripFlown,
  JournalTripNew,
  JournalTrips,
  JournalTripStop,
  JournalSystemFirsts,
  JournalCommanderVisits,
  JournalSystemsHistory,
  PlanBodiesV1,
  PlanBodyChoicesV1,
  PlanBodyChoiceV1,
  PlanBodyV1,
  PlanCargoFirstPortV1,
  PlanCargoFiguresV1,
  PlanCargoGoodV1,
  PlanCargoSiteV1,
  PlanCargoV1,
  PlanCatalogueV1,
  PlanGoodV1,
  PlanGoodsReadV1,
  PlanMarketOpenersV1,
  PlanPortGoodsV1,
  PlanCheckV1,
  PlanEconomiesV1,
  PlanEvaluationV1,
  PlanFacilityV1,
  PlanInvalidV1,
  PlanKeepFreeV1,
  PlanIssueV1,
  PlanCannotProposeV1,
  PlanProposalV1,
  PlanProposalsV1,
  PlanProposeRequestV1,
  PlanProposedSiteV1,
  PlanProposedTargetV1,
  PlanTakenDownV1,
  PlanTargetV1,
  PlanRequestV1,
  PlanSellV1,
  PlanSellWayV1,
  PlanRuleExplanationV1,
  PlanSiteV1,
  PlanStepV1,
  PlanSummaryV1,
  PlanSystemBeltV1,
  PlanSystemBodyV1,
  PlanStatsV1,
  PlanTotalsV1,
  PortEconomyV1,
} from './generated/types.gen';

function requestPathname(url: string): string {
  try {
    return new URL(url, 'https://ed-finder.invalid').pathname;
  } catch {
    return url;
  }
}

// Configure the generated client once with the application transport contract.
// The app is served same-origin (nginx proxies `/api`); we pin an absolute
// same-origin base because the generated client builds `new Request(url)`
// before dispatch, and the platform URL parser rejects a bare relative path
// outside a document base (undici in Node, and any non-browser runtime).
// In the browser this resolves to the current origin — identical to the
// relative path — so cookies stay first-party under `credentials: 'include'`.
client.setConfig({
  baseUrl: typeof window === 'undefined' ? '' : window.location.origin,
  credentials: 'include',
});

client.interceptors.request.use((request) => {
  sayWhose(request);
  return request;
});

// Lossless Id64 lane: re-serialise the JSON body with identifier fields already
// projected to decimal strings, BEFORE the SDK's `JSON.parse` can round an
// id64 token past Number.MAX_SAFE_INTEGER.
client.interceptors.response.use(async (response) => {
  hear(response);
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('json')) return response;
  const text = await response.text();
  if (!text) return response;
  let body: string;
  try {
    body = JSON.stringify(parseLosslessJson(text));
  } catch {
    body = text;
  }
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
});

// Structured, uniform application errors.
client.interceptors.error.use((error, response, request) => {
  if (error instanceof ApiError) return error;
  const status = response?.status ?? 0;
  const path = request ? requestPathname(request.url) : '';
  return new ApiError(status, path, error);
});

// The parts of this file that stand by themselves live in files of their
// own; the app still reaches them through here.
export * from './auth';
export * from './can-claim';
export * from './carrier-link';
export * from './changes';
export * from './exobiology';
export * from './factions';
export * from './find';
export * from './find-economy';
export * from './journal';
export * from './last-visit';
export * from './map';
export * from './members';
export * from './my-data';
export * from './phones';
export * from './on-map';
export * from './mining';
export * from './rare-stars';
export * from './year';
export * from './my-plans';
export * from './marks';
export * from './notes';
export * from './plan';
export * from './plugin';
export * from './ports';
export * from './route';
export * from './haul';
export * from './sol';
export * from './system-detail';
export * from './trips-ahead';
