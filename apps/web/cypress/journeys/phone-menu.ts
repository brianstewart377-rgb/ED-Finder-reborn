import {
  AN_HOUR_AFTER,
  aMembersNotes,
  aSignedOutVisitor,
  LP_634_1,
  nobodySeenYet,
  noPaceYet,
  noStopsSent,
  nothingScrollsSideways,
  plansStayInTheBrowser,
  placesToSell,
  theSystemsPageAnswers,
  unanswered,
  visit,
} from './shared';

// ---------------------------------------------------------------------------
// The menu at the foot of a phone's screen, on a long page and on the two that
// have bars or a map of their own.
// ---------------------------------------------------------------------------

describe('The menu on a phone', () => {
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

  const menu = '.workspace-header nav';
  /** All of the menu is on the screen, and is what a finger there touches. */
  function theMenuIsAtHand(where: string): void {
    cy.get(`${menu} a`).should(($links) => {
      const page = $links[0].ownerDocument;
      const foot = page.documentElement.clientHeight;
      for (const link of $links) {
        const { left, top, width, height, bottom } =
          link.getBoundingClientRect();
        expect(bottom, `${where}: foot of ${link.textContent}`).to.be.within(
          foot - 60,
          foot,
        );
        expect(height, 'room for a finger').to.be.at.least(40);
        expect(
          link.contains(
            page.elementFromPoint(left + width / 2, top + height / 2),
          ),
          `${where}: nothing over ${link.textContent}`,
        ).to.equal(true);
      }
    });
  }

  for (const look of ['steel', 'hud'])
    it(`is at hand wherever a page is scrolled to, ${look}`, () => {
      cy.viewport(390, 844);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      nobodySeenYet();
      noPaceYet();
      noStopsSent();
      placesToSell();
      aMembersNotes();
      theSystemsPageAnswers();
      cy.intercept('GET', `/api/v1/journal/systems/${LP_634_1}/firsts`, {
        system_id64: LP_634_1,
        bodies_known: 0,
        bodies: [],
      });
      cy.clock(AN_HOUR_AFTER, ['Date']);
      visit(`/system?system=${LP_634_1}`);
      cy.contains('h1', 'LP 634-1');
      cy.document().then((page) => {
        page.documentElement.dataset.look = look;
      });
      theMenuIsAtHand('at the top');
      cy.scrollTo(0, 700);
      theMenuIsAtHand('further down');
      // At its end, which moves down while the page fills, its last words are
      // above the menu.
      cy.document().should((page) => {
        page.documentElement.scrollTop = page.documentElement.scrollHeight;
        expect(
          page.querySelector('.words-foot')!.getBoundingClientRect().bottom,
        ).to.be.at.most(
          page.querySelector(menu)!.getBoundingClientRect().top + 1,
        );
      });
      theMenuIsAtHand('at the end');
      nothingScrollsSideways();

      // The Map has the room above it, and no page to scroll.
      cy.contains(`${menu} a`, 'Map').click();
      cy.location('pathname').should('eq', '/map');
      cy.get('.map-page').should('be.visible');
      theMenuIsAtHand('on the Map');
      cy.document().should(({ documentElement: page }) =>
        expect(page.scrollHeight - page.clientHeight).to.be.at.most(1),
      );

      cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
      cy.intercept('GET', '/api/v1/auth/identities', { body: [] });
      cy.intercept('GET', '/api/v1/auth/commanders', { body: [] });
      cy.intercept('GET', '/api/v1/journal/send-again', { files: 0 });
      cy.get('.commander-link').click();
      cy.location('pathname').should('eq', '/account');
      theMenuIsAtHand('on Account');
    });

  it('leaves the page where it is once it is known who is here', () => {
    cy.viewport(390, 844);
    aSignedOutVisitor();
    cy.intercept('GET', '/api/v1/auth/session', {
      fixture: 'journeys/haul/session-member.json',
      delay: 1500,
    });
    plansStayInTheBrowser();
    cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
    cy.intercept('GET', '/api/v1/auth/identities', { body: [] });
    cy.intercept('GET', '/api/v1/auth/commanders', { body: [] });
    cy.intercept('GET', '/api/v1/journal/send-again', { files: 0 });
    visit('/account');
    const place = () =>
      cy.get('main').then(([page]) => page.getBoundingClientRect().top);
    cy.get('.account-checking').should('exist');
    place().then((before) => {
      cy.get('.commander-link').should('be.visible');
      place().should('equal', before);
    });
  });
});
