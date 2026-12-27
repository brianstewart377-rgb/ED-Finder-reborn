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

describe('What a visitor does', () => {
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

  for (let turn = 1; turn <= 1; turn += 1)
  // Whether each can be claimed is asked for once the systems are there. They
  // stay where they are as that answer comes: nobody loses the one they read, or
  // comes back from the map to another one.
  for (const [width, height, look] of [
    [360, 800, 'steel'],
    [390, 844, 'hud'],
    [412, 915, 'steel'],
    [1440, 900, 'hud'],
  ] as const)
    it(`has the systems where they are when it is said which can be claimed, ${width} wide, ${look}, ${turn}`, () => {
      cy.viewport(width, height);
      findByEconomyAnswers();
      claimsAnswer(2_500);
      cy.visit('/find?page_size=10&by=economy&economy=Refinery', {
        onBeforeLoad: (page) => {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
        },
      });
      const tops = ($rows: JQuery<HTMLElement>) =>
        [...$rows].map((row) => Math.round(row.getBoundingClientRect().top));
      cy.get('[data-can-claim=waiting]').should('have.length', 10);
      cy.document().its('fonts.status').should('equal', 'loaded');
      cy.get('[data-system-result]').then(($rows) => {
        const before = tops($rows);
        cy.contains('[data-none-now]', 'can be claimed today').should(
          'be.visible',
        );
        cy.get('[data-can-claim=waiting]').should('not.exist');
        cy.get('[data-system-result]').then(($now) =>
          expect(tops($now), 'where each one begins').to.deep.equal(before),
        );
      });
    });

});
