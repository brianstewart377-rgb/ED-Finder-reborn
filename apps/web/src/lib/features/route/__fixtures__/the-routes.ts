// The stops a member has sent to EDMC, for the tests of the pages that send and
// show them: it keeps a list for each commander as the site does
// (tests/test_my_route.py holds the site to it).
import type {
  HaulCommander,
  MyRoute,
  MyRoutes,
  RouteSoldOut,
  TripWaiting,
} from '$lib/api/client';
import type { TripStarted } from '$lib/api/generated/types.gen';
import type { RouteToSend } from '$lib/api/route';

export const ONE: HaulCommander = {
  journal_fid: 'F1000061',
  commander_name: 'Test Commander One',
};
export const TWO: HaulCommander = {
  journal_fid: 'F1000062',
  commander_name: 'Test Commander Two',
};

export const theRoutes = {
  /** The one sent last first. */
  routes: [] as MyRoute[],
  /** The one who flew last first; none for a site with one list for all. */
  commanders: [] as HaulCommander[],
  /** What was gone from the shelf at a stop still ahead. */
  soldOut: [] as RouteSoldOut[],
  /** The trips whose place other stops have taken, and the lists that can wait so. */
  waiting: [] as TripWaiting[],
  canWait: [] as string[],
  /** False: the site has no place for stops yet. */
  ready: true,
  sent: 0,
  /** The planned trips that were to be started in the flight log. */
  started: [] as (TripStarted & { commander: string | null })[],
  clear(): void {
    this.routes = [];
    this.commanders = [];
    this.soldOut = [];
    this.waiting = [];
    this.canWait = [];
    this.ready = true;
    this.sent = 0;
    this.started = [];
  },
  /** One that is there already, or that is sent now. */
  has(route: Partial<MyRoute> & Pick<MyRoute, 'stops'>): MyRoute {
    this.sent += 1;
    const commander = route.commander ?? null;
    const made: MyRoute = {
      kind: 'buying',
      done: 0,
      sent_at: '2026-12-23T14:00:00Z',
      ...route,
      route_id: `00000000-0000-4000-8000-0000000000${10 + this.sent}`,
      commander,
    };
    this.routes = [
      made,
      // A list of nobody's goes with the next that is sent.
      ...this.routes.filter(
        (one) => one.commander && one.commander !== commander,
      ),
    ];
    return made;
  },
  now(): MyRoutes {
    return structuredClone({
      routes: this.routes,
      commanders: this.commanders,
      soldOut: this.soldOut,
      waiting: this.waiting,
      canWait: this.canWait,
    });
  },
};

/** What the site lets wait while this takes its place (trip_aside.py): a trip
 *  behind shopping, and shopping behind what was put in from another page. */
function letWait(route: RouteToSend, commander: string | null): void {
  const now = theRoutes.routes.find((one) => one.commander === commander);
  const errand =
    route.kind === 'trip' && route.stops.every((one) => one.put_in);
  if (route.kind === 'trip' && !errand)
    theRoutes.waiting = theRoutes.waiting.filter(
      (one) => one.commander !== commander,
    );
  if (!now || now.done >= now.stops.length) return;
  if (now.kind !== (errand ? 'buying' : 'trip')) return;
  const others = theRoutes.waiting.filter((one) => one.commander !== commander);
  if (errand && others.length < theRoutes.waiting.length) return;
  theRoutes.waiting = [
    ...others,
    { commander, kind: now.kind, done: now.done, stops: now.stops.length },
  ];
}

/** For the stand-in of '$lib/api/client'. */
export const routesApi = {
  getMyRoute: async (): Promise<MyRoutes | undefined> =>
    theRoutes.ready ? theRoutes.now() : undefined,
  async sendMyRoute(
    _: string,
    { starts, ...route }: RouteToSend,
  ): Promise<MyRoutes> {
    const { commanders } = theRoutes;
    const commander =
      route.commander ??
      (commanders.length === 1 ? commanders[0].journal_fid : null);
    letWait(route, commander);
    theRoutes.has({ ...route, commander });
    if (starts) theRoutes.started.push({ ...starts, commander });
    return theRoutes.now();
  },
  async moveMyRoute(
    _: string,
    { route_id, done: was }: MyRoute,
    done: number,
  ): Promise<MyRoutes> {
    theRoutes.routes = theRoutes.routes.map((one) =>
      one.route_id === route_id && one.done === was ? { ...one, done } : one,
    );
    return theRoutes.now();
  },
  async takeOffMyRoute(_: string, { route_id }: MyRoute): Promise<MyRoutes> {
    theRoutes.routes = theRoutes.routes.filter(
      (one) => one.route_id !== route_id,
    );
    return theRoutes.now();
  },
};
