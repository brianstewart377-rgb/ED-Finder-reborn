import {
  AN_HOUR_AFTER,
  aSignedOutVisitor,
  nothingScrollsSideways,
  theSystemsPageAnswers,
  LP_634_1,
  unanswered,
  withoutGraphics,
} from './shared';

// ---------------------------------------------------------------------------
// "What the words mean", at the foot of a page: a member reads this page's own
// words, and then the others.
// ---------------------------------------------------------------------------
describe('What a member asks about the words', () => {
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
    [1568, 1000, 'hud'],
    [390, 844, 'steel'],
  ] as const) {
    it(`reads what the words of a page mean, then those of another, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aSignedOutVisitor();
      theSystemsPageAnswers();
      cy.clock(AN_HOUR_AFTER, ['Date']);
      cy.visit(`/system?system=${LP_634_1}`, {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
        },
      });
      cy.contains('h1', 'LP 634-1');
      cy.contains('button', 'What the words mean').click();
      cy.get('#words-panel').within(() => {
        cy.contains('summary', 'On this page').should('be.visible');
        cy.contains('dt', 'Ground slots').should('be.visible');
        // Another page's words are one line until they are asked for.
        cy.get('[data-words=haul]').should('not.have.attr', 'open');
        cy.contains('summary', 'Build: Haul').click();
        cy.get('[data-words=haul]').should('have.attr', 'open');
        cy.contains('dt', 'Still to buy').scrollIntoView();
        cy.contains('dt', 'Still to buy').should('be.visible');
      });
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y('#words-panel');
      cy.get('[data-testid=words-panel-close]').focus();
      cy.focused().type('{esc}');
      cy.get('#words-panel').should('not.be.visible');
      cy.focused().should('have.text', 'What the words mean');

      // On another page its own come first, and the panel is shut.
      cy.contains('nav a', 'Find').click();
      cy.location('pathname').should('eq', '/find');
      cy.get('#words-panel').should('not.be.visible');
    });
  }
});
