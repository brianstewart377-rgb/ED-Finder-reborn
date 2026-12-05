// What a visitor does on the site, start to finish, in a real browser.
//
// The API's answers are played back from files: real answers the live site
// gave to a signed-out visitor on 15 November 2026 (cypress/fixtures/journeys).
// So these run with no API and no database, and the same on every machine.
// The system looked at, LP 634-1, is a real one near Sol with five bodies and
// no stations, so no player's fleet carrier is named in a fixture.
//
// Any question the page asks the API that is not listed here fails the
// journey: a page that starts asking for something new must be given a real
// answer for it here, not left to fail quietly.
//
// The galaxy map is not tested here. It needs a real graphics card and is
// recorded with Playwright on one (CLAUDE.md, "Tests: one job per tool"). Each
// journey runs as on a device whose graphics cannot draw it, which the site
// promises to cope with: "Find, Inspect and Plan work without it."

const SOL = '10477373803';
const LP_634_1 = '6131166483162';

/** Questions the page asked that no journey has an answer for. */
let unanswered: string[] = [];

/** The browser cannot draw the maps: every request for WebGL is refused. */
function withoutGraphics(win: Cypress.AUTWindow): void {
  const canvas = win.HTMLCanvasElement.prototype;
  const ask = canvas.getContext;
  canvas.getContext = function (
    this: HTMLCanvasElement,
    kind: string,
    ...rest: unknown[]
  ) {
    if (kind.startsWith('webgl') || kind === 'webgpu') return null;
    return (ask as (...args: unknown[]) => unknown).call(this, kind, ...rest);
  } as typeof canvas.getContext;
}

function visit(path: string): void {
  cy.visit(path, { onBeforeLoad: withoutGraphics });
}

/** The answers every journey needs: nobody is signed in, and nothing is watched. */
function aSignedOutVisitor(): void {
  // Defined first, so it is asked last: Cypress tries the newest rule first.
  cy.intercept({ url: '/api/**' }, (request) => {
    unanswered.push(`${request.method} ${new URL(request.url).pathname}`);
    request.reply({
      statusCode: 501,
      body: { detail: 'no journey answers this' },
    });
  });
  cy.intercept('GET', '/api/v1/auth/session', {
    fixture: 'journeys/session-guest.json',
  }).as('session');
  // Each browser makes up its own watchlist key. A new key's list is empty,
  // which is what the live site answers.
  cy.intercept(
    'GET',
    /^\/api\/v2\/watchlist\/[A-Za-z0-9_-]{16,128}$/u,
    (request) => {
      const key = new URL(request.url).pathname.split('/').pop();
      request.reply({ sync_key: key, watchlist: [] });
    },
  );
}

/** Suggestions are asked for from the second letter typed: "So", then "Sol". */
function suggestionsForSol(): void {
  // Sol is selected when it is searched near; the bar above the page asks
  // for its name (recorded from the live site on 20 November 2026).
  cy.intercept('GET', `/api/v1/systems/${SOL}`, {
    fixture: 'journeys/sol-system.json',
  });
  cy.intercept('GET', '/api/local/autocomplete?q=So&limit=10', {
    fixture: 'journeys/autocomplete-so.json',
  });
  cy.intercept('GET', '/api/local/autocomplete?q=Sol&limit=10', {
    fixture: 'journeys/autocomplete-sol.json',
  }).as('suggestions');
}

function findAnswersNearSol(): void {
  suggestionsForSol();
  cy.intercept('POST', '/api/local/search', {
    fixture: 'journeys/find-near-sol.json',
  }).as('search');
}

