import {
  aMembersNotes,
  aMembersTrips,
  aSignedOutVisitor,
  findByEconomyAnswers,
  LP_634_1,
  nobodySeenYet,
  nothingScrollsSideways,
  plansStayInTheBrowser,
  searchNearSol,
  suggestionsForSol,
  theSystemsPageAnswers,
  unanswered,
  visit,
  noStopsSent,
} from './shared';

// ---------------------------------------------------------------------------
// What a member writes about a system, on its page, and where it shows then.
// The system is the visitor's, LP 634-1; the member and the words are made up.
// ---------------------------------------------------------------------------
describe('What a member notes about systems', () => {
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
    it(`writes a note, is told when it changed elsewhere, and finds it again in Find, ${width} wide`, () => {
      cy.viewport(width, height);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      nobodySeenYet();
      noStopsSent();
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

      // Into a planned trip as well, with a way back out of it.
      const trips = aMembersTrips();
      const topOf = ($notes: JQuery<HTMLElement>): number =>
        $notes[0].getBoundingClientRect().top +
        $notes[0].ownerDocument.defaultView!.scrollY;
      let top = 0;
      cy.get('[data-your-notes]').then(($notes) => {
        top = topOf($notes);
      });
      cy.get('[data-add-to-trip]').click();
      // A press on what it says leaves it open.
      cy.contains('[data-added-to-trip]', /Added to Trip of \d+ \p{L}+\./u)
        .click('topLeft')
        .should('be.visible');
      // It is said over the page, which stays where it is.
      cy.get('[data-your-notes]').should(($notes) =>
        expect(topOf($notes), 'the notes').to.equal(top),
      );
      cy.injectAxe();
      cy.checkA11y('[aria-label="System actions"]');
      nothingScrollsSideways();
      cy.contains('[data-added-to-trip] button', 'Undo').click();
      cy.get('[data-added-to-trip]').should('contain.text', 'Taken off again.');
      cy.then(() => expect(trips).to.deep.equal([]));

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
      // The box is as tall as the note: nothing in it is scrolled away.
      cy.get('[data-your-notes] textarea').should(([box]) =>
        expect(box.scrollHeight, 'the note').to.be.at.most(
          box.clientHeight + 1,
        ),
      );
      cy.get('[data-note-status]').should('contain.text', 'Saved');

      // Find marks it on its results and has it in Bookmarks.
      suggestionsForSol();
      // What the name box asks when it is pressed empty, beside the notes.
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
      cy.contains('button', 'Bookmarks (1)').click();
      cy.get('[data-my-saved] input[type=search]').type('RINGS phone');
      cy.get('[data-saved-system]').should('have.length', 1);
      cy.contains('[data-saved-system] button', 'Add to trip').click();
      cy.contains('[data-saved-system] a', 'Open the trip').should(
        'have.attr',
        'href',
        '/map?log=planned-00000000-0000-4000-8000-000000000010',
      );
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
