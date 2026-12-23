// The stops the signed-in member has sent to EDMC. Offered to the app through
// ./client, like everything in this folder.
import type { MyRoute, RouteStop } from './generated/types.gen';
import {
  getMyRoute as getCall,
  moveMyRoute as moveCall,
  sendMyRoute as sendCall,
  takeOffMyRoute as takeOffCall,
} from './generated/sdk.gen';
import { SHOWN_FOR } from './shown-for';

export type { MyRoute, RouteStop };

/** What is there: null for nothing sent, undefined when the site has no place
 *  for it yet. */
export const getMyRoute = async (
  signal?: AbortSignal,
): Promise<MyRoute | null | undefined> => {
  const { data } = await getCall({ throwOnError: true, signal });
  return data.ready ? (data.route ?? null) : undefined;
};

export interface RouteToSend {
  kind: MyRoute['kind'];
  stops: RouteStop[];
  /** How many are behind the member already. */
  done?: number;
}

/** Send these stops, in the place of any sent before, for the member they were
 *  worked out for. */
export const sendMyRoute = async (
  account: string,
  route: RouteToSend,
): Promise<MyRoute | null> => {
  const { data } = await sendCall({
    body: route,
    headers: { [SHOWN_FOR]: account },
    throwOnError: true,
  });
  return data.route ?? null;
};

/** On to the next stop, or back, from where the page shows it. What is there
 *  now: EDMC may have moved it meanwhile, and then this moved nothing. */
export const moveMyRoute = async (
  account: string,
  route: MyRoute,
  done: number,
): Promise<MyRoute | null> => {
  const { data } = await moveCall({
    body: { route_id: route.route_id, was: route.done, done },
    headers: { [SHOWN_FOR]: account },
    throwOnError: true,
  });
  return data.route ?? null;
};

export const takeOffMyRoute = async (account: string): Promise<void> => {
  await takeOffCall({ headers: { [SHOWN_FOR]: account }, throwOnError: true });
};
