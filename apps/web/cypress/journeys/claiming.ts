import {
  aMembersMarks,
  aMembersNotes,
  aMembersStops,
  aSignedOutVisitor,
  findByEconomyAnswers,
  HD_52057,
  LP_634_1,
  nothingScrollsSideways,
  plansStayInTheBrowser,
  searchNearSol,
  suggestionsForSol,
  theSystemsPageAnswers,
  unanswered,
  visit,
  withoutGraphics,
} from './shared';

/** Near Sol too, in the same answer. */
const LHS_1047 = '13865093965225';
/** Two more of the ten near Sol, where the game itself put something. */
const DG_CVN = '9467047585193';
const CHARICK_DRIFT = '2999774611819';

describe('What a member is told about claiming a system', () => {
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
      aMembersStops();
      aMembersMarks({ faction: { 'Chukchu Future': 'follow' } });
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
        .should('have.text', 'The game may not let you claim it');
      // DG Canum Venaticorum has an old INRA base and Charick Drift a
      // generation ship: nobody has a colony in such a system. A card further
      // down has room for the short line; why is one press away.
      for (const placed of [DG_CVN, CHARICK_DRIFT])
        cy.get(
          `li[data-system-result="${placed}"] [data-can-claim=not-yet]`,
        ).should('have.text', 'The game will most likely not let you claim it');
      cy.get(`li[data-system-result="${LP_634_1}"]`)
        .contains('button', 'You can claim it now')
        .click();
      cy.get('[data-can-claim-more]')
        .should('contain.text', 'Cook Terminal')
        .and('contain.text', 'Furbaide')
        .and('contain.text', '5.3 ly away')
        .and('contain.text', 'Run by Gold Legal Solutions')
        .and('contain.text', 'The colony will be theirs')
        .and('contain.text', 'Check it in the game');
      // The other factions in reach are there to choose from, and the box with
      // all of them stays inside the window.
      cy.get('[data-claim-others] [role=listitem]').should('have.length', 3);
      cy.contains('[data-can-claim-more] button', 'Show all 20').click();
      cy.get('[data-claim-others] [role=listitem]').should('have.length', 20);
      // The one of the faction they follow is named first.
      cy.get('[data-claim-others] [role=listitem]')
        .first()
        .should('contain.text', 'Roberts Platform, 9.1 ly, is run by yours')
        .and('contain.text', 'Run by Chukchu Future');
      cy.contains('[data-claim-others] strong', 'Run by Sirius Special Forces')
        .scrollIntoView()
        .should('be.visible');
      cy.get('[data-can-claim-more]').should(($box) => {
        const { top, bottom, left, right } = $box[0].getBoundingClientRect();
        expect(Math.min(top, left)).to.be.at.least(0);
        expect(bottom).to.be.at.most(height);
        expect(right).to.be.at.most(width);
      });
      cy.injectAxe();
      cy.checkA11y();
      nothingScrollsSideways();
      // A press on what it says leaves it open.
      cy.contains('[data-can-claim-more] strong', 'Cook Terminal').click();
      // The station and then the system, next in EDMC.
      cy.contains('[data-can-claim-more] button', 'Go and claim it').click();
      cy.wait('@send')
        .its('request.body.stops')
        .should((stops) => {
          expect(stops.map((one: { system: string }) => one.system)).to.eql([
            'Furbaide',
            'LP 634-1',
          ]);
          expect(stops[0].words).to.contain('Buy the claim at Cook Terminal');
          expect(stops[1].words).to.contain('within 24 hours');
        });
      cy.get('[data-can-claim-more]').should('contain.text', 'Next in EDMC');
      cy.checkA11y();
      nothingScrollsSideways();
      cy.get('body').type('{esc}');
      cy.get('[data-can-claim-more]').should('not.exist');
      cy.get('[role=dialog]:visible').should('not.exist');

      // Only what can be claimed now: one press, and the search says so.
      if (width < 900)
        cy.contains('[data-testid=searched-for] button', 'Change').click();
      cy.contains('label', 'Only what I can claim now').click();
      cy.location('search').should('contain', 'claimable=now');
      cy.get('@economy')
        .its('request.body')
        .should('include', { claimable: true, scope: 'near' });
      cy.get('#results-scope').should(
        'contain.text',
        'only what can be claimed now',
      );
      cy.get('[data-system-result]').should('have.length', 10);
      cy.checkA11y();
      nothingScrollsSideways();

      // The panel says it with the place, and Compare has it first.
      cy.get(
        `li[data-system-result="${LP_634_1}"] [data-result-select]`,
      ).click();
      cy.get('#explore-result [data-can-claim]').should(
        'have.text',
        'You can claim it now: 5.3 ly from Furbaide',
      );
      cy.get('#explore-result [data-opens] button').should(
        'have.text',
        'Opens nothing new that is known',
      );
      cy.contains('#explore-result button', 'Opens nothing new').click();
      cy.get('[data-opens-more]').should(
        'contain.text',
        'There may be others that nobody has reported yet.',
      );
      cy.checkA11y('#explore-result');
      cy.get('body').type('{esc}');
      cy.get('[data-opens-more]').should('not.exist');
      cy.get('#explore-result')
        .contains('button', /^Compare$/u)
        .click();
      cy.get('[data-testid=explore-result-close]').click();
      cy.contains('button', 'Compare (1)').click();
      cy.get('.compare-panel tbody tr')
        .first()
        .should('contain.text', 'Can I claim it?')
        .and('contain.text', 'You can claim it now');
      cy.contains('.compare-panel tbody tr', 'A claim opens').should(
        'contain.text',
        'Nothing new known',
      );
      cy.get('.compare-panel').within(() => {
        // With what Find advises there.
        cy.contains('a', 'Plan here')
          .should('have.attr', 'href')
          .and('match', /^\/build\/plan\?system=6131166483162&find=\d+\./u);
        cy.get('[aria-label="Show on map: LP 634-1"]');
        cy.get('[aria-label="Bookmark LP 634-1"]').click();
        cy.get('[aria-label="Bookmarked LP 634-1"]');
      });
      cy.get('#explore-compare-systems').contains('button', 'Close').click();

      // Another one goes in by the key on its card, and what differs stands
      // side by side, on a phone too.
      cy.fixture('journeys/lhs-1047-economies.json').then((answer) =>
        cy.intercept('GET', `/api/find/economy/system/${LHS_1047}`, answer),
      );
      cy.get(
        `li[data-system-result="${LHS_1047}"] [data-result-compare]`,
      ).click();
      cy.contains('button', 'Compare (2)').click();
      cy.contains('.compare-panel tbody tr', 'Strongest economy')
        .should('contain.text', 'Industrial 260% at body 1 a')
        .and('contain.text', 'Military 100% at the star');
      cy.contains('.compare-panel tbody tr', 'From the main star')
        .should('contain.text', '907 ls')
        .find('.best')
        .should('have.length', 1);
      cy.get('[data-compare-alike]').should('contain.text', 'Ammonia worlds 0');
      cy.get('.compare-panel thead th')
        .should('have.length', 2)
        .each(($system) => {
          const { left, right } = $system[0].getBoundingClientRect();
          expect(left).to.be.at.least(0);
          expect(right).to.be.at.most(width);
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
      const inDays = (days: number) =>
        new Date(Date.now() + days * 86_400_000).toISOString();
      cy.intercept('GET', '/api/v1/haul/sites', {
        sites: [
          ['Judson Depot', 0.62],
          ['Womack Landing', 0.24],
        ].map(([site_name, progress], at) => ({
          market_id: at + 1,
          read_at: inDays(-1),
          system_id64: LP_634_1,
          system_name: 'LP 634-1',
          site_name,
          site_type: 'SpaceConstructionDepot',
          progress,
          state: 'building',
          left_t: 600,
        })),
        claims: [
          {
            system_id64: LP_634_1,
            system_name: 'LP 634-1',
            claimed_at: inDays(-20),
            due_at: inDays(8),
            first_port: 'building',
          },
        ],
        my_commanders: [],
      });
      visit(`/system?system=${LP_634_1}`);
      cy.get('[data-my-place]')
        .should('contain.text', '8 days left')
        .contains('a', 'Judson Depot 62% and 1 more. 1,200 t still to deliver.')
        .should('have.attr', 'href', `/build/haul?system=${LP_634_1}`);
      cy.get('[data-system-stands]')
        .should('contain.text', 'Your colony')
        .and('contain.text', '4 finished. Your carrier is here.');
      cy.get('nav[aria-label="System actions"]').within(() => {
        cy.contains('a', 'Plan here');
      });
      cy.injectAxe();
      cy.checkA11y('.system-top');
      nothingScrollsSideways();
    });
  }

  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [390, 844, 'hud'],
  ] as const) {
    it(`sees which systems a claim opens, and the best of them, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aSignedOutVisitor();
      plansStayInTheBrowser();
      findByEconomyAnswers();
      // Compare asks for its economies too, and none of them is kept here.
      cy.intercept('GET', `/api/find/economy/system/${HD_52057}`, {
        statusCode: 503,
        body: { detail: 'Not now.' },
      });
      cy.visit('/find?page_size=10&by=economy&economy=Refinery', {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
        },
      });
      // Of the list nothing is asked, once it says of each whether it is free.
      cy.get('[data-system-result] [data-can-claim=not-yet]').should(
        'have.length',
        10,
      );
      cy.get('@opens.all').should('have.length', 0);
      cy.get('@opensElsewhere.all').should('have.length', 0);
      cy.get(
        `li[data-system-result="${HD_52057}"] [data-result-select]`,
      ).click();
      // Beside the claim's own line, and said once.
      cy.get('#explore-result [data-opens]').should('have.length', 1);
      cy.contains(
        '#explore-result button',
        'Opens 8 systems nobody can claim today',
      ).click();
      cy.get('[data-opens-more]')
        .should('contain.text', 'The best for each economy')
        .and('contain.text', 'Extraction 860%')
        .and('contain.text', 'others may build near here first')
        .and(($box) => {
          const { top, bottom, left, right } = $box[0].getBoundingClientRect();
          expect(Math.min(top, left)).to.be.at.least(0);
          expect(bottom).to.be.at.most(height);
          expect(right).to.be.at.most(width);
        });
      cy.get('[data-opens-more] [role=listitem]')
        .should('have.length', 2)
        .first()
        .find('a')
        .should('have.attr', 'href')
        .and('match', /^\/system\?system=\d+$/u);
      cy.injectAxe();
      cy.checkA11y();
      nothingScrollsSideways();
      // Only the box is shut: the panel stays.
      cy.get('body').type('{esc}');
      cy.get('[data-opens-more]').should('not.exist');
      cy.get('#explore-result')
        .contains('button', /^Compare$/u)
        .click();
      cy.get('[data-testid=explore-result-close]').click();
      cy.contains('button', 'Compare (1)').click();
      cy.contains('.compare-panel tbody tr', 'A claim opens')
        .contains('button', '8 systems')
        .click();
      cy.get('[data-opens-more]').should(
        'contain.text',
        'The best for each economy',
      );
      cy.checkA11y('.compare-panel');
      nothingScrollsSideways();
      // One question for all of it, and none of any other.
      cy.get('@opens.all').should('have.length', 1);
      cy.get('@opensElsewhere.all').should('have.length', 0);
    });
  }
});
