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

import canClaim from '../fixtures/journeys/can-claim.json';
import realCheck from '../../src/lib/features/plan/__fixtures__/plan-evaluate-real.json';
import realGoods from '../../src/lib/features/plan/__fixtures__/plan-goods-real.json';
import realPlan from '../../src/lib/features/plan/__fixtures__/plan-propose-real.json';
import realSell from '../../src/lib/features/plan/__fixtures__/plan-sell-real.json';
import statGoals from '../../src/lib/features/plan/__fixtures__/plan-stat-goals-real.json';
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

/** Brings something in a card or a side panel to the middle of it, clear of
 * the heading that stays at its top. */
function toTheMiddle($thing: JQuery<HTMLElement>): void {
  $thing[0].scrollIntoView({ block: 'center' });
}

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
  claimsAnswer();
}

/**
 * Whether systems can be claimed, and from where: worked out on 23 December
 * 2026 from Spansh's records of the systems Find's answers name, by the rule
 * the site has (apps/api/src/can_claim.py). A system that is not among them is
 * left out of the answer, as the site leaves out one it does not have.
 */
function claimsAnswer(): void {
  cy.intercept('POST', '/api/v1/can-claim', (request) => {
    const { systems } = request.body as { systems: string[] };
    request.reply({
      reach_ly: canClaim.reach_ly,
      systems: systems.flatMap(
        (id) => canClaim.systems.find((one) => one.system_id64 === id) ?? [],
      ),
    });
  }).as('claims');
  // A member with no colony and no carrier. A visitor's page asks neither.
  cy.intercept('GET', '/api/v1/haul/colonies*', {
    claims_known: true,
    colonies: [],
    planned: [],
    my_commanders: [],
  });
  cy.intercept('GET', '/api/v1/haul/carriers*', { ready: true, carriers: [] });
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
    [`/api/v1/systems/${LP_634_1}/ports`, 'ports'],
    [`/api/v1/systems/${LP_634_1}/factions`, 'factions'],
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

/** One row of a member's notes, as the site answers it. */
interface KeptNote {
  system_id64: string;
  system_name: string | null;
  place: null;
  bookmarked: boolean;
  note: string;
  changed_at: string;
}

/** A member's own notes and bookmarks, kept for as long as the journey runs,
 * as the site keeps them. */
function aMembersNotes(kept: KeptNote[] = []): KeptNote[] {
  const change = (id: string, to: Partial<KeptNote>) => {
    const at = kept.findIndex((one) => one.system_id64 === id);
    const [before] = at < 0 ? [] : kept.splice(at, 1);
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

/** A site that cannot keep plans on an account yet: they stay in the browser,
 * as a visitor's do. The journeys that are not about the account have this. */
function plansStayInTheBrowser(): void {
  cy.intercept('GET', '/api/v1/my-plans', {
    ready: false,
    plans: [],
    favourites: [],
  });
}

/** The site has too few deliveries of any build to tell a pace by. */
function noPaceYet(): void {
  cy.intercept('GET', '/api/v1/haul/builds/*/pace', (request) =>
    request.reply({
      market_id: Number(new URL(request.url).pathname.split('/').at(-2)),
      deliveries: [],
    }),
  );
}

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

  it('arrives, and is shown the three things the site does', () => {
    visit('/');
    cy.wait('@session');
    cy.get('h1')
      .should('have.length', 1)
      .and('have.text', 'Find your next frontier.');
    cy.contains('button', 'Sign in with Frontier').should('be.visible');
    cy.get('header nav a').then(($links) => {
      expect(
        $links
          .toArray()
          .map((link) => [link.textContent?.trim(), link.getAttribute('href')]),
      ).to.deep.equal([
        ['Find', '/find?by=economy'],
        ['Map', '/map'],
        ['System', '/system'],
        ['Build', '/build'],
        ['Exobiology', '/exobiology'],
      ]);
    });
    cy.get('a.journey-step').then(($steps) => {
      expect(
        $steps.toArray().map((step) => step.getAttribute('href')),
      ).to.deep.equal(['/find?by=economy', '/system', '/build']);
    });
    // The search box on the home page leads into Find by economy, with an
    // economy to choose beside the system.
    cy.get('#home-reference-system').should('have.attr', 'role', 'combobox');
    cy.get('#home-economy option').then(($options) => {
      expect(
        $options.toArray().map((option) => option.textContent?.trim()),
      ).to.deep.equal([
        'Any economy',
        'Agriculture',
        'Extraction',
        'High Tech',
        'Industrial',
        'Military',
        'Refinery',
        'Tourism',
      ]);
    });
    cy.contains('a', 'Or open Find without a reference system').click();
    cy.location('pathname').should('eq', '/find');
    cy.location('search').should('eq', '?by=economy');
    cy.contains('h1', 'Find a system to build in').should('be.visible');
    cy.get('select[aria-label="Economy"]').should('have.value', '');
    cy.contains(
      'Choose an economy, or search for a system to see what is near it.',
    );
  });

  it('changes the look on two pages, and is met by it on the next visit', () => {
    const lookIs = (name: string) =>
      cy.document().its('documentElement.dataset.look').should('eq', name);
    /** How far down the page the header, its menu and switch, and Home's
     *  heading, form and cards stand. */
    const places = () =>
      cy
        .window()
        .then((win) =>
          [
            '.workspace-header',
            '.workspace-header nav',
            '.look-switch',
            'h1',
            '.home-find-form',
            '.home-steps',
          ].map((one) =>
            Math.round(
              win.document.querySelector(one)!.getBoundingClientRect().top +
                win.scrollY,
            ),
          ),
        );
    cy.viewport(1568, 1000);
    visit('/');
    cy.wait('@session');
    lookIs('steel');
    cy.get('#site-icon').should('have.attr', 'href').and('contain', 'steel');
    cy.injectAxe();
    cy.checkA11y();
    places().then((before) => {
      cy.contains('[aria-label=Look] button', 'HUD').click();
      lookIs('hud');
      places().should('deep.equal', before);
    });
    cy.get('#site-icon').should('have.attr', 'href').and('contain', 'hud');
    cy.contains('[aria-label=Look] button', 'HUD').should(
      'have.attr',
      'aria-pressed',
      'true',
    );
    cy.checkA11y();

    // It goes along to another page, a list of systems and all.
    cy.contains('header nav a', 'Build').click();
    cy.contains('h1', 'Colony planner');
    lookIs('hud');
    cy.checkA11y();
    cy.contains('[aria-label=Look] button', 'Steel').click();
    lookIs('steel');
    cy.checkA11y();
    cy.contains('[aria-label=Look] button', 'HUD').click();

    // The next visit is in HUD before the page has drawn anything: nothing
    // of the site has run yet when its look is already on.
    cy.visit('/build', {
      onBeforeLoad(win) {
        withoutGraphics(win);
        new win.MutationObserver((_, watch) => {
          if (!win.document.body) return;
          watch.disconnect();
          const first = win.document.documentElement.dataset.look;
          (win as Window & { firstLook?: string }).firstLook = first;
        }).observe(win.document, { childList: true, subtree: true });
      },
    });
    cy.contains('h1', 'Colony planner');
    cy.window().its('firstLook').should('eq', 'hud');

    // On a phone the switch is in the header too, on the logo's row.
    cy.viewport(390, 844);
    cy.contains('[aria-label=Look] button', 'Steel')
      .should('be.visible')
      .then(($key) => {
        expect($key[0].getBoundingClientRect().right).to.be.at.most(390);
        expect($key[0].getBoundingClientRect().height).to.be.at.least(24);
      });
    cy.injectAxe();
    cy.checkA11y();
  });

  it('opens a page by the address it used to have, and goes back in one press', () => {
    theSystemsPageAnswers();
    visit('/');
    cy.contains('h1', 'Find your next').should('be.visible');
    changeAddress(`/inspect?tab=stations&system=${LP_634_1}`);
    cy.contains('h1', 'LP 634-1');
    cy.location('pathname').should('eq', '/system');
    cy.location('search').should('eq', `?tab=stations&system=${LP_634_1}`);
    cy.go('back');
    cy.contains('h1', 'Find your next').should('be.visible');
    cy.location('pathname').should('eq', '/');

    // The keyboard's way past the menu stays on the page.
    cy.contains('a', 'Skip to main content').focus().click();
    cy.focused().should('have.id', 'main-content');
    cy.location('pathname').should('eq', '/');
    cy.contains('h1', 'Find your next').should('be.visible');

    // What stood behind the # comes along: the oldest links kept the system
    // there, and it is read on the new page.
    changeAddress(`/plan?tab=bodies#system/${LP_634_1}`);
    cy.contains('h1', 'LP 634-1');
    cy.location('pathname').should('eq', '/system');
    cy.location('search').should('eq', `?tab=bodies&system=${LP_634_1}`);
    cy.location('hash').should('eq', '');
  });

  it('opens Build on a phone: five menu items in one row, and Plan first', () => {
    cy.viewport(390, 844);
    visit('/');
    cy.contains('.workspace-header nav a', 'Build').click();
    cy.location('pathname').should('eq', '/build');
    cy.contains('.workspace-header nav a', 'Build').should(
      'have.attr',
      'aria-current',
      'page',
    );
    cy.get('.workspace-header nav a').should(($links) => {
      const boxes = [...$links].map((link) => link.getBoundingClientRect());
      expect(boxes.length, 'menu items').to.equal(5);
      expect(
        new Set(boxes.map((box) => Math.round(box.top))).size,
        'rows',
      ).to.equal(1);
      expect(boxes[0].left, 'left edge').to.be.at.least(0);
      expect(boxes[4].right, 'right edge').to.be.at.most(390);
    });
    cy.contains('h1', 'Colony planner').should('be.visible');
    cy.get('nav[aria-label="Plan or Haul"] a[aria-current=page]').should(
      'have.text',
      'Plan',
    );
    cy.window().then((win) =>
      expect(
        win.document.documentElement.scrollWidth,
        'page width',
      ).to.be.at.most(390),
    );
    cy.injectAxe();
    cy.checkA11y();
    cy.contains('nav[aria-label="Plan or Haul"] a', 'Haul').click();
    cy.location('pathname').should('eq', '/build/haul');
    cy.contains('h2', 'Sign in to see your builds').should('be.visible');
    cy.checkA11y();
  });

  it('opens one of the systems found, and reads its bodies and stations', () => {
    findByEconomyAnswers();
    suggestionsForSol();
    theSystemsPageAnswers();
    // With no economy, Find first shows the systems with the most room to
    // build, then the systems near the one chosen.
    visit('/find?page_size=10&by=economy');
    cy.wait('@economy');
    cy.contains('h1', 'Most room to build').should('be.visible');
    searchNearSol();
    cy.wait('@economy');
    cy.contains('h1', 'Near Sol').should('be.visible');

    cy.get(`li[data-system-result="${LP_634_1}"]`)
      .should('contain.text', 'LP 634-1')
      .find('[data-result-select]')
      .click();
    cy.get('#explore-result').contains('a', 'System page').click();

    cy.location('pathname').should('eq', '/system');
    cy.location('search').should('contain', `system=${LP_634_1}`);
    cy.get('h1').should('contain.text', 'LP 634-1');
    cy.contains(`ID64 ${LP_634_1}`);
    cy.contains('-23.34, -9.78, 28.19 ly');
    cy.contains('DA6 VII');

    // Overview: the seven economies, strongest first, all at its icy moon:
    // Industrial up to 2.6, then Tourism 2.4; Agriculture last, with the
    // game's farm bug named.
    cy.contains('[role=tab]', 'Overview').should(
      'have.attr',
      'aria-selected',
      'true',
    );
    cy.get(
      'table[aria-labelledby$="-economies"] tbody [data-economy-row]',
    ).then(($rows) => {
      const rows = $rows
        .toArray()
        .map((row) =>
          [...row.children].map(
            (cell) => cell.textContent?.replace(/\s+/gu, ' ').trim() ?? '',
          ),
        );
      expect(rows.map((row) => row[0])).to.deep.equal([
        'Industrial',
        'Tourism',
        'Extraction',
        'High Tech level with Extraction',
        'Military level with High Tech',
        'Refinery level with Military',
        'Agriculture',
      ]);
      expect(rows[0]).to.deep.equal([
        'Industrial',
        '2.6',
        'LP 634-1 1 a Icy body',
        '0.8',
        '1.0',
        'Nothing else at that port: a pure market.',
      ]);
      expect([rows[1]![1], ...rows[1]!.slice(3, 5)]).to.deep.equal([
        '2.4',
        '1.2',
        '0.0',
      ]);
    });
    cy.contains(
      '[data-economies-warning]',
      "Take care: on a planet's surface, an Agriculture port",
    );
    cy.contains('[data-economies-room]', 'Room:');
    // The old scores are off the page.
    cy.contains('Tier B').should('not.exist');
    cy.get('section.colony-potential').should('not.exist');
    cy.contains('Not integrated yet').should('not.exist');

    // Bodies: the star and its four icy bodies, by their real names.
    cy.contains('[role=tab]', 'Bodies').click();
    for (const name of [
      'LP 634-1 1',
      'LP 634-1 1 a',
      'LP 634-1 2',
      'LP 634-1 3',
    ]) {
      cy.contains(name).should('exist');
    }
    cy.contains('Star · DA6 VII');
    cy.contains('Icy body');

    // Stations: there are none, and the page says so; it is not left blank.
    cy.contains('[role=tab]', 'Stations').click();
    cy.contains('No stations are recorded for this system.').should(
      'be.visible',
    );

    // The page scrolls, and no box in it does: at a desk and on a phone, where
    // the number people come for is on the screen with its economy and body.
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      cy.viewport(width, height);
      for (const tab of ['Bodies', 'Overview']) {
        cy.contains('[role=tab]', tab).click();
        cy.get('[role=tabpanel]:visible').should(([panel]) => {
          const win = panel.ownerDocument.defaultView!;
          for (const box of [panel, ...panel.querySelectorAll('*')]) {
            if (!/auto|scroll/u.test(win.getComputedStyle(box).overflowY))
              continue;
            expect(
              box.scrollHeight - box.clientHeight,
              `${tab} at ${width}: hidden in a box`,
            ).to.be.at.most(1);
          }
          expect(
            panel.ownerDocument.documentElement.scrollWidth,
            'page width',
          ).to.be.at.most(width);
        });
      }
    }
    cy.contains('h1', 'LP 634-1').should(([name]) => {
      expect(
        name.getBoundingClientRect().bottom +
          name.ownerDocument.defaultView!.scrollY,
        'the name is on the first screen',
      ).to.be.lessThan(500);
    });
    cy.get('[data-economy-row=Industrial] > *:visible').should(($cells) => {
      expect([...$cells].map((cell) => cell.textContent?.trim())[1]).to.equal(
        '2.6',
      );
      expect($cells, 'columns on a phone').to.have.length(3);
      expect(
        $cells[2].getBoundingClientRect().right,
        'the last column',
      ).to.be.at.most(390);
    });
    cy.contains('summary', 'More about Industrial').click();
    cy.contains('[data-economy-rest=Industrial]', 'Port starts with 1.0');
    cy.injectAxe();
    cy.checkA11y();
    cy.viewport(1440, 900);

    // And the way back leads to the same search, not to an empty Find;
    // the other way searches near LP 634-1 instead.
    cy.contains('a', 'Back to results')
      .should('have.attr', 'href')
      .and('match', /^\/find\?/u)
      .and('contain', `near=${SOL}`);
    cy.contains('a', 'Search near this system')
      .should('have.attr', 'href')
      .and('contain', `near=${LP_634_1}`)
      .and('contain', `selected=${LP_634_1}`);
  });

  it('is told when Find cannot answer, and is not shown an empty list as if it were the answer', () => {
    suggestionsForSol();
    // The API's own answer when its database is too busy to be asked
    // (apps/api/src/find_economy.py).
    cy.intercept('POST', '/api/find/economy', {
      statusCode: 503,
      headers: { 'retry-after': '2' },
      body: { detail: 'Server busy, try again shortly' },
    }).as('economy');
    visit('/find?by=economy');
    searchNearSol();
    cy.wait('@economy');

    cy.contains('[role=alert]', 'Find cannot answer just now')
      .should('be.visible')
      .within(() => {
        cy.contains('Server busy, try again shortly');
        cy.contains('button', 'Retry');
      });
    cy.get('li[data-system-result]').should('have.length', 0);
  });

  // -- Find by economy --

  it('finds the best systems for an economy, and is told why one is there', () => {
    findByEconomyAnswers();
    const HD_52057 = '168288845';
    visit('/find?page_size=10&by=economy&economy=Refinery');
    cy.wait('@economy');

    cy.contains('h1', 'Best for Refinery').should('be.visible');
    // The list is 20,000 systems deep, and the page says so: these are not
    // "the best in the galaxy".
    cy.contains(
      'Up to 250 LY from inhabited space · the best 20,000 for Refinery · strongest Refinery body first',
    );
    cy.contains('Showing 1 to 10 of 1,000+, the first 1,000 listed');
    cy.get('[data-system-result]').should('have.length', 10);
    // Nothing opens by itself; the short guide is there to be asked for.
    cy.get('[role=dialog]:visible').should('not.exist');
    cy.contains('button', 'How to read a result').click();
    cy.contains('.inspect-popout', 'In colour, the economy').should(
      'be.visible',
    );
    cy.contains('[role=dialog]:visible button', 'Close').click();
    cy.get('[role=dialog]:visible').should('not.exist');
    cy.get(`li[data-system-result="${HD_52057}"]`).within(() => {
      cy.contains('HD 52057');
      // Why it is good: the economy, how far it goes, the body, the room.
      cy.contains(
        '[data-economy-summary]',
        'Refinery up to 9.8 at HD 52057 16 i',
      );
      cy.get('.kit-gauge').should('contain.text', '9.8');
      cy.contains('dl div', 'Landable').should('contain.text', '33');
      cy.contains('dl div', 'Bodies').should('contain.text', '51');
      // Not one to claim today, and the line says so.
      cy.get('[data-can-claim]').should(
        'have.text',
        'Not yet: at least 9 claims in a row, nearest seller 132 ly away',
      );
      // Nothing else to press but that, the name's copy, the card, and two
      // ways on.
      cy.get('button').should('have.length', 3);
      cy.contains('a', 'System');
      cy.contains('a', 'Show on map');
    });
    // Every result here comes to 9.8, so the cards compare their room.
    cy.contains('All reach 9.8, so the gauges show ground slots.');
    cy.get('[data-system-result]')
      .eq(1)
      .find('.kit-gauge')
      .should('contain.text', '87+')
      .and('contain.text', 'ground slots');
    // The whole card opens it, not only its key, large or small.
    cy.get('[data-system-result]').eq(1).click(200, 20);
    cy.contains('[role=dialog]:visible button', 'Close').click();
    cy.get(`li[data-system-result="${HD_52057}"]`).click(200, 20);

    cy.get('[role=dialog]:visible')
      .should('have.length', 1)
      .and('have.attr', 'aria-label', 'Why here? HD 52057');
    // The results stand beside it, and can still be used.
    cy.get('#explore-result').should(([panel]) => {
      const row = panel.ownerDocument.querySelector('.result-list h2')!;
      expect(row.getBoundingClientRect().right).to.be.lessThan(
        panel.getBoundingClientRect().left,
      );
    });
    cy.get('[role=dialog]:visible').within(() => {
      // Where to go and what to keep are in view as it opens.
      cy.contains('a', 'System page').should('be.visible');
      cy.contains('a', 'Show on map').should('be.visible');
      cy.contains('a', 'Plan here')
        .should('be.visible')
        .and('have.attr', 'href')
        .and('contain', `system=${HD_52057}`);
      cy.contains('button', 'Pin').should('be.visible');
      cy.contains('h3', 'Refinery at HD 52057 16 i');
      // The answer first: what to build, where, and the main reason.
      cy.contains(
        '[data-why-verdict]',
        'Build your port at HD 52057 16 i, and put a Refinery hub on each of its 7 ground slots. Each one gets a bonus for the rich reserves.',
      ).should('be.visible');
      cy.contains('[data-chip=bonus]', '+0.4 rich reserves').should(
        'be.visible',
      );
      // Each number, as it is made up, is in a fold, shut to begin with.
      cy.contains('[data-way]', 'On the ground: 1.2.').should('not.be.visible');
      cy.contains('summary', 'Other ways to build').click();
      cy.contains('[data-way]', 'On the ground: 1.2.').should('be.visible');
      cy.contains(
        'On the ground: 1.2. That is 0.8 for the link, +0.4 for major or pristine reserves in the system. Built as: Refinery hub.',
      );
      cy.contains(
        'A port here starts with 1.4. That is 1.0 from the body, +0.4 for major or pristine reserves in the system.',
      );
      cy.contains("Up to 9.8: the port's 1.4, plus 7 × 1.2");
      cy.contains('summary', 'Room in the whole system').click();
      cy.contains(
        'The whole system has room for 81 or more ground builds in total, across 33 landable bodies (about 2 each, predicted)',
      ).should('be.visible');
      // What the galaxy data cannot tell is said as that, not as a guess.
      cy.contains('either it has none, or nobody has scanned it');
      cy.contains('look for the flag in the system map');
      // The details are the last fold: the same numbers in a table.
      cy.contains('summary', 'Details: ').click();
      cy.contains('Build at HD 52057 16 i, Rocky body').should('be.visible');
      cy.contains(
        'HD 52057 16 i has room for 7 or more ground builds (predicted)',
      );
      // Each facility adds 1.2, a port starts with 1.4, up to 9.8.
      cy.contains('[data-economy-card] tbody tr', 'Refinery').within(() => {
        cy.get('td').should(($cells) => {
          expect(
            $cells.toArray().map((cell) => cell.textContent?.trim()),
          ).to.deep.equal(['1.2', '1.4', '9.8']);
        });
      });
      cy.contains('Nothing else at that port: a pure market.');
      cy.contains('orbital slots probably 58 to 77 across these 51 bodies');
      // A word's meaning, with the pointer on it.
      cy.contains('th button', 'Up to').trigger('mouseenter');
      cy.get('[role=tooltip]').should(
        'contain.text',
        'How far the economy can be built up here',
      );
      cy.contains('th button', 'Up to').trigger('mouseleave');
      cy.get('[role=tooltip]').should('not.exist');
    });
    cy.injectAxe();
    cy.checkA11y();
    cy.get('body').type('{esc}');
    cy.get('[role=dialog]:visible').should('not.exist');
    cy.location('search').should('include', `selected=${HD_52057}`);
  });

  it('finds an economy near a system, strongest first and then purest first', () => {
    findByEconomyAnswers();
    suggestionsForSol();
    visit('/find?page_size=10&by=economy&economy=Refinery');
    cy.wait('@economy');
    searchNearSol();
    cy.wait('@economy');

    cy.contains('h1', 'Refinery near Sol').should('be.visible');
    cy.contains('Within 250 LY of Sol · strongest Refinery body first');
    cy.get('[data-system-result]').should('have.length', 10);
    cy.get('[data-system-result]')
      .eq(0)
      .should('contain.text', 'Col 285 Sector GD-F b26-1')
      .and('contain.text', '222.38 LY');
    cy.get('[data-system-result]')
      .eq(2)
      .should('contain.text', 'Col 285 Sector OC-V d2-86');
    cy.contains('button', 'Strongest').should(
      'have.attr',
      'aria-pressed',
      'true',
    );

    // One click to the other order: the fewest economies below second place.
    cy.contains('button', 'Purest').click();
    cy.wait('@economy');
    cy.contains(
      'Within 250 LY of Sol · Refinery ports with the fewest third economies first',
    );
    cy.location('search').should('include', 'order=purest');
    cy.contains('button', 'Purest').should('have.attr', 'aria-pressed', 'true');
    cy.get('[data-system-result]')
      .eq(2)
      .should('contain.text', 'Col 285 Sector NU-C b27-10');
    // Each result of this order has one other economy, which sits second
    // and does no harm, and none below it.
    // Shown one after another, in the same panel.
    cy.get('[data-result-select]').should('have.length', 10);
    cy.get('[data-result-select]').each(($line) => {
      const name = $line.closest('li').find('h2, h3').text();
      cy.wrap($line).click('left');
      cy.get('#explore-result')
        .should('have.attr', 'aria-label', `Why here? ${name}`)
        .find('[data-economy-card] .also')
        .invoke('text')
        .should('match', /\(second\)\.\s*$/u);
    });
  });

  it('sees its results on the map, looks at one, and comes back to the list as it was', () => {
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
          cy.contains('a', 'Find near here');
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
    cy.viewport(390, 844);
    cy.get(`li[data-system-result="${id64}"]`)
      .scrollIntoView()
      .then(($row) => {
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

  it('finds one body for two economies together', () => {
    findByEconomyAnswers();
    suggestionsForSol();
    visit('/find?page_size=10&by=economy&economy=Refinery');
    cy.wait('@economy');
    searchNearSol();
    cy.wait('@economy');
    cy.get('select[aria-label="Together with"]').select('Industrial');
    cy.wait('@economy');

    cy.contains('h1', 'Industrial + Refinery near Sol').should('be.visible');
    cy.contains(
      'Within 250 LY of Sol · best body for Industrial + Refinery first',
    );
    cy.location('search').should('include', 'economy=Industrial+Refinery');
    // A pair has one order of its own.
    cy.contains('button', 'Purest').should('not.exist');
    // The guide says what a pair's result names.
    cy.contains('button', 'How to read a result').click();
    cy.contains(
      '.inspect-popout',
      'Each result names the one body that suits both economies best.',
    )
      .contains('button', 'Close')
      .click();
    cy.get('[role=dialog]:visible').should('not.exist');
    cy.get('[data-system-result]')
      .first()
      .within(() => {
        // The first system is the same one as for Refinery alone, at the
        // same body: its line is the pair's once it names the pair.
        cy.contains(
          '[data-economy-summary]',
          'Industrial up to 5.0 · Refinery up to 6.2 at Col 285 Sector GD-F b26-1 2',
        );
        cy.get('[data-result-select]').click();
      });
    cy.get('#explore-result')
      .contains('summary', 'Details: ')
      .click()
      .parents('#explore-result')
      .within(() => {
        cy.contains('.kit-chip', 'Industrial + Refinery');
        cy.contains('Col 285 Sector GD-F b26-1');
        cy.contains('Build at Col 285 Sector GD-F b26-1 2, Rocky Ice world');
        // The body's seven ground slots are shared out between the two.
        cy.get('[data-economy-card] tbody tr').should(($lines) => {
          expect(
            $lines
              .toArray()
              .map((line) =>
                [...line.querySelectorAll('th, td')].map((cell) =>
                  cell.textContent?.replace(/\s+/gu, ' ').trim(),
                ),
              ),
          ).to.deep.equal([
            ['Industrial', '1.2', '1.4', '5.0'],
            ['Refinery', '1.2', '1.4', '6.2'],
          ]);
        });
        cy.contains(
          'The ground slots of Col 285 Sector GD-F b26-1 2 are shared out: 3 for Industrial, 4 for Refinery.',
        );
        cy.contains('Nothing else at that port: a pure pair.');
      });
  });

  it('opens the planner for a system, and is told what its marks mean', () => {
    theSystemsPageAnswers();
    // The planner's building catalogue, as Plan's own route answers it from
    // the catalogue bundled with the API.
    cy.intercept('GET', '/api/v1/plan/catalogue', {
      fixture: 'journeys/plan-catalogue.json',
    });
    // The card of the body picked below asks Plan's check what a Coriolis
    // there would start with. The answer is the one Plan's own evaluate route
    // gave, run in-process on 21 December 2026, to the very question the card
    // asks (the system's recorded bodies above, and the port alone). An empty
    // plan asks the check nothing else.
    cy.intercept('POST', '/api/v1/plan/evaluate', {
      fixture: 'journeys/lp-634-1/plan-port-start.json',
    });
    visit(`/build/plan?system=${LP_634_1}`);

    cy.contains('h1', 'LP 634-1');
    // One command bar under the title: Build order, Built so far / Whole plan built
    // and the other side panels, then, at its end, what can be done with the plan.
    cy.get('.plan-header-actions').within(() => {
      cy.contains('button', 'Review & export');
      cy.contains('summary', 'More');
      cy.contains('button', 'Built so far').should('not.exist');
    });
    // The More menu starts shut, opens on a click and shuts on a second one.
    // Cypress counts the choices of a shut <details> as visible, because the
    // browser still gives them a size, so the browser itself is asked.
    const shown = (isShown: boolean) => ($el: JQuery) => {
      expect($el[0].checkVisibility()).to.equal(isShown);
    };
    cy.get('.plan-more').within(() => {
      cy.contains('button', 'Export plan (draft)').should(shown(false));
      cy.contains('button', 'Abandon plan').should(shown(false));
      cy.contains('summary', 'More').click();
      for (const name of [
        'Export plan (draft)',
        'Save a copy…',
        'Open a copy…',
        'Import from Raven',
        'Import a Raven file',
        'Import plan',
        'Abandon plan',
      ])
        cy.contains('button', name).should(shown(true));
      cy.contains('summary', 'More').click();
      cy.contains('button', 'Abandon plan').should(shown(false));
    });
    // On a short screen (a phone turned sideways) the menu is no taller than
    // the window, scrolls inside itself, and its last choice can be reached
    // with the keyboard.
    cy.viewport(844, 390);
    cy.contains('.plan-more summary', 'More').click();
    cy.get('.plan-more-panel').should(([panel]) => {
      const page = panel.ownerDocument.defaultView!;
      expect(panel.scrollHeight, 'the menu scrolls').to.be.greaterThan(
        panel.clientHeight,
      );
      expect(
        panel.getBoundingClientRect().bottom,
        'the foot of the menu',
      ).to.be.at.most(page.innerHeight + 1);
    });
    cy.contains('.plan-more-panel a', 'Open on EDSM')
      .focus()
      .should(([link]) => {
        const box = link.getBoundingClientRect();
        expect(box.top, 'top of the last link').to.be.at.least(0);
        expect(box.bottom, 'foot of the last link').to.be.at.most(
          link.ownerDocument.defaultView!.innerHeight + 1,
        );
      });
    cy.contains('.plan-more summary', 'More').click();
    cy.get('.plan-more').should('not.have.attr', 'open');
    cy.viewport(1440, 900);
    // An empty plan says how to bring one from Raven Colonial.
    cy.get('[data-testid=plan-start]').within(() => {
      cy.contains('button', 'Import from Raven');
      cy.contains('button', 'Import a Raven file');
    });
    // Built so far / Whole plan built is in the command bar, which changes the whole
    // page; the Summary says which it shows.
    cy.get('[data-plan-command-bar]').contains(
      '[role=group]',
      'Whole plan built',
    );
    cy.get('[data-plan-summary]').within(() => {
      cy.get('[data-summary-view]').should('have.text', 'Whole plan built');
      cy.contains("Add a Primary Port to see this plan's construction points.");
    });
    // Every body of the system, with its slot counts and marks.
    cy.get('[data-plan-body]').should('have.length', 5);
    // The body picked has "Add a build here" on its card, which opens the
    // same choices as the small + in its row. The list itself has only the +.
    cy.contains('button', 'Add a build here').should('not.exist');
    cy.get('[data-plan-body]').first().find('.body-name').click();
    // Its card opens beside the layout, with what a port there would start
    // with.
    cy.contains('[data-plan-body-card]', 'If a Coriolis were built here');
    cy.contains('button', 'Add a build here').click();
    cy.get('.facility-picker-dialog')
      .should('be.visible')
      .and('contain', 'Add a facility on');
    // "Compare all" puts every facility side by side, in the browser's own
    // modal dialog over the picker. On a phone the table scrolls both ways in
    // its own box: neither the dialog nor the page scrolls. The picker is
    // opened again at phone width from the body's +: narrowing the window
    // with the body card open moves the card into a side panel, which sits
    // above the picker by design.
    // The picker's Close says "Close", as every other panel's does; a screen
    // reader hears what it closes.
    cy.get('.facility-picker-dialog button[aria-label="Close picker"]')
      .should('have.text', 'Close')
      .click();
    cy.get('[data-plan-body-card]').contains('button', 'Close').click();
    cy.get('[data-plan-body-card]').should('not.exist');
    cy.viewport(390, 844);
    cy.get('[data-plan-body]')
      .first()
      .find('button[aria-label^="Add a build on"]')
      .click();
    cy.get('.facility-picker-dialog').should('be.visible');
    cy.contains('.facility-picker-dialog button', 'Compare all').click();
    cy.get('dialog[data-facility-table]')
      .should('be.visible')
      .then(([dialog]) => {
        expect(dialog.matches(':modal'), 'modal').to.equal(true);
      })
      .find('tbody tr[data-facility-row]')
      .should('have.length', 55);
    cy.focused().should('have.text', 'Close');
    cy.get('dialog[data-facility-table] .table-box').then(([box]) => {
      expect(box.scrollWidth, 'table width').to.be.greaterThan(box.clientWidth);
      expect(box.scrollHeight, 'table height').to.be.greaterThan(
        box.clientHeight,
      );
    });
    cy.get('dialog[data-facility-table]').then(([dialog]) => {
      expect(dialog.scrollHeight, 'dialog height').to.be.at.most(
        dialog.clientHeight,
      );
      const page = dialog.ownerDocument.documentElement;
      expect(page.scrollWidth, 'page width').to.be.at.most(page.clientWidth);
    });
    cy.get('body').type('{esc}');
    cy.get('dialog[data-facility-table]').should('not.exist');
    cy.focused().should('have.text', 'Compare all');
    cy.viewport(1440, 900);
    cy.get('.facility-picker-dialog button[aria-label="Close picker"]').click();
    cy.get('.facility-picker-dialog').should('not.exist');
  });

  it('says what a port sells, and what the whole system does', () => {
    openRealPlan();
    // A ground outpost with Refinery first and Industrial second.
    cy.get('[data-plan-tile=site-08]').click();
    // It is finished, and has no name to find it by in the game.
    cy.get('[data-plan-port-became]').should(
      'contain',
      "Give this build the port's name in the game",
    );
    cy.contains('[data-plan-site-card] section', 'What it sells').within(() => {
      cy.root().should('contain', '27 of 55 building goods');
      cy.get('[aria-label="Sold, from Refinery"]').should(
        'contain',
        'CMM Composite',
      );
      cy.contains('li', 'Power Generators')
        .then(toTheMiddle)
        .should('be.visible');
      // What is not sure is folded until it is asked for.
      cy.get('[aria-label="Perhaps sold"]').should('not.be.visible');
      cy.contains('summary', 'Perhaps').click();
      cy.get('[aria-label="Perhaps sold"] li')
        .first()
        .then(toTheMiddle)
        .should('be.visible')
        .and('contain', ' in 100');
    });
    cy.injectAxe();
    cy.checkA11y();
    // Every port together, in the other look and on a phone.
    cy.contains('[aria-label=Look] button', 'HUD').click();
    cy.get('#plan-tool-economies').click({ force: true });
    cy.contains(
      '#plan-panel-economies button',
      'What the system sells',
    ).click();
    cy.get('[data-system-sells]')
      .should('contain', 'of 55 building goods')
      .and('contain', 'No port here sells');
    cy.checkA11y();
    cy.viewport(390, 844);
    cy.get('[aria-label="Goods sold here"] li')
      .first()
      .then(toTheMiddle)
      .should('be.visible');
    cy.document().then(({ documentElement: page }) =>
      expect(page.scrollWidth, 'page width').to.be.at.most(page.clientWidth),
    );
    cy.checkA11y();
  });

  it('has a port sell a good, in one press that Undo takes back', () => {
    openRealPlan();
    cy.intercept('POST', '/api/v1/plan/sell', (request) => {
      expect(request.body.site_id).to.equal('site-15');
      expect(request.body.plan.sites).to.have.length(50);
      expect(request.body.good).to.equal('powergenerators');
      request.reply(realSell.answers['site-15:powergenerators']);
    }).as('sell');
    cy.get('[data-plan-tile=site-15]').click();
    cy.contains('label', 'I want it to sell')
      .find('select')
      .select('Power Generators');
    cy.wait('@sell');
    // One large settlement, or two small ones that haul less.
    cy.get('[data-sell-way]').should('have.length', 2);
    cy.get('[data-sell-way]')
      .last()
      .should('contain', '2 × Industrial T1 S')
      .and('contain', 'Industrial becomes 1st');
    cy.injectAxe();
    cy.checkA11y();
    cy.get('[data-sell-way]').last().contains('button', 'Add to plan').click();
    cy.contains('[data-port-want] p', '2 builds added, to sell Power Gen')
      .then(toTheMiddle)
      .should('be.visible');
    cy.get('[data-plan-tile]').should('have.length', 52);
    cy.contains('button', 'Undo').click();
    cy.get('[data-plan-tile]').should('have.length', 50);
  });
  // The answer is the one the route gave for this very plan (each file's own
  // "source" says when).
  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [390, 844, 'hud'],
  ] as const)
    it(`has a low stat worked out, puts the builds in the plan, and takes them out again, ${width} wide, ${look}`, () => {
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      cy.intercept('GET', '/api/v1/haul/sites', { sites: [] });
      cy.intercept('GET', '/api/v1/haul', {
        fixture: 'journeys/haul/haul.json',
      });
      cy.intercept('POST', '/api/v1/plan/propose', (request) => {
        expect(request.body.floors, 'what is asked').to.deep.equal([
          { stat: 'security', at_least: 5 },
        ]);
        request.reply(statGoals.security.answer);
      });
      openRealPlan(width, height, look);
      const order = () => cy.get('#plan-tool-order');
      order().should('contain.text', '(50)');
      if (width > 1100) {
        // Security is the one stat below nothing, so it has the button.
        cy.contains('[data-plan-stat=security] button', 'Improve').click();
      } else {
        cy.get('.plan-more > summary').click();
        cy.contains('.plan-more button', 'Work it out for me').click();
        cy.get('[data-propose-stat=security]').click();
      }
      cy.get('[aria-label="Security: at least"]').should('have.value', '5');
      cy.injectAxe();
      cy.checkA11y('#plan-panel-propose');
      cy.contains('#plan-panel-propose button', /^Work it out$/u).click();
      // The cheapest way that does it: three builds.
      cy.contains('[data-testid=plan-propose-stop] h3', '3 new builds');
      cy.get('[data-propose-result-stat=security]')
        .should('contain.text', 'you asked for +5')
        .and('contain.text', '+6.3');
      cy.get('#plan-panel-propose').should(([panel]) =>
        expect(panel.scrollWidth, 'width of the panel').to.be.at.most(
          panel.clientWidth,
        ),
      );
      cy.checkA11y('#plan-panel-propose');
      cy.contains('button', 'Add these 3 builds to my plan').click();
      cy.contains('[data-testid=plan-propose-taken]', 'Undo takes them out');
      cy.get('[data-testid=plan-panel-propose-close]').click();
      order().should('contain.text', '(53)');
      cy.contains('.plan-history-button', 'Undo').click();
      order().should('contain.text', '(50)');
    });

  it('puts what needs attention in view, and opens the key and the other panels beside a big plan, one at a time', () => {
    openRealPlan();
    // Every build that needs something is on the first screen, with nothing
    // scrolled.
    cy.get('[data-plan-summary] .attention-pill')
      .should('have.length', 6)
      .each(([pill]) => {
        const column = pill.closest('.plan-aside')!.getBoundingClientRect();
        expect(
          pill.getBoundingClientRect().bottom,
          'foot of the last build that needs something',
        ).to.be.at.most(Math.min(1000, column.bottom));
      });
    const top = () =>
      cy
        .get('[data-plan-body]')
        .first()
        .then(
          // From the top of the page: Cypress scrolls to what it presses.
          ([body]) =>
            body.getBoundingClientRect().top +
            body.ownerDocument.defaultView!.scrollY,
        );
    // The key opens beside the plan, which does not move.
    top().then((before) => {
      cy.contains('button', 'What the marks mean').click();
      cy.get('#plan-panel-key')
        .should('be.visible')
        .contains('Orbital slots: used / total.');
      cy.get('[data-testid=plan-panel-key-close]').should('have.focus');
      top().should('equal', before);
    });
    cy.injectAxe();
    cy.checkA11y();
    // Another panel takes its place; Escape shuts it.
    cy.contains('[aria-label="Side panels"] button', 'Port economies').click({
      force: true,
    });
    cy.get('#plan-panel-key').should('not.be.visible');
    cy.get('#plan-panel-economies').should('be.visible');
    cy.contains('button', 'How to read the bars').click();
    cy.contains('[role=dialog]', 'It is not a share of the port').should(
      'be.visible',
    );
    cy.checkA11y();
    cy.focused().type('{esc}');
    cy.focused().should('have.text', 'How to read the bars').type('{esc}');
    cy.get('#plan-panel-economies').should('not.be.visible');
    cy.focused().should('have.id', 'plan-tool-economies');
    // Rows and Columns: every build's plate is one size, on one grid, and the
    // planets follow the system's order without a zigzag.
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;
    const plates = () =>
      cy.get('.plan-body-tree [data-plan-tile]').should(($plates) => {
        expect($plates, 'builds').to.have.length(50);
        const all = $plates.toArray().map((at) => at.getBoundingClientRect());
        for (const plate of all) {
          expect(near(plate.width, all[0].width), 'one width').to.equal(true);
          expect(near(plate.height, all[0].height), 'one height').to.equal(
            true,
          );
        }
      });
    const cards = () =>
      cy
        .get('.plan-body-tree > li')
        .then(($cards) =>
          $cards.toArray().map((card) => card.getBoundingClientRect()),
        );
    plates();
    // Down one column, then on at the top of the next.
    cards().then((all) => {
      const lefts = [...new Set(all.map((card) => Math.round(card.left)))];
      expect(lefts.length, 'columns').to.be.at.least(2);
      all.slice(1).forEach((card, at) => {
        const last = all[at];
        if (near(card.left, last.left))
          expect(card.top, 'under the last').to.be.at.least(last.bottom - 1);
        else {
          expect(card.left, 'the next column').to.be.greaterThan(last.right);
          expect(near(card.top, all[0].top), 'at its top').to.equal(true);
        }
      });
    });
    cy.contains('[aria-label="Lay the bodies out in"] button', 'Rows').click();
    plates();
    cards().then((all) =>
      all.slice(1).forEach((card, at) => {
        expect(near(card.left, all[0].left), 'one band wide').to.equal(true);
        expect(card.top, 'under the last').to.be.at.least(all[at].bottom);
      }),
    );
    // The builds of planets and moons stand in the same columns, beside the
    // names.
    cy.get('.plan-body-tree [data-site-box]').should(($boxes) => {
      const lefts = $boxes
        .toArray()
        .map((box) => box.getBoundingClientRect().left);
      for (const left of lefts)
        expect(near(left, lefts[0]), 'one grid').to.equal(true);
    });
    cy.checkA11y();
    cy.contains(
      '[aria-label="Lay the bodies out in"] button',
      'Columns',
    ).click();
    // Line: the planets of a row stand on one line, each with its builds in
    // orbit over it and the ones on its ground under it.
    const theLineIsStraight = () =>
      cy.get('[data-plan-line]').should(([line]) => {
        const rows = new Set<number>();
        for (const planet of line.querySelectorAll<HTMLElement>('.orb')) {
          const at = planet.getBoundingClientRect();
          rows.add(Math.round(at.top));
          const hang = planet.closest('li')!;
          for (const [kind, over] of [
            ['orbital', true],
            ['surface', false],
          ] as const)
            for (const list of hang.querySelectorAll(
              `[data-site-group=${kind}]`,
            )) {
              // Those of its moons are all under it.
              if (list.closest('.line-moon')) continue;
              const builds = list.getBoundingClientRect();
              if (over)
                expect(builds.bottom, 'in orbit').to.be.at.most(at.top + 1);
              else
                expect(builds.top, 'on the ground').to.be.at.least(at.bottom);
            }
        }
        return expect(rows.size, 'lines').to.be.at.least(1);
      });
    cy.contains('[aria-label="Show the system as"] button', 'Line').click();
    theLineIsStraight();
    cy.get('[data-plan-line] [data-plan-tile]').should('have.length', 50);
    // The plates are one height here too, and none is stretched over two
    // places.
    cy.get('[data-plan-line] [data-plan-tile]').should(($plates) => {
      const all = $plates.toArray().map((at) => at.getBoundingClientRect());
      const widths = all.map((plate) => plate.width);
      expect(Math.max(...widths), 'the widest').to.be.below(
        Math.min(...widths) * 1.5,
      );
      for (const plate of all)
        expect(near(plate.height, all[0].height), 'one height').to.equal(true);
    });
    cy.checkA11y();
    // The other look has the same page, and nothing in it hard to read.
    cy.contains('[aria-label=Look] button', 'HUD').click();
    theLineIsStraight();
    cy.checkA11y();
    cy.contains('[aria-label="Show the system as"] button', 'Bodies').click();
    cy.checkA11y();
    cy.contains('[aria-label="Show the system as"] button', 'Line').click();
    // On a phone it is one line that scrolls sideways in its own box; a build
    // at its far end can be reached.
    cy.viewport(390, 844);
    cy.get('[data-plan-line] ol').should(([line]) => {
      expect(line.scrollWidth, 'the line').to.be.greaterThan(
        line.clientWidth * 3,
      );
      expect(line.getBoundingClientRect().right, 'its box').to.be.at.most(390);
    });
    cy.document().then(({ documentElement: page }) =>
      expect(page.scrollWidth, 'page width').to.be.at.most(page.clientWidth),
    );
    cy.get('[data-plan-tile=site-05]').click();
    cy.get('[data-testid=plan-panel-site]').should('be.visible');
    cy.get('[data-testid=plan-panel-site-close]').click();
    cy.contains('[aria-label="Show the system as"] button', 'Bodies').click();
    // A tooltip is read on a phone with a tap, and nothing runs off the side.
    cy.get('#plan-tool-summary').click();
    cy.get('#plan-panel-summary').within(() => {
      cy.contains('button', 'Experimental').click();
      cy.contains('[role=tooltip]', "The percentages are Frontier's.").should(
        'be.visible',
      );
    });
    cy.document().then(({ documentElement: page }) =>
      expect(page.scrollWidth, 'page width').to.be.at.most(page.clientWidth),
    );
  });
});

// ---------------------------------------------------------------------------
// What a member does on the Haul page, at a desk and on a phone.
//
// These are in this file, not one of their own, because a second file of
// journeys stops Cypress between the two with the Chrome used here ("* is not
// a valid URL"), before any journey of the second file runs.
//
// The answer played back for the page (fixtures/journeys/haul/haul.json) is
// what the site's own code answered when two real construction sites' lists,
// as the game wrote them (tests/fixtures), were sent to it for a member with
// two fleet carriers. The member, the commanders and the carriers are made
// up: nothing in the repository may say whose a system or a carrier is. One
// system's name was added from the same journal line, as the site adds it
// from its galaxy tables.
//
// A page's widths cannot be checked by the unit tests, so the phone journey
// is what keeps "Still to buy" on the screen.
// ---------------------------------------------------------------------------

// The answer was made on 14 December 2026 at 23:20 UTC, with the sites read
// a day before. The page works out "read lately" from the clock, so each
// journey runs with the date held an hour after the answer was made;
// otherwise the builds would stop being counted a fortnight on.
const AN_HOUR_AFTER = Date.UTC(2026, 11, 15, 0, 20, 40);

/** What every facility takes, from the site's own file, as its address sends
 * it (tests/test_plan_cargo.py). */
function theCargoFigures(): void {
  cy.readFile('../api/src/cpe/data/cargo.json').then(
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

/** A signed-in member with two builds and two carriers opens Haul. */
function aMemberOpensHaul(): void {
  // Defined first, so it is asked last: Cypress tries the newest rule first.
  cy.intercept({ url: '/api/**' }, (request) => {
    unanswered.push(`${request.method} ${new URL(request.url).pathname}`);
    request.reply({
      statusCode: 501,
      body: { detail: 'no journey answers this' },
    });
  });
  claimsAnswer();
  cy.intercept('GET', '/api/v1/auth/session', {
    fixture: 'journeys/haul/session-member.json',
  });
  plansStayInTheBrowser();
  cy.intercept(
    'GET',
    /^\/api\/v2\/watchlist\/[A-Za-z0-9_-]{16,128}$/u,
    (request) => {
      const key = new URL(request.url).pathname.split('/').pop();
      request.reply({ sync_key: key, watchlist: [] });
    },
  );
  noPaceYet();
  // The page asks once for everything, then again for the builds it counts.
  cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
    fixture: 'journeys/haul/haul.json',
  }).as('haul');
  cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
  cy.intercept('GET', '/api/v1/haul/carrier-link', {
    fixture: 'journeys/haul/carrier-link.json',
  });
  // One of the two carriers, last seen in a system of the game's own journal
  // line (tests/fixtures/haul/eddi-carrier-whereabouts.jsonl).
  cy.intercept('GET', '/api/v1/haul/carriers*', {
    ready: true,
    carriers: [
      {
        carrier_id: '3700000011',
        callsign: 'ABC-011',
        commander_name: 'Test Commander One',
        system_id64: '1694121347427',
        system_name: 'HR 3635',
        seen_at: new Date(AN_HOUR_AFTER - 2 * 3_600_000).toISOString(),
        distance_ly: 612.4,
        jump: {
          system_id64: '3932277478106',
          system_name: 'Shinrarta Dezhra',
          leaves_at: new Date(AN_HOUR_AFTER + 900_000).toISOString(),
        },
      },
    ],
  });
  // Asked for when the address names a system, or the member has a plan.
  cy.intercept('GET', '/api/v1/haul/sites', {
    sites: [],
    claims: [],
    my_commanders: [],
  });
  // Only the date is held: the page's own timers run as usual.
  cy.clock(AN_HOUR_AFTER, ['Date']);
  // The address Haul had until December 2026, which every member's EDMC
  // plugin still opens.
  cy.visit('/haul', { onBeforeLoad: withoutGraphics });
  cy.location('pathname').should('eq', '/build/haul');
  cy.wait('@haul');
  cy.get('[data-testid=haul-table]').should('be.visible');
}

describe('What a member does on the Haul page', () => {
  beforeEach(() => {
    unanswered = [];
  });
  afterEach(() => {
    cy.wrap(null).then(() =>
      expect(
        unanswered,
        'questions the page asked that this journey has no answer for',
      ).to.deep.equal([]),
    );
  });

  it('shows a member what their builds still need, with a column for each carrier and its room', () => {
    cy.viewport(1280, 800);
    aMemberOpensHaul();
    cy.get('[data-testid=haul-all]').should('contain.text', '2 of 2 builds');
    cy.get('[data-testid=haul-carrier-head]').should('have.length', 2);
    cy.get('[data-testid=haul-carrier-head]')
      .first()
      .should('contain.text', 'Test Commander One')
      .and('contain.text', 't free');
    // At a desk it is a table: the headings are in one row above the goods.
    cy.get('[data-testid=haul-table] thead th').then(($heads) => {
      const tops = [...$heads].map((head) =>
        Math.round(head.getBoundingClientRect().top),
      );
      expect(new Set(tops).size, 'heading rows').to.equal(1);
      // Good, Still to deliver, a carrier each, Still to buy. (No ship's hold
      // is known in this answer, so there is no column for it.)
      expect($heads.length, 'columns').to.equal(5);
    });
  });

  it('shows one commander’s builds, still counts both, and keeps the choice on the Build cards and the map', () => {
    cy.viewport(390, 844);
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const my_commanders = [
        { journal_fid: 'F1000011', commander_name: 'Test Commander One' },
        { journal_fid: 'F1000013', commander_name: 'Test Commander Two' },
      ];
      const builds = answer.builds.map((build: object, index: number) => ({
        ...build,
        journal_fid: my_commanders[index].journal_fid,
      }));
      const [first, second] = builds;
      aMemberOpensHaul();
      cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
        ...answer,
        builds,
        claims_known: true,
        my_commanders,
      });
      cy.intercept('GET', '/api/v1/notes', { ready: true, notes: [] });
      cy.intercept('GET', '/api/v1/haul/sites', {
        sites: builds.map(({ needs, ...site }: (typeof builds)[number]) => ({
          ...site,
          state: 'building',
          left_t: needs.left_t,
        })),
        claims: builds.map((build: (typeof builds)[number]) => ({
          system_id64: build.system_id64,
          journal_fid: build.journal_fid,
        })),
        my_commanders,
      });
      cy.intercept('GET', '/api/v1/haul/colonies*', {
        claims_known: true,
        planned: [],
        my_commanders,
        colonies: builds.map((build: (typeof builds)[number]) => ({
          system_id64: build.system_id64,
          system_name: build.system_name,
          place: { x: 0, y: 0, z: 0 },
          claimed_at: '2026-11-14T01:51:22Z',
          building: 1,
          complete: 0,
          left_t: build.needs.left_t,
          journal_fids: [build.journal_fid],
        })),
      });
      const whose = '[role=group][aria-label="Whose systems to show"]';
      const nothingScrollsSideways = () =>
        cy
          .document()
          .should((page) =>
            expect(
              page.documentElement.scrollWidth,
              'width of the page',
            ).to.be.at.most(390),
          );

      cy.get('[data-testid=haul-refresh]').click();
      cy.contains(`${whose} button`, 'Test Commander Two').click();
      cy.get(`[data-testid=haul-build-${second.market_id}]`);
      cy.get(`[data-testid=haul-build-${first.market_id}]`).should('not.exist');
      cy.get('[data-testid=haul-all]').should('contain.text', '2 of 2 builds');
      cy.get('[data-testid=haul-counted-elsewhere]').should('be.visible');
      nothingScrollsSideways();

      cy.visit('/build', { onBeforeLoad: withoutGraphics });
      cy.contains(`${whose} button`, 'Test Commander Two').should(
        'have.attr',
        'aria-pressed',
        'true',
      );
      cy.get('[data-system-card]')
        .should('have.length', 1)
        .and('contain.text', second.system_name);
      nothingScrollsSideways();

      cy.visit('/map', { onBeforeLoad: withoutGraphics });
      cy.contains('button', 'Search and layers').click();
      cy.get('[data-layer-details=colonies]').click();
      cy.contains(`${whose} button`, 'Test Commander Two').should(
        'have.attr',
        'aria-pressed',
        'true',
      );
      cy.contains('[data-map-layer=colonies]', '1 system');
      nothingScrollsSideways();
    });
  });

  it('keeps every figure on the screen on a phone, with Still to buy in view', () => {
    cy.viewport(390, 844);
    aMemberOpensHaul();
    // Nothing runs off the side: not the page, and not the table inside it.
    cy.window().then((win) => {
      const page = win.document.documentElement;
      expect(page.scrollWidth, 'page width').to.be.at.most(win.innerWidth);
      const scroll = win.document.querySelector('.haul-table-scroll')!;
      expect(scroll.scrollWidth, 'table width').to.be.at.most(
        scroll.clientWidth,
      );
    });
    // Each good is a card, and what is still to buy is on it, named.
    cy.get('[data-testid=haul-table] tbody tr')
      .first()
      .find('td.haul-cell-buy')
      .should(($cell) => {
        const cell = $cell[0];
        expect(cell.checkVisibility(), 'Still to buy is shown').to.equal(true);
        const box = cell.getBoundingClientRect();
        expect(box.left, 'left edge').to.be.at.least(0);
        expect(box.right, 'right edge').to.be.at.most(390);
        expect(
          getComputedStyle(cell, '::before').content,
          'its name',
        ).to.contain('Still to buy');
      });
    // A carrier with none of a good is left off its card.
    cy.get('[data-testid=haul-table] td.haul-cell-none').each(($cell) => {
      expect($cell[0].checkVisibility(), 'an empty figure').to.equal(false);
    });
  });

  it('keeps Still to buy in view at every width, with long names, large figures and two carriers', () => {
    cy.viewport(1568, 900);
    aMemberOpensHaul();
    // The same two real sites as before anything was delivered, so the figures
    // are what they ask for in all: two of them have five digits. What is on
    // the carriers, and the commanders' names, are made up to fill the room.
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const aboard: Record<string, [number, number]> = {
        steel: [12_000, 1_100],
        medicaldiagnosticequipment: [26, 0],
        ceramiccomposites: [600, 459],
      };
      const goods = [
        ...answer.together.goods,
        ...answer.together.delivered.slice(1),
      ].map((good) => {
        const [one, two] = aboard[good.symbol] ?? [0, 0];
        return {
          ...good,
          provided: 0,
          left: good.required,
          carrier: one + two,
          to_buy: good.required - one - two,
          by_carrier: {
            [answer.carriers[0].carrier_id]: one,
            [answer.carriers[1].carrier_id]: two,
          },
        };
      });
      const all = (key: 'left' | 'to_buy') =>
        goods.reduce((sum, good) => sum + good[key], 0);
      cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
        ...answer,
        carriers: answer.carriers.map((one: object, index: number) => ({
          ...one,
          commander_name: [
            'Test Commander Longname',
            'Test Commander Thesecond',
          ][index],
        })),
        together: {
          ...answer.together,
          goods,
          delivered: answer.together.delivered.slice(0, 1),
          left_t: all('left'),
          to_buy_t: all('to_buy'),
        },
      });
    });
    cy.get('[data-testid=haul-refresh]').click();
    cy.contains('[data-testid=haul-table]', 'Test Commander Longname');
    const headings: Record<number, number> = { 929: 4, 1280: 5, 1568: 5 };
    for (const width of [1568, 1280, 1100, 1024, 929, 901, 900, 768, 390]) {
      cy.viewport(width, 900);
      for (const look of ['steel', 'hud']) {
        cy.document().then((page) => {
          page.documentElement.dataset.look = look;
        });
        cy.get('[data-testid=haul-table]').should(($table) => {
          const at = `at ${width} in ${look}`;
          const table = $table[0];
          const page = table.ownerDocument.documentElement;
          expect(page.scrollWidth, `page ${at}`).to.be.at.most(
            page.clientWidth,
          );
          const scroll = table.closest('.haul-table-scroll')!;
          expect(scroll.scrollWidth, `table ${at}`).to.be.at.most(
            scroll.clientWidth,
          );
          const edge = scroll.getBoundingClientRect().right;
          for (const cell of table.querySelectorAll(
            'tr:not(.haul-row-delivered) > td:is(.haul-cell-buy, .haul-cell-needed)',
          )) {
            const box = cell.getBoundingClientRect();
            expect(box.width, `a figure ${at}`).to.be.greaterThan(30);
            expect(box.right, `a figure's right edge ${at}`).to.be.at.most(
              edge + 0.5,
            );
          }
          // "Covered" and "Split" are beside the good's name, clear of the bar;
          // a good that is delivered has none.
          const marks = table.querySelectorAll(
            'tbody .haul-mark:not(.haul-mark-delivered)',
          );
          expect(marks.length, `marks ${at}`).to.equal(2);
          const delivered = table.querySelector('.haul-row-delivered')!;
          expect(delivered.textContent).to.contain('Delivered');
          expect(delivered.querySelector('.haul-share')).to.equal(null);
          for (const mark of marks) {
            const one = mark.getBoundingClientRect();
            const bar = mark
              .closest('.haul-good')!
              .querySelector('.haul-share')!
              .getBoundingClientRect();
            expect(
              one.right <= bar.left || one.bottom <= bar.top,
              `${mark.textContent} is clear of the bar ${at}`,
            ).to.equal(true);
          }
          if (headings[width])
            expect(
              table.querySelectorAll('thead th').length,
              `columns ${at}`,
            ).to.equal(headings[width]);
        });
      }
    }
  });

  it('lets the list of builds and the goods table each be scrolled without losing the other', () => {
    // A window too short for the list of builds: it must scroll on its own.
    cy.viewport(1280, 660);
    aMemberOpensHaul();
    cy.get('[data-testid=haul-table]').should('be.visible');
    const list = () => cy.get('nav.haul-builds');
    // All of the list is in the window, and there is more of it than fits.
    list().should(($list) => {
      const box = $list[0].getBoundingClientRect();
      expect(box.bottom, 'foot of the list').to.be.at.most(660);
      expect($list[0].scrollHeight, 'what the list holds').to.be.greaterThan(
        $list[0].clientHeight,
      );
    });
    // Scrolling the list brings its last build into view; the page stays.
    list().scrollTo('bottom', { ensureScrollable: true });
    cy.get('nav.haul-builds .haul-row')
      .last()
      .should(($row) => {
        const box = $row[0].getBoundingClientRect();
        expect(box.top, 'top of the last build').to.be.at.least(0);
        expect(box.bottom, 'foot of the last build').to.be.at.most(660);
      });
    cy.window().its('scrollY').should('equal', 0);
    // Scrolling the page moves the goods table up by as much; the list keeps
    // its place, still all in the window.
    cy.get('[data-testid=haul-table] thead').then(($head) => {
      const before = $head[0].getBoundingClientRect().top;
      cy.scrollTo(0, 400);
      cy.get('[data-testid=haul-table] thead').should(($moved) => {
        expect(
          before - $moved[0].getBoundingClientRect().top,
          'how far the headings moved',
        ).to.be.closeTo(400, 2);
      });
    });
    list().should(($list) => {
      const box = $list[0].getBoundingClientRect();
      expect(box.top, 'top of the list').to.be.within(0, 30);
      expect(box.bottom, 'foot of the list').to.be.at.most(660);
    });
  });

  // fixtures/journeys/haul/where-to-buy.json is the site's own answer for the
  // first of these builds, among real stations (tests/test_haul_sellers.py
  // holds the file to the code).
  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [390, 844, 'hud'],
  ] as const) {
    it(`finds where to buy, sees the stops on the map, and goes back, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOpensHaul();
      aMembersNotes();
      cy.intercept('GET', '/api/v1/haul/colonies', {
        claims_known: true,
        planned: [],
        colonies: [],
      });
      cy.window().then((page) =>
        page.localStorage.setItem('ed-finder:look:v1', look),
      );
      cy.fixture('journeys/haul/where-to-buy.json').then((told) => {
        const answer = told.within_150;
        const [, , , last] = answer.stops;
        cy.intercept(
          'GET',
          `/api/v1/haul/builds/${answer.market_id}/sellers*`,
          answer,
        ).as('sellers');
        cy.get(`[data-testid=haul-build-${answer.market_id}]`).click();
        cy.get('[data-testid=haul-where-open]').click();
        cy.get('[data-testid=haul-find]').click();
        cy.wait('@sellers');

        // The one stop that is a long flight from its star says so.
        cy.get('[data-testid=haul-stops] > li').should('have.length', 4);
        cy.get('[data-testid=haul-stops] [data-long-flight]').should(
          'have.length',
          1,
        );
        cy.contains(
          '[data-testid=haul-stops] > li',
          last.station.station_name,
        ).should('contain.text', 'A long flight in');
        // Nothing in the panel is wider than it is, with every list open.
        cy.get('[data-testid=haul-by-good] > summary').click();
        for (const wide of width < 900
          ? [360, 390, 640, 760]
          : [768, 901, 1568]) {
          cy.viewport(wide, height);
          cy.get('#haul-where-panel .side-panel-body').should(([body]) =>
            expect(
              body.scrollWidth,
              `the panel's width at ${wide}`,
            ).to.be.at.most(body.clientWidth),
          );
        }
        cy.viewport(width, height);
        cy.injectAxe();
        cy.checkA11y('#haul-where-panel');

        cy.contains('button', 'Show on map').click();
        cy.location().should((now) =>
          expect(now.pathname + now.search).to.eq(
            `/map?buy=${answer.market_id}`,
          ),
        );
        if (width < 900) cy.contains('button', 'Search and layers').click();
        cy.get('[data-buying-stop]').should('have.length', 4);
        cy.contains('[data-buying-stop=4]', last.station.station_name)
          .should('contain.text', 'large pad')
          .and('contain.text', 'days old')
          .and('contain.text', 'Steel')
          .and('contain.text', '4,262 t');
        const itFits = () => {
          cy.window().should((page) => {
            const { scrollWidth, scrollHeight } = page.document.documentElement;
            expect(scrollWidth, 'width of the page').to.be.at.most(width);
            expect(scrollHeight, 'height of the page').to.be.at.most(height);
          });
          cy.get('#map-tools').should(([panel]) =>
            expect(panel.scrollWidth, 'width of the panel').to.be.at.most(
              panel.clientWidth,
            ),
          );
        };
        itFits();
        cy.injectAxe();
        cy.checkA11y('#map-tools');
        cy.get('[data-buying-others] summary').click();
        itFits();
        cy.checkA11y('#map-tools');

        // The far stop's card: five goods to a line each, then the rest, and
        // where to go from it still in view however much is open.
        cy.get('[data-buying-stop=4] [data-map-pick]').click();
        cy.get('[data-card-stop=4]')
          .should('contain.text', 'A long flight in')
          .find('li')
          .should('have.length', 5);
        cy.contains('[data-card-stop=4] button', 'and 4 more').click();
        cy.get('[data-card-stop=4] li').should('have.length', 9);
        cy.get('[data-map-card]').should(([card]) => {
          const box = card.getBoundingClientRect();
          expect(box.top, 'top of the card').to.be.at.least(0);
          expect(box.bottom, 'foot of the card').to.be.at.most(height);
          expect(card.scrollWidth).to.be.at.most(card.clientWidth);
        });
        cy.contains('[data-map-card] a', 'System page').should('be.visible');
        itFits();
        cy.checkA11y('[data-map-card]');

        // Asked for once, and Haul has it open again on the way back.
        cy.contains('a', 'Back to Where to buy').click();
        cy.get('[data-testid=haul-where-panel]').should('be.visible');
        cy.get('[data-testid=haul-stops] > li').should('have.length', 4);
        cy.get('@sellers.all').should('have.length', 1);
      });
    });
  }

  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [390, 844, 'hud'],
  ] as const) {
    it(`shops for a build that is only planned, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOpensHaul();
      cy.intercept('GET', '/api/v1/plan/catalogue', {
        fixture: 'journeys/plan-catalogue.json',
      });
      cy.intercept('GET', `/api/v1/plan/systems/${LP_634_1}/bodies`, {
        fixture: 'journeys/lp-634-1/plan-bodies.json',
      });
      theCargoFigures();
      // The Coriolis there was seen standing a day ago, long after the member
      // last read the site: it has left the list by itself.
      const seen = new Date(AN_HOUR_AFTER - 24 * 3_600_000).toISOString();
      cy.fixture('journeys/haul/haul.json').then((haul) =>
        cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
          ...haul,
          finished: [
            {
              ...haul.builds[0],
              market_id: 5,
              system_id64: LP_634_1,
              system_name: 'LP 634-1',
              site_name: 'Womack Landing',
              standing_at: seen,
            },
          ],
        }),
      );
      cy.intercept('GET', '/api/v1/haul/sites', {
        sites: [
          {
            market_id: 5,
            read_at: '2026-10-01T10:00:00Z',
            finished_at: seen,
            system_id64: LP_634_1,
            system_name: 'LP 634-1',
            site_name: 'Womack Landing',
            site_type: 'ColonisationShip',
            progress: 1,
            state: 'complete',
            left_t: 0,
          },
        ],
        claims: [],
        my_commanders: [],
      });
      // The way "Shop for this" on the mining outpost's card comes in.
      cy.visit(`/build/haul?system=${LP_634_1}&step=mining-outpost`, {
        onBeforeLoad: (page) => {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
          // The member's plan for LP 634-1, with its second build to come.
          const { state, version } = A_SMALL_PLAN;
          const [plan] = Object.values(state.projects);
          const [port, next] = plan.build_plan_placements;
          const projects = {
            [plan.id]: {
              ...plan,
              build_plan_placements: [port, { ...next, status: 'planned' }],
            },
          };
          page.localStorage.setItem(
            'ed_colony_projects_v1',
            JSON.stringify({ version, state: { projects } }),
          );
        },
      });
      cy.get('[data-testid=haul-none-here]').should(
        'contain.text',
        'Nothing is being built in LP 634-1 now.',
      );
      cy.get(`[data-testid=haul-finished-${LP_634_1}]`).should(
        'contain.text',
        'Womack Landing is finished. Next in your plan: step 2, Mining Outpost, about 6,700 t.',
      );
      cy.get('[data-testid=haul-plan-mining-outpost]').should(
        'have.attr',
        'aria-pressed',
        'true',
      );
      // By the sheet a Mining Outpost takes 6,723 t.
      cy.get('[data-testid=haul-left-total]').should('contain.text', '6,723 t');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y('main');
      // Ticked, it is in the total beside the two real builds.
      cy.get('[data-testid=haul-count-plan-mining-outpost]')
        .should('not.be.checked')
        .check();
      cy.get('[data-testid=haul-all]')
        .should('contain.text', 'and 1 planned')
        .click();
      cy.get('[data-testid=haul-left-total]').should(
        'contain.text',
        `${(18_318 + 6_723).toLocaleString('en-US')} t`,
      );
      nothingScrollsSideways();
      cy.get('[data-testid=haul-finished-seen]').click();
      cy.get(`[data-testid=haul-finished-${LP_634_1}]`).should('not.exist');
      cy.get('[data-testid=haul-show-others]').click();
      cy.get('[data-testid=haul-none-here]').should('not.exist');
      cy.location('search').should('not.contain', LP_634_1);
      // One that is not finished after all can still be put back in the list.
      cy.contains('summary', 'Show finished (1)').click();
      cy.get('[data-testid=haul-finished-builds]').should(
        'contain.text',
        'Womack Landing LP 634-1. Its port was seen on',
      );
      nothingScrollsSideways();
      cy.checkA11y('main');
      cy.get('[data-testid=haul-put-back-5]').click();
      cy.get('[data-testid=haul-build-5]').should(
        'have.attr',
        'aria-pressed',
        'true',
      );
      cy.get('[data-testid=haul-finished-builds]').should('not.exist');
    });
  }

  it('works out a load for a carrier and opens Where to buy for that load', () => {
    cy.viewport(1280, 800);
    aMemberOpensHaul();
    cy.get('[data-testid=haul-fit-open]').click();
    cy.get('[data-testid=haul-fit-panel]').should('be.visible');
    cy.get('[data-testid=haul-fit-result]').should('contain.text', 'Load');
    // Nothing in it is wider than the panel, on a phone either.
    for (const wide of [390, 1280]) {
      cy.viewport(wide, 800);
      cy.get('#haul-fit-panel .side-panel-body').should(([body]) =>
        expect(body.scrollWidth, `the panel's width at ${wide}`).to.be.at.most(
          body.clientWidth,
        ),
      );
    }
    cy.get('[data-testid=haul-fit-where]').click();
    cy.get('[data-testid=haul-fit-panel]').should('not.be.visible');
    cy.get('[data-testid=haul-where-panel]').should('be.visible');
    cy.get('[data-testid=haul-where-load-note]').should(
      'contain.text',
      'in the load',
    );
    // Shut it with Escape: the page is as it was.
    cy.get('body').type('{esc}');
    cy.get('[data-testid=haul-where-panel]').should('not.be.visible');
    // Opened again, Fill a carrier shows which carrier is chosen: it has an
    // edge of its own, not the other one's.
    cy.get('[data-testid=haul-fit-open]').should('have.focus').click();
    cy.get('.fit-carriers button[aria-pressed=true]')
      .should('have.length', 1)
      .then(($chosen) => {
        cy.get('.fit-carriers button[aria-pressed=false]').should(($other) => {
          expect(getComputedStyle($chosen[0]).boxShadow).not.to.equal(
            getComputedStyle($other[0]).boxShadow,
          );
        });
      });
  });

  it('sets up a carrier in a side panel, beside the goods at a desk and over the whole screen on a phone', () => {
    const panel = '[data-testid=haul-carrier-panel]';
    cy.viewport(1568, 1000);
    aMemberOpensHaul();
    // The goods are what the page opens on: their table starts in the top
    // half of the window, with nothing opened by itself.
    cy.get('[data-testid=haul-table]').should(($table) => {
      expect($table[0].getBoundingClientRect().top).to.be.lessThan(500);
    });
    cy.get(panel).should('not.be.visible');
    cy.get('[data-testid=haul-carrier-open]')
      .should('contain.text', 'Carrier: updated')
      .click();
    cy.get(panel).should('be.visible').contains('Your carrier');
    cy.get('[data-testid=haul-carrier-where]')
      .should('contain.text', 'HR 3635')
      .and('contain.text', 'seen 2 hours ago')
      .and('contain.text', 'Jumping to Shinrarta Dezhra at');
    // It keeps to the right: the names of the goods stay in view.
    cy.get(panel).should(($panel) => {
      const box = $panel[0].getBoundingClientRect();
      expect(box.right, 'right edge').to.equal(
        $panel[0].ownerDocument.documentElement.clientWidth,
      );
      expect(box.left, 'left edge').to.be.greaterThan(900);
    });
    cy.injectAxe();
    cy.checkA11y(panel);
    cy.contains(`${panel} button`, /^Close$/).should('have.focus');
    // On a phone it fills the screen.
    cy.viewport(390, 844);
    cy.get(panel).should(($panel) => {
      const box = $panel[0].getBoundingClientRect();
      const page = $panel[0].ownerDocument.documentElement;
      expect(box.left, 'left edge').to.equal(0);
      expect(box.width, 'width').to.equal(page.clientWidth);
      expect(box.height, 'height').to.equal(844);
    });
    cy.checkA11y(panel);
    cy.focused().type('{esc}');
    cy.get(panel).should('not.be.visible');
    cy.get('[data-testid=haul-carrier-open]').should('have.focus');
    // Fill a carrier keeps its last column, what to load, on the screen.
    cy.get('[data-testid=haul-fit-open]').click();
    cy.get('.fit-scroll')
      .scrollIntoView()
      .should('be.visible')
      .should(($table) => {
        expect($table[0].scrollWidth, 'table width').to.be.at.most(
          $table[0].clientWidth,
        );
      });
    cy.checkA11y('[data-testid=haul-fit-panel]');
  });

  it('says what a word in the status row means, whole, at the edge of a phone', () => {
    cy.viewport(390, 844);
    aMemberOpensHaul();
    for (const word of ['Plugin', 'Hold']) {
      cy.contains('.haul-status button', word).click();
      cy.get('[role=tooltip]').should(($help) => {
        const box = $help[0].getBoundingClientRect();
        expect(box.left, 'left edge').to.be.at.least(0);
        expect(box.right, 'right edge').to.be.at.most(390);
        // Nothing is drawn over it.
        const page = $help[0].ownerDocument;
        const top = page.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        expect($help[0].contains(top), 'it is on top').to.equal(true);
      });
      cy.contains('.haul-status button', word).click();
      cy.get('[role=tooltip]').should('not.exist');
    }
  });

  it('removes a build that was demolished in the game, in two presses', () => {
    // The game writes nothing when a site is demolished, so the member takes
    // it off the list. The smaller of the two builds is the one to go.
    const GOING = 3963439106;
    const STAYING = 3954301442;
    cy.viewport(1280, 800);
    aMemberOpensHaul();
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const staying = answer.builds.find(
        (build: { market_id: number }) => build.market_id === STAYING,
      );
      const going = answer.builds.find(
        (build: { market_id: number }) => build.market_id === GOING,
      );
      let removed = false;
      // Once it is removed, the site answers with the other build alone.
      cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, (request) =>
        request.reply(
          removed
            ? { ...answer, builds: [staying], together: staying.needs }
            : answer,
        ),
      );
      cy.intercept('DELETE', `/api/v1/haul/builds/${GOING}`, (request) => {
        removed = true;
        request.reply({
          market_id: GOING,
          removed_at: new Date(AN_HOUR_AFTER).toISOString(),
        });
      }).as('removed');
      cy.get('[data-testid=haul-system-select]').select(going.system_id64);
      // The bin is on the build's own card, in view without opening the
      // build or scrolling the page: where the member sees the build.
      cy.get(`[data-testid=haul-build-${GOING}]`).then(($card) => {
        const card = $card[0].getBoundingClientRect();
        cy.get(`[data-testid=haul-remove-${GOING}]`)
          .should('be.visible')
          .then(($bin) => {
            const bin = $bin[0].getBoundingClientRect();
            expect(bin.top, 'the bin is on the card').to.be.at.least(card.top);
            expect(bin.bottom, 'the bin is on the card').to.be.at.most(
              card.bottom,
            );
            expect(bin.right, 'the bin is on the card').to.be.at.most(
              card.right,
            );
            expect(bin.bottom, 'the bin is in the window').to.be.at.most(800);
          });
      });
      // First press: the bin. It asks, under the card, and removes nothing.
      cy.get('[data-testid=haul-remove-yes]').should('not.exist');
      cy.get(`[data-testid=haul-remove-${GOING}]`).click();
      cy.get('[data-testid=haul-remove]')
        .should('be.visible')
        .contains('If you dock there again, it comes back.');
      cy.get('[data-testid=haul-remove-no]').should('have.focus');
      // Second press: it goes, and the page is on what is left.
      cy.get('[data-testid=haul-remove-yes]').should('be.visible').click();
      cy.wait('@removed');
      cy.get(`[data-testid=haul-build-${GOING}]`).should('not.exist');
      cy.get(`[data-testid=haul-build-${STAYING}]`).should('be.visible');
      cy.get('[data-testid=haul-remove]').should('not.exist');
      cy.get('[data-testid=haul-left-total]').should(
        'contain.text',
        `${staying.needs.left_t.toLocaleString('en-GB')} t`,
      );
    });
  });

  it("copies a system's name in one press, and ticks nothing", () => {
    // For the galaxy map: to plot a route, or to set a carrier's destination.
    // The icon sits inside the heading's label, whose box counts the system's
    // builds: a real browser must not tick that box when the icon is pressed.
    cy.viewport(1280, 800);
    aMemberOpensHaul();
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const [build] = answer.builds;
      cy.get('[data-testid=haul-system-select]').select(build.system_id64);
      cy.window().then((page) => {
        cy.stub(page.navigator.clipboard, 'writeText').resolves().as('copied');
      });
      const box = `[data-testid=haul-count-system-${build.system_id64}]`;
      cy.get(box).should('be.checked');
      cy.get(`[data-testid=haul-system-${build.system_id64}] label`)
        .find('[data-testid=copy-text]')
        .should('be.visible')
        .click();
      cy.get('@copied').should('have.been.calledOnceWith', build.system_name);
      // It shows that it worked, and the box is as it was.
      cy.get(`[data-testid=haul-system-${build.system_id64}] label`)
        .find('[data-testid=copy-text]')
        .should('have.attr', 'title', 'Copied');
      cy.get(box).should('be.checked');
    });
  });
});

