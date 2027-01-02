import {
  aMembersNotes,
  aSignedOutVisitor,
  lastSeenIn,
  noStopsSent,
  nothingScrollsSideways,
  plansStayInTheBrowser,
  unanswered,
  visit,
} from './shared';

// ---------------------------------------------------------------------------
// A member's first visit to the Mining page, at a desk and on a phone.
//
// The answers played back (fixtures/journeys/mining) are real systems, rings and
// prices: what a power holds within 25 ly of Tau Bootis and the free systems it
// works on, as Spansh had them on the evening of 1 January 2027, a Friday. The
// member is made up, and so is their having been there. So are their runs (my-*.json):
// real systems, stations and prices, and sales that nobody made.
// ---------------------------------------------------------------------------

const THAT_EVENING = Date.UTC(2027, 0, 1, 22, 30);
const TAU = { id64: '1006909786475', name: 'Tau Bootis' };

const NO_RUNS = {
  ready: true,
  all: { runs: 0, sales: 0, tons: 0, credits: 0, merits: 0 },
  runs: [],
  older: null,
};

function aMemberWhoMines(
  { sends, address }: { sends: boolean; address: string } = {
    sends: false,
    address: '/mining',
  },
): void {
  aSignedOutVisitor();
  cy.intercept('GET', '/api/v1/auth/session', {
    fixture: 'journeys/haul/session-member.json',
  });
  plansStayInTheBrowser();
  aMembersNotes();
  noStopsSent();
  cy.intercept('GET', '/api/v1/exobiology/last-seen', {
    body: lastSeenIn(
      THAT_EVENING,
      { who: 'One', system: TAU, ago: 9, ly: 24.8, pc: 'the gaming PC' },
      { who: 'Two', system: TAU, ago: 130, ly: 30, pc: null },
    ),
  });
  cy.intercept('GET', '/api/v1/mining/places*', (request) => {
    const { how, goal } = request.query;
    request.reply({
      fixture: `journeys/mining/near-tau-bootis-${goal === 'weaken' ? goal : how}.json`,
    });
  }).as('places');
  // Until they let the plugin send their sales the site knows of none.
  cy.intercept(
    'GET',
    '/api/v1/mining/my-rates',
    sends
      ? { fixture: 'journeys/mining/my-rates.json' }
      : { body: { ready: true, rates: [], here: [] } },
  );
  cy.intercept('GET', '/api/v1/mining/my-runs*', (request) => {
    request.reply(
      sends
        ? {
            fixture: `journeys/mining/my-runs${request.query.before ? '-older' : ''}.json`,
          }
        : { body: NO_RUNS },
    );
  });
  cy.clock(THAT_EVENING, ['Date']);
  visit(address);
}

/** The first visit's two questions, by the keyboard. */
function theyAreAskedOnce(): void {
  cy.contains('h2', 'Which power is Test Commander One pledged to?');
  cy.get('#mining-first-hold').type('192');
  cy.contains('button', 'Edmund Mahon').focus().click();
  cy.wait('@places').its('request.query').should('deep.equal', {
    power: 'Edmund Mahon',
    near: TAU.id64,
    reach: '50',
    pad: 'L',
    hold: '192',
    how: 'laser',
    goal: 'ours',
  });
}

