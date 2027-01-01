// What more than one group of journeys needs: the answers played back, and the
// ways to open a page.
import whatOpens from '../../src/lib/features/opens/__fixtures__/claim-opens.json';
import canClaim from '../fixtures/journeys/can-claim.json';
import { unanswered } from './apart';

export const LP_634_1 = '6131166483162';
export const HD_52057 = '168288845';

export { unanswered };

/** The browser cannot draw the maps: every request for WebGL is refused. */
export function withoutGraphics(win: Cypress.AUTWindow): void {
  const canvas = win.HTMLCanvasElement.prototype;
  const ask = canvas.getContext;
  canvas.getContext = function (
    this: HTMLCanvasElement,
    kind: string,
    ...rest: unknown[]
  ) {
    if (kind.startsWith('webgl') || kind === 'webgpu') return null;
    return (ask as (...args: unknown[]) => unknown).call(this, kind, ...rest);
  } as typeof canvas.getContext;
}

export function visit(path: string): void {
  cy.visit(path, { onBeforeLoad: withoutGraphics });
}

/** Brings something in a card or a side panel to the middle of it, clear of
 * the heading that stays at its top. */
export function toTheMiddle($thing: JQuery<HTMLElement>): void {
  $thing[0].scrollIntoView({ block: 'center' });
}

/** The answers every journey needs: nobody is signed in. */
export function aSignedOutVisitor(): void {
  // Defined first, so it is asked last: Cypress tries the newest rule first.
  cy.intercept({ url: '/api/**' }, (request) => {
    unanswered.push(`${request.method} ${new URL(request.url).pathname}`);
    request.reply({
      statusCode: 501,
      body: { detail: 'no journey answers this' },
    });
  });
  cy.intercept('GET', '/api/v1/auth/session', {
    fixture: 'journeys/session-guest.json',
  }).as('session');
  nothingHasChanged();
  claimsAnswer();
  marksStayInTheBrowser();
  nothingNew();
  // Account asks where the member is signed in, whatever a journey does there.
  cy.intercept('GET', '/api/v1/auth/sign-ins', { body: [] });
  // Messages on a phone are for the journey about them.
  cy.intercept('GET', '/api/v1/phones', {
    ready: false,
    site_key: null,
    phones: [],
  });
  // Who runs a system, which Plan asks too: 32 Lyncis's, wherever a journey is
  // not about it. A corporation runs it, so Plan has nothing to add.
  cy.intercept('GET', '/api/v1/systems/*/factions', {
    fixture: 'journeys/factions/32-lyncis.json',
  });
  // Nor is a system the member's own, so how it has grown is not told.
  cy.intercept('GET', '/api/v1/my-factions/*/population', {
    ready: true,
    mine: false,
    population: null,
    read_at: null,
    since: null,
    population_then: null,
  });
}

/** What the site has written of the member's since the page was opened, by its
 * kind. A page that is left open asks for it four times a minute. */
let written: Record<string, number> = {};
export function nothingHasChanged(): void {
  written = {};
  cy.intercept('GET', '/api/v1/changes', (request) =>
    request.reply({ start: 'a start', counts: written, playing: '' }),
  );
}
export const somethingChanged = (kind: string): void =>
  void (written = { ...written, [kind]: (written[kind] ?? 0) + 1 });

/** A system of a recorded target list. */
interface ListedStop {
  system: { id64: string; name: string };
  targets: Record<string, unknown>[];
}
/** What the card of a system on the map asks: the site knows of no life there, and it is
 * in none of the member's journals. */
export function aCardOfAnUnknownSystem(): void {
  cy.intercept('GET', '/api/v1/exobiology/system/*', {
    statusCode: 404,
    body: { detail: 'ED-Finder does not have that system.' },
  });
  cy.intercept('GET', '/api/v1/journal/systems/*/firsts', (request) =>
    request.reply({
      system_id64: new URL(request.url).pathname.split('/').at(-2),
      visits: 0,
      first_visited_at: null,
      last_visited_at: null,
      by_commander: [],
      every_body_scanned: false,
      bodies: [],
    }),
  );
}

