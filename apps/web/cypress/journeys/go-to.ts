import {
  AN_HOUR_AFTER,
  aMembersNotes,
  aMembersTrips,
  aSignedOutVisitor,
  codexPictures,
  LP_634_1,
  noPaceYet,
  noStopsSent,
  nothingScrollsSideways,
  placesToSell,
  plansStayInTheBrowser,
  suggestionsForSol,
  theSystemsPageAnswers,
  unanswered,
  visit,
} from './shared';

// ---------------------------------------------------------------------------
// "Go to": from any page to a system or another page, by a key or a press.
// ---------------------------------------------------------------------------

describe('Going to a system or a page from anywhere', () => {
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

  function aMember(): void {
    aSignedOutVisitor();
    cy.intercept('GET', '/api/v1/auth/session', {
      fixture: 'journeys/haul/session-member.json',
    });
    plansStayInTheBrowser();
    noPaceYet();
    noStopsSent();
    placesToSell();
    aMembersTrips();
    codexPictures();
    aMembersNotes([
      {
        system_id64: LP_634_1,
        system_name: 'LP 634-1',
        place: null,
        bookmarked: true,
        note: '',
        changed_at: new Date(AN_HOUR_AFTER).toISOString(),
      },
    ]);
    cy.intercept('GET', '/api/v1/exobiology/last-seen', {
      body: {
        system: { id64: '11304103', name: 'Eta Carinae' },
        seen_at: new Date(AN_HOUR_AFTER - 600_000).toISOString(),
        source: 'plugin',
      },
    });
    cy.intercept('GET', '/api/v1/exobiology/my-samples', {
      fixture: 'journeys/exobiology-my-samples.json',
    });
    cy.intercept('GET', '/api/v1/exobiology/codex', {
      fixture: 'journeys/exobiology-codex.json',
    });
    cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
    cy.intercept('GET', `/api/v1/journal/systems/${LP_634_1}/firsts`, {
      system_id64: LP_634_1,
      bodies_known: 0,
      bodies: [],
    });
    theSystemsPageAnswers();
    // Each letter asks; only "Sol" has an answer here.
    cy.intercept('GET', '/api/local/autocomplete?*', { results: [] });
    suggestionsForSol();
    cy.clock(AN_HOUR_AFTER, ['Date']);
  }

  for (const [width, look] of [
    [1568, 'steel'],
    [930, 'hud'],
  ] as const)
    it(`opens a system and its plan, and shuts again, ${width} wide, ${look}`, () => {
      cy.viewport(width, 900);
      aMember();
      visit('/exobiology');
      cy.contains('h1', 'Exobiology');
      cy.document().then((page) => {
        page.documentElement.dataset.look = look;
      });

      // The key in the header, and what is offered before a letter is typed.
      cy.get('[data-testid=go-to]').click();
      cy.get('[data-testid=go-to-box]').within(() => {
        cy.get('input').should('be.focused');
        cy.get('[role=rowgroup]').should(($groups) =>
          expect([
            ...$groups.map((_, group) => group.getAttribute('aria-label')),
          ]).to.deep.equal(['Where you are', 'Your bookmarks', 'Pages']),
        );
        cy.contains('.line', 'LP 634-1').contains('a', 'Plan').should('exist');
      });
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y('[data-testid=go-to-box]');
      // Escape shuts it, and the key has the focus again.
      cy.get('[data-testid=go-to-box] input').type('{esc}');
      cy.get('[data-testid=go-to-box]').should('not.exist');
      cy.get('[data-testid=go-to]').should('be.focused');

      // A few letters of a system of theirs, and Enter.
      cy.get('body').type('/');
      cy.get('[data-testid=go-to-box] input').type('634{enter}');
      cy.location('pathname').should('eq', '/system');
      cy.contains('h1', 'LP 634-1');
      cy.get('[data-testid=go-to-box]').should('not.exist');

      // Any other system: its place on the map, with one press.
      cy.get('body').type('{ctrl}k');
      cy.get('[data-testid=go-to-box] input').type('Sol');
      cy.wait('@suggestions');
      cy.contains('[data-testid=go-to-box] .line', /^Sol/u)
        .contains('a', 'Plan')
        .should('be.visible')
        .and('have.attr', 'href', '/build/plan?system=10477373803');
      // A press beside the box shuts it.
      cy.get('body').click(5, 5);
      cy.get('[data-testid=go-to-box]').should('not.exist');
      cy.location('pathname').should('eq', '/system');
    });

  it('opens a view of Exobiology from Exobiology itself, each time it is asked for', () => {
    cy.viewport(1280, 900);
    aMember();
    visit('/exobiology');
    cy.get('#exo-tab-targets').should('have.attr', 'aria-selected', 'true');
    for (let time = 0; time < 2; time += 1) {
      cy.get('body').type('/');
      cy.get('[data-testid=go-to-box] input').type('codex{enter}');
      cy.get('#exo-tab-codex').should('have.attr', 'aria-selected', 'true');
      cy.location('search').should('eq', '?view=codex');
      cy.get('#exo-tab-targets').click();
      cy.get('#exo-tab-targets').should('have.attr', 'aria-selected', 'true');
    }
  });

  it('covers a phone, where Back shuts it', () => {
    cy.viewport(390, 844);
    aMember();
    visit('/exobiology');
    cy.contains('h1', 'Exobiology');
    cy.get('[data-testid=go-to]').click();
    cy.get('[data-testid=go-to-box]').should('be.visible');
    nothingScrollsSideways();
    cy.window()
      .its('history.state')
      .should('have.property', 'ed-finder:over', 1);
    cy.go('back');
    cy.get('[data-testid=go-to-box]').should('not.exist');
    cy.location('pathname').should('eq', '/exobiology');

    // To another view of the page that is open, and to its first one again.
    for (const [name, view] of [
      ['My codex', 'codex'],
      ['Exobiology', 'targets'],
    ] as const) {
      cy.get('[data-testid=go-to]').click();
      cy.get('[data-testid=go-to-box] input').type(name);
      cy.get('[data-testid=go-to-box]').contains('.line a', name).click();
      cy.location('search').should('eq', `?view=${view}`);
      cy.get('[data-testid=go-to-box]').should('not.exist');
    }
    cy.get('#exo-range').should('be.visible');
  });
});