describe('Mining for merits', () => {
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

  it('says where to mine and where to sell, and weighs a free system', () => {
    cy.viewport(1568, 1000);
    aMemberWhoMines();
    theyAreAskedOnce();
    cy.get('[data-testid="best-mine"]').within(() => {
      cy.contains('h2', 'Belobog');
      cy.contains('Ring A of planet 6');
      cy.contains('al-Haytham City');
      cy.contains('about 8,100, up to 13,000');
    });
    cy.get('[data-testid="ours-or-free"]').within(() => {
      cy.contains('Sell in ours.');
      cy.contains('button', 'Show the free one').click();
    });
    cy.get('[data-testid="best-mine"]').within(() => {
      cy.contains('The one you chose');
      cy.contains('Ross 1047');
      cy.contains('button', 'Back to the best').click();
      cy.contains('h2', 'Belobog');
    });

    // Another way to mine has another answer, and is kept over a reload: nothing is
    // asked twice.
    cy.contains('button', 'Core').click();
    cy.get('[data-testid="best-mine"]').within(() => {
      cy.contains('h2', 'LHS 2661');
      cy.contains('38,600');
      cy.contains('Hard pressed this week: likely pays');
    });
    nothingScrollsSideways();
    // Words on metal and on screens, in both looks.
    cy.injectAxe();
    for (const look of ['hud', 'steel']) {
      cy.document().then((page) => {
        page.documentElement.dataset.look = look;
      });
      cy.checkA11y();
    }
    cy.reload();
    cy.get('[data-testid="best-mine"]').contains('h2', 'LHS 2661');
    // The seven keys, the look and two names: in one row or in two, and nothing in the
    // header lies over its neighbour. The scroll bar takes its part of the width.
    for (const look of ['hud', 'steel'])
      for (const width of [1_085, 1_101, 1_114, 1_129, 1_240]) {
        cy.viewport(width, 800);
        cy.document().then((page) => {
          page.documentElement.dataset.look = look;
        });
        cy.get('.workspace-header').should(($header) => {
          const parts = [...$header[0].children].filter((part) =>
            part.checkVisibility(),
          );
          expect(parts.length).to.be.greaterThan(3);
          for (const [at, one] of parts.entries())
            for (const other of parts.slice(at + 1)) {
              // What is in a part can stand out of it.
              const [all, others] = [one, other].map((part) =>
                [part, ...part.querySelectorAll('*')]
                  .map((each) => each.getBoundingClientRect())
                  .filter((at) => at.width > 1 && at.height > 1),
              );
              const over = all.some((a) =>
                others.some(
                  (b) =>
                    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
                    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1,
                ),
              );
              expect(
                over,
                `${width} wide, ${look}: "${one.textContent?.trim()}" over "${other.textContent?.trim()}"`,
              ).to.equal(false);
            }
        });
      }
  });

  it('has the answer on the first screen of a phone', () => {
    cy.viewport(390, 844);
    aMemberWhoMines();
    theyAreAskedOnce();
    cy.get('[data-testid="best-mine"]')
      .contains('Sell there')
      .should(($step) => {
        expect($step[0].getBoundingClientRect().bottom).to.be.below(844 - 60);
      });
    // The search is one line until they want to change it.
    cy.get('[data-testid="searched-for"]')
      .should('contain', 'Laser, 192 t, within 50 ly of Tau Bootis')
      .contains('button', 'Change')
      .click();
    cy.contains('label', 'Smallest pad').find('select').select('Medium');
    cy.wait('@places').its('request.query.pad').should('equal', 'M');
    // Seven keys at the foot, and each of them whole.
    cy.get('.workspace-header nav a').should(($links) => {
      expect($links).to.have.length(7);
      for (const link of $links)
        expect(link.scrollWidth, link.textContent!).to.be.at.most(
          link.clientWidth + 1,
        );
    });
    nothingScrollsSideways();
  });

  for (const [width, look] of [
    [1568, 'hud'],
    [390, 'steel'],
  ] as const)
    it(`says where a hold helps the power, ${width} wide`, () => {
      cy.viewport(width, 900);
      aMemberWhoMines();
      theyAreAskedOnce();
      cy.document().then((page) => {
        page.documentElement.dataset.look = look;
      });
      const best = '[data-testid="best-mine"]';
      cy.contains('button', 'Help my power').focus().click();
      cy.get(best).contains(
        'Nothing against it this week, but little in reserve',
      );
      cy.get(best).contains('h2', '59 Virginis');
      cy.injectAxe();
      cy.checkA11y();
      cy.contains('button', 'Take a free one').click();
      cy.get(best).contains('Nearest of those we lead in: Ross 1047');
      cy.contains('button', 'Weaken another').click();
      cy.wait('@places').its('request.query.goal').should('equal', 'weaken');
      cy.get(best).contains('not known');
      cy.get(best).contains('points to take off');
      cy.checkA11y();
      nothingScrollsSideways();
    });

  it('has their own runs, goes by what those gave, and deletes them', () => {
    cy.viewport(390, 844);
    aMemberWhoMines({ sends: true, address: '/mining?view=runs' });
    cy.get('[data-testid="last-run"]').contains('16,632');
    cy.get('[data-testid="runs-before"]').within(() => {
      cy.contains('summary', 'Meliae').click();
      cy.contains('th', 'Palladium').should('be.visible');
      cy.contains('button', 'Show older ones').click();
      cy.get('summary').should('have.length', 4);
    });
    cy.injectAxe();
    for (const look of ['hud', 'steel']) {
      cy.document().then((page) => {
        page.documentElement.dataset.look = look;
      });
      cy.checkA11y();
    }
    nothingScrollsSideways();

    // The sum goes by their own rates.
    cy.contains('button', 'Where to mine').click();
    cy.location('search').should('equal', '');
    theyAreAskedOnce();
    cy.get('[data-testid="best-mine"]').contains('from your own sales');

    cy.contains('button', 'My runs').click();
    cy.location('search').should('equal', '?view=runs');
    cy.intercept('DELETE', '/api/v1/mining/my-runs', { statusCode: 204 }).as(
      'deleted',
    );
    cy.contains('button', 'Delete my runs').click();
    cy.get('[data-testid="ask"]').contains('button', 'Keep it').click();
    cy.get('[data-testid="last-run"]').should('be.visible');
    cy.contains('button', 'Delete my runs').click();
    cy.intercept('GET', '/api/v1/mining/my-runs*', { body: NO_RUNS });
    cy.get('[data-testid="ask"]').contains('button', 'Delete them').click();
    cy.wait('@deleted');
    cy.contains('Your runs are deleted.');
    cy.get('[data-testid="runs-none"]').contains(
      'Send my mining sales to ED-Finder',
    );
    cy.checkA11y();
  });
});
