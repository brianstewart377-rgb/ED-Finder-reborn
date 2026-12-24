import {
  AN_HOUR_AFTER,
  aMembersNotes,
  aSignedOutVisitor,
  LP_634_1,
  noPaceYet,
  noStopsSent,
  lastSeenIn,
  placesToSell,
  SOL,
  plansStayInTheBrowser,
  theSystemsPageAnswers,
  unanswered,
  withoutGraphics,
} from './shared';

// ---------------------------------------------------------------------------
// A window between a phone and a desk. The other journeys are 390, 1280 and
// 1568 wide; a member's browser beside something else is about 930, and there
// a table ran out of its frame, over its own words and off the page.
// ---------------------------------------------------------------------------

/** What is wrong with where the words stand: the page scrolls sideways, words
 * are outside the frame they are in, or lie over other words. */
function misplaced(page: Document): string[] {
  const root = page.documentElement;
  const wrong =
    root.scrollWidth > root.clientWidth
      ? [`the page is ${root.scrollWidth} wide in ${root.clientWidth}`]
      : [];
  const words = [...page.querySelectorAll('main *')].flatMap((element) => {
    const own = [...element.childNodes].filter(
      (node) => node.nodeType === 3 && node.textContent?.trim(),
    );
    if (!own.length || !element.checkVisibility()) return [];
    // Said to a screen reader only, or drawn.
    if (element.closest('svg') || element.clientWidth === 1) return [];
    const frame = element.closest('.kit-panel, .kit-tile, .kit-big-number');
    const edge = frame?.getBoundingClientRect();
    return own.flatMap((node) => {
      const range = page.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()].map((at) => {
        const text = node.textContent!.trim().slice(0, 40);
        if (edge && (at.right > edge.right + 1 || at.left < edge.left - 1))
          wrong.push(`"${text}" is outside its frame`);
        return { element, text, at };
      });
    });
  });
  words.forEach((one, index) => {
    for (const other of words.slice(index + 1)) {
      if (one.element === other.element) continue;
      const wide =
        Math.min(one.at.right, other.at.right) -
        Math.max(one.at.left, other.at.left);
      // The letters are the middle of the line's box.
      const high =
        Math.min(
          one.at.bottom - one.at.height / 5,
          other.at.bottom - other.at.height / 5,
        ) -
        Math.max(
          one.at.top + one.at.height / 5,
          other.at.top + other.at.height / 5,
        );
      if (wide > 3 && high > 2)
        wrong.push(`"${one.text}" and "${other.text}" lie over each other`);
    }
  });
  return wrong;
}

function everythingHasItsPlace(where: string): void {
  for (const look of ['steel', 'hud']) {
    cy.document().then((page) => {
      page.documentElement.dataset.look = look;
    });
    cy.document().should((page) =>
      expect(misplaced(page), `${where}, ${look}`).to.deep.equal([]),
    );
  }
}

describe('What a member sees in a window between a phone and a desk', () => {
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

  it('has every word in its frame and clear of the others', () => {
    cy.viewport(929, 900);
    aSignedOutVisitor();
    cy.intercept('GET', '/api/v1/auth/session', {
      fixture: 'journeys/haul/session-member.json',
    });
    plansStayInTheBrowser();
    noPaceYet();
    noStopsSent();
    placesToSell();
    cy.intercept('GET', '/api/v1/exobiology/last-seen', (request) =>
      request.reply(
        lastSeenIn(
          AN_HOUR_AFTER,
          { ...SOL, who: 'One', ago: 9, ly: 30 },
          { ...SOL, who: 'Two', ago: 17, ly: 30 },
        ),
      ),
    );
    aMembersNotes();
    theSystemsPageAnswers();
    cy.intercept('GET', `/api/v1/journal/systems/${LP_634_1}/firsts`, {
      system_id64: LP_634_1,
      visits: 0,
      first_visited_at: null,
      last_visited_at: null,
      every_body_scanned: false,
      bodies: [],
    });
    cy.intercept('GET', '/api/v1/my-factions', {
      fixture: 'journeys/factions/my-factions.json',
    });
    cy.intercept('GET', '/api/v1/exobiology/my-samples', {
      fixture: 'journeys/exobiology-my-samples.json',
    });
    cy.intercept('GET', '/api/v1/haul/carriers*', {
      ready: true,
      carriers: [],
    });
    cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
      fixture: 'journeys/haul/haul.json',
    });
    cy.clock(AN_HOUR_AFTER, ['Date']);
    const open = (path: string) =>
      cy.visit(path, { onBeforeLoad: withoutGraphics });

    open('/system/factions');
    cy.get('[data-faction-row]').should('have.length.above', 3);
    everythingHasItsPlace('Factions');

    open(`/system?system=${LP_634_1}`);
    cy.get('[data-economy-row]').should('exist');
    everythingHasItsPlace('System');

    open('/find');
    cy.contains('button', 'Agriculture').should('be.visible');
    everythingHasItsPlace('Find');

    open('/');
    cy.get('[data-testid=now-goods] li').should('have.length', 3);
    everythingHasItsPlace('Home');
    // From here on the build has a column beside it.
    cy.viewport(1150, 900);
    everythingHasItsPlace('Home, wider');
  });
});
