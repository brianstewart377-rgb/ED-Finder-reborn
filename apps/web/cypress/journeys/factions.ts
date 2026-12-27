import {
  aMembersMarks,
  aMembersNotes,
  aSignedOutVisitor,
  nobodySeenYet,
  nothingLivesIn,
  plansStayInTheBrowser,
  unanswered,
  withoutGraphics,
  noStopsSent,
} from './shared';

// ---------------------------------------------------------------------------
// The factions of a member's own systems. The systems, their factions and the
// readings are real, from December 2026; whose they are is made up. Python's
// tests hold the site's answers to these files (tests/test_factions.py).
// ---------------------------------------------------------------------------
describe('What a member sees of the factions of their systems', () => {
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
      nobodySeenYet();
      nothingLivesIn(LYNCIS, '32 Lyncis');
      noStopsSent();
      aMembersNotes();
      cy.intercept('GET', '/api/v1/my-factions', {
        fixture: 'journeys/factions/my-factions.json',
      });
      cy.intercept('GET', `/api/v1/my-factions/${LYNCIS}/history`, {
        fixture: 'journeys/factions/32-lyncis-history.json',
      }).as('history');
      cy.intercept('GET', `/api/v1/my-factions/${LYNCIS}/population`, {
        fixture: 'journeys/factions/32-lyncis-population.json',
      });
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
      cy.get('[data-population-since]').should(
        'contain.text',
        '65,975,162 people, counted since 21 December',
      );
      cy.checkA11y();
      nothingScrollsSideways();
      cy.contains('button', 'The Armory Coalition, 48.2%').click();
      cy.contains('a', 'All your systems').click();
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

  for (const [width, height, look] of [
    [929, 900, 'hud'],
    [390, 844, 'steel'],
  ] as const) {
    it(`follows a faction, and sees its systems from its side, ${width} wide, ${look}`, () => {
      const FACTION = 'Partnership of HIP 67086';
      cy.viewport(width, height);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      nobodySeenYet();
      noStopsSent();
      aMembersNotes();
      const marks = aMembersMarks();
      cy.fixture('journeys/factions/my-factions-followed.json').then(
        (answer: {
          followed: unknown[];
          systems: { claimed: boolean; planned: boolean }[];
        }) =>
          cy.intercept('GET', '/api/v1/my-factions', (request) =>
            request.reply(
              marks.faction?.[FACTION]
                ? answer
                : {
                    ...answer,
                    followed: [],
                    systems: answer.systems.filter(
                      (one) => one.claimed || one.planned,
                    ),
                  },
            ),
          ),
      );
      cy.clock(Date.parse('2026-12-23T19:00:00Z'), ['Date']);
      cy.visit('/system/factions', {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
        },
      });
      cy.get('[data-needs-look], [data-faction-row]').should('have.length', 3);
      cy.contains('button', 'Follow a faction').click();
      cy.injectAxe();
      cy.checkA11y();
      cy.get(`[data-follow="${FACTION}"]`).contains('button', 'Follow').click();
      cy.contains('button', FACTION).should(
        'have.attr',
        'aria-pressed',
        'true',
      );
      cy.get('[data-testid=my-factions-facts]')
        .should('contain.text', 'In 9')
        .and('contain.text', 'Runs 5');
      cy.get('[data-needs-look], [data-faction-row]').should('have.length', 9);
      cy.contains('[data-needs-look]', '78 o Virginis').should(
        'contain.text',
        'For control, against Union of Igbonii Values Party',
      );
      cy.checkA11y();
      cy.document().should((page) =>
        expect(
          page.documentElement.scrollWidth,
          'width of the page',
        ).to.be.at.most(width),
      );
      cy.contains('button', 'All your systems').click();
      cy.get('[data-needs-look], [data-faction-row]').should('have.length', 3);
    });
  }
});
