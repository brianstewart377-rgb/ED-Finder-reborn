import realCheck from '../../src/lib/features/plan/__fixtures__/plan-evaluate-real.json';
import realGoods from '../../src/lib/features/plan/__fixtures__/plan-goods-real.json';
import bodyChoices from '../../src/lib/features/plan/__fixtures__/plan-body-real.json';
import realPlan from '../../src/lib/features/plan/__fixtures__/plan-propose-real.json';
import realSell from '../../src/lib/features/plan/__fixtures__/plan-sell-real.json';
import statGoals from '../../src/lib/features/plan/__fixtures__/plan-stat-goals-real.json';
import realStats from '../../src/lib/features/plan/__fixtures__/plan-stats-weighted-real.json';
import {
  aSignedOutVisitor,
  claimsAnswer,
  findByEconomyAnswers,
  LP_634_1,
  nothingScrollsSideways,
  plansStayInTheBrowser,
  searchNearSol,
  suggestionsForSol,
  theSystemsPageAnswers,
  toTheMiddle,
  unanswered,
  visit,
  withoutGraphics,
} from '../journeys/shared';

const SOL = '10477373803';

/** Plan with a big plan in it, on a wide screen. */
function openRealPlan(width = 1568, height = 1000, look = 'steel'): void {
  // What the ports really are, which a finished port's card asks: a real
  // colony's answer, whose ports have other names than the plan's.
  cy.intercept('GET', `/api/v1/systems/${realPlan.bodies.system_id64}/ports`, {
    fixture: 'journeys/ports/system-ports.json',
  });
  // A real plan of 50 builds and the check Plan gave it (recorded: see
  // each file's own "source").
  const system = realPlan.bodies.system_id64;
  // There is no recording of the system's own name; the plan holds it.
  cy.intercept('GET', `/api/v1/systems/${system}`, {
    statusCode: 404,
    body: { detail: 'not recorded' },
  });
  cy.intercept('GET', `/api/v1/plan/systems/${system}/bodies`, realPlan.bodies);
  cy.fixture('journeys/plan-catalogue.json').then((catalogue) =>
    cy.intercept('GET', '/api/v1/plan/catalogue', {
      ...catalogue,
      ...realGoods.catalogue,
    }),
  );
  cy.intercept('POST', '/api/v1/plan/evaluate', {
    ...realCheck.answer,
    stats: realStats.stats,
    stats_weighted: realStats.stats_weighted,
    goods: realGoods.goods,
  });
  cy.viewport(width, height);
  cy.visit(`/build/plan?system=${system}`, {
    onBeforeLoad(win) {
      withoutGraphics(win);
      win.localStorage.setItem('ed-finder:look:v1', look);
      const record = {
        id: `colony-${system}-journey`,
        system_id64: system,
        system_name: realPlan.system_name,
        project_name: 'Colony plan',
        declared_roles: [],
        status: 'draft',
        archived_at: null,
        created_at: '2026-12-21T00:00:00Z',
        updated_at: '2026-12-21T00:00:00Z',
        build_plan_placements: realPlan.sites,
        selected_body_assignments: { cpe_slots_v1: realPlan.slots },
      };
      win.localStorage.setItem(
        'ed_colony_projects_v1',
        JSON.stringify({
          version: 3,
          state: { projects: { [record.id]: record } },
        }),
      );
    },
  });
}

/**
 * Changes the address, as a script does. Chrome takes a page that a script
 * leaves within a few milliseconds of its loading for one that was only passed
 * through, and drops it from the history, so "back" then misses it. That never
 * happens to a person's click. So this waits until the page has been there for
 * a tenth of a second.
 */
function changeAddress(path: string): void {
  cy.window().should((win) => {
    const [page] = win.performance.getEntriesByType(
      'navigation',
    ) as PerformanceNavigationTiming[];
    expect(page.loadEventEnd, 'loaded').to.be.greaterThan(0);
    expect(
      win.performance.now() - page.loadEventEnd,
      'time since it loaded',
    ).to.be.greaterThan(100);
  });
  cy.window().then((win) => win.location.assign(path));
}


/* eslint-disable */
let turned = 0;
let seen: any[] = [];
const say = (win: any, why: string) => win.__say?.(why);
function watch(win: any): void {
  const list: any[] = [];
  seen = list;
  const from = win.performance.now();
  let last = '';
  const look = (why: string) => {
    const d = win.document;
    const row = d.querySelector('li[data-system-result="6131166483162"]');
    const h = (q: string) => Math.round((d.querySelector(q)?.getBoundingClientRect().height ?? -1) * 100) / 100;
    const now = {
      wide: win.innerWidth, scroll: Math.round(win.scrollY * 100) / 100,
      row: row ? Math.round((row.getBoundingClientRect().top + win.scrollY) * 100) / 100 : null,
      page: d.documentElement.scrollHeight, header: h('.workspace-header'), head: h('.kit-page-header'), asked: h('[data-testid=searched-for]'), bar: h('.results-bar'),
      rows: [...d.querySelectorAll('li[data-system-result]')].map((e: any) => Math.round(e.getBoundingClientRect().height * 100) / 100).join(' '),
      first: (() => { const e = d.querySelector('li[data-system-result] [data-can-claim]'); return e ? `${e.getAttribute('data-can-claim')} | ${Math.round(e.getBoundingClientRect().width)} in ${Math.round(e.closest('.marks').getBoundingClientRect().width)} | ${e.textContent.trim()}` : 'none'; })(),
      claims: [...d.querySelectorAll('li[data-system-result] .can-claim')].map((e: any) => Math.round(e.getBoundingClientRect().height)).join(' '),
      fonts: d.fonts.status + ' ' + [...d.fonts].filter((f: any) => f.status === 'loaded').map((f: any) => f.family.slice(0, 5) + f.weight).join(','),
    };
    const key = JSON.stringify(now);
    if (key === last && !why) return;
    last = key;
    list.push({ ms: Math.round(win.performance.now() - from), why, ...now });
  };
  win.__say = look;
  look('START');
  win.addEventListener('mousedown', () => look('PRESS'), true);
  win.addEventListener('scroll', () => look('scrolled'), true);
  const again = () => { look(''); win.requestAnimationFrame(again); };
  again();
}

