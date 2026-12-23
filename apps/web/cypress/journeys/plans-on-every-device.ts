import {
  A_SMALL_PLAN,
  aMemberOpensThePlan,
  LP_634_1,
  nothingScrollsSideways,
  planInOrbit,
  theChecksAreNotAnswered,
  unanswered,
  visit,
} from './shared';

/** A plan or named copy on the account. */
interface PlanOnAccount {
  system_id64: string;
  copy_id: string | null;
  version: number;
  save_id: string;
  plan: { sites: { facility_id: string }[] };
}

/** A member's plans on their account, for as long as the journey runs, by the
 * site's own rule: a plan is kept only when nobody has changed it since. */
function aMembersPlans(): PlanOnAccount[] {
  const kept: PlanOnAccount[] = [];
  let version = 1797940860000;
  const shown = (one: PlanOnAccount, whole = true) => ({
    ...one,
    there: true,
    changed_at: '2026-12-22T14:02:00Z',
    plan: whole ? one.plan : null,
  });
  const find = (system: string, copy: string | null) =>
    kept.find((one) => one.system_id64 === system && one.copy_id === copy);
  cy.intercept('GET', '/api/v1/my-plans', (request) =>
    request.reply({
      ready: true,
      plans: kept.map(({ system_id64, copy_id, version: at }) => ({
        system_id64,
        copy_id,
        version: at,
        there: true,
      })),
      favourites: [],
    }),
  );
  cy.intercept('POST', '/api/v1/my-plans/read', (request) => {
    const { plans } = request.body as {
      plans: { system_id64: string; copy_id: string | null }[];
    };
    request.reply({
      plans: plans.flatMap(({ system_id64, copy_id }) => {
        const one = find(system_id64, copy_id);
        return one ? [shown(one)] : [];
      }),
    });
  });
  cy.intercept(
    'PUT',
    /^\/api\/v1\/my-plans\/\d+\/(plan|copies)/u,
    (request) => {
      const [, system, copy] =
        /my-plans\/(\d+)\/(?:plan|copies\/(.+))$/u.exec(request.url) ?? [];
      const { plan, was, save_id } = request.body as {
        plan: PlanOnAccount['plan'];
        was: number;
        save_id: string;
      };
      const before = find(system, copy ?? null);
      if ((before?.version ?? 0) !== was) {
        request.reply({ saved: false, now: before ? shown(before) : null });
        return;
      }
      if (before) kept.splice(kept.indexOf(before), 1);
      version += 1000;
      const now = {
        system_id64: system,
        copy_id: copy ?? null,
        version,
        save_id,
        plan,
      };
      kept.push(now);
      request.reply({ saved: true, now: shown(now, false) });
    },
  );
  return kept;
}

/** The page waits a second and a half after a change before it saves it. */
const SAVED_BY_THEN = 10_000;

describe("What a member's plans do on every device", () => {
  beforeEach(() => {
    unanswered.length = 0;
  });
  afterEach(() => {
    cy.then(() =>
      expect(
        unanswered,
        'questions the page asked that this journey has no answer for',
      ).to.deep.equal([]),
    );
  });

  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const) {
    it(`brings the browser's plan to the account, finds it in another browser, and says when a change is not saved, ${width} wide`, () => {
      // The browser has a plan from before it was kept on the account.
      cy.on('window:before:load', (page) => {
        if (page.localStorage.getItem('ed-finder:journey')) return;
        page.localStorage.setItem('ed-finder:journey', 'begun');
        page.localStorage.setItem(
          'ed_colony_projects_v1',
          JSON.stringify(A_SMALL_PLAN),
        );
      });
      let kept: PlanOnAccount[] = [];
      /** What the account has of the plan, once it has it. Not counted in
       * requests: a page being closed sends what it had not saved yet. */
      const theAccountHas = (...builds: string[]) =>
        cy
          .wrap(null, { timeout: SAVED_BY_THEN })
          .should(() =>
            expect(
              kept.map((one) => one.plan.sites.map((site) => site.facility_id)),
            ).to.deep.equal([builds]),
          );
      aMemberOpensThePlan(
        () => [],
        () => {
          theChecksAreNotAnswered();
          kept = aMembersPlans();
        },
      );
      cy.viewport(width, height);
      cy.get('[data-plan-question]').should(
        'contain.text',
        'Keep 1 plan on your account?',
      );
      cy.get('[data-plan-kept]').should('contain.text', 'Kept in this browser');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y('[data-plan-question]');
      cy.contains(
        '[data-plan-question] button',
        'Keep it on my account',
      ).click();
      theAccountHas('coriolis_station', 'orbital_installation_mining_outpost');
      cy.get('[data-plan-question]').should('not.exist');
      cy.get('[data-plan-notice]').should(
        'contain.text',
        'On your account now: 1 plan.',
      );
      cy.get('[data-plan-kept]').should('contain.text', 'Kept on your account');

      // A change is there at once, and on the account a moment later.
      planInOrbit('orbital_outpost_civilian');
      theAccountHas(
        'coriolis_station',
        'orbital_installation_mining_outpost',
        'orbital_outpost_civilian',
      );

      // Another browser: nothing of the member's is in it yet.
      cy.clearLocalStorage();
      cy.then(() =>
        cy
          .window()
          .then((page) =>
            page.localStorage.setItem('ed-finder:journey', 'begun'),
          ),
      );
      visit('/build');
      cy.get(`[data-system-card="${LP_634_1}"]`)
        .should('contain.text', 'LP 634-1')
        .find('a')
        .first()
        .click();
      cy.contains('h1', 'LP 634-1');
      cy.get('#plan-tool-order').should('contain.text', '(3)');
      nothingScrollsSideways();

      // The site is away: the change stays, and the page says where it is.
      // (It answers 503. A cut connection the browser tries again by itself,
      // five times or more, before it tells the page.)
      cy.intercept('GET', '/api/v1/my-plans', { statusCode: 503, body: {} });
      cy.intercept('PUT', '/api/v1/my-plans/**', { statusCode: 503, body: {} });
      planInOrbit('orbital_outpost_civilian');
      cy.get('[data-plan-kept]', { timeout: SAVED_BY_THEN }).should(
        'contain.text',
        'Not saved to your account yet',
      );
      cy.get('#plan-tool-order').should('contain.text', '(4)');
      nothingScrollsSideways();
    });
  }
});