// ---------------------------------------------------------------------------
// What a member does on the Exobiology page, at a desk and on a phone.
//
// The answers played back (fixtures/journeys/exobiology-near-eta-carinae.json
// and exobiology-high-value.json) are the ones the site's own code gives for
// real systems, as Spansh recorded them on 22 December 2026
// (tests/test_exobiology.py holds the files to the code). The member is made
// up, and so is their having last been seen there. The second answer is about
// another place than the one asked for.
// ---------------------------------------------------------------------------

function aMemberFindsTargets(): void {
  aSignedOutVisitor();
  cy.intercept('GET', '/api/v1/auth/session', {
    fixture: 'journeys/haul/session-member.json',
  });
  plansStayInTheBrowser();
  aMembersNotes();
  cy.intercept('GET', '/api/v1/exobiology/last-seen', {
    body: {
      system: { id64: '11304103', name: 'Eta Carinae' },
      seen_at: '2026-12-21T20:00:00Z',
      source: 'journal',
    },
  });
  cy.intercept('GET', '/api/v1/exobiology/targets*', {
    fixture: 'journeys/exobiology-near-eta-carinae.json',
  }).as('targets');
  // What the site's own code says of real journal lines, most of them moved to
  // another time and place (tests/test_my_samples.py), and of the real stations
  // nearest to where the member was last seen (tests/test_to_sell.py).
  cy.intercept('GET', '/api/v1/exobiology/my-samples', {
    fixture: 'journeys/exobiology-my-samples.json',
  });
  cy.intercept('GET', '/api/v1/exobiology/where-to-sell', {
    fixture: 'journeys/exobiology-where-to-sell.json',
  });
  visit('/exobiology');
  cy.get('#exo-start').should('have.value', 'Eta Carinae');
  cy.get('#exo-range').type('30');
  cy.contains('button', 'Find targets').click();
  cy.wait('@targets').then(({ request }) => {
    expect(new URL(request.url).search).to.equal(
      '?system=11304103&radius_ly=50&jump_range_ly=30&species=stratum-tectonicas',
    );
  });
  cy.get('[data-testid=exo-row]').should('have.length', 15);
}