describe('The way back', () => {
  beforeEach(() => {
    unanswered.length = 0;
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


  afterEach(function () {
    cy.writeFile(`cypress/artifacts/place/${String(turned).padStart(2, '0')}-${this.currentTest?.state}.json`, seen);
  });
  for (let turn = 1; turn <= 20; turn += 1)
  it(`comes back ${turn}`, () => {
      turned = turn;
    findByEconomyAnswers();
    suggestionsForSol();
    theSystemsPageAnswers();
    // Until the page finds that the map cannot start here, it may ask for the
    // stars around the system. The API's own answer when it is too busy.
    cy.intercept('GET', '/api/map/systems?*', {
      statusCode: 503,
      headers: { 'retry-after': '2' },
      body: { detail: 'Server busy, try again shortly' },
    });
    visit('/find?page_size=10&by=economy');
    cy.wait('@economy');
    searchNearSol();
    cy.wait('@economy');
    cy.contains('h1', 'Near Sol').should('be.visible');
    // Not the rows of the search before, which stay until the new ones are in.
    cy.get('#explore-results').should('have.attr', 'aria-busy', 'false');
    // Find has no map in it any more.
    cy.get('canvas').should('not.exist');
    cy.get('[data-system-result]').should('have.length', 10);

    const id64 = LP_634_1;
    cy.get(`li[data-system-result="${id64}"]`)
      .scrollIntoView()
      .then(($row) => {
        const { scrollY } = $row[0].ownerDocument.defaultView!;
        expect(scrollY, 'the page is scrolled').to.be.greaterThan(0);
        cy.wrap($row)
          .find('[data-result-map-open]')
          .click({ scrollBehavior: false });
        cy.location('pathname').should('eq', '/map');
        cy.location('search').should('eq', `?system=${id64}`);
        cy.contains(
          '[role=alert]',
          'The galaxy map could not start on this device.',
        ).should('be.visible');
        cy.get('[data-map-card]').within(() => {
          cy.contains('h2', 'LP 634-1');
          cy.contains('ly from Sol');
          cy.contains('a', 'System page')
            .should('have.attr', 'href')
            .and('contain', id64);
          cy.contains('a', 'Plan here');
          cy.contains('a', 'Search near here');
        });
        cy.get('[data-map-layer=results]')
          .should('contain.text', '10 systems')
          .and('contain.text', 'Near Sol');
        // The map has the window: nothing to scroll sideways or down.
        cy.window().then((win) => {
          const page = win.document.documentElement;
          expect(page.scrollWidth).to.be.at.most(page.clientWidth);
          expect(page.scrollHeight).to.be.at.most(page.clientHeight);
        });
        cy.injectAxe();
        cy.checkA11y();

        // On a phone the panel is out of the way until it is asked for.
        cy.viewport(390, 844);
        cy.contains('button', 'Hide').click();
        cy.get('#map-tools').should('not.be.visible');
        cy.contains('button', 'Search and layers').should('have.focus');
        cy.checkA11y();
        cy.contains('button', 'Search and layers').click();
        cy.checkA11y();
        cy.viewport(1440, 900);

        cy.window().then(watch);
        cy.contains('a', 'Back to results').click();
        cy.location('pathname').should('eq', '/find');
        cy.get(`li[data-system-result="${id64}"]`)
          .should('have.class', 'selected')
          .find('[data-result-map-open]')
          .should('have.focus');
        cy.window().should((win) => {
          expect(win.scrollY).to.be.closeTo(scrollY, 1);
        });
      });
    // On a phone it is as it was too.
    cy.window().then((win) => say(win, 'BEFORE IT SHRINKS'));
    cy.viewport(390, 844);
    // (Its top is shorter there: the place is measured once that has followed.)
    cy.contains('a', /^\s*All on map\s*$/u).should('be.visible');
    cy.get(`li[data-system-result="${id64}"]`)
      .scrollIntoView()
      .then(($row) => {
        say($row[0].ownerDocument.defaultView!, 'MEASURED');
        const { scrollY } = $row[0].ownerDocument.defaultView!;
        expect(scrollY, 'the page is scrolled').to.be.greaterThan(500);
        cy.wrap($row)
          .find('[data-result-map-open]')
          .click({ scrollBehavior: false });
        cy.contains('button', 'Search and layers').click();
        cy.contains('a', 'Back to results').click({ scrollBehavior: false });
        cy.get(
          `li[data-system-result="${id64}"] [data-result-map-open]`,
        ).should('have.focus');
        cy.window().should((win) => {
          expect(win.scrollY).to.be.closeTo(scrollY, 1);
        });
      });
    // Two searches were made, and coming back made no third.
    cy.get('@economy.all').should('have.length', 2);
  });
});