/** What the site says of the one system they are in: the same planets as the target
 * list has there (tests/test_in_system.py). `sampledAt`: when they had sampled all of
 * it, once they have. */
export function whatLivesIn(
  stop: ListedStop | ((id: string) => ListedStop),
  sampledAt: (id: string) => string | null = () => null,
): void {
  cy.intercept('GET', '/api/v1/exobiology/system/*', (request) => {
    const id = new URL(request.url).pathname.split('/').pop()!;
    const { system, targets } = typeof stop === 'function' ? stop(id) : stop;
    const at = sampledAt(id);
    request.reply({
      system,
      lived_in: false,
      planets: targets.map((target) => ({
        body_id: target.body_id,
        body_name: target.body_name,
        biological_signals: target.biological_signals,
        kinds: [],
        walked: target.walked,
        bonus: target.bonus,
        target: {
          ...target,
          sampled_at: at,
          finds: (target.finds as object[]).map((find) => ({
            ...find,
            sampled_at: at,
          })),
        },
        sampled: at ? 1 : 0,
        done: false,
      })),
    });
  }).as('here');
}

/** A press with the keyboard: no mouse has made the click. */
export const byKeyboard = ($key: JQuery<HTMLElement>): void => {
  $key[0].focus();
  $key[0].click();
};

/**
 * Whether systems can be claimed, and from where: worked out on 23 December
 * 2026 from Spansh's records of the systems Find's answers name, by the rule
 * the site has (apps/api/src/edfinder_api/can_claim.py). A system that is not among them is
 * left out of the answer, as the site leaves out one it does not have.
 */
export function claimsAnswer(delay = 0): void {
  cy.intercept('POST', '/api/v1/can-claim', (request) => {
    const { systems } = request.body as { systems: string[] };
    request.reply({
      delay,
      body: {
        reach_ly: canClaim.reach_ly,
        systems: systems.flatMap(
          (id) => canClaim.systems.find((one) => one.system_id64 === id) ?? [],
        ),
      },
    });
  }).as('claims');
  // Who runs the stations in reach of LP 634-1, from Spansh's records of the
  // same day: 21 factions, each by its nearest station.
  cy.intercept('GET', '/api/v1/can-claim/*/sellers', { places: [], more: 0 });
  cy.intercept('GET', `/api/v1/can-claim/${LP_634_1}/sellers`, {
    fixture: 'journeys/claim-places.json',
  });
  // What a claim opens: at LP 634-1 nothing, for places that sell claims reach all
  // of it already. HD 52057's is what the site answers from Spansh's records of 27
  // December (tests/test_claim_opens.py). Of any other nothing is said.
  cy.intercept('GET', '/api/v1/can-claim/*/opens', {
    statusCode: 404,
    body: { detail: 'Nothing is kept of this system.' },
  }).as('opensElsewhere');
  cy.intercept('GET', `/api/v1/can-claim/${LP_634_1}/opens`, {
    reach_ly: 15,
    systems: 0,
    nothing_known: 0,
    best: [],
  });
  cy.intercept('GET', `/api/v1/can-claim/${HD_52057}/opens`, {
    body: whatOpens[HD_52057],
  }).as('opens');
  // Nobody lives in a member's systems, wherever a journey is not about it.
  cy.intercept('GET', '/api/v1/my-factions/population', { systems: [] });
  // A member with no colony and no carrier. A visitor's page asks neither.
  cy.intercept('GET', '/api/v1/haul/colonies*', {
    claims_known: true,
    colonies: [],
    planned: [],
    my_commanders: [],
  });
  cy.intercept('GET', '/api/v1/haul/carriers*', { ready: true, carriers: [] });
  // Asked where something can be claimed: they have no first port to finish.
  cy.intercept('GET', '/api/v1/haul/sites', {
    sites: [],
    claims: [],
    my_commanders: [],
  });
}

/** Suggestions are asked for from the second letter typed: "So", then "Sol". */
export function suggestionsForSol(): void {
  cy.intercept('GET', '/api/local/autocomplete?q=So&limit=10', {
    fixture: 'journeys/autocomplete-so.json',
  });
  cy.intercept('GET', '/api/local/autocomplete?q=Sol&limit=10', {
    fixture: 'journeys/autocomplete-sol.json',
  }).as('suggestions');
}

