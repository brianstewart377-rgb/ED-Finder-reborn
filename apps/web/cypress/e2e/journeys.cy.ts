// What a visitor does on the site, start to finish, in a real browser.
//
// The API's answers are played back from files: real answers the live site
// gave to a signed-out visitor on 15 November 2026 (cypress/fixtures/journeys).
// So these run with no API and no database, and the same on every machine.
// The system looked at, LP 634-1, is a real one near Sol with five bodies and
// no stations, so no player's fleet carrier is named in a fixture.
//
// Any question the page asks the API that is not listed here fails the
// journey: a page that starts asking for something new must be given a real
// answer for it here, not left to fail quietly.
//
// The last journeys in this file are a signed-in member's, on the Haul page;
// what is played back for those is said above them.
//
// How the galaxy map draws is not tested here. It needs a real graphics card and is
// recorded with Playwright on one (CLAUDE.md, "Tests: one job per tool"). Each
// journey runs as on a device whose graphics cannot draw it, which the site
// promises to cope with: "The rest of the site works without it." What is
// around the map (its panel, the card of a system, the way back to Find) is.

// @ts-nocheck
import realCheck from '../../src/lib/features/plan/__fixtures__/plan-evaluate-real.json';
import realPlan from '../../src/lib/features/plan/__fixtures__/plan-propose-real.json';
import realStats from '../../src/lib/features/plan/__fixtures__/plan-stats-weighted-real.json';
import solBox from '../../src/lib/galaxy-map/fixtures/map-systems-sol-box.json';

const SOL = '10477373803';
const LP_634_1 = '6131166483162';

/** Questions the page asked that no journey has an answer for. */
let unanswered: string[] = [];

/** The browser cannot draw the maps: every request for WebGL is refused. */
function withoutGraphics(win: Cypress.AUTWindow): void {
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

function visit(path: string): void {
  cy.visit(path, { onBeforeLoad: withoutGraphics });
}

/** The answers every journey needs: nobody is signed in, and nothing is watched. */
function aSignedOutVisitor(): void {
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
  // Each browser makes up its own watchlist key. A new key's list is empty,
  // which is what the live site answers.
  cy.intercept(
    'GET',
    /^\/api\/v2\/watchlist\/[A-Za-z0-9_-]{16,128}$/u,
    (request) => {
      const key = new URL(request.url).pathname.split('/').pop();
      request.reply({ sync_key: key, watchlist: [] });
    },
  );
}

/** Suggestions are asked for from the second letter typed: "So", then "Sol". */
function suggestionsForSol(): void {
  cy.intercept('GET', '/api/local/autocomplete?q=So&limit=10', {
    fixture: 'journeys/autocomplete-so.json',
  });
  cy.intercept('GET', '/api/local/autocomplete?q=Sol&limit=10', {
    fixture: 'journeys/autocomplete-sol.json',
  }).as('suggestions');
}

function theSystemsPageAnswers(): void {
  const answers: Array<[string, string]> = [
    ['/api/v1/generation', 'generation'],
    [`/api/v1/systems/${LP_634_1}`, 'system'],
    [`/api/v1/systems/${LP_634_1}/rings`, 'rings'],
    [`/api/v1/systems/${LP_634_1}/bodies`, 'bodies'],
    [`/api/v1/systems/${LP_634_1}/stations`, 'stations'],
    [`/api/find/economy/system/${LP_634_1}`, 'economies'],
    [`/api/v1/plan/systems/${LP_634_1}/bodies`, 'plan-bodies'],
  ];
  for (const [path, file] of answers) {
    cy.intercept('GET', path, { fixture: `journeys/lp-634-1/${file}.json` });
  }
}

/**
 * Find by economy, answered with what the live site answered a signed-out
 * visitor on 3 December 2026. A search nothing was recorded for is left to the
 * catch-all above, which fails the journey.
 */

function findByEconomyAnswers(): void {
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
    const asked = request.body as Record<string, unknown>;
    for (const [file, search] of recorded) {
      // The whole request, as the page has to send it for that answer: ten
      // to a page from the first, within 250 LY of inhabited space and, near
      // a system, within 250 LY of Sol.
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

function searchNearSol(): void {
  cy.get('#system-search').type('Sol');
  cy.wait('@suggestions');
  cy.contains('[role=option]', /^Sol$/u).click();
}

describe('What a visitor does', () => {
  beforeEach(() => {
    unanswered = [];
    cy.viewport(1440, 900);
    aSignedOutVisitor();
  });

  afterEach(() => {
    cy.then(() => {
      expect(
        unanswered,
        'questions the page asked that no journey answers',
      ).to.deep.equal([]);
    });
  });

  const log: string[] = [];
  const note = (step: string) =>
    cy.window().then((win) => {
      const nav = win.performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      const it = (win as any).navigation;
      log.push(
        `${step}: at ${win.location.pathname} len ${win.history.length} idx ${it?.currentEntry?.index} loadEnd ${Math.round(nav.loadEventEnd)} now ${Math.round(win.performance.now())} type ${nav.type} entries ${JSON.stringify(it?.entries().map((e: any) => e.url && new URL(e.url).pathname))}`,
      );
    });
  for (let n = 0; n < 90; n += 1)
    it(`back ${n}`, () => {
      log.length = 0;
      theSystemsPageAnswers();
      visit('/');
      cy.contains('h1', 'Find your next').should('be.visible');
      cy.window().should((win) => {
        const [page] = win.performance.getEntriesByType(
          'navigation',
        ) as PerformanceNavigationTiming[];
        expect(page.loadEventEnd, 'loaded').to.be.greaterThan(0);
        expect(win.performance.now() - page.loadEventEnd).to.be.greaterThan(100);
      });
      note('home');
      cy.window().then((win) => {
        const nav = win.performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
        log.push(`at assign: ready ${win.document.readyState} loadStart ${nav.loadEventStart} loadEnd ${nav.loadEventEnd} now ${win.performance.now()}`);
        win.addEventListener('pagehide', () => log.push(`left at ${win.performance.now()}`));
      });
      cy.window().then((win) =>
        win.location.assign(`/inspect?tab=stations&system=${LP_634_1}`),
      );
      cy.contains('h1', 'LP 634-1');
      note('system');
      cy.go('back');
      cy.wait(1200);
      note('after');
      cy.document().then((doc) => {
        const ok = (doc.querySelector('h1')?.textContent ?? '').includes('Find your next');
        cy.task('say', `${ok ? 'GOOD' : 'BAD'} ${n} || ${log.join(' || ')}`).then(() => {
          expect(ok).to.equal(true);
        });
      });
    });
});
