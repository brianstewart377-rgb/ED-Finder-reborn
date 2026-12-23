// The Plan page: its catalogue, a system's bodies as the planner sees them,
// and the sums for a plan.
// Offered to the app through ./client, like everything in this folder.
import { ApiError } from '@ed-finder/api-client/core';
import { parseId64 } from '@ed-finder/api-client/id64';
import type {
  PlanBodyRequestV1,
  PlanProposeRequestV1,
  PlanRequestV1,
  PlanSellRequestV1,
} from './generated/types.gen';
import {
  chooseV3PlanBody as choosePlanBodySdk,
  evaluateV3Plan as evaluatePlanSdk,
  getV3PlanCargoFigures as getPlanCargoFiguresSdk,
  getV3PlanCatalogue as getPlanCatalogueSdk,
  getV3System,
  listV3PlanBodies as listPlanBodiesSdk,
  proposeV3Plan as proposePlanSdk,
  sellV3Plan as sellPlanSdk,
} from './generated/sdk.gen';

export const getV3PlanCatalogue = async (signal?: AbortSignal) =>
  (await getPlanCatalogueSdk({ throwOnError: true, signal })).data;

/** What every facility takes to build, good by good: an estimate, the same
 * for everybody. */
export const getPlanCargoFigures = async (signal?: AbortSignal) =>
  (await getPlanCargoFiguresSdk({ throwOnError: true, signal })).data;

export const listV3PlanBodies = async (
  systemId: string,
  signal?: AbortSignal,
) =>
  (
    await listPlanBodiesSdk({
      path: { system_id: parseId64(systemId) },
      throwOnError: true,
      signal,
    })
  ).data;

/** What a refused request is thrown as: the API's error, with how long the
 * answer asked the page to wait, where it said. */
function refused(
  result: { error?: unknown; response?: Response },
  path: string,
): ApiError & { retryAfterSeconds: number | null } {
  const header = result.response?.headers.get('Retry-After')?.trim();
  const seconds = header && /^\d+$/.test(header) ? Number(header) : null;
  const retryAfterSeconds =
    seconds !== null && Number.isSafeInteger(seconds) ? seconds : null;
  const error =
    result.error instanceof ApiError
      ? result.error
      : new ApiError(result.response?.status ?? 0, path, result.error);
  return Object.assign(error, { retryAfterSeconds });
}

export const evaluateV3Plan = async (
  body: PlanRequestV1,
  signal?: AbortSignal,
) => {
  const result = await evaluatePlanSdk({ body, throwOnError: false, signal });
  if (result.data !== undefined) return result.data;
  throw refused(result, '/api/v1/plan/evaluate');
};

/** The range of layouts the solver proposes for a plan and the markets
 * asked for (roadmap S5). Signed-in members only. */
export const proposeV3Plan = async (
  body: PlanProposeRequestV1,
  signal?: AbortSignal,
) => {
  const result = await proposePlanSdk({ body, throwOnError: false, signal });
  if (result.data !== undefined) return result.data;
  throw refused(result, '/api/v1/plan/propose');
};

/** What one body could have, with the rest of the plan kept as it is.
 * Signed-in members only. */
export const chooseV3PlanBody = async (
  body: PlanBodyRequestV1,
  signal?: AbortSignal,
) => {
  const result = await choosePlanBodySdk({ body, throwOnError: false, signal });
  if (result.data !== undefined) return result.data;
  throw refused(result, '/api/v1/plan/body');
};

/** The smallest changes to a plan that have one of its ports sell a good. */
export const sellV3Plan = async (
  body: PlanSellRequestV1,
  signal?: AbortSignal,
) => {
  const result = await sellPlanSdk({ body, throwOnError: false, signal });
  if (result.data !== undefined) return result.data;
  throw refused(result, '/api/v1/plan/sell');
};

/** Identity only: Plan does not load Inspect's map, stations or ratings. */
export const getPlanSystem = async (systemId: string, signal?: AbortSignal) =>
  (
    await getV3System({
      path: { system_id: parseId64(systemId) },
      throwOnError: true,
      signal,
    })
  ).data;