export function theSystemsPageAnswers(): void {
  const answers: Array<[string, string]> = [
    ['/api/v1/generation', 'generation'],
    [`/api/v1/systems/${LP_634_1}`, 'system'],
    [`/api/v1/systems/${LP_634_1}/rings`, 'rings'],
    [`/api/v1/systems/${LP_634_1}/bodies`, 'bodies'],
    [`/api/v1/systems/${LP_634_1}/stations`, 'stations'],
    [`/api/v1/systems/${LP_634_1}/ports`, 'ports'],
    [`/api/v1/systems/${LP_634_1}/factions`, 'factions'],
    [`/api/find/economy/system/${LP_634_1}`, 'economies'],
    [`/api/v1/plan/systems/${LP_634_1}/bodies`, 'plan-bodies'],
  ];
  for (const [path, file] of answers) {
    cy.intercept('GET', path, { fixture: `journeys/lp-634-1/${file}.json` });
  }
  nothingLivesIn(LP_634_1, 'LP 634-1');
}

/** What a member's page of a system asks too: nobody has found life there. */
export function nothingLivesIn(id64: string, name: string): void {
  cy.intercept('GET', `/api/v1/exobiology/system/${id64}`, {
    system: { id64, name },
    lived_in: false,
    planets: [],
  });
}

/**
 * Find by economy, answered with what the live site answered a signed-out
 * visitor on 3 December 2026. A search nothing was recorded for is left to the
 * catch-all above, which fails the journey.
 */

export function findByEconomyAnswers(): void {
  const recorded: Array<[string, Record<string, unknown>]> = [
    ['none-band', { scope: 'band', economies: [] }],
    ['none-near-sol', { scope: 'near', economies: [] }],
    [
      'refinery-band',
      { scope: 'band', economies: ['Refinery'], order: 'strongest' },
    ],
    [
      'refinery-near-sol',
      { scope: 'near', economies: ['Refinery'], order: 'strongest' },
    ],
    [
      'refinery-purest-near-sol',
      { scope: 'near', economies: ['Refinery'], order: 'purest' },
    ],
    [
      'industrial-refinery-near-sol',
      { scope: 'near', economies: ['Industrial', 'Refinery'] },
    ],
  ];
  const AT_SOL = { x: 0, y: 0, z: 0 };
  cy.intercept('POST', '/api/find/economy', (request) => {
    // "Only what I can claim now" gets the same systems: which they are is
    // the API's own test (tests/test_find_claimable.py).
    const asked = Cypress._.omit(
      request.body as Record<string, unknown>,
      'claimable',
    );
    for (const [file, search] of recorded) {
      // The whole request, as the page has to send it for that answer: ten
      // to a page from the first, within 250 ly of inhabited space and, near
      // a system, within 250 ly of Sol.
      const whole =
        search.scope === 'near'
          ? { ...search, reference_coords: AT_SOL, radius_ly: 250 }
          : search;
      const expected = { ...whole, reach_ly: 250, size: 10, from: 0 };
      if (Cypress._.isEqual(asked, expected)) {
        request.reply({ fixture: `journeys/economy-${file}.json` });
        return;
      }
    }
  }).as('economy');
}

/** One row of a member's notes, as the site answers it. */
export interface KeptNote {
  system_id64: string;
  system_name: string | null;
  place: null;
  bookmarked: boolean;
  note: string;
  changed_at: string;
}

/** A member's own notes and bookmarks, kept for as long as the journey runs,
 * as the site keeps them. */
