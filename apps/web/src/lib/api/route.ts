// The stops the signed-in member has sent to EDMC, a list for each of their
// commanders. Offered to the app through ./client, like everything in this
// folder.
import type {
  HaulCommander,
  MyRoute,
  RouteAnswer,
  RouteSoldOut,
  RouteStop,
  TripStarted,
  TripWaiting,
} from './generated/types.gen';
import {
  getMyRoute as getCall,
  moveMyRoute as moveCall,
  sendMyRoute as sendCall,
  takeOffMyRoute as takeOffCall,
} from './generated/sdk.gen';
import { SHOWN_FOR } from './shown-for';

export type { MyRoute, RouteSoldOut, RouteStop, TripWaiting };

export interface MyRoutes {
  /** One at most for each commander, the one sent last first. */
  routes: readonly MyRoute[];
  /** Whom stops can be sent to, the one who flew last first. Empty while the
   *  site keeps one list for all of them. */
  commanders: readonly HaulCommander[];
  /** Of the stops still ahead: what was gone when a player last looked. */
  soldOut?: readonly RouteSoldOut[];
  /** The planned trips that are back once the stops in their place are done. */
  waiting?: readonly TripWaiting[];
  /** The lists, by number, that would wait like that. */
  canWait?: readonly string[];
}

const answered = ({
  routes,
  commanders,
  sold_out,
  waiting,
  can_wait,
}: RouteAnswer): MyRoutes => ({
  routes: routes ?? [],
  commanders: commanders ?? [],
  soldOut: sold_out ?? [],
  waiting: waiting ?? [],
  canWait: can_wait ?? [],
});

/** What is there: undefined when the site has no place for it yet. */
export const getMyRoute = async (
  signal?: AbortSignal,
): Promise<MyRoutes | undefined> => {
  const { data } = await getCall({ throwOnError: true, signal });
  return data.ready ? answered(data) : undefined;
};

export interface RouteToSend {
  kind: MyRoute['kind'];
  stops: RouteStop[];
  /** How many are behind the member already. */
  done?: number;
  /** Which of their commanders flies them: needed when there are two. */
  commander?: string;
  /** The planned trip they are, to be started in that commander's flight log
   *  as well. Not while a trip of theirs is still going. */
  starts?: TripStarted;
}

/** Send these stops, in the place of any sent before to that commander, for the
 *  member they were worked out for. What is there then, as with the others. */
export const sendMyRoute = async (
  account: string,
  route: RouteToSend,
): Promise<MyRoutes> => {
  const { data } = await sendCall({
    body: route,
    headers: { [SHOWN_FOR]: account },
    throwOnError: true,
  });
  return answered(data);
};

/** On to the next stop, or back, from where the page shows it. EDMC may have
 *  moved it meanwhile, and then this moves nothing. */
export const moveMyRoute = async (
  account: string,
  route: MyRoute,
  done: number,
): Promise<MyRoutes> => {
  const { data } = await moveCall({
    body: { route_id: route.route_id, was: route.done, done },
    headers: { [SHOWN_FOR]: account },
    throwOnError: true,
  });
  return answered(data);
};

export const takeOffMyRoute = async (
  account: string,
  route: MyRoute,
): Promise<MyRoutes> => {
  const { data } = await takeOffCall({
    path: { route_id: route.route_id },
    headers: { [SHOWN_FOR]: account },
    throwOnError: true,
  });
  return answered(data);
};