function theSystemsPageAnswers(): void {
  const answers: Array<[string, string]> = [
    ['/api/v1/generation', 'generation'],
    [`/api/v1/systems/${LP_634_1}`, 'system'],
    [`/api/v1/systems/${LP_634_1}/rings`, 'rings'],
    [`/api/v1/systems/${LP_634_1}/bodies`, 'bodies'],
    [`/api/v1/systems/${LP_634_1}/stations`, 'stations'],
    [`/api/find/economy/system/${LP_634_1}`, 'economies'],
    [`/api/v1/plan/systems/${LP_634_1}/bodies`, 'plan-bodies'],
  ];
  for (const [path, file] of answers) {
    cy.intercept('GET', path, { fixture: `journeys/lp-634-1/${file}.json` });
  }
}

/** "How to read a result" opens over the page on a first visit: shut it. */
function shutTheGuide(): void {
  cy.contains('[role=dialog] button', 'Got it').click();
  cy.get('[role=dialog]').should('not.exist');
}

/**
 * Find by economy (the new Find, reached with `?by=economy` until it is the
 * default), answered with what the live site answered a signed-out visitor
 * on 3 December 2026. A search nothing was recorded for is left to the
 * catch-all above, which fails the journey.
 */

function findByEconomyAnswers(): void {
  const recorded: Array<[string, Record<string, unknown>]> = [
    [
      'refinery-band',
      { scope: 'band', economies: ['Refinery'], order: 'strongest' },
    ],
    [
      'refinery-near-sol',
      { scope: 'near', economies: ['Refinery'], order: 'strongest' },
    ],
    [
      'refinery-purest-near-sol',
      { scope: 'near', economies: ['Refinery'], order: 'purest' },
    ],
    [
      'industrial-refinery-near-sol',
      { scope: 'near', economies: ['Industrial', 'Refinery'] },
    ],
  ];
  const AT_SOL = { x: 0, y: 0, z: 0 };
  cy.intercept('POST', '/api/find/economy', (request) => {
    const asked = request.body as Record<string, unknown>;
    for (const [file, search] of recorded) {
      // The whole request, as the page has to send it for that answer: ten
      // to a page from the first, within 250 LY of inhabited space and, near
      // a system, within 250 LY of Sol.
      const whole =
        search.scope === 'near'
          ? { ...search, reference_coords: AT_SOL, radius_ly: 250 }
          : search;
      const expected = { ...whole, reach_ly: 250, size: 10, from: 0 };
      if (Cypress._.isEqual(asked, expected)) {
        request.reply({ fixture: `journeys/economy-${file}.json` });
        return;
      }
    }
  }).as('economy');
}

function searchNearSol(): void {
  // First the page finds that the map cannot start here. A system chosen
  // while the map is still starting has the stars around it asked for, to
  // show on the map: a question that would come or not by how quickly the
  // map gave up.
  cy.contains(
    '[role=alert]',
    'The galaxy map could not start on this device.',
  ).should('exist');
  cy.get('#system-search').type('Sol');
  cy.wait('@suggestions');
  cy.contains('[role=option]', /^Sol$/u).click();
}