export function aMembersNotes(kept: KeptNote[] = []): KeptNote[] {
  const change = (id: string, to: Partial<KeptNote>) => {
    const at = kept.findIndex((one) => one.system_id64 === id);
    const before = at < 0 ? undefined : kept.splice(at, 1)[0];
    const now: KeptNote = {
      system_id64: id,
      system_name: id === LP_634_1 ? 'LP 634-1' : null,
      place: null,
      bookmarked: false,
      note: '',
      ...before,
      ...to,
      changed_at: new Date().toISOString(),
    };
    if (!now.note && !now.bookmarked) return null;
    kept.unshift(now);
    return now;
  };
  const system = (url: string) => new URL(url).pathname.split('/').at(-2)!;
  cy.intercept('GET', '/api/v1/notes', (request) => {
    request.reply({ ready: true, notes: kept });
  });
  cy.intercept('PUT', '/api/v1/notes/*/note', (request) => {
    const id = system(request.url);
    const { note, was } = request.body as { note: string; was: string };
    const before = kept.find((one) => one.system_id64 === id);
    if ((before?.note ?? '') !== was)
      request.reply({ saved: false, now: before ?? null });
    else request.reply({ saved: true, now: change(id, { note }) });
  }).as('note');
  cy.intercept('PUT', '/api/v1/notes/*/bookmark', (request) => {
    const { bookmarked } = request.body as { bookmarked: boolean };
    request.reply({
      saved: true,
      now: change(system(request.url), { bookmarked }),
    });
  }).as('bookmark');
  return kept;
}

interface KeptTrip {
  trip_id: string;
  name: string;
  stops: { system_id64: string; system: string; words?: string }[];
  ends_there: boolean;
  version: number;
  changed_at: string;
}

/** The trips a member is planning, kept for as long as the journey runs, as the
 * site keeps them. `places` is where their systems are. */
export function aMembersTrips(places: object = {}): KeptTrip[] {
  const kept: KeptTrip[] = [];
  const changed_at = new Date().toISOString();
  cy.intercept('GET', '/api/v1/trips-ahead', (request) =>
    request.reply({ ready: true, trips: kept, places }),
  );
  cy.intercept('POST', '/api/v1/trips-ahead', (request) => {
    kept.unshift({
      ...request.body,
      trip_id: `00000000-0000-4000-8000-0000000000${10 + kept.length}`,
      version: 1,
      changed_at,
    });
    request.reply({ saved: true, now: kept[0], places });
  });
  cy.intercept('PUT', '/api/v1/trips-ahead/*', (request) => {
    const { was, ...plan } = request.body;
    const id = new URL(request.url).pathname.split('/').pop();
    const at = kept.findIndex((one) => one.trip_id === id);
    const [before] = kept.splice(at, 1);
    expect(was, 'the version it was changed from').to.equal(before.version);
    kept.unshift({ ...before, ...plan, version: was + 1 });
    request.reply({ saved: true, now: kept[0], places });
  });
  cy.intercept('DELETE', '/api/v1/trips-ahead/*', (request) => {
    const id = new URL(request.url).pathname.split('/').pop();
    kept.splice(
      kept.findIndex((one) => one.trip_id === id),
      1,
    );
    request.reply(204);
  });
  return kept;
}

/** A site that cannot keep on an account what a member marks: Done and Skip,
 * and Haul's ticks, stay in the browser. The journeys that are not about the
 * account have this. */
export function marksStayInTheBrowser(): void {
  cy.intercept('/api/v1/marks?*', { ready: false, marks: {} });
}

/** The member has not been away from the front page. */
export function nothingNew(): void {
  cy.intercept('POST', '/api/v1/last-visit', {
    lived_in: [],
    fights: [],
    claimed: [],
    shared: [],
  });
}

type KeptMarks = Record<string, Record<string, string>>;
/** What a member has marked, kept for as long as the journey runs, as the site
 * keeps it. */
export function aMembersMarks(kept: KeptMarks = {}): KeptMarks {
  cy.intercept('GET', '/api/v1/marks?*', (request) => {
    request.reply({ ready: true, marks: kept });
  });
  cy.intercept('POST', '/api/v1/marks?*', (request) => {
    const { changes } = request.body as {
      changes: { kind: string; thing: string; mark: string | null }[];
    };
    for (const { kind, thing, mark } of changes) {
      const things = (kept[kind] ??= {});
      if (mark === null) delete things[thing];
      else things[thing] = mark;
    }
    request.reply({ ready: true, marks: kept });
  }).as('marked');
  return kept;
}

