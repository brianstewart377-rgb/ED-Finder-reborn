import {
  A_SMALL_PLAN,
  aMemberOpensThePlan,
  nothingScrollsSideways,
  unanswered,
  withoutGraphics,
} from './shared';

// ---------------------------------------------------------------------------
// A question in the site's own box, where the page behind it goes on living.
// (Account's own is in signing-out.ts.)
// ---------------------------------------------------------------------------

describe('A question in Plan', () => {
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
    [1280, 800, 'hud'],
    [390, 844, 'steel'],
  ] as const)
    it(`is asked before a build is removed, ${width} wide, ${look}`, () => {
      cy.on('window:before:load', (page) => {
        withoutGraphics(page);
        page.localStorage.setItem('ed-finder:look:v1', look);
        page.localStorage.setItem(
          'ed_colony_projects_v1',
          JSON.stringify(A_SMALL_PLAN),
        );
      });
      aMemberOpensThePlan(() => []);
      cy.viewport(width, height);
      cy.get('#plan-tool-order').click();
      cy.get('[data-step-open]').should('have.length', 2);
      for (const answer of ['Keep it', 'Remove it']) {
        // At a desk its card stays open beside the order.
        if (width === 390 || answer === 'Keep it')
          cy.get('[data-step-open]').eq(1).click();
        cy.contains('button', 'Remove build').click();
        cy.get('[data-testid=ask]')
          .should('be.visible')
          .and('contain.text', 'Remove step 2, Mining installation');
        nothingScrollsSideways();
        cy.injectAxe();
        cy.checkA11y('[data-testid=ask]');
        cy.focused().should('have.text', 'Keep it');
        cy.get('[data-testid=ask]').contains('button', answer).click();
        cy.get('[data-testid=ask]').should('not.exist');
        // On a phone the card is over the order, until it is shut.
        if (width === 390 && answer === 'Keep it')
          cy.get('[data-testid=plan-panel-site-close]').click();
        cy.get('[data-step-open]').should(
          'have.length',
          answer === 'Keep it' ? 2 : 1,
        );
      }
      // And one press brings it back.
      cy.focused().type('{ctrl}z');
      cy.get('[data-step-open]').should('have.length', 2);
    });
});
