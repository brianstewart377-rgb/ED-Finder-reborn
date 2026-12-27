import {
  A_SMALL_PLAN,
  aMemberOpensThePlan,
  unanswered,
  withoutGraphics,
} from './shared';

// ---------------------------------------------------------------------------
// The small hints on keys, and what lies under them.
// ---------------------------------------------------------------------------

describe('The hint on a key', () => {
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

  it('lets a press through to the row that it lies over', () => {
    cy.on('window:before:load', (page) => {
      withoutGraphics(page);
      page.localStorage.setItem(
        'ed_colony_projects_v1',
        JSON.stringify(A_SMALL_PLAN),
      );
    });
    aMemberOpensThePlan(() => []);
    cy.get('#plan-tool-order').click();
    const step = (row: number) => cy.get('[data-step-open]').eq(row);
    // The mouse rests on the first row's name, and goes on to the next one's.
    step(0).trigger('pointerover', {
      eventConstructor: 'PointerEvent',
      pointerType: 'mouse',
    });
    // (A hint takes no press, so Cypress does not call it visible.)
    cy.get('.kit-hint').should('have.text', 'Coriolis: open its card');
    step(1).then(($next) => {
      const next = $next[0].getBoundingClientRect();
      const hint = $next[0].ownerDocument
        .querySelector('.kit-hint')!
        .getBoundingClientRect();
      expect(hint.top, 'the hint begins above it').to.be.below(next.top);
      expect(hint.bottom, 'and lies over it').to.be.above(
        next.top + next.height / 2,
      );
    });
    step(1).click();
    step(1).should('have.attr', 'aria-pressed', 'true');
  });
});