/** A site that cannot keep plans on an account yet: they stay in the browser,
 * as a visitor's do. The journeys that are not about the account have this.
 * Nor has the member written a note: `aMembersNotes` after it gives some. */
export function plansStayInTheBrowser(): void {
  cy.intercept('GET', '/api/v1/notes', { ready: true, notes: [] });
  cy.intercept('GET', '/api/v1/my-plans', {
    ready: false,
    plans: [],
    favourites: [],
  });
}

/** The site has too few deliveries of any build to tell a pace by. */
export function noPaceYet(): void {
  cy.intercept('GET', '/api/v1/haul/builds/*/pace', (request) =>
    request.reply({
      market_id: Number(new URL(request.url).pathname.split('/').at(-2)),
      deliveries: [],
    }),
  );
}

/** No journal and no plugin has said yet where the member's commanders are. */
export function nobodySeenYet(): void {
  cy.intercept('GET', '/api/v1/exobiology/last-seen', { system: null });
}

/** The member has sent no stops to EDMC. */
export function noStopsSent(): void {
  cy.intercept('GET', '/api/v1/route', {
    ready: true,
    routes: [],
    commanders: [],
  });
}

export interface KeptRoute {
  route_id: string;
  commander: string | null;
  done: number;
  stops: {
    system_id64: string;
    system: string;
    words?: string;
    goods?: { tonnes: number }[];
  }[];
}

/** The stops a member has sent to EDMC, kept for as long as the journey runs, as
 * the site keeps them: a list for each of these commanders, the one who flew
 * last first. What is put into `soldOut` has sold out from then on. */
export function aMembersStops(
  commanders: { journal_fid: string; commander_name: string }[] = [],
  soldOut: { market_id: number; symbol: string; seen_at: string }[] = [],
): KeptRoute[] {
  const kept: KeptRoute[] = [];
  let sent = 0;
  const now = () => ({
    ready: true,
    routes: kept,
    commanders,
    sold_out: soldOut,
  });
  const at = (id: string) => kept.findIndex((one) => one.route_id === id);
  cy.intercept('GET', '/api/v1/route', (request) => request.reply(now()));
  cy.intercept('PUT', '/api/v1/route', (request) => {
    const { commander = null, done = 0, ...route } = request.body;
    const before = kept.findIndex((one) => one.commander === commander);
    if (before >= 0) kept.splice(before, 1);
    sent += 1;
    kept.unshift({
      ...route,
      commander,
      done,
      route_id: `00000000-0000-4000-8000-0000000000${10 + sent}`,
      sent_at: '2026-12-23T14:00:00Z',
    });
    request.reply(now());
  }).as('send');
  cy.intercept('POST', '/api/v1/route/move', (request) => {
    const { route_id, was, done } = request.body;
    const one = kept[at(route_id)];
    if (one?.done === was) one.done = done;
    request.reply(now());
  }).as('move');
  cy.intercept('DELETE', '/api/v1/route/*', (request) => {
    kept.splice(at(new URL(request.url).pathname.split('/').pop()!), 1);
    request.reply(now());
  }).as('off');
  return kept;
}

/** The real stations nearest to where the member was last seen, and one that
 *  is as if in a system of theirs (tests/test_to_sell.py). */
export function placesToSell(): void {
  cy.intercept(
    'GET',
    /\/api\/v1\/exobiology\/where-to-sell(\?commander=F\d+)?$/u,
    { fixture: 'journeys/exobiology-where-to-sell.json' },
  );
}

/** Where each of the member's commanders was last seen, so many minutes before
 *  `now` on the page's clock, the one seen last first. Made up, as they are. One
 *  with no `system` has none that is known; `told`: EDMC said one so many minutes
 *  ago that nobody can name. */
