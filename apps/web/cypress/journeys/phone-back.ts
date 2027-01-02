import {
  aMemberOpensThePlan,
  aSignedOutVisitor,
  findByEconomyAnswers,
  unanswered,
  withoutGraphics,
} from './shared';

// ---------------------------------------------------------------------------
// Back on a phone: a panel there covers the page, and Back shuts it.
// ---------------------------------------------------------------------------
describe('What Back does on a phone', () => {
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

  const why = '[data-testid=explore-result]';
  const saved = '[data-testid=explore-saved-systems]';
  const step = () => cy.window().its('history.state');

  it('shuts the panel over the page, and then leaves the page', () => {
    cy.viewport(390, 844);
    aSignedOutVisitor();
    cy.visit('/system', { onBeforeLoad: withoutGraphics });
    cy.contains('h1', 'Look up a system');
    cy.contains('nav a', 'Find').click();
    cy.contains('h1', 'Find a system to build in');

    cy.contains('button', 'Bookmarks').click();
    cy.get(saved).should('be.visible');
    step().should('have.property', 'ed-finder:over', 1);
    cy.go('back');
    cy.get(saved).should('not.be.visible');
    cy.location('pathname').should('eq', '/find');

    // Shut by its key, it leaves no step behind: Back leaves the page.
    cy.contains('button', 'Bookmarks').click();
    step().should('have.property', 'ed-finder:over', 1);
    cy.get(saved).contains('button', 'Close').click();
    cy.get(saved).should('not.be.visible');
    step().should('not.have.property', 'ed-finder:over');
    cy.go('back');
    cy.location('pathname').should('eq', '/system');
  });

  it('shuts what Find says about a result, and comes back to the list from the map', () => {
    cy.viewport(390, 844);
    aSignedOutVisitor();
    findByEconomyAnswers();
    // Until the page finds that the map cannot start here, it may ask for the
    // stars. The API's own answer when it is too busy.
    cy.intercept('GET', '/api/map/systems?*', {
      statusCode: 503,
      headers: { 'retry-after': '2' },
      body: { detail: 'Server busy, try again shortly' },
    });
    cy.visit('/find?page_size=10&by=economy&economy=Refinery', {
      onBeforeLoad: withoutGraphics,
    });
    cy.wait('@economy');
    cy.contains('button', 'Why here?').first().click();
    cy.get(why).should('be.visible');
    cy.go('back');
    cy.get(why).should('not.exist');
    cy.contains('h1', 'Refinery: highest number').should('be.visible');

    // Shut by its key, it leaves no step behind.
    cy.contains('button', 'Why here?').first().click();
    step().should('have.property', 'ed-finder:over', 1);
    cy.get('[data-testid=explore-result-close]').click();
    cy.get(why).should('not.exist');
    step().should('not.have.property', 'ed-finder:over');

    cy.contains('button', 'Why here?').first().click();
    cy.get(why).contains('Show on map').click();
    cy.location('pathname').should('eq', '/map');
    cy.go('back');
    cy.location('pathname').should('eq', '/find');
    cy.contains('h1', 'Refinery: highest number').should('be.visible');
    cy.get(why).should('not.exist');
  });

  it('shuts Build order in Plan, which changes the page’s address as it opens', () => {
    const order = '[data-testid=plan-panel-order]';
    const shut = () => {
      cy.get(order).should('not.be.visible');
      cy.location('pathname').should('eq', '/build/plan');
      cy.location('search').should('not.contain', 'tab=');
      step().should('not.have.property', 'ed-finder:over');
    };
    aMemberOpensThePlan(() => []);
    cy.viewport(390, 844);
    cy.get('#plan-tool-order').click();
    cy.get(order).should('be.visible');
    cy.location('search').should('contain', 'tab=');
    step().should('have.property', 'ed-finder:over', 1);
    cy.go('back');
    shut();

    cy.get('#plan-tool-order').click();
    cy.get(order).should('be.visible');
    step().should('have.property', 'ed-finder:over', 1);
    cy.get('[data-testid=plan-panel-order-close]').click();
    shut();
  });

  it('leaves Back to the page at a desk, where a panel stands beside it', () => {
    cy.viewport(1568, 1000);
    aSignedOutVisitor();
    cy.visit('/find', { onBeforeLoad: withoutGraphics });
    cy.contains('button', 'Bookmarks').click();
    cy.get(saved).should('be.visible');
    cy.contains('h1', 'Find a system to build in').should('be.visible');
    step().should('not.have.property', 'ed-finder:over');
  });
});
