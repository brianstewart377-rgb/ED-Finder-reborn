import {
  AN_HOUR_AFTER,
  aMembersNotes,
  aMembersTrips,
  aSignedOutVisitor,
  codexPictures,
  canSetText,
  LP_634_1,
  noPaceYet,
  noStopsSent,
  lastSeenIn,
  placesToSell,
  SOL,
  plansStayInTheBrowser,
  setText,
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
    if (!own.length || !element.checkVisibility({ visibilityProperty: true }))
      return [];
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

/** What is wrong with the header: something of it is off the page, over
 * something else or too small to press, or a name is on more than one line. */
function wrongWithTheHeader(page: Document): string[] {
  const width = page.documentElement.clientWidth;
  const parts = [
    ...page.querySelectorAll<HTMLElement>(
      '.workspace-header :is(.brand, nav a, button, .commander-link)',
    ),
  ]
    // Go to is not on a phone yet.
    .filter((part) => !part.matches('.go-to-key') || part.checkVisibility())
    .map((part) => ({
      is: part.textContent?.trim() || part.className,
      at: part.getBoundingClientRect(),
    }));
  const wrong = parts.flatMap(({ is, at }, index) => [
    ...(at.left < 0 || at.right > width + 0.5 ? [`${is} is off the page`] : []),
    ...(at.width < 24 || at.height < 24 ? [`${is} is too small`] : []),
    ...parts
      .slice(index + 1)
      .filter(
        (other) =>
          Math.min(at.right, other.at.right) -
            Math.max(at.left, other.at.left) >
            1 &&
          Math.min(at.bottom, other.at.bottom) -
            Math.max(at.top, other.at.top) >
            1,
      )
      .map((other) => `${is} is over ${other.is}`),
  ]);
  const letters = parseFloat(getComputedStyle(page.documentElement).fontSize);
  for (const name of page.querySelectorAll('.commander-names > span'))
    if (name.getBoundingClientRect().height > 2 * letters)
      wrong.push(`${name.textContent} is on more than one line`);
  return wrong;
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

  afterEach(() => {
    if (canSetText) setText(100);
  });

  // Two commanders, with names of 22 letters.
  (canSetText ? it : it.skip)(
    'has all of the header at hand, whatever the size of the text',
    () => {
      aSignedOutVisitor();
      cy.fixture('journeys/haul/session-member.json').then((session) => {
        session.user.commander_names = [
          'Test Commander Seventy',
          'TESTCOMMANDERSEVENTEEN',
        ];
        cy.intercept('GET', '/api/v1/auth/session', session);
      });
      plansStayInTheBrowser();
      aMembersNotes();
      cy.visit('/system', { onBeforeLoad: withoutGraphics });
      cy.get('.commander-link').should('exist');
      for (const percent of [100, 125, 150, 200]) {
        setText(percent);
        for (const width of [1568, 1477, 1280, 930, 390, 320]) {
          cy.viewport(width, 900);
          for (const look of ['steel', 'hud'])
            cy.document().should((page) => {
              page.documentElement.dataset.look = look;
              expect(
                parseFloat(getComputedStyle(page.documentElement).fontSize),
                'the size of the text',
              ).to.equal((16 * percent) / 100);
              expect(
                wrongWithTheHeader(page),
                `the header at ${percent}%, ${width} wide, ${look}`,
              ).to.deep.equal([]);
            });
        }
      }
    },
  );

  /** The answers for a member's pages, and the way to them. */
  function aMembersPages(): (path: string) => void {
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
      visits: 4,
      first_visited_at: '2026-02-01T10:00:00Z',
      last_visited_at: '2026-12-04T10:00:00Z',
      by_commander: [
        ['Test Commander One', 3, '2026-12-04'],
        ['Test Commander Two', 1, '2026-02-01'],
      ].map(([name, visits, day]) => ({
        name,
        visits,
        first_visited_at: '2026-02-01T10:00:00Z',
        last_visited_at: `${day}T10:00:00Z`,
      })),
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
    return (path) => cy.visit(path, { onBeforeLoad: withoutGraphics });
  }

  it('has every word in its frame and clear of the others', () => {
    cy.viewport(929, 900);
    const open = aMembersPages();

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

    // On a phone, with a name of 22 letters beside each sample.
    aMembersTrips();
    cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
    cy.fixture('journeys/exobiology-my-samples.json').then((samples) =>
      cy.intercept(
        'GET',
        '/api/v1/exobiology/my-samples',
        JSON.parse(
          JSON.stringify(samples).replaceAll(
            'Test Pilot',
            'TESTCOMMANDERSEVENTEEN',
          ),
        ),
      ),
    );
    cy.viewport(390, 844);
    open('/exobiology?view=mine');
    cy.contains('[data-testid=exo-sample]', 'TESTCOMMANDERSEVENTEEN');
    everythingHasItsPlace('My samples, on a phone');

    // And with such a name beside the trips that are left.
    cy.fixture('journeys/haul/haul.json').then((haul) =>
      cy.intercept('GET', '/api/v1/haul', {
        ...haul,
        commanders: ['TESTCOMMANDERSEVENTEEN', 'Test Commander Two'].map(
          (commander_name) => ({
            commander_name,
            hold_size_t: 1238,
            hold_size_at: haul.builds[0].read_at,
          }),
        ),
      }),
    );
    open('/');
    cy.contains('[data-testid=now-build]', 'TESTCOMMANDERSEVENTEEN, hold');
    everythingHasItsPlace('Home, on a phone');
  });

  // Chrome's "Very large". A window has the page of a narrower one then.
  (canSetText ? it : it.skip)(
    'has every word in its frame with larger text too',
    () => {
      const open = aMembersPages();
      cy.intercept('GET', '/api/v1/exobiology/targets*', {
        fixture: 'journeys/exobiology-near-eta-carinae.json',
      });
      cy.intercept('GET', '/api/v1/exobiology/unreported*', {
        fixture: 'journeys/exobiology-unreported.json',
      });
      codexPictures();
      cy.intercept('GET', '/api/v1/exobiology/codex', {
        fixture: 'journeys/exobiology-codex.json',
      });
      cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
      cy.intercept('GET', '/api/v1/haul/carrier-link', {
        fixture: 'journeys/haul/carrier-link.json',
      });
      cy.intercept('GET', '/api/v1/haul/sites', {
        sites: [],
        claims: [],
        my_commanders: [],
      });
      aMembersTrips();
      setText(150);
      for (const [path, there] of [
        ['/', '[data-testid=now-goods] li'],
        ['/build/haul', '[data-testid=haul-table]'],
        ['/exobiology', '[data-testid=exo-row]'],
        ['/exobiology?view=mine', '[data-testid=exo-sample]'],
        ['/exobiology?view=unreported', '[data-testid=exo-unreported]'],
        ['/exobiology?view=codex', '[data-testid=codex-groups]'],
      ]) {
        open(path);
        cy.get(there).should('exist');
        for (const width of [1477, 930, 390]) {
          cy.viewport(width, 900);
          everythingHasItsPlace(`${path} at 150%, ${width} wide`);
        }
      }
    },
  );
});
