import realCheck from '../../src/lib/features/plan/__fixtures__/plan-evaluate-real.json';
import realGoods from '../../src/lib/features/plan/__fixtures__/plan-goods-real.json';
import bodyChoices from '../../src/lib/features/plan/__fixtures__/plan-body-real.json';
import realPlan from '../../src/lib/features/plan/__fixtures__/plan-propose-real.json';
import realSell from '../../src/lib/features/plan/__fixtures__/plan-sell-real.json';
import statGoals from '../../src/lib/features/plan/__fixtures__/plan-stat-goals-real.json';
import realStats from '../../src/lib/features/plan/__fixtures__/plan-stats-weighted-real.json';
import { HELD_DAY } from '../../src/held-day';
import {
  AN_HOUR_AFTER,
  aSignedOutVisitor,
  claimsAnswer,
  HD_52057,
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
} from './shared';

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

  // cypress/support/e2e.ts holds the day for every journey. This fails when
  // that is lost, before a journey with a recorded date in it fails on some
  // later day with no change to the code.
  it('is on the held day, in the journey and on every page, also one the page loads anew by itself', () => {
    const near = (when: number, what: string): void => {
      expect(when - HELD_DAY, what).to.be.within(0, 3_600_000);
    };
    near(Date.now(), 'the journey is on the held day');
    visit('/');
    cy.wait('@session');
    cy.window().then((page) => {
      near(page.Date.now(), 'the page is on the held day');
      near(new page.Date().getTime(), 'and a date it makes is too');
      expect(new page.Date('2026-12-10T08:00:00Z').toISOString()).to.equal(
        '2026-12-10T08:00:00.000Z',
      );
      page.location.reload();
    });
    cy.wait('@session');
    cy.contains('h1', 'Find your next frontier.');
    cy.window().then((page) =>
      near(page.Date.now(), 'the page loaded anew is on the held day'),
    );
    // A journey about a day of its own has that day on the page it visits.
    cy.clock(AN_HOUR_AFTER, ['Date']);
    visit('/');
    cy.wait('@session');
    cy.window().then((page) =>
      expect(page.Date.now(), 'the day the journey set').to.equal(
        AN_HOUR_AFTER,
      ),
    );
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
        ['Now', '/'],
        ['Find', '/find?by=economy'],
        ['Map', '/map'],
        ['System', '/system'],
        ['Build', '/build'],
        ['Mining', '/mining'],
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
    cy.contains('a', 'Or open Find without a system').click();
    cy.location('pathname').should('eq', '/find');
    cy.location('search').should('eq', '?by=economy&claimable=now');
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
      cy.window().then((win) =>
        [
          '.workspace-header',
          '.workspace-header nav',
          '.look-switch',
          'h1',
          '.home-find-form',
          '.home-steps',
        ].map((one) =>
          // (A hair under nothing rounds to "-0", which is not 0 here.)
          Math.max(
            0,
            Math.round(
              win.document.querySelector(one)!.getBoundingClientRect().top +
                win.scrollY,
            ),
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
    cy.contains('h1', /^Build$/);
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
    cy.contains('h1', /^Build$/);
    cy.window().its('firstLook').should('eq', 'hud');

    // On a phone the switch is in the header too, on the logo's row.
    cy.viewport(390, 844);
    cy.contains('[aria-label=Look] button', 'Steel')
      .should('be.visible')
      .then(($key) => {
        expect($key[0].getBoundingClientRect().right).to.be.at.most(390);
        expect($key[0].getBoundingClientRect().height).to.be.at.least(24);
        // And so is Sign in, beside it at the right.
        const at = $key[0].getBoundingClientRect();
        cy.get('.sign-in-button').should(([signIn]) => {
          const { left, top, bottom } = signIn.getBoundingClientRect();
          expect(left, 'Sign in, right of the switch').to.be.above(at.right);
          expect(top).to.be.below(at.bottom);
          expect(bottom).to.be.above(at.top);
        });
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

  it('opens Build on a phone: seven menu items in one row at the foot of the screen, and Plan first', () => {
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
      expect(boxes.length, 'menu items').to.equal(7);
      expect(
        new Set(boxes.map((box) => Math.round(box.top))).size,
        'rows',
      ).to.equal(1);
      expect(boxes[0].left, 'left edge').to.be.at.least(0);
      expect(boxes[6].right, 'right edge').to.be.at.most(390);
      // Under the thumb, and all of it on the screen.
      expect(boxes[0].bottom, 'foot').to.be.within(800, 844);
    });
    cy.contains('h1', /^Build$/).should('be.visible');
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
    cy.contains('h1', 'Most ground to build on').should('be.visible');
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
    cy.contains('div', 'ID64').should('contain.text', LP_634_1);
    // Where it is, for one who has not signed in: how far from Sol.
    cy.get('[data-away-from=Sol]').should('contain.text', '37.9 ly');
    cy.contains('DA6 VII');

    // Overview: where to build what. One moon has ground: Industrial suits it, as
    // a port there starts as that, and the others could only share it.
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
      expect(rows).to.have.length(7);
      expect(rows[0]!.slice(0, 4)).to.deep.equal([
        'Industrial',
        'Moon 1 a Icy body A port here starts as Industrial, room for 2 Also good for Tourism',
        'Clean',
        'Weak',
      ]);
      for (const row of rows.slice(1))
        expect(row[1]).to.equal(
          'No body is left for it. It could share Moon 1 a with Industrial.',
        );
    });
    // Used for something else, it is no longer Industrial's; and back again.
    cy.get('[aria-label="Another body for Tourism"]').select(1);
    cy.get('[data-economy-row=Tourism]')
      .should('contain.text', 'You chose this')
      .and('contain.text', 'Moon 1 a');
    cy.get('[data-economy-row=Industrial]').should(
      'contain.text',
      'It could share Moon 1 a with Tourism.',
    );
    cy.contains('.system-economies button', 'Start again').click();
    cy.get('[data-economy-row=Industrial]').should('contain.text', 'Clean');
    cy.contains('[data-economies-room]', 'Room in the whole system');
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
    // To another page and back: the same tab.
    cy.contains('nav a', 'Find').click();
    cy.contains('h1', 'Find a system');
    cy.go('back');
    cy.contains('[role=tab]', 'Stations').should(
      'have.attr',
      'aria-selected',
      'true',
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
    // Each economy is a card there: all of it in the width, its keys under it.
    cy.get('[data-economy-row=Industrial] > *:visible').should(($cells) => {
      expect($cells, 'parts of a card').to.have.length(5);
      const [name, where, , , keys] = [...$cells].map((cell) =>
        cell.getBoundingClientRect(),
      );
      expect(where!.top, 'the body, under the name').to.be.at.least(
        name!.bottom,
      );
      expect(keys!.top, 'the keys, last').to.be.at.least(where!.bottom);
      expect(keys!.right, 'inside the page').to.be.at.most(390);
    });
    // What is behind a word opens by a tap.
    cy.contains('[data-economy-row=Industrial] button', 'Weak').click();
    cy.contains('[role=tooltip]', '260% with every ground slot filled');
    cy.injectAxe();
    cy.checkA11y();
    cy.viewport(1440, 900);

    // And the way back leads to the same search, not to an empty Find;
    // the other way searches near LP 634-1 instead.
    cy.contains('a', 'Back to results')
      .should('have.attr', 'href')
      .and('match', /^\/find\?/u)
      .and('contain', `near=${SOL}`);
    cy.contains('a', 'Search near here')
      .should('have.attr', 'href')
      .and('contain', `near=${LP_634_1}`)
      .and('contain', `selected=${LP_634_1}`);
  });

  it('is told when Find cannot answer, and is not shown an empty list as if it were the answer', () => {
    suggestionsForSol();
    // The API's own answer when its database is too busy to be asked
    // (apps/api/src/edfinder_api/find_economy.py).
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
        cy.contains('button', 'Try again');
      });
    cy.get('li[data-system-result]').should('have.length', 0);
  });

  // -- Find by economy --

  // On a phone the first system is what they came for: it is on the first
  // screen, with all its keys but on the narrowest, which has the main one. The
  // three keys of the page are in one row.
  for (const [width, height, look] of [
    [360, 800, 'hud'],
    [390, 844, 'steel'],
    [430, 932, 'hud'],
  ] as const)
    it(`has the best system on a phone's first screen, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      findByEconomyAnswers();
      cy.visit('/find?page_size=10&by=economy&economy=Refinery', {
        onBeforeLoad: (page) => {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
        },
      });
      cy.wait('@economy');
      cy.contains('.results-bar', '10 of 1,000+').should('be.visible');
      cy.contains('[data-none-now]', 'None to claim today.');
      cy.get('.kit-page-header .actions > .kit-key').should(($keys) => {
        expect($keys.length, 'keys').to.equal(3);
        const tops = [...$keys].map((key) => key.getBoundingClientRect().top);
        expect(Math.max(...tops), 'in one row').to.equal(Math.min(...tops));
      });
      cy.get('.workspace-header nav').then(([menu]) => {
        const foot = menu.getBoundingClientRect().top;
        cy.get('[data-system-result]')
          .first()
          .should(([first]) => {
            const last =
              width < 390 ? first.querySelector('.kit-key.main')! : first;
            expect(
              last.getBoundingClientRect().bottom,
              'foot of the best system',
            ).to.be.at.most(foot);
          });
      });
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y('main');
      cy.contains('button', 'How to read a result').click();
      cy.contains('[data-guide-list]', 'the best 20,000 for Refinery').should(
        'be.visible',
      );
      cy.contains(
        '[data-guide-gauges]',
        'All 10 here can reach the same, 980%',
      ).should('be.visible');
      nothingScrollsSideways();
      cy.checkA11y('.inspect-popout:not([hidden])');
    });

  // Whether each can be claimed is asked for once the systems are there. They
  // stay where they are as that answer comes: nobody loses the one they read, or
  // comes back from the map to another one.
  for (const [width, height, look] of [
    [360, 800, 'steel'],
    [390, 844, 'hud'],
    [412, 915, 'steel'],
    [1440, 900, 'hud'],
  ] as const)
    it(`has the systems where they are when it is said which can be claimed, ${width} wide, ${look}`, () => {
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
        cy.contains('[data-none-now]', 'Show the ones I can claim').should(
          'be.visible',
        );
        cy.get('[data-can-claim=waiting]').should('not.exist');
        cy.get('[data-system-result]').then(($now) =>
          expect(tops($now), 'where each one begins').to.deep.equal(before),
        );
      });
    });

  it('finds the best systems for an economy, and is told why one is there', () => {
    findByEconomyAnswers();
    visit('/find?page_size=10&by=economy&economy=Refinery');
    cy.wait('@economy');

    cy.contains('h1', 'Refinery: highest number').should('be.visible');
    // The list is 20,000 systems deep, and the page says so: these are not
    // "the best in the galaxy".
    cy.contains(
      'Up to 250 ly from where people live · the best 20,000 for Refinery',
    );
    cy.contains('1 to 10 of more than 1,000');
    cy.get('[data-system-result]').should('have.length', 10);
    // Each gauge is lit as far as its figure says. (Firefox drew them full.)
    cy.get('[data-system-result] .kit-gauge .arc').should(($arcs) => {
      expect($arcs.length, 'gauges').to.be.at.least(10);
      for (const arc of $arcs) {
        const lit = getComputedStyle(arc);
        const share = Number(lit.getPropertyValue('--v')) * 100;
        const [drawn] = lit.strokeDasharray.match(/[\d.]+/u) ?? [];
        expect(Number(drawn), 'how far it is lit').to.be.closeTo(share, 0.5);
      }
    });
    // Nothing opens by itself; the short guide is there to be asked for.
    cy.get('[role=dialog]:visible').should('not.exist');
    cy.contains('button', 'How to read a result').click();
    cy.contains('.inspect-popout', 'what a port there is from day one').should(
      'be.visible',
    );
    cy.contains('[role=dialog]:visible button', 'Close').click();
    cy.get('[role=dialog]:visible').should('not.exist');
    cy.get(`li[data-system-result="${HD_52057}"]`).within(() => {
      cy.contains('HD 52057');
      // Why it is good: the economy, how far it goes, the body, the room.
      cy.contains(
        '[data-economy-summary]',
        'Refinery up to 980% at HD 52057 16 i, rocky body',
      );
      cy.contains('[data-port-start=good]', 'A Refinery port from day one');
      cy.contains('[data-strength-legend]', '120% for each Refinery hub');
      cy.get('.kit-gauge').should('contain.text', '980%');
      cy.contains('dl div', 'From the star').should('contain.text', '5,921 ls');
      cy.contains('dl div', 'Bodies to land on').should(
        'contain.text',
        '33 of 51',
      );
      // Not one to claim today, and the line says so.
      cy.get('[data-can-claim]').should(
        'have.text',
        'Too far to claim: 8+ colonies first, nearest seller 132 ly away',
      );
      // Nothing else to press but that, the name's copy, the card, Compare,
      // and two ways on.
      // Beside the words that say what they mean.
      cy.get('button:not(.term-word)').should('have.length', 4);
      cy.contains('a', 'System');
      cy.contains('a', 'Show on map');
    });
    // Every result here comes to 9.8, so the cards compare their room.
    cy.contains(
      'All 10 here can reach the same, 980%. So look at the flight in, the claim and the room.',
    );
    cy.get('[data-system-result]')
      .eq(1)
      .find('.kit-gauge')
      .should('contain.text', '87+')
      .and('contain.text', 'ground slots');
    cy.get('[data-system-result]')
      .eq(1)
      .should('contain.text', 'A long flight in')
      .and('contain.text', '122,844 ls');
    // A word on the card that is explained is itself to press, and opens no
    // panel: Cypress presses nothing that something else lies over.
    cy.get(`li[data-system-result="${HD_52057}"]`)
      .contains('button.term-word', 'Clean')
      .click();
    cy.contains('[role=tooltip]', 'A port here sells Refinery goods');
    cy.get('[role=dialog]:visible').should('not.exist');
    cy.get('body').type('{esc}');
    cy.get('[role=tooltip]').should('not.exist');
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
      cy.contains('button', 'Compare').should('be.visible');
      cy.contains('h3', 'Refinery at body 16 i');
      // The answer first: what to build, where, and the main reason.
      cy.contains(
        '[data-why-verdict]',
        'Build your port at body 16 i, and put a Refinery hub on each of its 7 ground slots. Each one gets a bonus for the rich reserves.',
      ).should('be.visible');
      // Each number, as it is made up, is in a fold, shut to begin with.
      cy.contains('[data-way]', 'On the ground: 120%.').should(
        'not.be.visible',
      );
      cy.contains('summary', 'How the 980% adds up').click();
      cy.contains('[data-chip=bonus]', '+40% rich reserves').should(
        'be.visible',
      );
      cy.contains('[data-way]', 'On the ground: 120%.')
        .scrollIntoView()
        .should('be.visible');
      cy.contains(
        'On the ground: 120%. That is 80% for the build itself, +40% for major or pristine reserves in the system. Built as: Refinery hub.',
      );
      cy.contains(
        'A port here starts with 140%. That is 100% from the body, +40% for major or pristine reserves in the system.',
      );
      cy.contains("Up to 980%: the port's 140%, plus 7 × 120%");
      cy.contains('summary', 'Room in the whole system').click();
      cy.contains(
        'The whole system has room for 81 or more ground builds in total, across 33 landable bodies (about 2 each): our guess',
      )
        .scrollIntoView()
        .should('be.visible');
      // What the galaxy data cannot tell is said as that, not as a guess.
      cy.contains('either it has none, or nobody has scanned it');
      cy.contains(
        "Your first port goes where the game's flag stands: see the system map. If that is not body 16 i, build this one second.",
      );
      cy.contains('For the whole system, orbital slots probably 58 to 77');
      cy.contains('summary', 'More about this body and port').click();
      cy.contains('Body 16 i: Rocky body · 5,921 ls from the main star')
        .scrollIntoView()
        .should('be.visible');
      cy.contains('Nothing else at that port.').should('be.visible');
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

    cy.contains('h1', 'Refinery near Sol: highest number').should('be.visible');
    cy.contains('Within 250 ly of Sol');
    cy.get('[data-system-result]').should('have.length', 10);
    cy.get('[data-system-result]')
      .eq(0)
      .should('contain.text', 'Col 285 Sector GD-F b26-1')
      .and('contain.text', '222.38 ly');
    cy.get('[data-system-result]')
      .eq(2)
      .should('contain.text', 'Col 285 Sector OC-V d2-86');
    cy.contains('button', 'Highest number').should(
      'have.attr',
      'aria-pressed',
      'true',
    );

    // One click to the other order: the fewest economies below second place.
    cy.contains('button', 'Cleaner markets').click();
    cy.wait('@economy');
    cy.contains('h1', 'Refinery near Sol: cleaner markets first');
    cy.location('search').should('include', 'order=purest');
    cy.contains('button', 'Cleaner markets').should(
      'have.attr',
      'aria-pressed',
      'true',
    );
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
        .find('[data-why-other]')
        .should('have.length', 1)
        .invoke('text')
        .should('match', /It would sit second, which does no harm\.\s*$/u);
    });
  });

  // What a search begins with: clean markets, and what can be claimed today. What
  // they choose themselves comes first the next time, and a link stays as it was sent.
  it('begins with the cleaner markets that can be claimed, and with their own choice after that', () => {
    // Fifty to a page, as Find opens: the recorded ten stand for them.
    cy.intercept('POST', '/api/find/economy', ({ body, reply }) => {
      const where = body.scope === 'near' ? 'near-sol' : 'band';
      reply({
        fixture: `journeys/economy-${body.economies.length ? 'refinery' : 'none'}-${where}.json`,
      });
    }).as('economy');
    suggestionsForSol();
    const asked = (order: string, claimable: boolean) =>
      cy
        .wait('@economy')
        .its('request.body')
        .should((body) => {
          expect([body.order, body.claimable ?? false]).to.deep.equal([
            order,
            claimable,
          ]);
        });
    visit('/find?by=economy');
    cy.get('[data-claimable-switch]').should('be.checked');
    searchNearSol();
    cy.wait('@economy');
    cy.get('select[aria-label="Economy"]').select('Refinery');
    asked('purest', true);
    cy.contains('h1', 'Refinery near Sol: cleaner markets first');

    cy.contains('button', 'Highest number').click();
    asked('strongest', true);
    cy.get('[data-claimable-switch]').uncheck();
    asked('strongest', false);
    visit('/find?by=economy');
    cy.contains('h1', 'Find a system to build in');
    cy.get('[data-claimable-switch]').should('not.be.checked');
    searchNearSol();
    cy.wait('@economy');
    cy.get('select[aria-label="Economy"]').select('Refinery');
    asked('strongest', false);

    visit('/find?by=economy&economy=Refinery&order=purest&claimable=now');
    asked('purest', true);
    cy.get('[data-claimable-switch]').should('be.checked');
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
    // (Its top is shorter there: the place is measured once that has followed.)
    cy.contains('a', /^\s*All on map\s*$/u).should('be.visible');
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

    cy.contains(
      'h1',
      'Industrial + Refinery near Sol: cleaner markets first',
    ).should('be.visible');
    cy.contains('Within 250 ly of Sol · one body for both');
    cy.location('search').should('include', 'economy=Industrial+Refinery');
    // A pair has one order of its own.
    cy.contains('button', 'Cleaner markets').should('not.exist');
    // The guide says what a pair's result names.
    cy.contains('button', 'How to read a result').click();
    cy.contains(
      '.inspect-popout',
      'Each result names one body for both economies.',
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
          'Industrial up to 500% · Refinery up to 620% at Col 285 Sector GD-F b26-1 2',
        );
        cy.get('[data-result-select]').click();
      });
    cy.get('#explore-result').within(() => {
      cy.contains('h3', 'Industrial + Refinery at body 2');
      // The body's seven ground slots are shared out between the two.
      cy.contains('summary', 'How the numbers add up').click();
      const sum = (economy: string) =>
        cy
          .get(`[data-why-sum="${economy}"]`)
          .scrollIntoView()
          .should('be.visible');
      sum('Industrial')
        .should('contain.text', "Port's start: 140%")
        .and('contain.text', '= up to 500%')
        .contains('dt', '3 ground builds on this body')
        .should('contain.text', '120%');
      sum('Refinery')
        .should('contain.text', "Port's start: 140%")
        .and('contain.text', '= up to 620%')
        .contains('dt', '4 ground builds on this body')
        .should('contain.text', '120%');
      cy.contains('No other economy gets into that port.')
        .scrollIntoView()
        .should('be.visible');
    });

    // Side by side they have the numbers and the body of their own results. The
    // site gives Compare the very card of the search (tests/
    // test_find_economy_system.py), so here it is the one in that answer.
    cy.fixture('journeys/economy-industrial-refinery-near-sol.json').then(
      ({ results, facts }) =>
        cy.intercept(
          {
            method: 'GET',
            pathname: '/api/find/economy/system/*',
          },
          (request) => {
            const { pathname, searchParams } = new URL(request.url);
            expect(searchParams.getAll('economies')).to.eql([
              'Industrial',
              'Refinery',
            ]);
            const { id, card } = results.find((one: { id: string }) =>
              pathname.endsWith(`/${one.id}`),
            );
            request.reply({
              id64: id,
              id,
              card: { ...card, picks: [] },
              asked: card,
              facts,
              query_ms: 1,
            });
          },
        ),
    );
    cy.get('[data-system-result] [data-result-compare]').then(($keys) => {
      cy.wrap($keys[0]).click();
      cy.wrap($keys[2]).click();
    });
    cy.contains('button', 'Compare (2)').click();
    cy.get('.compare-panel').within(() => {
      cy.get('select')
        .find(':selected')
        .should('contain.text', 'Industrial + Refinery');
      cy.contains('tbody tr', 'Industrial')
        .should('contain.text', '500% at body 2')
        .and('contain.text', '500% at body 8');
      cy.contains('tbody tr', 'Refinery')
        .should('contain.text', '620% at body 2')
        .and('contain.text', '480% at body 8');
      cy.contains('a', 'Plan here')
        .should('have.attr', 'href')
        .and('match', /&find=\d+\.Industrial\*\w+\*3\.Refinery\*\w+\*4$/u);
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
      cy.contains('button', 'Undo');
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
    // It is seen in the list which one that is.
    cy.get('[data-plan-body] .body-name[aria-pressed=true]')
      .should('have.length', 1)
      .and('have.css', 'text-decoration-line', 'underline');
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
      .should('contain', '2 × Small industrial settlement')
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
      // Its builds count for a fortnight from when they were read.
      cy.clock(AN_HOUR_AFTER, ['Date']);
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

  // The answer is the one the route gave for this plan with that slot marked.
  for (const [width, height, look] of [
    [1568, 1000, 'hud'],
    [390, 844, 'steel'],
  ] as const)
    it(`leaves a slot empty, is offered nothing for it, and finds the mark again, ${width} wide, ${look}`, () => {
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      cy.intercept('GET', '/api/v1/haul/sites', { sites: [] });
      const marked = bodyChoices.answers['11 c, nothing on the ground'];
      cy.intercept('POST', '/api/v1/plan/body', (request) => {
        expect(request.body.keep_free, 'what stays empty').to.deep.equal(
          marked.keep_free,
        );
        request.reply(marked.answer);
      }).as('body');
      openRealPlan(width, height, look);
      const moon = `[data-plan-body="${marked.body_ref}"]`;
      cy.get(`${moon} [data-slot-kind=surface]`).click();
      cy.get('button[aria-label="Leave more surface slots empty"]').click();
      cy.get('[aria-label="Surface slots to leave empty"]').should(
        'have.text',
        'All',
      );
      cy.injectAxe();
      cy.checkA11y('.slot-editor');
      cy.contains('.slot-editor button', 'Done').click();
      cy.get(`${moon} [data-slot-kind=surface]`)
        .should('have.attr', 'aria-label')
        .and('contain', 'all left empty');
      cy.get(`${moon} .body-name`).click();
      cy.contains('button', 'What could this body have?').click();
      cy.wait('@body');
      cy.get('[data-body-choice]').should(
        'have.length',
        marked.answer.choices.length,
      );
      cy.checkA11y('[data-plan-body-card]');
      cy.contains('[data-body-choice]:first button', 'Add to plan').click();
      cy.get('[data-body-could-have]').should('contain.text', 'Undo takes');
      // The mark is the plan's: it is there when the page is opened again.
      cy.reload();
      cy.get(`${moon} [data-slot-kind=surface]`)
        .should('have.attr', 'aria-label')
        .and('contain', '0/1 surface slots used on')
        .and('contain', 'all left empty');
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
      // (Firefox gives the same place with another last decimal.)
      top().should('be.closeTo', before, 0.1);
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
    cy.get('[data-plan-view-key]').click();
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
      cy.contains('button', 'Our guess').click();
      cy.contains('[role=tooltip]', 'by Frontier’s figures').should(
        'be.visible',
      );
    });
    cy.document().then(({ documentElement: page }) =>
      expect(page.scrollWidth, 'page width').to.be.at.most(page.clientWidth),
    );
  });
});