describe('What a member does on the Exobiology page', () => {
  beforeEach(() => {
    unanswered = [];
  });
  afterEach(() => {
    cy.wrap(null).then(() =>
      expect(
        unanswered,
        'questions the page asked that this journey has no answer for',
      ).to.deep.equal([]),
    );
  });

  it('finds targets, looks at one, and works down the list', () => {
    cy.viewport(1568, 900);
    aMemberFindsTargets();
    cy.injectAxe();
    cy.checkA11y();
    cy.get('[data-testid=exo-next]').should(
      'contain.text',
      'NGC 3324 Sector YU-P d5-18',
    );
    cy.get('[data-testid=exo-open]').first().click();
    cy.get('[data-testid=exo-panel]')
      .should('be.visible')
      .and('contain.text', 'Why this one')
      .and('contain.text', 'Before you land');
    cy.checkA11y();
    cy.get('[data-testid=exo-panel]').contains('button', 'Done').click();
    cy.get('[data-testid=exo-panel]').should('not.exist');
    // Its system has another planet, so it is still the next stop.
    cy.get('[data-testid=exo-next]')
      .should('contain.text', 'NGC 3324 Sector YU-P d5-18')
      .and('contain.text', 'Planet D 6')
      .and('not.contain.text', 'Planet D 4');
    // One button, in one place: copy, then done and on to the next.
    cy.get('[data-testid=exo-go]').click();
    cy.get('[data-testid=exo-go]')
      .should('contain.text', 'Done, copy the next')
      .click();
    cy.get('[data-testid=exo-next]').should(
      'contain.text',
      'NGC 3324 Sector WU-F c11-1',
    );
    // What is marked is off the list, and still is on the next visit.
    cy.reload();
    cy.get('#exo-range').should('have.value', '30');
    cy.contains('button', 'Find targets').click();
    cy.contains('label', 'Show the 2 you marked').should('be.visible');
  });

  it('looks for every high-value species, at a desk and on a phone', () => {
    cy.viewport(1568, 900);
    aMemberFindsTargets();
    cy.intercept('GET', '/api/v1/exobiology/targets*', {
      fixture: 'journeys/exobiology-high-value.json',
    }).as('all');
    cy.get('#exo-species').select('All high-value species');
    cy.contains('button', 'Find targets').click();
    cy.wait('@all').then(({ request }) => {
      expect(new URL(request.url).searchParams.get('species')).to.equal(
        'high-value',
      );
    });
    cy.contains('[data-testid=exo-planet]', 'Fumerola Extremus').should(
      'contain.text',
      'Can grow',
    );
    cy.injectAxe();
    cy.checkA11y();
    nothingScrollsSideways();
    cy.viewport(390, 844);
    nothingScrollsSideways();
    cy.get('[data-testid=exo-go]').should('be.visible');
  });

  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const) {
    it(`puts the targets in a good order, sees them on the map, and goes back, ${width} wide`, () => {
      cy.viewport(width, height);
      aMemberFindsTargets();
      cy.intercept('GET', '/api/v1/haul/colonies', {
        claims_known: true,
        planned: [],
        colonies: [],
      });
      cy.intercept('GET', '/api/v1/haul/carriers*', {
        ready: true,
        carriers: [],
      });
      cy.contains('button', 'First 10 in a good order').click();
      cy.get('[data-testid=exo-order-said]').should(
        'contain.text',
        '10 stops, ',
      );
      cy.get('[data-testid=exo-trip]')
        .eq(1)
        .should('contain.text', 'from the stop before');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();
      cy.get('[data-testid=exo-row] h3')
        .first()
        .invoke('text')
        .then((first) => {
          cy.contains('a', 'Show on map').click();
          cy.location().should((now) =>
            expect(now.pathname + now.search).to.eq('/map?buy=targets'),
          );
          if (width < 900) cy.contains('button', 'Search and layers').click();
          cy.get('[data-map-list=targets] li')
            .first()
            .should('contain.text', first)
            .and('contain.text', 'Stop 1');
        });
      cy.injectAxe();
      cy.checkA11y('#map-tools');
      nothingScrollsSideways();
      // The list is as it was left.
      cy.contains('a', 'Back to Exobiology').click();
      cy.contains('h2', 'In a good order').should('be.visible');
      cy.get('@targets.all').should('have.length', 1);
    });
  }

  it('sees what they would lose, where to sell it and what they earned, at a desk and on a phone', () => {
    cy.viewport(1568, 900);
    aMemberFindsTargets();
    cy.get('[data-testid=exo-at-risk]')
      .should('contain.text', '120 M not sold')
      .and('contain.text', 'Nearest place to sell: 3,118.5 ly.')
      .contains('button', 'See My samples')
      .click();
    cy.get('[data-testid=exo-sell]')
      .should('contain.text', 'The Pipework')
      .and('contain.text', 'large pad')
      .contains('a', 'Show on map')
      .should('have.attr', 'href', '/map?system=2957217181161');
    cy.get('[data-testid=exo-lose]').should(
      'contain.text',
      'If you die now you lose about 120 M',
    );
    cy.get('[data-testid=exo-sample]').should('have.length', 5);
    cy.injectAxe();
    cy.checkA11y();
    cy.get('[data-testid=exo-month]').eq(7).focus();
    cy.get('[data-testid=exo-income-said]').should(
      'contain.text',
      'August 2026: 57.9 M from samples',
    );
    cy.contains('summary', 'Every month in figures').click();
    cy.contains('[data-testid=exo-income-table] tr', 'August 2023').should(
      'be.visible',
    );
    cy.checkA11y();
    nothingScrollsSideways();
    cy.viewport(390, 844);
    nothingScrollsSideways();
    cy.get('[data-testid=exo-commander]').select('Second Pilot');
    cy.get('[data-testid=exo-sample]').should('have.length', 1);
    // The search is as it was left.
    cy.contains('[role=tab]', 'Targets').click();
    cy.get('[data-testid=exo-row]').should('have.length', 15);
  });

  // The site's own answer for real planets and real journal lines moved to
  // them (tests/test_flown_past.py holds the file to the code).
  it('sees the life they flew past, at a desk and on a phone', () => {
    cy.viewport(1568, 900);
    aMemberFindsTargets();
    cy.intercept('GET', '/api/v1/exobiology/flown-past', {
      fixture: 'journeys/exobiology-flown-past.json',
    });
    cy.contains('[role=tab]', 'Flown past').click();
    cy.get('[data-testid=exo-flown-row]')
      .should('have.length', 4)
      .first()
      .contains('a', 'Show on map')
      .should('have.attr', 'href')
      .and('match', /^\/map\?system=\d+$/u);
    cy.injectAxe();
    cy.checkA11y();
    nothingScrollsSideways();
    cy.viewport(390, 844);
    nothingScrollsSideways();
    cy.checkA11y();
  });

  it('fits a phone, list and panel', () => {
    cy.viewport(390, 844);
    aMemberFindsTargets();
    nothingScrollsSideways();
    // The search is one line above what it found, until it is asked for.
    cy.get('#exo-start').should('not.be.visible');
    cy.get('[data-testid=searched-for]')
      .should('contain.text', 'Near Eta Carinae, 50 ly, Stratum Tectonicas')
      .contains('button', 'Change')
      .click();
    cy.get('#exo-start').should('be.visible');
    cy.contains('button', 'Find targets').click();
    cy.get('#exo-start').should('not.be.visible');
    cy.focused().should('have.text', 'Change');
    cy.get('[data-testid=exo-planet]').first().should('contain.text', '97%');
    cy.get('[data-testid=exo-row]')
      .first()
      .find('[data-testid=exo-trip]')
      .should('be.visible')
      .and('contain.text', '2 jumps');
    cy.get('[data-testid=exo-open]').first().click();
    cy.get('[data-testid=exo-checklist]').scrollIntoView().should('be.visible');
    nothingScrollsSideways();
  });
});