export const lastSeenIn = (
  now: number,
  ...each: readonly {
    who: 'One' | 'Two';
    system?: { id64: string; name: string };
    place?: { x: number; y: number; z: number };
    ago?: number;
    ly?: number;
    told?: number;
    /** The PC they play on; null: they do not, and none: it is not known. */
    pc?: string | null;
  }[]
) => {
  const at = (minutes: number) =>
    new Date(now - minutes * 60_000).toISOString();
  const commanders = each.map(
    ({ who, system, place, ago = 0, ly, pc, told }) => ({
      commander: `Test Commander ${who}`,
      journal_fid: who === 'One' ? 'F1000001' : 'F1000002',
      system: system ?? null,
      place: (system && place) ?? null,
      seen_at: system ? at(ago) : null,
      source: system ? 'plugin' : null,
      longest_jump: ly ? { ly, at: '2026-12-14T10:00:00Z' } : null,
      told_at: !system && told !== undefined ? at(told) : null,
      plays:
        pc === undefined
          ? null
          : { now: pc !== null, since: '2026-12-14T20:00:00Z', pc },
    }),
  );
  return { ...commanders[0], commander: undefined, commanders };
};
export const SOL = {
  system: { id64: '10477373803', name: 'Sol' },
  place: { x: 0, y: 0, z: 0 },
};

/** Larger text, as a member sets it in their browser: "Font size" in Chrome's
 *  settings, 150 being "Very large". It holds until it is set again. Only
 *  Chrome lets a journey do that. */
export const canSetText = Cypress.isBrowser({ family: 'chromium' });
export function setText(percent: number): void {
  cy.then(() =>
    Cypress.automation('remote:debugger:protocol', {
      command: 'Page.setFontSizes',
      params: { fontSizes: { standard: Math.round((16 * percent) / 100) } },
    }),
  );
}

export function searchNearSol(): void {
  cy.get('#system-search').type('Sol');
  cy.wait('@suggestions');
  cy.contains('[role=option]', /^Sol$/u).click();
}

// The answer was made on 14 December 2026 at 23:20 UTC, with the sites read
// a day before. The page works out "read lately" from the clock, so each
// journey runs with the date held an hour after the answer was made;
// otherwise the builds would stop being counted a fortnight on.
export const AN_HOUR_AFTER = Date.UTC(2026, 11, 15, 0, 20, 40);

/** What every facility takes, from the site's own file, as its address sends
 * it (tests/test_plan_cargo.py). */
export function theCargoFigures(): void {
  cy.readFile('../api/src/edfinder_api/cpe/data/cargo.json').then(
    ({
      goods,
      facilities,
    }: {
      goods: Record<string, string>;
      facilities: Record<
        string,
        { goods: object; first_port?: { goods: object } }
      >;
    }) =>
      cy.intercept('GET', '/api/v1/plan/cargo', {
        source: 'the sheet',
        goods,
        facilities: Object.fromEntries(
          Object.entries(facilities).map(([id, one]) => [
            id,
            { goods: one.goods, first_port: one.first_port?.goods ?? null },
          ]),
        ),
      }),
  );
}

/** One real build of the Haul journeys' answer, as Haul answers Plan for it
 * when it is in this system. */
export interface PlannedSite {
  market_id: number;
  read_at: string;
  system_id64: string;
  system_name: string;
  site_name: string;
  site_type: string;
  progress: number;
  state: 'building';
  left_t: number;
}

/** The planner's check is not answered: the page says it could not work the
 * plan out. */
export function theChecksAreNotAnswered(): void {
  cy.intercept('POST', '/api/v1/plan/evaluate', {
    statusCode: 503,
    body: { detail: 'The planner is not answered in this journey.' },
  });
}

/** What the site answers stands in LP 634-1, from the game. */
export function whatStands(builds: object[]): void {
  cy.intercept('GET', `/api/v1/haul/systems/${LP_634_1}/standing`, {
    system_id64: LP_634_1,
    mine: true,
    builds,
  }).as('standing');
}

/** A signed-in member, with one construction site being built in LP 634-1,
 * opens the plan for it. `sites` says what Haul answers each time it is
 * asked for the member's sites; `theChecks` sets what the planner's check
 * answers, and `standing` is what the game says stands there. */
