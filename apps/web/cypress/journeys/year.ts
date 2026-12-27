import {
  AN_HOUR_AFTER,
  aSignedOutVisitor,
  byKeyboard,
  nothingScrollsSideways,
  plansStayInTheBrowser,
  unanswered,
  withoutGraphics,
} from './shared';

// ---------------------------------------------------------------------------
// "Your 2026". The answers are what the site's own code gives for a made-up
// member's flights between real systems (tests/test_journal_year.py holds the
// file to the code).
// ---------------------------------------------------------------------------

const heading = () => cy.get('main h1');

function aMemberOpensTheirYear(path: string): void {
  aSignedOutVisitor();
  cy.intercept('GET', '/api/v1/auth/session', {
    fixture: 'journeys/haul/session-member.json',
  });
  plansStayInTheBrowser();
  cy.fixture('journeys/year.json').then((year) => {
    cy.intercept('GET', '/api/v1/journal/year/*', (request) => {
      const asked = new URL(request.url);
      const whose = asked.searchParams.get('commander_id');
      if (asked.pathname.endsWith('/2026-11'))
        return request.reply(year.november);
      request.reply(whose ? year.first : year.everybody);
    }).as('year');
  });
  // In January the year that is looked back on is still the one before.
  cy.clock(AN_HOUR_AFTER + 20 * 24 * 3_600_000, ['Date']);
  cy.visit(path, { onBeforeLoad: withoutGraphics });
}

for (const [width, height] of [
  [1568, 1000],
  [390, 844],
] as const)
  describe(`Your year, ${width} wide`, () => {
    beforeEach(() => {
      unanswered.length = 0;
      cy.viewport(width, height);
    });
    afterEach(() => {
      expect(unanswered, 'questions with no answer').to.deep.equal([]);
    });

    it('looks back on the year, turns to a month, and keeps a picture', () => {
      aMemberOpensTheirYear('/year');
      heading().should('have.text', 'Your 2026');
      cy.contains('30 November to 20 December 2026 · 4 days flown');
      cy.get('[data-testid="year-figures"]').should(
        'contain.text',
        'And 47 light years on a carrier',
      );
      cy.get('[data-testid="year-map"]').find('canvas').should('be.visible');
      cy.get('[data-testid="year-best"]').within(() => {
        cy.contains('Sunday 20 December');
        cy.contains('a', 'See that day')
          .should('have.attr', 'href')
          .and('contain', '/map?log=2026-12-20');
      });
      cy.get('[data-testid="year-built"]').contains(
        '5 builds finished, 2 ports',
      );
      nothingScrollsSideways();

      cy.contains('button', 'A picture to keep').click();
      cy.get('#year-picture').within(() => {
        cy.contains('What you were paid is not on it');
        cy.get('canvas').should(($canvas) => {
          const canvas = $canvas[0] as HTMLCanvasElement;
          const pen = canvas.getContext('2d')!;
          // The large figure is on it: something bright where it stands.
          const { data } = pen.getImageData(60, 220, 400, 90);
          expect(data.some((part, at) => at % 4 < 3 && part > 180)).to.equal(
            true,
          );
        });
        cy.contains('button', 'Save picture').click();
      });
      cy.readFile(
        `${Cypress.config('downloadsFolder')}/my-2026-in-elite-dangerous.png`,
        null,
      ).should('have.length.greaterThan', 20_000);
      cy.get('[data-testid="year-picture-close"]').click();

      // One of their two commanders: the page is read anew, and the keyboard is
      // on the key that was pressed, which was not there meanwhile.
      cy.contains('main button', 'Test Commander One').then(byKeyboard);
      cy.contains('main button', 'Test Commander One')
        .should('have.attr', 'aria-pressed', 'true')
        .and('have.focus');

      cy.get('main select').select('November 2026');
      heading().should('have.text', 'Your November 2026');
      cy.location('search').should('equal', '?of=2026-11');
      cy.get('[data-testid="year-built"]').should('not.exist');
      nothingScrollsSideways();
    });
  });