// ---------------------------------------------------------------------------
// What a member does on the Map page: their own systems, beside the map. The
// map itself needs a graphics card, so what is looked at here is the panel:
// long lists that scroll inside it, at a desk and on a phone.
//
// The systems are real, from the live site's answer for the space around Sol.
// The member is made up, and so is what they have claimed and visited.
// ---------------------------------------------------------------------------

describe('What a member does on the Map page', () => {
  const systems = solBox.response.systems.slice(0, 20);
  const [first] = systems;

  beforeEach(() => {
    unanswered = [];
  });
  afterEach(() => {
    cy.then(() =>
      expect(
        unanswered,
        'questions the page asked that this journey has no answer for',
      ).to.deep.equal([]),
    );
  });

  function aMemberOnTheMap() {
    cy.intercept({ url: '/api/**' }, (request) => {
      unanswered.push(`${request.method} ${new URL(request.url).pathname}`);
      request.reply({ statusCode: 501, body: {} });
    });
    claimsAnswer();
    cy.intercept('GET', '/api/v1/auth/session', {
      fixture: 'journeys/haul/session-member.json',
    });
    plansStayInTheBrowser();
    cy.intercept('GET', /^\/api\/v2\/watchlist\//u, (request) => {
      const key = new URL(request.url).pathname.split('/').pop();
      request.reply({ sync_key: key, watchlist: [] });
    });
    aMembersNotes();
    cy.intercept('GET', '/api/v1/haul/carriers*', {
      ready: true,
      carriers: [
        {
          carrier_id: '3700000007',
          callsign: 'AAA-000',
          commander_name: 'Test Pilot',
          system_id64: String(first.id64),
          system_name: first.name,
          seen_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
          place: { x: first.x, y: first.y, z: first.z },
        },
      ],
    });
  }

  // fixtures/journeys/flight-log.json is what the site's own code says of a
  // made-up flight between real systems (tests/test_flight_log.py holds the
  // file to the code).
  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [1280, 800, 'hud'],
    [390, 844, 'steel'],
    [390, 844, 'hud'],
  ] as const) {
    it(`reads their flight log a day at a time, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOnTheMap();
      cy.intercept('GET', '/api/v1/haul/colonies', {
        claims_known: true,
        planned: [],
        colonies: [],
      });
      cy.fixture('journeys/flight-log.json').then((story) => {
        const newest = Object.keys(story.days)[0];
        cy.intercept('GET', '/api/v1/journal/flight-log/days?*', (request) => {
          const asked = new URL(request.url).searchParams.get('commander_id');
          request.reply(story.days[asked ?? newest]);
        });
        cy.intercept('GET', /\/flight-log\/days\/\d/u, (request) => {
          const { pathname, searchParams } = new URL(request.url);
          const whose = searchParams.get('commander_id')!;
          request.reply(story.day[whose][pathname.split('/').pop()!]);
        });
      });
      // The same flight's two trips, one inside the other
      // (tests/test_journal_trips.py holds this file to the code).
      cy.fixture('journeys/trips.json').then((named) => {
        cy.intercept('GET', '/api/v1/journal/trips?*', (request) => {
          const whose = new URL(request.url).searchParams.get('commander_id')!;
          request.reply(named.trips[whose]);
        });
        cy.intercept('GET', /\/journal\/trips\/[0-9a-f-]{36}/u, (request) => {
          request.reply(
            named.trip[new URL(request.url).pathname.split('/').pop()!],
          );
        });
      });
      cy.visit('/map', {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
        },
      });
      const openLog = () =>
        width < 900
          ? cy.get('[data-map-log-show]').click()
          : cy.contains('.kit-switch-row button', 'Flight log').click();
      openLog();
      cy.get('[data-flight-sums]').should('contain.text', '72.9 M');
      cy.get('[data-flight-stop]').should('have.length', 7);
      const itFits = () => {
        cy.window().should((page) => {
          const { scrollWidth, scrollHeight } = page.document.documentElement;
          expect(scrollWidth, 'width of the page').to.be.at.most(width);
          expect(scrollHeight, 'height of the page').to.be.at.most(height);
        });
        cy.get('#map-tools').should(([panel]) =>
          expect(panel.scrollWidth, 'width of the panel').to.be.at.most(
            panel.clientWidth,
          ),
        );
      };
      itFits();
      cy.injectAxe();
      cy.checkA11y('#map-tools');

      // Another day, by the calendar.
      cy.get('[data-flight-date]').click();
      itFits();
      cy.checkA11y('#map-tools');
      cy.get('[aria-label="17 December 2026"]').click();
      cy.get('[data-flight-date]').should('contain.text', '17 Dec 2026');
      cy.get('[data-flight-newer]').click().click();
      cy.get('[data-flight-stop]').should('have.length', 7);

      // A stop, its System page, and back to the same day.
      cy.contains('[data-flight-stop]', 'YU-P d5-18').click();
      cy.get('[data-map-card]')
        .should('contain.text', '19:14, 8 first discoveries')
        .contains('a', 'System page')
        .should('have.attr', 'href', '/system?system=630496135763');
      if (width < 900) openLog();

      // Naming a trip from the day, and one that is there already.
      cy.contains('button', 'Start a trip here').click();
      cy.get('[data-trip-form]').should('be.visible');
      itFits();
      cy.checkA11y('#map-tools');
      cy.contains('[data-trip-form] button', 'Cancel').click();
      cy.contains('[data-flight-trip]', 'Carina, the long way').click();
      cy.get('[data-trip-sums]')
        .should('contain.text', '329')
        .and('contain.text', 'First discoveries');
      itFits();
      cy.checkA11y('#map-tools');
      cy.contains('button', 'All trips').click();
      cy.get('[data-trip]').should('have.length', 2);
      itFits();
      cy.checkA11y('#map-tools');
      cy.contains('.kit-switch-row button', 'Days').click();
      cy.get('[data-flight-sums]').should('contain.text', '72.9 M');

      cy.get('[data-flight-commander]').select('Second Pilot');
      cy.get('[data-flight-date]').should('contain.text', '30 Nov 2026');
      cy.get('[data-flight-death]')
        .scrollIntoView()
        .should('be.visible')
        .and('contain.text', 'You died here at 13:31. Lost unsold: 1 sample');
      itFits();
      cy.checkA11y('#map-tools');
      cy.location('search').should('eq', '?log=latest');
    });
  }

  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const) {
    it(`looks through their colonies and what is still to scan, ${width} wide`, () => {
      cy.viewport(width, height);
      aMemberOnTheMap();
      cy.intercept('GET', '/api/v1/haul/colonies', {
        claims_known: true,
        planned: [],
        colonies: systems.map((one) => ({
          system_id64: String(one.id64),
          system_name: one.name,
          place: { x: one.x, y: one.y, z: one.z },
          claimed_at: '2026-11-14T01:51:22Z',
          building: 1,
          complete: 2,
          left_t: 830,
        })),
      }).as('colonies');
      cy.intercept('POST', '/api/v1/journal/systems/history', {
        systems: [],
        bodies_on_record: { [String(first.id64)]: 40 },
      }).as('history');
      cy.visit('/map', { onBeforeLoad: withoutGraphics });
      cy.wait('@colonies');
      const openPanel = () => {
        if (width < 900) cy.contains('button', 'Search and layers').click();
      };
      openPanel();
      // Every layer is one line, and at a desk all of them are in the window.
      cy.get('[data-layer-switch=colonies]').should('contain.text', '20');
      if (width > 900)
        cy.get('#map-tools').should(([panel]) =>
          expect(panel.scrollHeight, 'the panel').to.be.at.most(
            panel.clientHeight,
          ),
        );
      cy.get('[data-layer-details=colonies]').click();
      cy.get('[data-map-list=colonies] [data-map-pick]').should(
        'have.length',
        20,
      );
      // The lists scroll inside the panel: the page stays the window's size.
      const theWindowIsTheWholePage = () =>
        cy.window().should((page) => {
          const { scrollWidth, scrollHeight } = page.document.documentElement;
          expect(scrollWidth, 'width of the page').to.be.at.most(width);
          expect(scrollHeight, 'height of the page').to.be.at.most(height);
        });
      theWindowIsTheWholePage();
      cy.injectAxe();
      cy.checkA11y('#map-tools');

      // One of them, and what is still to scan around it. The map cannot
      // draw here, so no stars are asked for: the colony itself is listed.
      cy.contains('[data-map-pick]', first.name).click();
      cy.get('[data-map-card]').within(() => {
        cy.contains('Your colony');
        cy.contains('Your carrier · AAA-000, Test Pilot · seen 2 hours ago');
        cy.contains('a', 'Haul').should(
          'have.attr',
          'href',
          `/build/haul?system=${first.id64}`,
        );
        cy.contains('button', 'Show the stars around it').click();
      });
      openPanel();
      cy.get('[data-layer-switch=been]').click();
      cy.get('[data-layer-details=been]').click();
      cy.wait('@history')
        .its('request.body')
        .should('deep.equal', { systems: [String(first.id64)] });
      cy.get('[data-map-list=been] [data-map-pick]')
        .should('have.length', 1)
        .and('contain.text', 'not in your journals')
        .and('contain.text', '40 bodies on record');
      cy.checkA11y('#map-tools');
      theWindowIsTheWholePage();
    });
  }
});

// ---------------------------------------------------------------------------
// What a member writes about a system, on its page, and where it shows then.
// The system is the visitor's, LP 634-1; the member and the words are made up.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// What a member meets first: the front page, on a phone beside the game and at
// a desk. The builds and the samples are the answers the Haul and Exobiology
// journeys play back. The carrier's whereabouts and the day the system was
// claimed are made up, as the member is.
// ---------------------------------------------------------------------------
describe('What a member meets first', () => {
  beforeEach(() => {
    unanswered = [];
  });
  afterEach(() => {
    cy.then(() =>
      expect(
        unanswered,
        'questions the page asked that this journey has no answer for',
      ).to.deep.equal([]),
    );
  });

  for (const [width, height, look] of [
    [390, 844, 'steel'],
    [390, 844, 'hud'],
    [1280, 800, 'hud'],
    [1568, 1000, 'steel'],
  ] as const) {
    it(`sees what is going on now, and goes on to where to buy, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      noPaceYet();
      // Haul's page asks these three as well.
      cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
      cy.intercept('GET', '/api/v1/haul/carrier-link', {
        fixture: 'journeys/haul/carrier-link.json',
      });
      cy.intercept('GET', '/api/v1/haul/sites', {
        sites: [],
        claims: [],
        my_commanders: [],
      });
      cy.intercept('GET', '/api/v1/exobiology/my-samples', {
        fixture: 'journeys/exobiology-my-samples.json',
      });
      cy.intercept('GET', '/api/v1/haul/carriers*', {
        ready: true,
        carriers: [
          {
            carrier_id: '3700000011',
            callsign: 'ABC-011',
            commander_name: 'Test Commander One',
            system_id64: '1694121347427',
            system_name: 'HR 3635',
            seen_at: new Date(AN_HOUR_AFTER - 2 * 3_600_000).toISOString(),
            jump: {
              system_id64: '3932277478106',
              system_name: 'Shinrarta Dezhra',
              leaves_at: new Date(AN_HOUR_AFTER + 900_000).toISOString(),
            },
          },
        ],
      });
      cy.fixture('journeys/haul/haul.json').then((haul) => {
        const [build, ship] = haul.builds;
        cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
          ...haul,
          hold_size_t: 784,
          first_ports: [
            {
              system_id64: ship.system_id64,
              system_name: ship.system_name,
              claimed_at: new Date(
                AN_HOUR_AFTER - 23 * 86_400_000,
              ).toISOString(),
              first_port: 'building',
              due_at: new Date(AN_HOUR_AFTER + 5 * 86_400_000).toISOString(),
            },
          ],
        });
        cy.clock(AN_HOUR_AFTER, ['Date']);
        cy.visit('/', {
          onBeforeLoad(page) {
            withoutGraphics(page);
            page.localStorage.setItem('ed-finder:look:v1', look);
          },
        });
        cy.contains('h1', 'Now');
        // The first thing on the screen, with nothing scrolled.
        cy.get('[data-testid=now-build]').within(() => {
          cy.contains('h2', build.site_name).should('be.visible');
          cy.contains('24%').should('be.visible');
          cy.get('[data-testid=now-goods] li').should('have.length', 3);
          cy.contains('Trips left').should('exist');
        });
        cy.get('[data-testid=now-claims]').should('contain.text', '5');
        cy.get('[data-testid=now-carriers]').should(
          'contain.text',
          'Jumping to Shinrarta Dezhra',
        );
        cy.get('[data-testid=now-unsold]').should('contain.text', '120 M');
        cy.get('.home-find-form').should('be.visible');
        cy.window().then((page) =>
          expect(
            page.document.documentElement.scrollWidth,
            'page width',
          ).to.be.at.most(width),
        );
        cy.injectAxe();
        cy.checkA11y();
        cy.contains('[data-testid=now-build] a', 'Where to buy').click();
        cy.location('pathname').should('eq', '/build/haul');
        cy.get('[data-testid=haul-where-panel]')
          .should('be.visible')
          .and('contain.text', build.site_name);
      });
    });
  }
});