export function aMemberOpensThePlan(
  sites: () => PlannedSite[],
  theChecks: () => void = theChecksAreNotAnswered,
  standing: object[] = [],
): void {
  cy.viewport(1280, 800);
  // Defined first, so it is asked last: Cypress tries the newest rule first.
  cy.intercept({ url: '/api/**' }, (request) => {
    unanswered.push(`${request.method} ${new URL(request.url).pathname}`);
    request.reply({
      statusCode: 501,
      body: { detail: 'no journey answers this' },
    });
  });
  nothingHasChanged();
  claimsAnswer();
  marksStayInTheBrowser();
  theSystemsPageAnswers();
  cy.intercept('GET', '/api/v1/plan/catalogue', {
    fixture: 'journeys/plan-catalogue.json',
  });
  cy.intercept('GET', '/api/v1/auth/session', {
    fixture: 'journeys/haul/session-member.json',
  });
  plansStayInTheBrowser();
  theChecks();
  // Plan asks Haul for the member's hold, to count trips: the Haul
  // journeys' answer.
  theCargoFigures();
  cy.intercept('GET', '/api/v1/haul', { fixture: 'journeys/haul/haul.json' });
  noPaceYet();
  noStopsSent();
  cy.intercept('GET', '/api/v1/haul/sites', (request) =>
    request.reply({ sites: sites() }),
  ).as('sites');
  whatStands(standing);
  cy.clock(AN_HOUR_AFTER, ['Date']);
  visit(`/build/plan?system=${LP_634_1}`);
  cy.contains('h1', 'LP 634-1');
  cy.wait('@sites');
}

/**
 * Adds a build in orbit of the system's first body, from the picker, opened
 * with the + in the body's row: the body list's one way to add a build.
 * ("Add a build here" is on the body's card, which the journey above uses.)
 */
export function planInOrbit(facilityId: string): void {
  cy.get('[data-plan-body]').first().find('.add-build').click();
  cy.get(`[data-facility-id=${facilityId}]`).click();
  cy.get('[data-add-to-plan]').click();
  cy.get('.facility-picker-dialog').should('not.exist');
}

// The bodies of LP 634-1 a build goes on in the journey that edits a plan.
export const PLANET_1 = '36034928185447130';

/** A build of the member's plan, as the page keeps it in this browser. */
export function aBuild(site_id: string, facility_id: string) {
  return {
    schema: 'cpe_site_v1',
    site_id,
    facility_id,
    body_ref: PLANET_1,
    slot_kind: 'orbital',
    status: 'complete',
    name: '',
  };
}

/** The member's plan for LP 634-1, kept in this browser as the page keeps
 * one: a Coriolis (the Primary Port) and a Mining installation, both in orbit of
 * planet 1 and both finished. No slot counts are entered: the game's are not
 * known here. */
export const A_SMALL_PLAN = {
  version: 3,
  state: {
    projects: {
      [`colony-${LP_634_1}-journey`]: {
        id: `colony-${LP_634_1}-journey`,
        system_id64: LP_634_1,
        system_name: 'LP 634-1',
        project_name: 'Colony plan',
        declared_roles: [],
        status: 'draft',
        archived_at: null,
        created_at: '2026-12-14T23:20:00.000Z',
        updated_at: '2026-12-14T23:20:00.000Z',
        build_plan_placements: [
          aBuild('primary-port', 'coriolis_station'),
          aBuild('mining-outpost', 'orbital_installation_mining_outpost'),
        ],
        selected_body_assignments: { cpe_slots_v1: {} },
      },
    },
  },
};

/** Nothing on the page runs off its side. */
export function nothingScrollsSideways(): void {
  cy.window().should((page) => {
    expect(
      page.document.documentElement.scrollWidth,
      'width of the page',
    ).to.be.at.most(page.innerWidth);
  });
}

/** The pictures of My codex: a drawing, whichever is asked for. */
export function codexPictures(): void {
  cy.intercept('GET', '/api/v1/exobiology/codex/pictures/**', {
    headers: { 'content-type': 'image/svg+xml' },
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">
      <rect width="640" height="360" fill="#16202e"/>
      <path d="M0 250Q160 200 320 245T640 230V360H0Z" fill="#7d5a38"/>
      <path d="M180 270Q230 180 320 200T470 265Q330 310 180 270Z" fill="#b4ea3c"/>
      <circle cx="520" cy="80" r="34" fill="#ffd9a0"/>
    </svg>`,
  }).as('picture');
}