describe('What a visitor does', () => {
  beforeEach(() => {
    unanswered = [];
    cy.viewport(1440, 900);
    aSignedOutVisitor();
  });

  afterEach(() => {
    cy.then(() => {
      expect(
        unanswered,
        'questions the page asked that no journey answers',
      ).to.deep.equal([]);
    });
  });

  it('arrives, and is shown the three things the site does', () => {
    visit('/');
    cy.wait('@session');
    cy.get('h1')
      .should('have.length', 1)
      .and('have.text', 'Find your next frontier.');
    cy.contains('button', 'Sign in with Frontier').should('be.visible');
    cy.get('header nav a').then(($links) => {
      expect(
        $links
          .toArray()
          .map((link) => [link.textContent?.trim(), link.getAttribute('href')]),
      ).to.deep.equal([
        ['Explore', '/explore?by=economy'],
        ['Inspect', '/inspect'],
        ['Plan', '/plan'],
        ['Haul', '/haul'],
      ]);
    });
    cy.get('a.journey-step').then(($steps) => {
      expect(
        $steps.toArray().map((step) => step.getAttribute('href')),
      ).to.deep.equal(['/explore?by=economy', '/inspect', '/plan']);
    });
    // The search box on the home page leads into Find by economy, with an
    // economy to choose beside the system.
    cy.get('#home-reference-system').should('have.attr', 'role', 'combobox');
    cy.get('#home-economy option').then(($options) => {
      expect(
        $options.toArray().map((option) => option.textContent?.trim()),
      ).to.deep.equal([
        'Any economy',
        'Agriculture',
        'Extraction',
        'High Tech',
        'Industrial',
        'Military',
        'Refinery',
        'Tourism',
      ]);
    });
    cy.contains('a', 'Or open Explore without a reference system').click();
    cy.location('pathname').should('eq', '/explore');
    cy.location('search').should('eq', '?by=economy');
    cy.get('#finder-title').should('be.visible');
    cy.contains('label', 'Economy').find('select').should('have.value', '');
    cy.contains(
      'Choose an economy, or search for a system above to see what is near it.',
    );
  });

  // -- The Find of colony types: nothing in the app links to it now, but it
  // answers at its old addresses until step 8 of the ratings rebuild
  // retires it, so its journeys stay until then. --

  it('finds systems near Sol, and is told how many there are', () => {
    findAnswersNearSol();
    visit('/explore');
    searchNearSol();

    // What was asked: outwards from Sol, any colony type, tier C or better
    // (a Best Colony Potential of 45 or more), the first 50.
    cy.wait('@search')
      .its('request.body')
      .should((asked) => {
        expect(asked.reference_coords).to.deep.equal({ x: 0, y: 0, z: 0 });
        expect(asked.filters).to.deep.equal({
          distance: { min: 0, max: 500 },
          economy: 'any',
        });
        expect(asked).to.include({
          sort_by: 'distance',
          size: 50,
          from: 0,
          reach_ly: 250,
          min_development_score: 45,
        });
      });

    cy.contains('Showing 50 of 1,000 (results 1–50)').should('be.visible');
    cy.contains(
      '1,000+ matches; navigation is limited to the first 1,000 results.',
    );
    cy.contains('Within 500 LY of Sol · tier C or better · sorted by distance');
    // The bar above the page names the system, not its id64.
    cy.get('[data-testid="selected-system-context"]').should(
      'contain.text',
      'Selected system Sol',
    );
    cy.get('li[data-system-result]').should('have.length', 50);

    // Nearest first, with what the catalogue knows about each.
    cy.get(`li[data-system-result="5367098657608"]`).within(() => {
      cy.contains('strong', "Teegarden's star");
      cy.contains('12.43 LY');
      cy.contains('Best Colony Potential: 53');
      cy.contains('Primary: Stronghold');
    });
    cy.get('li[data-system-result]').then(($rows) => {
      const lightYears = $rows
        .toArray()
        .map((row) => Number(/([\d.]+) LY/u.exec(row.textContent ?? '')?.[1]));
      expect(lightYears.every((value) => Number.isFinite(value))).to.equal(
        true,
      );
      expect([...lightYears].sort((a, b) => a - b)).to.deep.equal(lightYears);
    });

    // Weak systems are left out: every one shown is tier C or better.
    cy.get('li[data-system-result]').each(($row) => {
      const score = Number(
        /Best Colony Potential: (\d+)/u.exec($row.text())?.[1],
      );
      expect(score).to.be.at.least(45);
    });

    // The map cannot start here; the page says so and Find carries on.
    cy.contains(
      '[role=alert]',
      'The galaxy map could not start on this device.',
    );
  });

  it('chooses a result, and is told in a pop-out why it scored what it did', () => {
    findAnswersNearSol();
    // Conn as the live site answered on 21 November 2026: how many of its
    // bodies are known, and why each colony type scores what it does.
    const CONN = '9466510583201';
    cy.intercept('GET', `/api/v1/systems/${CONN}`, {
      fixture: 'journeys/conn/system.json',
    }).as('conn');
    cy.intercept('GET', `/api/archetypes/system/${CONN}/explanation*`, {
      fixture: 'journeys/conn/explanation.json',
    }).as('why');
    visit('/explore');
    searchNearSol();
    cy.wait('@search');

    cy.get(`li[data-system-result="${CONN}"] [data-result-select]`).click();
    cy.wait(['@conn', '@why']);
    cy.get('[role=dialog]')
      .should('have.length', 1)
      .and('have.attr', 'aria-labelledby')
      .then((id) => cy.get(`#${id}`).should('have.text', 'Conn'));
    cy.get('[role=dialog]').within(() => {
      cy.contains('Best Colony Potential: 69');
      // How much is known, as a plain fact: the game counts 16, we hold 18.
      cy.contains('All 18 bodies known');
      cy.contains('h3', 'Why Stronghold scores 69');
      cy.contains('Stronghold needs Military and Industrial.');
      cy.contains('Military: 70 out of 100, from 2 bodies that suit it.');
      cy.contains('Industrial: 75 out of 100, from 14 bodies that suit it.');
      cy.contains('+ 5 because Military and Industrial are both 60 or more.');
      cy.contains('confidence').should('not.exist');
      cy.contains('button', 'Show on map');
      cy.contains('a', 'Inspect');
    });
    // Escape closes it and leaves Conn chosen.
    cy.get('body').type('{esc}');
    cy.get('[role=dialog]').should('not.exist');
    cy.get(`li[data-system-result="${CONN}"] [data-result-select]`)
      .should('have.attr', 'aria-pressed', 'true')
      .and('have.focus');
  });

  it('opens one of the systems found, and reads its bodies and stations', () => {
    findAnswersNearSol();
    theSystemsPageAnswers();
    visit('/explore');
    searchNearSol();
    cy.wait('@search');

    cy.get(`li[data-system-result="${LP_634_1}"]`).within(() => {
      cy.contains('strong', 'LP 634-1');
      cy.get('a[aria-label="Inspect LP 634-1"]').click();
    });

    cy.location('pathname').should('eq', '/inspect');
    cy.location('search').should('contain', `system=${LP_634_1}`);
    cy.get('h1').should('contain.text', 'LP 634-1');
    cy.contains(`ID64 ${LP_634_1}`);
    cy.contains('-23.34, -9.78, 28.19 ly');
    cy.contains('DA6 VII');

    // Overview: the seven economies, strongest first, all at its icy moon:
    // Industrial up to 2.6, then Tourism 2.4; Agriculture last, with the
    // game's farm bug named.
    cy.contains('[role=tab]', 'Overview').should(
      'have.attr',
      'aria-selected',
      'true',
    );
    cy.get('table[aria-labelledby$="-economies"] tbody tr').then(($rows) => {
      const rows = $rows
        .toArray()
        .map((row) =>
          [...row.children].map(
            (cell) => cell.textContent?.replace(/\s+/gu, ' ').trim() ?? '',
          ),
        );
      expect(rows.map((row) => row[0])).to.deep.equal([
        'Industrial',
        'Tourism',
        'Extraction',
        'High Tech level with Extraction',
        'Military level with High Tech',
        'Refinery level with Military',
        'Agriculture',
      ]);
      expect(rows[0]).to.deep.equal([
        'Industrial',
        'LP 634-1 1 a Icy body',
        '0.8',
        '1.0',
        '2.6',
        'Nothing else at that port: a pure market.',
      ]);
      expect(rows[1]!.slice(2, 5)).to.deep.equal(['1.2', '0.0', '2.4']);
    });
    cy.contains('[data-economies-warning]', 'Take care: an Agriculture port');
    cy.contains('[data-economies-room]', 'Room:');
    // The old scores are off the page.
    cy.contains('Tier B').should('not.exist');
    cy.get('section.colony-potential').should('not.exist');
    cy.contains('Not integrated yet').should('not.exist');

    // Bodies: the star and its four icy bodies, by their real names.
    cy.contains('[role=tab]', 'Bodies').click();
    for (const name of [
      'LP 634-1 1',
      'LP 634-1 1 a',
      'LP 634-1 2',
      'LP 634-1 3',
    ]) {
      cy.contains(name).should('exist');
    }
    cy.contains('Star · DA6 VII');
    cy.contains('Icy body');

    // Stations: there are none, and the page says so; it is not left blank.
    cy.contains('[role=tab]', 'Stations').click();
    cy.contains('No stations are recorded for this system.').should(
      'be.visible',
    );

    // And the way back leads to the same search, not to an empty Explore;
    // the other way searches near LP 634-1 instead.
    cy.contains('a', 'Back to results')
      .should('have.attr', 'href')
      .and('match', /^\/explore\?/u)
      .and('contain', `near=${SOL}`);
    cy.contains('a', 'Search near this system')
      .should('have.attr', 'href')
      .and('contain', `near=${LP_634_1}`)
      .and('contain', `selected=${LP_634_1}`);
  });

  it('is told when Find cannot answer, and is not shown an empty list as if it were the answer', () => {
    suggestionsForSol();
    // The API's own answer when its database cannot be asked.
    cy.intercept('POST', '/api/local/search', {
      statusCode: 503,
      headers: { 'content-type': 'application/problem+json' },
      body: {
        type: 'https://ed-finder.app/problem/search-unavailable',
        title: 'Search backend temporarily unavailable',
        status: 503,
      },
    }).as('search');
    visit('/explore');
    searchNearSol();
    cy.wait('@search');

    cy.contains(
      '[role=alert]',
      'Discovery results could not be loaded. Try again shortly.',
    )
      .should('be.visible')
      .within(() => cy.contains('button', 'Retry'));
    cy.get('li[data-system-result]').should('have.length', 0);
  });

  // -- Find by economy: the Find the app opens --

  it('finds the best systems for an economy, and is told why one is there', () => {
    findByEconomyAnswers();
    const HD_52057 = '168288845';
    // Opening a result selects it, and the bar above the page asks for its
    // name (recorded from the live site on 3 December 2026).
    cy.intercept('GET', `/api/v1/systems/${HD_52057}`, {
      fixture: 'journeys/hd-52057-system.json',
    }).as('chosen');
    visit('/explore?page_size=10&by=economy&economy=Refinery');
    cy.wait('@economy');

    cy.contains('h2', 'Best for Refinery').should('be.visible');
    // The list is 20,000 systems deep, and the page says so: these are not
    // "the best in the galaxy".
    cy.contains(
      'Up to 250 LY from inhabited space · the best 20,000 for Refinery · strongest Refinery body first',
    );
    cy.contains('Showing 10 of 1,000 (results 1–10)');
    cy.get('[data-system-result]').should('have.length', 10);
    // The short guide opens over the page on a first visit, and shuts.
    cy.get('[role=dialog]')
      .should('contain.text', 'How to read a result')
      .and('contain.text', 'Dotted words.');
    cy.contains('[role=dialog] button', 'Got it').click();
    cy.get('[role=dialog]').should('not.exist');
    cy.contains('button', 'How to read a result').should('be.visible');
    cy.get(`li[data-system-result="${HD_52057}"]`).within(() => {
      cy.contains('HD 52057');
      // One line: the economy, how far it goes, the body, the room.
      cy.contains(
        '[data-economy-summary]',
        'Refinery up to 9.8 at HD 52057 16 i · 51 bodies · 33 landable',
      );
      cy.get('[data-economy-card]').should('not.exist');
      cy.contains('button', 'Details').click();
      cy.contains('Build at HD 52057 16 i, Rocky body');
      cy.contains('7 or more ground slots (predicted)');
      // Each facility adds 1.2, a port starts with 1.4, up to 9.8.
      cy.contains('tbody tr', 'Refinery').within(() => {
        cy.get('td').should(($cells) => {
          expect(
            $cells.toArray().map((cell) => cell.textContent?.trim()),
          ).to.deep.equal(['1.2', '1.4', '9.8']);
        });
      });
      cy.contains('Nothing else at that port: a pure market.');
      cy.contains('orbital slots probably 58 to 77 across these 51 bodies');
      // A word's meaning, with the pointer on it.
      cy.contains('th button', 'Up to').trigger('mouseenter');
      cy.get('[role=tooltip]').should(
        'contain.text',
        'How far the economy can be built up here',
      );
      cy.contains('th button', 'Up to').trigger('mouseleave');
      cy.get('[role=tooltip]').should('not.exist');
      cy.contains('button', 'Why here?').click();
    });
    cy.wait('@chosen');

    cy.get('[role=dialog]')
      .should('have.length', 1)
      .and('have.attr', 'aria-labelledby')
      .then((id) => cy.get(`#${id}`).should('have.text', 'Why here? HD 52057'));
    cy.get('[role=dialog]').within(() => {
      cy.contains('h3', 'Refinery at HD 52057 16 i');
      // Each number, as it is made up, with the guide's page.
      cy.contains(
        'On the ground: 1.2. That is 0.8 for the link, +0.4 for major or pristine reserves in the system. Built as: Refinery hub.',
      );
      cy.contains(
        'A port here starts with 1.4. That is 1.0 from the body, +0.4 for major or pristine reserves in the system.',
      );
      cy.contains("Up to 9.8: the port's 1.4, plus 7 × 1.2");
      // What the galaxy data cannot tell is said as that, not as a guess.
      cy.contains('either it has none, or nobody has scanned it');
      cy.contains('look for the flag in the system map');
      cy.contains('button', 'Show on map');
      cy.contains('a', 'Inspect');
    });
    cy.get('body').type('{esc}');
    cy.get('[role=dialog]').should('not.exist');
    cy.location('search').should('include', `selected=${HD_52057}`);
  });

  it('finds an economy near a system, strongest first and then purest first', () => {
    findByEconomyAnswers();
    suggestionsForSol();
    visit('/explore?page_size=10&by=economy&economy=Refinery');
    cy.wait('@economy');
    shutTheGuide();
    searchNearSol();
    cy.wait('@economy');

    cy.contains('h2', 'Refinery near Sol').should('be.visible');
    cy.contains('Within 250 LY of Sol · strongest Refinery body first');
    cy.get('[data-system-result]').should('have.length', 10);
    cy.get('[data-system-result]')
      .eq(0)
      .should('contain.text', 'Col 285 Sector GD-F b26-1')
      .and('contain.text', '222.38 LY');
    cy.get('[data-system-result]')
      .eq(2)
      .should('contain.text', 'Col 285 Sector OC-V d2-86');
    cy.contains('button', 'Strongest').should(
      'have.attr',
      'aria-pressed',
      'true',
    );

    // One click to the other order: the fewest economies below second place.
    cy.contains('button', 'Purest').click();
    cy.wait('@economy');
    cy.contains(
      'Within 250 LY of Sol · Refinery ports with the fewest third economies first',
    );
    cy.location('search').should('include', 'order=purest');
    cy.contains('button', 'Purest').should('have.attr', 'aria-pressed', 'true');
    cy.get('[data-system-result]')
      .eq(2)
      .should('contain.text', 'Col 285 Sector NU-C b27-10');
    // Each result of this order has one other economy, which sits second
    // and does no harm, and none below it.
    cy.get('[data-details-toggle]').should('have.length', 10);
    cy.get('[data-details-toggle]').each(($button) => {
      cy.wrap($button).click();
    });
    cy.get('[data-system-result] .also').should(($lines) => {
      expect($lines).to.have.length(10);
      for (const line of $lines.toArray())
        expect(line.textContent).to.match(/\(second\)\.\s*$/u);
    });
  });

  it('finds one body for two economies together', () => {
    findByEconomyAnswers();
    suggestionsForSol();
    visit('/explore?page_size=10&by=economy&economy=Refinery');
    cy.wait('@economy');
    shutTheGuide();
    searchNearSol();
    cy.wait('@economy');
    cy.contains('label', 'Together with').find('select').select('Industrial');
    cy.wait('@economy');

    cy.contains('h2', 'Industrial + Refinery near Sol').should('be.visible');
    cy.contains(
      'Within 250 LY of Sol · best body for Industrial + Refinery first',
    );
    cy.location('search').should('include', 'economy=Industrial+Refinery');
    // A pair has one order of its own.
    cy.contains('button', 'Purest').should('not.exist');
    // The guide says what a pair's result names.
    cy.contains('button', 'How to read a result').click();
    cy.contains(
      '[role=dialog]',
      'Each result names the one body that suits both economies best.',
    );
    shutTheGuide();
    cy.get('[data-system-result]')
      .first()
      .within(() => {
        // The first system is the same one as for Refinery alone, at the
        // same body: its line is the pair's once it names the pair.
        cy.contains(
          '[data-economy-summary]',
          'Industrial up to 5.0 · Refinery up to 6.2 at Col 285 Sector GD-F b26-1 2',
        );
        cy.contains('button', 'Details').click();
        cy.contains('.kit-chip', 'Industrial + Refinery');
        cy.contains('Col 285 Sector GD-F b26-1');
        cy.contains('Build at Col 285 Sector GD-F b26-1 2, Rocky Ice world');
        // The body's seven ground slots are shared out between the two.
        cy.get('tbody tr').should(($lines) => {
          expect(
            $lines
              .toArray()
              .map((line) =>
                [...line.querySelectorAll('th, td')].map((cell) =>
                  cell.textContent?.replace(/\s+/gu, ' ').trim(),
                ),
              ),
          ).to.deep.equal([
            ['Industrial', '1.2', '1.4', '5.0'],
            ['Refinery', '1.2', '1.4', '6.2'],
          ]);
        });
        cy.contains(
          'Its ground slots are shared out: 3 for Industrial, 4 for Refinery.',
        );
        cy.contains('Nothing else at that port: a pure pair.');
      });
  });

  it('opens the planner for a system, and is told what its marks mean', () => {
    theSystemsPageAnswers();
    // The planner's building catalogue as the live site answered it.
    cy.intercept('GET', '/api/v1/plan/catalogue', {
      fixture: 'journeys/plan-catalogue.json',
    });
    visit(`/plan?system=${LP_634_1}`);

    cy.contains('h1', 'LP 634-1');
    // The header holds what can be done with the plan.
    cy.get('.plan-header-actions').within(() => {
      cy.contains('button', 'Review & export');
      cy.contains('summary', 'Import');
      cy.contains('button', 'Now').should('not.exist');
    });
    // An empty plan says how to bring one from Raven Colonial.
    cy.get('[data-testid=plan-start]').within(() => {
      cy.contains('button', 'Import from Raven');
      cy.contains('button', 'Import a Raven file');
    });
    // Now / After the plan sits with the points it changes.
    cy.get('[data-plan-summary]').within(() => {
      cy.contains('[role=group]', 'After the plan');
      cy.contains("Add a Primary Port to see this plan's construction points.");
    });
    // Every body of the system, with its slot counts and marks.
    cy.get('[data-plan-body]').should('have.length', 5);
    cy.contains('summary', 'What the marks mean').click();
    cy.contains('.plan-key', 'Orbital slots: used / total.').should(
      'be.visible',
    );
  });
});