describe('What a member notes about systems', () => {
  beforeEach(() => {
    unanswered = [];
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
    it(`writes a note, is told when it changed elsewhere, and finds it again in Find, ${width} wide`, () => {
      cy.viewport(width, height);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      cy.intercept('GET', `/api/v1/journal/systems/${LP_634_1}/firsts`, {
        system_id64: LP_634_1,
        visits: 0,
        first_visited_at: null,
        last_visited_at: null,
        every_body_scanned: false,
        bodies: [],
      });
      cy.intercept('POST', '/api/v1/journal/systems/history', {
        systems: [],
        bodies_on_record: {},
      });
      theSystemsPageAnswers();
      findByEconomyAnswers();
      const kept = aMembersNotes();
      visit(`/system?system=${LP_634_1}`);

      // It saves by itself, a moment after the typing stops.
      cy.get('[data-your-notes] textarea').type('Two rings.{enter}Check A 1');
      cy.wait('@note')
        .its('request.body')
        .should('deep.equal', { note: 'Two rings.\nCheck A 1', was: '' });
      cy.get('[data-note-status]').should('contain.text', 'Saved');
      cy.contains('[data-your-notes] button', 'Bookmark').click();
      cy.contains('[data-your-notes] button', 'Bookmarked');

      // The phone writes something else meanwhile. Neither is lost.
      cy.then(() => (kept[0].note = 'From the phone'));
      cy.get('[data-your-notes] textarea').type(' and A 2');
      cy.get('[data-note-changed]').should('contain.text', 'From the phone');
      cy.injectAxe();
      cy.checkA11y('[data-your-notes]');
      nothingScrollsSideways();
      cy.contains('[data-note-changed] button', 'Keep both').click();
      cy.get('[data-note-changed]').should('not.exist');
      cy.get('[data-your-notes] textarea').should(
        'have.value',
        'From the phone\n\nTwo rings.\nCheck A 1 and A 2',
      );
      cy.get('[data-note-status]').should('contain.text', 'Saved');

      // Find marks it on its results and has it in Saved systems.
      suggestionsForSol();
      // What the name box asks when it is pressed empty, beside the notes.
      cy.intercept('GET', '/api/v1/exobiology/last-seen', { system: null });
      cy.intercept('GET', '/api/v1/haul/carriers*', {
        ready: true,
        carriers: [],
      });
      cy.intercept('GET', '/api/v1/haul/colonies', {
        colonies: [],
        claims_known: true,
        planned: [],
      });
      visit('/find?page_size=10&by=economy');
      // On a phone the search is one line above the results.
      if (width < 900)
        cy.contains('[data-testid=searched-for] button', 'Change').click();
      // The box offers the bookmark before anything is typed.
      cy.get('#system-search').click();
      cy.contains('[data-my-systems] [role=group]', 'Your bookmarks')
        .contains('[role=option]', 'LP 634-1')
        .should('be.visible');
      cy.injectAxe();
      cy.checkA11y('.search-column');
      searchNearSol();
      cy.get(`[data-note-mark="${LP_634_1}"]`)
        .contains('button', 'Your note')
        .click();
      cy.get('[role=tooltip]').should('contain.text', 'From the phone');
      cy.contains('button', 'Saved systems (1)').click();
      cy.get('[data-my-saved] input[type=search]').type('RINGS phone');
      cy.get('[data-saved-system]').should('have.length', 1);
      cy.injectAxe();
      cy.checkA11y('#explore-saved-systems');
      nothingScrollsSideways();
      cy.contains('[data-saved-system] a', 'Open and edit').click();
      cy.get('[data-your-notes] textarea').should(
        'contain.value',
        'From the phone',
      );
    });
  }
});

// ---------------------------------------------------------------------------
// The factions of a member's own systems. The systems, their factions and the
// readings are real, from December 2026; whose they are is made up. Python's
// tests hold the site's answers to these files (tests/test_factions.py).
// ---------------------------------------------------------------------------

describe('What a member is told about claiming a system', () => {
  beforeEach(() => {
    unanswered = [];
  });
  afterEach(() => {
    cy.then(() =>
      expect(
        unanswered,
        'questions the page asked that this journey has no answer for',
      ).to.deep.equal([]),
    );
  });

  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [1280, 800, 'hud'],
    [390, 844, 'steel'],
    [390, 844, 'hud'],
  ] as const) {
    it(`sees from where, compares, and finds their own colony named as theirs, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      aMembersNotes();
      cy.intercept('GET', `/api/v1/journal/systems/${LP_634_1}/firsts`, {
        system_id64: LP_634_1,
        visits: 0,
        first_visited_at: null,
        last_visited_at: null,
        every_body_scanned: false,
        bodies: [],
      });
      cy.intercept('POST', '/api/v1/journal/systems/history', {
        systems: [],
        bodies_on_record: {},
      });
      // What the name box asks when it is pressed empty, beside the notes.
      cy.intercept('GET', '/api/v1/exobiology/last-seen', { system: null });
      theSystemsPageAnswers();
      findByEconomyAnswers();
      suggestionsForSol();

      cy.visit('/find?page_size=10&by=economy', {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
        },
      });
      // On a phone the search is one line above the results.
      if (width < 900)
        cy.contains('[data-testid=searched-for] button', 'Change').click();
      searchNearSol();
      cy.contains('h1', 'Near Sol').should('be.visible');
      // One question for the whole page. The nearest one has signals the game
      // refuses, by what players report.
      cy.get(`[data-system-result] [data-can-claim=not-yet]`)
        .first()
        .should('have.text', 'The game may refuse it: Other signals here');
      cy.get(`li[data-system-result="${LP_634_1}"]`)
        .contains('button', 'You can claim it now')
        .click();
      cy.get('[data-can-claim-more]')
        .should('contain.text', 'Cook Terminal')
        .and('contain.text', 'Furbaide')
        .and('contain.text', '5.3 ly away')
        .and('contain.text', 'Check it in the game');
      cy.injectAxe();
      cy.checkA11y();
      nothingScrollsSideways();
      cy.get('body').type('{esc}');
      cy.get('[data-can-claim-more]').should('not.exist');
      cy.get('[role=dialog]:visible').should('not.exist');

      // The panel says it with the place, and Compare has it first.
      cy.get(
        `li[data-system-result="${LP_634_1}"] [data-result-select]`,
      ).click();
      cy.get('#explore-result [data-can-claim]').should(
        'have.text',
        'You can claim it now: 5.3 ly from Furbaide',
      );
      cy.get('#explore-result')
        .contains('button', /^Compare$/u)
        .click();
      cy.get('[data-testid=explore-result-close]').click();
      cy.contains('button', 'Compare (1)').click();
      cy.get('.compare-panel tbody tr')
        .first()
        .should('contain.text', 'Can I claim it?')
        .and('contain.text', 'You can claim it now');
      cy.get('.compare-panel').within(() => {
        cy.contains('a', 'Plan here').should(
          'have.attr',
          'href',
          `/build/plan?system=${LP_634_1}`,
        );
        cy.contains('a', 'Show on map');
        cy.contains('button', 'Bookmark').click();
        cy.contains('button', 'Bookmarked');
      });
      cy.checkA11y('.compare-panel');
      nothingScrollsSideways();

      // Later: they have claimed it, and their carrier is there.
      cy.intercept('GET', '/api/v1/haul/colonies*', {
        claims_known: true,
        colonies: [
          {
            system_id64: LP_634_1,
            system_name: 'LP 634-1',
            place: null,
            claimed_at: '2026-12-20T18:00:00Z',
            building: 2,
            complete: 4,
            left_t: 1200,
            journal_fids: [],
          },
        ],
        planned: [],
        my_commanders: [],
      });
      cy.intercept('GET', '/api/v1/haul/carriers*', {
        ready: true,
        carriers: [
          {
            carrier_id: '1',
            callsign: 'AAA-000',
            commander_name: 'Test Commander One',
            system_id64: LP_634_1,
            system_name: 'LP 634-1',
            place: null,
            seen_at: null,
            jump: null,
          },
        ],
      });
      visit(`/system?system=${LP_634_1}`);
      cy.get('[data-system-stands]')
        .should('contain.text', 'Your colony')
        .and(
          'contain.text',
          '2 being built, 4 finished. Your carrier is here.',
        );
      cy.get('nav[aria-label="System actions"]').within(() => {
        cy.contains('a', 'Continue to Plan');
        cy.contains('a', 'Haul').should(
          'have.attr',
          'href',
          `/build/haul?system=${LP_634_1}`,
        );
      });
      cy.injectAxe();
      cy.checkA11y('.system-top');
      nothingScrollsSideways();
    });
  }
});

describe('What a member sees of the factions of their systems', () => {
  beforeEach(() => {
    unanswered = [];
  });
  afterEach(() => {
    cy.then(() =>
      expect(
        unanswered,
        'questions the page asked that this journey has no answer for',
      ).to.deep.equal([]),
    );
  });

  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [390, 844, 'hud'],
  ] as const) {
    it(`sees which need a look, opens one, and reads its last weeks, ${width} wide, ${look}`, () => {
      const LYNCIS = '182276082019';
      const nothingScrollsSideways = () =>
        cy
          .document()
          .should((page) =>
            expect(
              page.documentElement.scrollWidth,
              'width of the page',
            ).to.be.at.most(width),
          );
      cy.viewport(width, height);
      aSignedOutVisitor();
      let member = true;
      cy.intercept('GET', '/api/v1/auth/session', (request) =>
        request.reply({
          fixture: `journeys/${member ? 'haul/session-member' : 'session-guest'}.json`,
        }),
      );
      plansStayInTheBrowser();
      aMembersNotes();
      cy.intercept('GET', '/api/v1/my-factions', {
        fixture: 'journeys/factions/my-factions.json',
      });
      cy.intercept('GET', `/api/v1/my-factions/${LYNCIS}/history`, {
        fixture: 'journeys/factions/32-lyncis-history.json',
      }).as('history');
      // Of the system itself only its name and place are here: this is about
      // its factions.
      cy.intercept('GET', '/api/v1/generation', {
        fixture: 'journeys/lp-634-1/generation.json',
      });
      cy.fixture('journeys/lp-634-1/system.json').then((other) =>
        cy.intercept('GET', `/api/v1/systems/${LYNCIS}`, {
          ...other,
          id64: LYNCIS,
          name: '32 Lyncis',
          x_ly: 10.625,
          y_ly: 71.0625,
          z_ly: -97.34375,
          source_body_count: null,
          loaded_body_count: 0,
        }),
      );
      for (const part of ['bodies', 'rings', 'stations'])
        cy.intercept('GET', `/api/v1/systems/${LYNCIS}/${part}`, []);
      cy.intercept('GET', `/api/find/economy/system/${LYNCIS}`, {
        statusCode: 404,
        body: { detail: 'Find keeps no facts for this system' },
      });
      cy.intercept('GET', `/api/v1/journal/systems/${LYNCIS}/firsts`, {
        system_id64: LYNCIS,
        visits: 0,
        first_visited_at: null,
        last_visited_at: null,
        every_body_scanned: false,
        bodies: [],
      });
      cy.intercept('GET', `/api/v1/systems/${LYNCIS}/factions`, {
        fixture: 'journeys/factions/32-lyncis.json',
      });
      cy.clock(Date.parse('2026-12-22T09:00:00Z'), ['Date']);
      cy.visit('/system', {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
        },
      });

      // The wars come first, then the lead that is nearly gone.
      cy.contains('nav a', 'Factions').click();
      cy.location('pathname').should('eq', '/system/factions');
      cy.contains('nav[aria-label="Product journey"] a', 'System').should(
        'have.attr',
        'aria-current',
        'page',
      );
      cy.get('[data-needs-look]').should('have.length', 4);
      cy.get('[data-needs-look]').first().should('contain.text', 'War');
      cy.get(`[data-needs-look="${LYNCIS}"]`)
        .should('contain.text', 'Lead shrinking')
        .and('contain.text', '3.8 points, was 26.5 on 17 Dec');
      cy.get('[data-faction-row]').should('have.length', 6);
      cy.injectAxe();
      cy.checkA11y();
      nothingScrollsSideways();

      // One commander's alone.
      cy.contains(
        '[data-testid=commander-switch] button',
        'Test Commander Two',
      ).click();
      cy.get('[data-needs-look]').should('have.length', 1);
      cy.get('[data-faction-row]').should('have.length', 2);

      // The system, on its Factions tab, with a line for each faction.
      cy.contains('[data-needs-look] a', '32 Lyncis').click();
      cy.contains('[role=tab]', 'Factions').should(
        'have.attr',
        'aria-selected',
        'true',
      );
      cy.wait('@history');
      cy.get('[data-faction-control]')
        .should('contain.text', 'The Armory Coalition')
        .and('contain.text', 'Lead shrinking');
      cy.get('[data-testid=influence-chart] path.line').should(
        'have.length',
        3,
      );
      cy.get('[role=slider]').focus().type('{leftArrow}');
      cy.get('[data-testid=influence-said]')
        .should('contain.text', '20 Dec')
        .and('contain.text', '51.2%');
      cy.checkA11y();
      nothingScrollsSideways();
      cy.contains('summary', 'Every reading in figures').click();
      cy.get('[data-testid=influence-table] tbody tr').should(
        'have.length',
        20,
      );
      nothingScrollsSideways();

      // From the Overview it is one press away; and back to all of them.
      cy.contains('[role=tab]', 'Overview').click();
      cy.contains('button', 'The Armory Coalition, 48.2%').click();
      cy.contains('a', 'All my systems').click();
      cy.location('pathname').should('eq', '/system/factions');

      // Signed out, the system's factions are there and its history is not.
      cy.then(() => (member = false));
      cy.visit(`/system?system=${LYNCIS}&tab=factions`, {
        onBeforeLoad: withoutGraphics,
      });
      cy.get('[data-faction]').should('have.length', 3);
      cy.contains('Sign in and bookmark it to keep its history.');
      cy.visit('/system/factions', { onBeforeLoad: withoutGraphics });
      cy.get('[data-testid=my-factions-sign-in]').should('be.visible');
      cy.get('[data-needs-look]').should('not.exist');
    });
  }
});

// ---------------------------------------------------------------------------
// What a member does on the Plan page.
//
// The system is the visitor's, LP 634-1, with the live site's own answers for
// it. The member's construction site is the first real site of the Haul
// journeys' answer (a real list, as the game wrote it), said to be in this
// system: only the system differs. In the two journeys about that site the
// planner's sums are not played back (the plan is made in the journey, and
// its steps get new ids each time), so the page says it could not work the
// plan out; that is not what those journeys are about.
//
// The last journey edits a plan, and is about the sums. Its plan is kept in
// the browser before the page opens, the id of the build it adds is the same
// on every run, and each question it puts to the planner's check is answered
// with the answer Plan's own route gave to that very question.
// ---------------------------------------------------------------------------

/** One real build of the Haul journeys' answer, as Haul answers Plan for it
 * when it is in this system. */
interface PlannedSite {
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
function theChecksAreNotAnswered(): void {
  cy.intercept('POST', '/api/v1/plan/evaluate', {
    statusCode: 503,
    body: { detail: 'The planner is not answered in this journey.' },
  });
}

/** A signed-in member, with one construction site being built in LP 634-1,
 * opens the plan for it. `sites` says what Haul answers each time it is
 * asked for the member's sites; `theChecks` sets what the planner's check
 * answers. */
function aMemberOpensThePlan(
  sites: () => PlannedSite[],
  theChecks: () => void = theChecksAreNotAnswered,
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
  claimsAnswer();
  theSystemsPageAnswers();
  cy.intercept('GET', '/api/v1/plan/catalogue', {
    fixture: 'journeys/plan-catalogue.json',
  });
  cy.intercept('GET', '/api/v1/auth/session', {
    fixture: 'journeys/haul/session-member.json',
  });
  plansStayInTheBrowser();
  cy.intercept(
    'GET',
    /^\/api\/v2\/watchlist\/[A-Za-z0-9_-]{16,128}$/u,
    (request) => {
      const key = new URL(request.url).pathname.split('/').pop();
      request.reply({ sync_key: key, watchlist: [] });
    },
  );
  theChecks();
  // Plan asks Haul for the member's hold, to count trips: the Haul
  // journeys' answer.
  theCargoFigures();
  cy.intercept('GET', '/api/v1/haul', { fixture: 'journeys/haul/haul.json' });
  noPaceYet();
  cy.intercept('GET', '/api/v1/haul/sites', (request) =>
    request.reply({ sites: sites() }),
  ).as('sites');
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
function planInOrbit(facilityId: string): void {
  cy.get('[data-plan-body]').first().find('.add-build').click();
  cy.get(`[data-facility-id=${facilityId}]`).click();
  cy.get('[data-add-to-plan]').click();
  cy.get('.facility-picker-dialog').should('not.exist');
}

/** The real build as a site in this system. */
function inThisSystem(build: {
  market_id: number;
  read_at: string;
  site_name: string;
  site_type: string;
  progress: number;
  needs: { left_t: number };
}): PlannedSite {
  return {
    market_id: build.market_id,
    read_at: build.read_at,
    system_id64: LP_634_1,
    system_name: 'LP 634-1',
    site_name: build.site_name,
    site_type: build.site_type,
    progress: build.progress,
    state: 'building',
    left_t: build.needs.left_t,
  };
}

// The bodies of LP 634-1 a build goes on in the journey that edits a plan.
const PLANET_1 = '36034928185447130';
const PLANET_2 = '108092522223375066';

/** A build of the member's plan, as the page keeps it in this browser. */
function aBuild(site_id: string, facility_id: string) {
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
 * one: a Coriolis (the Primary Port) and a Mining Outpost, both in orbit of
 * planet 1 and both finished. No slot counts are entered: the game's are not
 * known here. */
const A_SMALL_PLAN = {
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

/** The id the page gives the build added in the journey. */
const ADDED = '00000000-0000-4000-8000-000000000001';

/** Recorded answers of Plan's check, each with the very request it answers. */
interface RecordedChecks {
  source: string;
  answers: { what: string; request: unknown; answer: unknown }[];
}

/**
 * The planner's check answers only the requests it was recorded on: the
 * page's checks of the plan after each change, the body card's question and
 * the facility picker's previews (fixtures/journeys/lp-634-1/plan-edit-*.json,
 * each with its source). Any other request is one no journey answers.
 */
function theChecksOfThisPlan(): void {
  cy.fixture('journeys/lp-634-1/plan-edit-checks.json').then(
    (checks: RecordedChecks) =>
      cy
        .fixture('journeys/lp-634-1/plan-edit-previews.json')
        .then((previews: RecordedChecks) => {
          const recorded = [...checks.answers, ...previews.answers];
          cy.intercept('POST', '/api/v1/plan/evaluate', (request) => {
            const found = recorded.find((item) =>
              Cypress._.isEqual(item.request, request.body),
            );
            if (found) {
              request.reply({ body: found.answer });
              return;
            }
            const sites = (
              request.body as { sites: { site_id: string; status: string }[] }
            ).sites.map((site) => `${site.site_id} ${site.status}`);
            unanswered.push(
              `POST /api/v1/plan/evaluate for ${sites.join(', ')}`,
            );
            request.reply({
              statusCode: 501,
              body: { detail: 'no journey answers this' },
            });
          });
        }),
  );
}

/** Before the page loads: the member's plan is in this browser, and the ids
 * the page makes up for new builds are the same on every run, so that its
 * requests are the recorded ones. */
function withTheSmallPlan(): void {
  cy.on('window:before:load', (page) => {
    page.localStorage.setItem(
      'ed_colony_projects_v1',
      JSON.stringify(A_SMALL_PLAN),
    );
    let made = 0;
    page.crypto.randomUUID = () => {
      made += 1;
      return `00000000-0000-4000-8000-${String(made).padStart(12, '0')}` as const;
    };
  });
}

/** The words of an element, with its spacing made single. */
function wordsOf($element: JQuery): string {
  return ($element.text() ?? '').replace(/\s+/gu, ' ').trim();
}

/** The Summary, once the check has answered the plan as it is now. */
function theSummary(): Cypress.Chainable<JQuery> {
  return cy
    .get('[data-plan-summary]')
    .should('have.attr', 'aria-busy', 'false')
    .and(
      'not.contain.text',
      'Showing the results from before your last change.',
    );
}

/** The Summary's points as they are read out: the figure on the screen counts
 * up to them. */
function thePointsAre(tier2: string, tier3: string): void {
  cy.get('[data-summary-tier=2] .said').should('have.text', tier2);
  cy.get('[data-summary-tier=3] .said').should('have.text', tier3);
}

/** A body's builds are in a box under its line: its name, its slots and its +. */
function theBoxIsUnder(ref: string): void {
  cy.get(`[data-plan-body="${ref}"]`).should(([row]) => {
    const line = [...row.querySelectorAll('.body-name, .add-build')].map(
      (part) => part.getBoundingClientRect(),
    );
    const box = row.querySelector('[data-site-box]')!.getBoundingClientRect();
    for (const part of line)
      expect(part.bottom, 'over the box').to.be.at.most(box.top + 1);
  });
}

/** Where the Bodies / Table switch is on the page (not the window). */
function whereTheSwitchIs(): Cypress.Chainable<{ left: number; top: number }> {
  return cy.get('[data-system-view-switch]').then(([group]) => {
    const at = group.getBoundingClientRect();
    const page = group.ownerDocument.defaultView!;
    return { left: at.left + page.scrollX, top: at.top + page.scrollY };
  });
}

/** Nothing on the page runs off its side. */
function nothingScrollsSideways(): void {
  cy.window().should((page) => {
    expect(
      page.document.documentElement.scrollWidth,
      'width of the page',
    ).to.be.at.most(page.innerWidth);
  });
}

describe('What a member does on the Plan page', () => {
  beforeEach(() => {
    unanswered = [];
  });
  afterEach(() => {
    cy.then(() =>
      expect(
        unanswered,
        'questions the page asked that this journey has no answer for',
      ).to.deep.equal([]),
    );
  });

  it('goes from the plan to Haul and back, on the same system both ways', () => {
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const [newest, older] = answer.builds;
      aMemberOpensThePlan(() => []);
      // The older of the two builds is put in this system: Haul would open on
      // the other one's if it were not told.
      cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
        ...answer,
        builds: [
          newest,
          { ...older, system_id64: LP_634_1, system_name: 'LP 634-1' },
        ],
      });
      cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
      cy.intercept('GET', '/api/v1/haul/carrier-link', {
        fixture: 'journeys/haul/carrier-link.json',
      });
      const choice = (name: string) =>
        cy.contains('nav[aria-label="Plan or Haul"] a', name);

      choice('Haul').click();
      cy.location('pathname').should('eq', '/build/haul');
      cy.get('[data-testid=haul-system-select]').should('have.value', LP_634_1);
      choice('Haul').should('have.attr', 'aria-current', 'page');
      choice('Plan').click();
      cy.contains('h1', 'LP 634-1');
      cy.location('pathname').should('eq', '/build/plan');
      cy.location('search').should('eq', `?system=${LP_634_1}`);

      // Another system, chosen in Haul, is the one Plan would open. Choosing
      // it is not a step in the history: back is the plan just left.
      choice('Haul').click();
      cy.get('[data-testid=haul-system-select]').select(newest.system_id64);
      cy.location('search').should('eq', `?system=${newest.system_id64}`);
      choice('Plan').should(
        'have.attr',
        'href',
        `/build/plan?system=${newest.system_id64}`,
      );
      cy.go('back');
      cy.contains('h1', 'LP 634-1');
    });
  });

  it('plans a port, places it in the game, and says on its card which site it is with "Docked? Build it"', () => {
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const [build] = answer.builds;
      aMemberOpensThePlan(() => [inThisSystem(build)]);
      // Plan the port: an outpost in orbit of the first body.
      planInOrbit('orbital_outpost_civilian');

      // At the top it asks whether the new site is that port: its goods are.
      cy.get('[data-testid=new-site]')
        .should('contain.text', `New site: ${build.site_name}.`)
        .and('contain.text', 'Is it step 1, Civilian outpost on ');
      // The page says, once, that a site here is not in the plan yet.
      cy.get('#plan-tool-order').click();
      cy.get('[data-testid=plan-docked-notice]')
        .should('be.visible')
        .and('contain.text', build.site_name);
      cy.get('.build-step').should('have.length', 1);
      cy.get('.build-step .step-state').should('contain.text', 'Planned');
      // The row has only its handle and its name to press: the button is on
      // the build's card, which its name opens.
      cy.get('.build-step').contains('Docked? Build it').should('not.exist');
      cy.injectAxe();
      cy.checkA11y();
      cy.get('.build-step [data-step-open]').click();
      cy.get('[data-plan-site-card]').within(() => {
        // At the foot of the card.
        cy.contains('button', 'Docked? Build it')
          .scrollIntoView()
          .should('be.visible')
          .click();
        // It asks on the card, with the site chosen and in hand.
        cy.get('[data-testid=plan-docked-box]')
          .should('be.visible')
          .and('contain.text', build.site_name);
        cy.get(`[data-testid=plan-docked-site-${build.market_id}]`)
          .should('be.checked')
          .and('have.focus');
      });
      cy.checkA11y();
      cy.get('[data-testid=plan-docked-yes]').click();

      // The build is that site now: being built, with the game's name and
      // how far along it is. The button, the notice and the question have gone.
      cy.get('[data-testid=new-site]').should('not.exist');
      cy.get('[data-testid=plan-docked-box]').should('not.exist');
      cy.get('[data-plan-site-card]').within(() => {
        cy.get('h2').should('contain.text', build.site_name);
        cy.get('[data-testid=plan-card-real-site]')
          .scrollIntoView()
          .should('be.visible')
          .and('contain.text', '24% done');
      });
      cy.get('.build-step .step-state').should('contain.text', 'Being built');
      cy.get('.build-step h3').should('have.text', build.site_name);
      cy.get('.build-step [data-testid^=plan-real-site-]')
        .should('be.visible')
        .and('contain.text', 'In game: 24%');
      cy.get('[data-testid^=plan-docked-]').should('not.exist');
      // It is kept in this browser.
      cy.window().then((page) => {
        const joined = JSON.parse(
          page.localStorage.getItem('edfinder.plan.joined-sites') ?? '{}',
        ) as Record<string, string>;
        expect(Object.keys(joined)).to.deep.equal([String(build.market_id)]);
      });
    });
  });

  it('sets a linked step to demolished, and takes its site off Haul from there', () => {
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const [build] = answer.builds;
      // Once it is taken off, Haul has no site of the member's here.
      let off = false;
      aMemberOpensThePlan(() => (off ? [] : [inThisSystem(build)]));
      cy.intercept(
        'DELETE',
        `/api/v1/haul/builds/${build.market_id}`,
        (request) => {
          off = true;
          request.reply({
            market_id: build.market_id,
            removed_at: new Date(AN_HOUR_AFTER).toISOString(),
          });
        },
      ).as('off');
      // The first port cannot be demolished, so the site is a second build:
      // another outpost, placed and linked.
      planInOrbit('orbital_outpost_civilian');
      planInOrbit('orbital_outpost_civilian');
      cy.get('#plan-tool-order').click();
      cy.get('.build-step').should('have.length', 2);
      // Its card, which its name in Build order opens, says which site it is.
      cy.get('.build-step').eq(1).find('[data-step-open]').click();
      cy.contains('[data-plan-site-card] button', 'Docked? Build it').click();
      cy.get('[data-testid=plan-docked-yes]').click();
      cy.get('.build-step')
        .eq(1)
        .find('[data-testid^=plan-real-site-]')
        .should('be.visible');

      // The site was demolished in the game: the member says so on the
      // same card, which is still open.
      cy.get('[data-plan-site-card]')
        .should('be.visible')
        .within(() => {
          cy.contains('label', 'Status').find('select').select('demolished');
        });
      // The plan is changed at once, and the card asks about Haul under
      // Status, with nothing taken off yet.
      cy.get('.build-step')
        .eq(1)
        .find('.step-state')
        .should('contain.text', 'Demolished');
      cy.get('[data-plan-site-card] [data-testid=plan-off-haul]')
        .should('be.visible')
        .and('contain.text', `Take ${build.site_name} off Haul too?`);
      cy.get('[data-testid=plan-docked-notice]').should('not.exist');
      cy.get('[data-testid=plan-off-haul-yes]').should('have.focus').click();
      cy.wait('@off');
      cy.get('[data-testid=plan-off-haul]').should(
        'contain.text',
        `${build.site_name} is off your Haul list.`,
      );
      // The page asked Haul again: it has no site here to say is unplanned.
      cy.get('[data-testid=plan-off-haul-ok]').click();
      cy.get('[data-testid=plan-off-haul]').should('not.exist');
      cy.get('[data-testid=plan-docked-notice]').should('not.exist');
      cy.window().then((page) => {
        expect(
          JSON.parse(
            page.localStorage.getItem('edfinder.plan.joined-sites') ?? '{}',
          ),
        ).to.deep.equal({});
      });
    });
  });

  it('adds a build from the picker, changes it on its card, undoes and redoes that, and reads the build order, on a phone too', () => {
    withTheSmallPlan();
    // Haul has no construction site of the member's in this system.
    aMemberOpensThePlan(() => [], theChecksOfThisPlan);
    cy.get('[data-plan-tile]').should('have.length', 2);
    // From the keyboard, the planner starts with links past the header to
    // the bodies and to the Summary, shown only while they have focus.
    cy.contains('.plan-skip-links a', 'Skip to Summary')
      .should(($link) =>
        expect($link[0].getBoundingClientRect().width).to.be.at.most(1),
      )
      .focus()
      .should(($link) =>
        expect($link[0].getBoundingClientRect().width).to.be.greaterThan(100),
      )
      .click();
    cy.focused().should('have.id', 'plan-summary-title');
    // The points on one line, as the title row shows them.
    theSummary().within(() => {
      thePointsAre('+1', '+1');
      cy.get('[data-plan-stat=wealth] strong').should('have.text', '+7');
      cy.get('[data-plan-stat=security] strong').should('have.text', '\u22122');
    });

    // The + beside planet 2 opens the facilities that fit there, each with
    // what it gives, its pad and its stats from the catalogue, and what it
    // would cost this plan from Plan's check.
    cy.get(`[data-plan-body="${PLANET_2}"] .add-build`).click();
    cy.get('.facility-picker-dialog')
      .should('be.visible')
      .within(() => {
        cy.contains('h3', 'Add a facility on LP 634-1 2');
        cy.get('[data-preview-id=coriolis_station]').within(() => {
          cy.get('.picker-pad').should(
            'have.attr',
            'title',
            'Largest landing pad: Large',
          );
          cy.get('.picker-economy').should(
            'contain.text',
            "Takes the body's economies",
          );
        });
        cy.get('[data-preview-id=orbital_installation_space_bar]')
          .scrollIntoView()
          .within(() => {
            cy.get('.picker-economy').should('contain.text', 'Tourism');
            cy.get('.picker-stats').should(
              'have.attr',
              'title',
              'Security \u22122 · Wealth +3 · Standard of living +3',
            );
            cy.get('.picker-cost').should('contain.text', '-1 T2 · +1 T3');
            cy.contains('button', 'Space Bar').click();
          });
        cy.contains('h4', 'Preview: Space Bar').should('have.focus');
        cy.get('[data-add-to-plan]').click();
      });
    cy.get('.facility-picker-dialog').should('not.exist');

    // It is on planet 2 in System layout, with its economy's square, and the
    // Summary's points and stats are the plan's with it.
    cy.get(`[data-plan-body="${PLANET_2}"] [data-plan-tile="${ADDED}"]`)
      .should('contain.text', 'Space Bar')
      .find('.economy-square')
      .should('have.attr', 'data-economy', 'Tourism')
      .and('have.attr', 'title', 'Tourism economy');
    theBoxIsUnder(PLANET_2);
    theSummary().within(() => {
      thePointsAre('0', '+2');
      cy.get('[data-plan-stat=wealth] strong').should('have.text', '+10');
      cy.get('[data-plan-stat=security] strong').should('have.text', '\u22124');
    });

    // Its card: pressing the tile opens it beside the layout.
    cy.get(`[data-plan-tile="${ADDED}"]`).click();
    // The card is longer than its column, which scrolls: its head is in view.
    cy.get(`[data-plan-site-card="${ADDED}"]`).within(() => {
      cy.get('h2')
        .should('be.visible')
        .and('have.focus')
        .and('contain.text', 'Space Bar');
      cy.contains('Step 3');
      // What it adds: its stats, and what it unlocks.
      cy.get('[data-plan-site-adds]').within(() => {
        cy.contains('h3', 'What it adds');
        cy.get('[data-plan-site-stat]').then(($rows) => {
          expect(
            $rows.toArray().map((row) => wordsOf(Cypress.$(row))),
          ).to.deep.equal([
            '\u22122 Security',
            '+3 Wealth',
            '+3 Standard of living',
          ]);
        });
        cy.contains('Unlocks');
      });
      // The member has started building it in the game.
      cy.contains('label', 'Status').find('select').select('Being built');
    });
    // Scrolled to the card's foot, its head (Close and its name) is still in
    // view under the strip: it stays at the top of the column.
    cy.get('.plan-aside').then(([aside]) => {
      aside.scrollTop = aside.scrollHeight;
    });
    cy.get(`[data-plan-site-card="${ADDED}"]`).should(([card]) => {
      const aside = card.closest<HTMLElement>('.plan-aside')!;
      const column = aside.getBoundingClientRect();
      const strip = aside
        .querySelector('[data-plan-summary-strip]')!
        .getBoundingClientRect();
      const close = card
        .querySelector('[aria-label="Close site card"]')!
        .getBoundingClientRect();
      const name = card.querySelector('h2')!.getBoundingClientRect();
      expect(aside.scrollTop, 'the column has scrolled').to.be.greaterThan(0);
      expect(close.top, 'Close under the strip').to.be.at.least(
        strip.bottom - 1,
      );
      expect(name.top, 'the name under the strip').to.be.at.least(
        strip.bottom - 1,
      );
      expect(name.bottom, 'the name in the column').to.be.at.most(
        column.bottom,
      );
    });
    // At this width the card takes the column beside the layout, under a
    // strip with the plan's points; the strip opens the whole Summary as a
    // side panel, where the build is listed as being built.
    cy.get('.plan-aside [data-plan-summary-strip]')
      .should('be.visible')
      .within(() => {
        cy.get('[data-plan-strip-balance=2]').should(($chip) =>
          expect(wordsOf($chip)).to.equal('T2 0'),
        );
        cy.get('[data-plan-strip-balance=3]').should(($chip) =>
          expect(wordsOf($chip)).to.equal('T3 +2'),
        );
      })
      .click();
    cy.get('[data-testid=plan-panel-summary]')
      .should('be.visible')
      .find('[data-plan-summary]')
      .should('be.visible');
    theSummary().within(() => {
      cy.contains('h3', 'Building now');
      cy.contains('button', 'Space Bar').should('be.visible');
    });
    cy.get('[data-testid=plan-panel-summary-close]').click();
    cy.get('[data-testid=plan-panel-summary]').should('not.be.visible');
    cy.get(`[data-plan-site-card="${ADDED}"] h2`).should('be.visible');
    // And names it.
    cy.get(`[data-plan-site-card="${ADDED}"]`).within(() => {
      cy.get('.site-card-name').click();
      cy.get('.site-card-name-edit input')
        .should('have.focus')
        .type('Night Lounge{enter}');
      cy.get('h2').should('contain.text', 'Night Lounge');
      cy.get('.site-card-name').should('have.focus');
    });
    cy.get(`[data-plan-tile="${ADDED}"] .site-name`).should(
      'have.text',
      'Night Lounge',
    );
    theSummary();

    // The page with the card open is one everyone can use.
    cy.injectAxe();
    cy.checkA11y();

    // Undo, in the header, takes the name back off; Redo puts it back. The
    // status stays as it was set.
    cy.get('.plan-header-actions').within(() => {
      cy.contains('button', 'Undo')
        .should('have.attr', 'title', 'Undo: Space Bar renamed to Night Lounge')
        .click();
    });
    cy.get(`[data-plan-site-card="${ADDED}"]`).within(() => {
      cy.get('h2').should('contain.text', 'Space Bar');
      cy.get('.site-card-name').should('contain.text', 'No name yet');
      cy.contains('label', 'Status')
        .find('select')
        .should('have.value', 'building');
    });
    cy.get(`[data-plan-tile="${ADDED}"] .site-name`).should(
      'have.text',
      'Space Bar',
    );
    cy.get('.plan-header-actions').within(() => {
      cy.contains('button', 'Redo')
        .should('have.attr', 'title', 'Redo: Space Bar renamed to Night Lounge')
        .click();
    });
    cy.get(`[data-plan-site-card="${ADDED}"] h2`).should(
      'contain.text',
      'Night Lounge',
    );
    theSummary();

    // System layout as a table, a row for each build, and back to the bodies.
    // The switch stays where it was pressed, in both views. (Pressed with the
    // page at its top, where the controls are not yet held under the command
    // bar, and without Cypress scrolling the page first.)
    cy.scrollTo(0, 0);
    whereTheSwitchIs().then((before) => {
      cy.get('[role=group][aria-label="Show the system as"]')
        .contains('button', 'Table')
        .click({ scrollBehavior: false })
        .should('have.attr', 'aria-pressed', 'true');
      whereTheSwitchIs().should('deep.equal', before);
    });
    cy.get('[data-plan-body]').should('not.exist');
    cy.get('[data-plan-sites-table] [data-plan-row]').should('have.length', 3);
    cy.get(`[data-plan-row="${ADDED}"]`).within(() => {
      cy.get(`[data-plan-tile="${ADDED}"]`).should('have.text', 'Night Lounge');
      cy.get('.economy-square').should('have.attr', 'data-economy', 'Tourism');
      cy.get('select[aria-label="Status for step 3"]').should(
        'have.value',
        'building',
      );
    });
    cy.scrollTo(0, 0);
    whereTheSwitchIs().then((before) => {
      cy.get('[role=group][aria-label="Show the system as"]')
        .contains('button', 'Bodies')
        .click({ scrollBehavior: false })
        .should('have.attr', 'aria-pressed', 'true');
      whereTheSwitchIs().should('deep.equal', before);
    });
    cy.get('[data-plan-sites-table]').should('not.exist');
    cy.get('[data-plan-body]').should('have.length', 5);
    cy.get(`[data-plan-body="${PLANET_2}"] [data-plan-tile="${ADDED}"]`).should(
      'be.visible',
    );

    // A body's name opens its card in place of the site's, with what a port
    // there would start with, from Plan's check.
    cy.get(`[data-plan-body="${PLANET_1}"] .body-name`).click();
    cy.get('[data-plan-site-card]').should('not.exist');
    cy.get(`[data-plan-body-card="${PLANET_1}"]`)
      .should('be.visible')
      .within(() => {
        cy.get('h2')
          .should('have.focus')
          .and('have.attr', 'title', 'LP 634-1 1');
        cy.contains('h3', 'Builds here (2)');
        cy.get('[data-plan-port-start]').within(() => {
          cy.contains('h3', 'What a port here would start with');
          cy.contains(
            'If a Coriolis were built here, it would start with these economies:',
          );
          cy.get('[data-economy-name]').then(($economies) => {
            expect(
              $economies.toArray().map((item) => item.dataset.economyName),
            ).to.deep.equal(['Industrial']);
          });
        });
      });

    // Build order: a row for each build, with what it costs and earns of
    // each tier and the points after it, under the columns' names. It is a
    // side panel, with the open card beside it, and the address says so.
    cy.get('#plan-tool-order').should('contain.text', '(3)').click();
    cy.get('[data-testid=plan-panel-order]').should('be.visible');
    cy.location('search').should('contain', 'tab=build-order');
    cy.get(`[data-plan-body-card="${PLANET_1}"]`).should('be.visible');
    cy.get('.build-order-head .step-points > span').should(($names) =>
      expect($names.toArray().map((name) => name.textContent)).to.deep.equal([
        'T2',
        'T3',
        'T2 after',
        'T3 after',
      ]),
    );
    cy.get('.build-step').should('have.length', 3);
    cy.get('.build-step .step-budget').should(($rows) => {
      const cells = $rows
        .toArray()
        .map((row) =>
          [...row.querySelectorAll('.step-cell > [aria-hidden=true]')].map(
            (cell) => cell.textContent?.trim(),
          ),
        );
      // The two finished builds, in full; the one being built, what it
      // costs, and the Tier 3 point it earns when finished, which the total
      // with the whole plan built counts already: each column adds up to the total.
      expect(cells).to.deep.equal([
        ['0', '+1', '0', '1'],
        ['+1', '0', '1', '1'],
        ['\u22121', '+1', '0', '1'],
      ]);
    });
    cy.get('.build-step')
      .eq(2)
      .within(() => {
        cy.get('[data-tier="3"] .later').should('have.text', '+1');
        cy.get('[data-step-later]').should('have.text', '+1 T3 when finished');
      });
    cy.get('[data-testid=build-order-total]').should(($total) =>
      expect(wordsOf($total)).to.equal(
        'Total with the whole plan built: T2 0 · T3 2',
      ),
    );

    // On a phone: the body's card is a side panel over the page, the strip
    // that opens the Summary is in the command bar at the top (under a panel
    // while one is open), and nothing runs off the side of the screen, in
    // Build order or in System layout. Build order was open with the card, so
    // it is back once the card closes.
    cy.viewport(390, 844);
    cy.get('[data-plan-command-bar] [data-plan-summary-strip]').should('exist');
    cy.get('[data-testid=plan-panel-body]')
      .should('be.visible')
      .find(`[data-plan-body-card="${PLANET_1}"]`)
      .should('be.visible');
    nothingScrollsSideways();
    cy.get('[data-testid=plan-panel-body-close]').click();
    cy.get('[data-testid=plan-panel-body]').should('not.be.visible');
    cy.get('[data-testid=plan-panel-order]').should('be.visible');
    cy.get('.build-step').should('have.length', 3).first().should('be.visible');
    // Each row is two lines at most: the build, then its figures.
    cy.get('.build-step').each(($row) => {
      const name = $row[0].querySelector('[data-step-open]')!;
      const figures = $row[0].querySelector('.step-points')!;
      expect(
        figures.getBoundingClientRect().top,
        'figures under the name',
      ).to.be.at.least(name.getBoundingClientRect().bottom - 1);
      expect($row[0].getBoundingClientRect().height, 'row height').to.be.below(
        60,
      );
    });
    nothingScrollsSideways();
    // A step's name opens its card in the panel's place; closing the card
    // brings the order back, with the hand on the same step.
    cy.get('.build-step').eq(2).find('[data-step-open]').click();
    cy.get('[data-testid=plan-panel-site]').should('be.visible');
    cy.get('[data-testid=plan-panel-order]').should('not.be.visible');
    cy.get('[data-testid=plan-panel-site-close]').click();
    cy.get('[data-testid=plan-panel-order]').should('be.visible');
    cy.focused().should('have.text', 'Night Lounge');
    // Escape shuts it: System layout is the page, and the hand is back on
    // the button.
    cy.focused().type('{esc}');
    cy.get('[data-testid=plan-panel-order]').should('not.be.visible');
    cy.focused().should('have.id', 'plan-tool-order');
    cy.location('search').should('not.contain', 'tab=');
    cy.get('[data-plan-command-bar] [data-plan-summary-strip]').should(
      'be.visible',
    );
    // The command bar is one row that stays at the top of the window while
    // the page scrolls (this small plan is too short to scroll far), and the
    // first body is on the first screen.
    cy.scrollTo(0, 0);
    cy.get('[data-plan-command-bar]').should(([bar]) => {
      expect(bar.getBoundingClientRect().height, 'bar height').to.be.lessThan(
        64,
      );
      const placed = getComputedStyle(bar);
      expect(placed.position).to.equal('sticky');
      expect(placed.top).to.equal('0px');
    });
    cy.get('[data-plan-body]')
      .first()
      .should(([body]) => {
        expect(body.getBoundingClientRect().top, 'first body').to.be.lessThan(
          844 - 40,
        );
      });
    theBoxIsUnder(PLANET_2);
    // Every control of System layout is on the screen: what does not fit
    // beside the Bodies / Table switch goes onto the next line, rather than
    // off the side in a row that scrolls.
    for (const name of ['Show names', 'Charts:', 'Filter bodies'])
      cy.get('.system-heading')
        .contains(name)
        .should(([control]) => {
          const at = control.getBoundingClientRect();
          expect(at.width, `${name}: width`).to.be.greaterThan(0);
          expect(at.left, `${name}: left edge`).to.be.at.least(0);
          expect(at.right, `${name}: right edge`).to.be.at.most(
            control.ownerDocument.documentElement.clientWidth,
          );
        });
    // With a filter on, the page still does not slide sideways.
    cy.contains('button', 'Filter bodies').click();
    cy.contains('label', 'Hide empty bodies').find('input').check();
    cy.contains('button', 'Filter bodies').should('contain.text', '1 on');
    nothingScrollsSideways();
    // The controls stay just under the command bar while the bodies scroll
    // (this small plan is too short to scroll far), never under it.
    cy.scrollTo('bottom');
    cy.get('[data-system-controls]').should(([controls]) => {
      const bar = controls.ownerDocument.querySelector<HTMLElement>(
        '[data-plan-command-bar]',
      )!;
      const placed = getComputedStyle(controls);
      expect(placed.position).to.equal('sticky');
      expect(placed.top).to.equal(`${bar.offsetHeight}px`);
      expect(
        controls.getBoundingClientRect().top,
        'top of the controls',
      ).to.be.at.least(bar.getBoundingClientRect().bottom - 1);
    });
    cy.contains('label', 'Hide empty bodies').find('input').uncheck();
    cy.contains('button', 'Filter bodies').click();
    cy.get(
      '[data-system-controls] [role=group][aria-label="Filter bodies"]',
    ).should('not.exist');
    cy.get(`[data-plan-tile="${ADDED}"]`).should('be.visible').click();
    cy.get('[data-testid=plan-panel-site]')
      .should('be.visible')
      .find(`[data-plan-site-card="${ADDED}"]`)
      .should('be.visible');
    cy.focused()
      .should('have.id', 'plan-panel-site-title')
      .and('have.text', 'Night Lounge');
    nothingScrollsSideways();
    cy.checkA11y();
  });
});

/** The page waits a second and a half after a change before it saves it. */
const SAVED_BY_THEN = 10_000;

describe("What a member's plans do on every device", () => {
  beforeEach(() => {
    unanswered = [];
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

// Who gets in. The site is for invited players: the owner makes a link, the
// invited player signs in with it, and anybody else is told so on a page.
// Nothing here goes to Frontier: the journey answers in its place.
const THE_SECRET = 'an-invite-link-for-a-test-0123456789abcdefg';

describe('Who gets in', () => {
  beforeEach(() => {
    unanswered = [];
    aSignedOutVisitor();
    plansStayInTheBrowser();
    // The page of the journey before this one sends what it had not saved yet
    // as it closes, and that can still be on its way here. Not this one's.
    cy.intercept('PUT', '/api/v1/my-plans/**', { statusCode: 503, body: {} });
  });
  afterEach(() => {
    cy.then(() =>
      expect(
        unanswered,
        'questions the page asked that this journey has no answer for',
      ).to.deep.equal([]),
    );
  });

  function signedInAs(name: string, owner: boolean): void {
    cy.intercept('GET', '/api/v1/auth/session', {
      authenticated: true,
      user: {
        account_id: owner
          ? '00000000-0000-4000-8000-000000000001'
          : '00000000-0000-4000-8000-000000000002',
        commander_name: name,
        commander_names: [name],
        is_owner: owner,
      },
      owner_claim_available: false,
    });
  }

  function theAccountPageAnswers(name: string): void {
    cy.intercept('GET', '/api/v1/auth/commanders', [
      {
        commander_id: '00000000-0000-4000-8000-000000000012',
        commander_name: name,
        journal_fid: 'F1000012',
        verified_at: '2026-12-22T22:00:00Z',
      },
    ]);
    cy.intercept('GET', '/api/v1/auth/identities', [
      {
        external_identity_id: '00000000-0000-4000-8000-000000000022',
        provider: 'frontier',
        linked_at: '2026-12-22T22:00:00Z',
      },
    ]);
    cy.intercept('GET', '/api/v1/plugin/keys', []);
    cy.intercept('GET', '/api/v1/journal/send-again', { files: 0 });
    cy.intercept('GET', '/api/v1/journal/galaxy-impact', {
      systems_discovered: 1302,
      bodies_scanned: 9000,
      earth_like_worlds: 6,
      water_worlds: 4,
      ammonia_worlds: 2,
      terraformable_candidates: 12,
      gas_giants: 301,
    }).as('impact');
  }

  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const) {
    it(`the owner makes a link, and the invited player is in with it, ${width} wide`, () => {
      cy.viewport(width, height);
      const members = [
        {
          account_id: '00000000-0000-4000-8000-000000000001',
          commander_names: ['Test Commander One'],
          joined: '2026-11-14',
          last_here: '2026-12-22',
          stopped: false,
          is_owner: true,
          invited_as: null as string | null,
        },
      ];
      const invite = {
        invite_id: '00000000-0000-4000-8000-000000000031',
        note: 'a friend',
        made_at: '2026-12-22T22:00:00Z',
        expires_at: '2027-01-05T22:00:00Z',
      };
      let waiting: (typeof invite)[] = [];
      cy.intercept('GET', '/api/v1/members', (request) =>
        request.reply({
          invites_ready: true,
          recently_signed_in: true,
          invites: waiting,
          members,
        }),
      ).as('members');
      cy.intercept('POST', '/api/v1/members/invites', (request) => {
        expect(request.body).to.deep.equal({ note: 'a friend' });
        waiting = [invite];
        request.reply({
          statusCode: 201,
          body: {
            invite,
            link: `https://ed-finder.app/invite#${THE_SECRET}`,
          },
        });
      });

      // The owner comes to the page from Account.
      signedInAs('Test Commander One', true);
      theAccountPageAnswers('Test Commander One');
      visit('/account');
      cy.wait('@impact');
      cy.contains('dt', 'Systems scanned').next().should('have.text', '1,302');
      cy.contains('a', 'Members and invites').click();
      cy.location('pathname').should('eq', '/account/members');
      cy.wait('@members');
      cy.contains('Only you so far');
      cy.contains('label', 'Who is it for?').find('input').type('a friend');
      cy.contains('button', 'Make an invite link').click();
      cy.wait('@members');
      cy.get('[data-new-invite]')
        .should('contain.text', 'The link for a friend')
        .and('contain.text', 'until 5 January 2027')
        .find('code')
        .should('have.text', `https://ed-finder.app/invite#${THE_SECRET}`);
      cy.contains('h2', 'Not used yet');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();

      // The invited player opens it, in a browser where nobody is signed in.
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/session-guest.json',
      });
      const asked: string[] = [];
      // Only looks: the answers are still those above.
      cy.intercept({ url: '**', middleware: true }, (request) => {
        asked.push(`${request.url} ${String(request.headers['referer'])}`);
      });
      cy.intercept('POST', '/api/v1/auth/frontier/invite', (request) => {
        expect(request.body).to.deep.equal({ secret: THE_SECRET });
        // Frontier, and back again, signed in.
        request.reply({ authorization_url: '/account' });
      }).as('invited');
      // A page of its own first, so that the link is a page load and not a
      // jump within the page that is open.
      visit('/');
      visit(`/invite#${THE_SECRET}`);
      cy.contains('h1', 'You are invited to ED-Finder');
      // The secret is gone from the address, and nothing was asked with it.
      cy.location('href').should('match', /\/invite$/u);
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();
      cy.then(() => signedInAs('Test Commander Two', false));
      cy.contains('main button', 'Sign in with Frontier').click();
      cy.wait('@invited');
      cy.location('pathname').should('eq', '/account');
      cy.contains('.commander-names', 'Test Commander Two');
      cy.contains('Members and invites').should('not.exist');
      cy.then(() => {
        expect(asked.join('\n')).not.to.contain(THE_SECRET);
      });
      cy.window().then((page) =>
        expect(page.sessionStorage.getItem('ed-finder:invite:v1')).to.equal(
          null,
        ),
      );
    });

    it(`a stranger signs in, is told whom the site is for, and goes back to where they were, ${width} wide`, () => {
      cy.viewport(width, height);
      cy.intercept('GET', '/api/v1/auth/frontier/login*', (request) => {
        const from = new URL(request.url).searchParams.get('return_to');
        request.redirect(
          `/sign-in?why=no-invite&to=${encodeURIComponent(from ?? '/')}`,
        );
      });
      visit('/build');
      cy.contains('header button', 'Sign in').click();
      cy.location('pathname').should('eq', '/sign-in');
      cy.contains('h1', 'ED-Finder is for invited players');
      cy.contains('open the link you were sent');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();
      cy.contains('a', 'Back to where you were').click();
      cy.location('pathname').should('eq', '/build');
    });
  }

  it('a member stops being let in, after the owner was asked, and can be let back in', () => {
    cy.viewport(1280, 800);
    const other = {
      account_id: '00000000-0000-4000-8000-000000000002',
      commander_names: ['Test Commander Two'],
      joined: '2026-12-03',
      last_here: '2026-12-20',
      stopped: false,
      is_owner: false,
      invited_as: 'a friend',
    };
    cy.intercept('GET', '/api/v1/members', (request) =>
      request.reply({
        invites_ready: true,
        recently_signed_in: true,
        invites: [],
        members: [other],
      }),
    );
    cy.intercept('POST', '/api/v1/members/*/stop', (request) => {
      other.stopped = true;
      request.reply({ statusCode: 204 });
    });
    cy.intercept('POST', '/api/v1/members/*/let-back-in', (request) => {
      other.stopped = false;
      request.reply({ statusCode: 204 });
    });
    signedInAs('Test Commander One', true);
    visit('/account/members');
    cy.contains('button', 'Stop access').click();
    cy.contains('Nothing of theirs is deleted');
    cy.injectAxe();
    cy.checkA11y();
    cy.contains('button', 'Yes, stop access').click();
    cy.contains('.kit-badge', 'Stopped');
    cy.checkA11y();
    cy.contains('button', 'Let back in').click();
    cy.contains('.kit-badge', 'Stopped').should('not.exist');
    cy.contains('button', 'Stop access');
  });
});
