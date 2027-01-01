import {
  aCardOfAnUnknownSystem,
  A_SMALL_PLAN,
  aMembersNotes,
  aMembersStops,
  AN_HOUR_AFTER,
  claimsAnswer,
  LP_634_1,
  marksStayInTheBrowser,
  nothingHasChanged,
  noPaceYet,
  noStopsSent,
  nothingScrollsSideways,
  plansStayInTheBrowser,
  SOL,
  theCargoFigures,
  unanswered,
  withoutGraphics,
} from './shared';

// ---------------------------------------------------------------------------
// What a member does on the Haul page, at a desk and on a phone.
//
// The answer played back for the page (fixtures/journeys/haul/haul.json) is
// what the site's own code answered when two real construction sites' lists,
// as the game wrote them (tests/fixtures), were sent to it for a member with
// two fleet carriers. The member, the commanders and the carriers are made
// up: nothing in the repository may say whose a system or a carrier is. One
// system's name was added from the same journal line, as the site adds it
// from its galaxy tables.
//
// A page's widths cannot be checked by the unit tests, so the phone journey
// is what keeps "Still to buy" on the screen.
// ---------------------------------------------------------------------------

const minutesAgo = (minutes: number): string =>
  new Date(AN_HOUR_AFTER - minutes * 60_000).toISOString();

/** A signed-in member with two builds and two carriers opens Haul. */
function aMemberOpensHaul(keys: readonly object[] = []): void {
  // Defined first, so it is asked last: Cypress tries the newest rule first.
  cy.intercept({ url: '/api/**' }, (request) => {
    unanswered.push(`${request.method} ${new URL(request.url).pathname}`);
    request.reply({
      statusCode: 501,
      body: { detail: 'no journey answers this' },
    });
  });
  nothingHasChanged();
  aCardOfAnUnknownSystem();
  claimsAnswer();
  marksStayInTheBrowser();
  cy.intercept('GET', '/api/v1/auth/session', {
    fixture: 'journeys/haul/session-member.json',
  });
  plansStayInTheBrowser();
  noPaceYet();
  noStopsSent();
  // The page asks once for everything, then again for the builds it counts.
  cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
    fixture: 'journeys/haul/haul.json',
  }).as('haul');
  cy.intercept('GET', '/api/v1/plugin/keys', { body: keys });
  // The map asks where the member was last seen.
  cy.intercept('GET', '/api/v1/exobiology/last-seen', { system: null });
  cy.intercept('GET', '/api/v1/haul/carrier-link', {
    fixture: 'journeys/haul/carrier-link.json',
  });
  // One of the two carriers, last seen in a system of the game's own journal
  // line (tests/fixtures/haul/eddi-carrier-whereabouts.jsonl).
  cy.intercept('GET', '/api/v1/haul/carriers*', {
    ready: true,
    carriers: [
      {
        carrier_id: '3700000011',
        callsign: 'ABC-011',
        commander_name: 'Test Commander One',
        system_id64: '1694121347427',
        system_name: 'HR 3635',
        seen_at: new Date(AN_HOUR_AFTER - 2 * 3_600_000).toISOString(),
        distance_ly: 612.4,
        // Enough in the tank for the carrier as it is, and not with a load.
        fuel_t: 100,
        fuel_at: new Date(AN_HOUR_AFTER - 2 * 3_600_000).toISOString(),
        tritium_t: 0,
        used_t: 340,
        tritium_near: {
          station_name: 'Test Port',
          system_id64: '3932277478106',
          system_name: 'Shinrarta Dezhra',
          distance_ly: 12,
          largest_pad: 'L',
          supply: 9_400,
          market_updated_at: new Date(
            AN_HOUR_AFTER - 48 * 3_600_000,
          ).toISOString(),
          old: false,
        },
        jump: {
          system_id64: '3932277478106',
          system_name: 'Shinrarta Dezhra',
          leaves_at: new Date(AN_HOUR_AFTER + 900_000).toISOString(),
        },
      },
    ],
  });
  // Asked for when the address names a system, or the member has a plan.
  cy.intercept('GET', '/api/v1/haul/sites', {
    sites: [],
    claims: [],
    my_commanders: [],
  });
  // Only the date is held: the page's own timers run as usual.
  cy.clock(AN_HOUR_AFTER, ['Date']);
  // The address Haul had until December 2026, which every member's EDMC
  // plugin still opens.
  cy.visit('/haul', { onBeforeLoad: withoutGraphics });
  cy.location('pathname').should('eq', '/build/haul');
  cy.wait('@haul');
  cy.get('[data-testid=haul-table]').should('be.visible');
}

/** They are in Sol, and what they buy is for the first build: the order of the
 * shortest way, which has Alioth after Deriv-Dar. Nearest to Sol first it was the
 * other way round (shortest-way.ts). */
function flownFromSol<Stop>([one, two, alioth, derivDar]: Stop[]): Stop[] {
  cy.intercept('GET', '/api/v1/exobiology/last-seen', {
    ...SOL,
    seen_at: minutesAgo(9),
    source: 'plugin',
  });
  return [one, two, derivDar, alioth];
}

/** The page is opened again, on the same held date. Not `cy.reload()`: in
 * Chrome that lets go of the date, and on today's the builds were read over a
 * fortnight ago. None is then ticked, the list on a phone opens by itself,
 * and the press that should open it shuts it. */
function opensHaulAgain(): void {
  cy.visit('/build/haul', { onBeforeLoad: withoutGraphics });
  cy.window().then((page) =>
    expect(page.Date.now(), 'the date is still held').to.equal(AN_HOUR_AFTER),
  );
}

/** Narrow, the list of builds is one line until it is asked for. */
function openTheList(width: number): void {
  if (width < 901) cy.get('[data-testid=haul-list-open]').click();
}

/** A tick is 24 px at least, of a build and of a planned one, at a desk and on
 * a phone: a pointer or a thumb hits it. */
function ticksAreBigEnough(): void {
  cy.get('[data-testid^=haul-count-]:visible')
    .should('have.length.at.least', 1)
    .each(($tick) => {
      const box = $tick[0].getBoundingClientRect();
      expect(Math.min(box.width, box.height), 'tick size').to.be.at.least(24);
    });
}

describe('What a member does on the Haul page', () => {
  beforeEach(() => {
    unanswered.length = 0;
  });
  afterEach(() => {
    cy.wrap(null).then(() =>
      expect(
        unanswered,
        'questions the page asked that this journey has no answer for',
      ).to.deep.equal([]),
    );
  });

  it('shows a member what their builds still need, with a column for each carrier and its room', () => {
    cy.viewport(1280, 800);
    aMemberOpensHaul();
    cy.get('[data-testid=haul-all]').should('contain.text', '2 of 2 builds');
    cy.get('[data-testid^=haul-count-]:visible').should(
      'have.length.at.least',
      2,
    );
    ticksAreBigEnough();
    cy.get('[data-testid=haul-carrier-head]').should('have.length', 2);
    cy.get('[data-testid=haul-carrier-head]')
      .first()
      .should('contain.text', 'Test Commander One')
      .and('contain.text', 't free');
    // At a desk it is a table: the headings are in one row above the goods.
    cy.get('[data-testid=haul-table] thead th').then(($heads) => {
      const tops = [...$heads].map((head) =>
        Math.round(head.getBoundingClientRect().top),
      );
      expect(new Set(tops).size, 'heading rows').to.equal(1);
      // Good, Still to deliver, a carrier each, Still to buy. (No ship's hold
      // is known in this answer, so there is no column for it.)
      expect($heads.length, 'columns').to.equal(5);
    });
  });

  it('shows one commander’s builds, still counts both, and keeps the choice on the Build cards and the map', () => {
    cy.viewport(390, 844);
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const my_commanders = [
        { journal_fid: 'F1000011', commander_name: 'Test Commander One' },
        { journal_fid: 'F1000013', commander_name: 'TESTCOMMANDERSEVENTEEN' },
      ];
      const builds = answer.builds.map((build: object, index: number) => ({
        ...build,
        journal_fid: my_commanders[index].journal_fid,
      }));
      const [first, second] = builds;
      aMemberOpensHaul();
      cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
        ...answer,
        builds,
        claims_known: true,
        my_commanders,
      });
      cy.intercept('GET', '/api/v1/notes', { ready: true, notes: [] });
      cy.intercept('GET', '/api/v1/haul/sites', {
        sites: builds.map(({ needs, ...site }: (typeof builds)[number]) => ({
          ...site,
          state: 'building',
          left_t: needs.left_t,
        })),
        claims: builds.map((build: (typeof builds)[number]) => ({
          system_id64: build.system_id64,
          journal_fid: build.journal_fid,
        })),
        my_commanders,
      });
      cy.intercept('GET', '/api/v1/haul/colonies*', {
        claims_known: true,
        planned: [],
        my_commanders,
        colonies: builds.map((build: (typeof builds)[number]) => ({
          system_id64: build.system_id64,
          system_name: build.system_name,
          place: { x: 0, y: 0, z: 0 },
          claimed_at: '2026-11-14T01:51:22Z',
          building: 1,
          complete: 0,
          left_t: build.needs.left_t,
          journal_fids: [build.journal_fid],
        })),
      });
      const whose = '[role=group][aria-label="Whose systems to show"]';
      const nothingScrollsSideways = () =>
        cy
          .document()
          .should((page) =>
            expect(
              page.documentElement.scrollWidth,
              'width of the page',
            ).to.be.at.most(page.documentElement.clientWidth),
          );

      cy.get('[data-testid=haul-refresh]').click();
      openTheList(390);
      cy.contains(`${whose} button`, 'TESTCOMMANDERSEVENTEEN').click();
      cy.get(`[data-testid=haul-build-${second.market_id}]`);
      cy.get(`[data-testid=haul-build-${first.market_id}]`).should('not.exist');
      cy.get('[data-testid=haul-all]').should('contain.text', '2 of 2 builds');
      cy.get('[data-testid=haul-counted-elsewhere]').should('be.visible');
      nothingScrollsSideways();

      cy.intercept('GET', '/api/v1/my-factions/population', {
        systems: [
          {
            system_id64: second.system_id64,
            population: 12400,
            population_then: 9300,
            since: '2020-12-03T18:00:00Z',
          },
        ],
      });
      cy.visit('/build', { onBeforeLoad: withoutGraphics });
      cy.contains(`${whose} button`, 'TESTCOMMANDERSEVENTEEN').should(
        'have.attr',
        'aria-pressed',
        'true',
      );
      cy.get('[data-system-card]')
        .should('have.length', 1)
        .and('contain.text', second.system_name)
        .and('contain.text', '12,400 people, up 3,100 since 3 December 2020');
      nothingScrollsSideways();
      // With everybody's, each card says whose it is, beside its two keys.
      cy.contains(`${whose} button`, 'All').click();
      cy.contains('[data-card-whose]', 'TESTCOMMANDERSEVENTEEN');
      nothingScrollsSideways();
      cy.contains(`${whose} button`, 'TESTCOMMANDERSEVENTEEN').click();

      cy.visit('/map', { onBeforeLoad: withoutGraphics });
      cy.contains('button', 'Search and layers').click();
      cy.get('[data-layer-details=colonies]').click();
      cy.contains(`${whose} button`, 'TESTCOMMANDERSEVENTEEN').should(
        'have.attr',
        'aria-pressed',
        'true',
      );
      cy.contains('[data-map-layer=colonies]', '1 system');
      nothingScrollsSideways();
    });
  });

  it('keeps every figure on the screen on a phone, with Still to buy in view', () => {
    cy.viewport(390, 844);
    aMemberOpensHaul();
    // Nothing runs off the side: not the page, and not the table inside it.
    cy.window().then((win) => {
      const page = win.document.documentElement;
      expect(page.scrollWidth, 'page width').to.be.at.most(win.innerWidth);
      const scroll = win.document.querySelector('.haul-table-scroll')!;
      expect(scroll.scrollWidth, 'table width').to.be.at.most(
        scroll.clientWidth,
      );
    });
    // Each good is a card, and what is still to buy is on it, named.
    cy.get('[data-testid=haul-table] tbody tr')
      .first()
      .find('td.haul-cell-buy')
      .should(($cell) => {
        const cell = $cell[0];
        expect(cell.checkVisibility(), 'Still to buy is shown').to.equal(true);
        const box = cell.getBoundingClientRect();
        expect(box.left, 'left edge').to.be.at.least(0);
        expect(box.right, 'right edge').to.be.at.most(390);
        expect(
          getComputedStyle(cell, '::before').content,
          'its name',
        ).to.contain('Still to buy');
      });
    // A good that no carrier holds is one line, with one figure at its end: the
    // two would say the same. The heading of that column says what it is, once.
    cy.get('[data-testid=haul-table] tr.haul-row-one').should(($rows) => {
      for (const row of $rows) {
        expect(row.getBoundingClientRect().height, 'one line').to.be.at.most(
          64,
        );
        const shown = [...row.querySelectorAll('td')].filter((cell) =>
          cell.checkVisibility(),
        );
        expect(shown, 'one figure').to.have.length(1);
      }
    });
    cy.get('[data-testid=haul-table] thead th:last-child').should(($head) => {
      expect($head[0].checkVisibility(), 'its heading').to.equal(true);
    });
    // A carrier with none of a good is left off its card.
    cy.get('[data-testid=haul-table] td.haul-cell-none').each(($cell) => {
      expect($cell[0].checkVisibility(), 'an empty figure').to.equal(false);
    });
  });

  it('keeps Still to buy in view at every width, with long names, large figures and two carriers', () => {
    cy.viewport(1568, 900);
    aMemberOpensHaul();
    // The same two real sites as before anything was delivered, so the figures
    // are what they ask for in all: two of them have five digits. What is on
    // the carriers, and the commanders' names, are made up to fill the room.
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const aboard: Record<string, [number, number]> = {
        steel: [12_000, 1_100],
        medicaldiagnosticequipment: [26, 0],
        ceramiccomposites: [600, 459],
      };
      const goods = [
        ...answer.together.goods,
        ...answer.together.delivered.slice(1),
      ].map((good) => {
        const [one, two] = aboard[good.symbol] ?? [0, 0];
        return {
          ...good,
          provided: 0,
          left: good.required,
          carrier: one + two,
          to_buy: good.required - one - two,
          by_carrier: {
            [answer.carriers[0].carrier_id]: one,
            [answer.carriers[1].carrier_id]: two,
          },
        };
      });
      const all = (key: 'left' | 'to_buy') =>
        goods.reduce((sum, good) => sum + good[key], 0);
      cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
        ...answer,
        carriers: answer.carriers.map((one: object, index: number) => ({
          ...one,
          commander_name: [
            'Test Commander Longname',
            'Test Commander Thesecond',
          ][index],
        })),
        together: {
          ...answer.together,
          goods,
          delivered: answer.together.delivered.slice(0, 1),
          left_t: all('left'),
          to_buy_t: all('to_buy'),
        },
      });
    });
    cy.get('[data-testid=haul-refresh]').click();
    cy.contains('[data-testid=haul-table]', 'Test Commander Longname');
    cy.get('[data-testid=haul-held]').click();
    cy.get('[data-testid=haul-delivered]').click();
    const headings: Record<number, number> = { 929: 4, 1280: 5, 1568: 5 };
    for (const width of [1568, 1280, 1100, 1024, 929, 901, 900, 768, 390]) {
      cy.viewport(width, 900);
      for (const look of ['steel', 'hud']) {
        cy.document().then((page) => {
          page.documentElement.dataset.look = look;
        });
        cy.get('[data-testid=haul-table]').should(($table) => {
          const at = `at ${width} in ${look}`;
          const table = $table[0];
          const page = table.ownerDocument.documentElement;
          expect(page.scrollWidth, `page ${at}`).to.be.at.most(
            page.clientWidth,
          );
          const scroll = table.closest('.haul-table-scroll')!;
          expect(scroll.scrollWidth, `table ${at}`).to.be.at.most(
            scroll.clientWidth,
          );
          const edge = scroll.getBoundingClientRect().right;
          for (const cell of table.querySelectorAll(
            'tr:not(.haul-row-delivered) > td:is(.haul-cell-buy, .haul-cell-needed)',
          )) {
            // On a phone a good that no carrier holds shows one of the two, as
            // they are the same, and one that is all on a carrier has no
            // "Still to buy: 0 t".
            if (
              width <= 640 &&
              cell.matches(
                '.haul-row-one > .haul-cell-needed, .haul-cell-buy.haul-cell-none',
              )
            )
              continue;
            const box = cell.getBoundingClientRect();
            expect(box.width, `a figure ${at}`).to.be.greaterThan(30);
            expect(box.right, `a figure's right edge ${at}`).to.be.at.most(
              edge + 0.5,
            );
          }
          // The lines that fold the others begin at the left, on one line.
          for (const fold of table.querySelectorAll('.haul-part button')) {
            const box = fold.getBoundingClientRect();
            expect(
              box.left - scroll.getBoundingClientRect().left,
              `a fold's left edge ${at}`,
            ).to.be.lessThan(24);
            expect(box.height, `a fold's height ${at}`).to.be.lessThan(48);
          }
          // "Split" is beside the good's name, clear of the bar; a good that is
          // delivered has no bar.
          const marks = table.querySelectorAll('tbody .haul-mark');
          expect(marks.length, `marks ${at}`).to.equal(1);
          const delivered = table.querySelector('.haul-row-delivered')!;
          expect(delivered.querySelector('.haul-share')).to.equal(null);
          // Where a bar is beside the name, they all begin at one place.
          const begin = [...table.querySelectorAll('.haul-share')].map((bar) =>
            Math.round(bar.getBoundingClientRect().left),
          );
          expect(new Set(begin).size, `where the bars begin ${at}`).to.equal(1);
          for (const mark of marks) {
            const one = mark.getBoundingClientRect();
            const bar = mark
              .closest('.haul-good')!
              .querySelector('.haul-share')!
              .getBoundingClientRect();
            expect(
              one.right <= bar.left || one.bottom <= bar.top,
              `${mark.textContent} is clear of the bar ${at}`,
            ).to.equal(true);
          }
          if (headings[width])
            expect(
              table.querySelectorAll('thead th').length,
              `columns ${at}`,
            ).to.equal(headings[width]);
        });
      }
      // How much of a good is delivered stands on its own row: over the next one
      // it would hide that one's name.
      cy.get('[data-testid=haul-table] tbody th[title]')
        .eq(1)
        .scrollIntoView()
        .trigger('pointerover', { pointerType: 'mouse' });
      cy.get('.kit-hint > span')
        .should('contain.text', 't delivered')
        .should(($hint) => {
          const { top, bottom } = $hint[0].getBoundingClientRect();
          const row = Cypress.$('[data-testid=haul-table] tbody th[data-hint]')
            .eq(1)[0]
            .getBoundingClientRect();
          expect(top, `top of the hint at ${width}`).to.be.at.least(
            row.top - 2,
          );
          expect(bottom, `foot of the hint at ${width}`).to.be.at.most(
            row.bottom + 2,
          );
        });
      cy.get('h1').first().trigger('pointerover', { pointerType: 'mouse' });
      cy.get('.kit-hint').should('not.exist');
    }
  });

  it('lets the list of builds and the goods table each be scrolled without losing the other', () => {
    // A window too short for the list of builds: it must scroll on its own.
    cy.viewport(1280, 600);
    aMemberOpensHaul();
    cy.get('[data-testid=haul-table]').should('be.visible');
    const list = () => cy.get('nav.haul-builds');
    // All of the list is in the window, and there is more of it than fits.
    list().should(($list) => {
      const box = $list[0].getBoundingClientRect();
      expect(box.bottom, 'foot of the list').to.be.at.most(600);
      expect($list[0].scrollHeight, 'what the list holds').to.be.greaterThan(
        $list[0].clientHeight,
      );
    });
    // Scrolling the list brings its last build into view; the page stays.
    list().scrollTo('bottom', { ensureScrollable: true });
    cy.get('nav.haul-builds .haul-row')
      .last()
      .should(($row) => {
        const box = $row[0].getBoundingClientRect();
        expect(box.top, 'top of the last build').to.be.at.least(0);
        expect(box.bottom, 'foot of the last build').to.be.at.most(600);
      });
    cy.window().its('scrollY').should('equal', 0);
    // Scrolling the page moves the goods table up by as much; the list keeps
    // its place, still all in the window.
    cy.get('[data-testid=haul-table] thead').then(($head) => {
      const before = $head[0].getBoundingClientRect().top;
      cy.scrollTo(0, 400);
      cy.get('[data-testid=haul-table] thead').should(($moved) => {
        expect(
          before - $moved[0].getBoundingClientRect().top,
          'how far the headings moved',
        ).to.be.closeTo(400, 2);
      });
    });
    list().should(($list) => {
      const box = $list[0].getBoundingClientRect();
      expect(box.top, 'top of the list').to.be.within(0, 30);
      expect(box.bottom, 'foot of the list').to.be.at.most(600);
    });
  });

  // One question, asked once: which of the two PCs sends no exploration?
  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const) {
    it(`sees which PC sends no exploration, and how to turn it on there, ${width} wide`, () => {
      cy.viewport(width, height);
      const pc = (number: number, label: string, more: object) => ({
        plugin_key_id: `00000000-0000-4000-8000-00000000003${number}`,
        label,
        created_at: '2026-11-28T09:30:00Z',
        last_used_at: minutesAgo(2),
        ...more,
      });
      aMemberOpensHaul([
        pc(1, 'gaming PC', {
          plugin_version: '0.13.1',
          commanders: [
            {
              name: 'Test Commander One',
              game_at: minutesAgo(4),
              explored_at: minutesAgo(6),
              sends_no_exploration: false,
            },
          ],
        }),
        pc(2, 'laptop', {
          plugin_version: '0.13.0',
          newer_version: '0.13.1',
          commanders: [
            {
              name: 'Test Commander Two',
              game_at: minutesAgo(9),
              explored_at: null,
              sends_no_exploration: true,
            },
          ],
        }),
      ]);
      cy.get('[data-testid=haul-your-pcs]').click();
      cy.get('[data-testid=your-pc]')
        .should('have.length', 2)
        .first()
        .should('be.visible')
        .and('contain.text', 'In touch')
        .and('not.contain.text', 'Turn it on');
      cy.get('[data-testid=your-pc]')
        .last()
        .should('contain.text', '0.13.1 is out')
        .and('contain.text', 'not sent');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y('[data-testid=haul-setup]');
      cy.contains('[data-testid=your-pc] button', 'Turn it on').click();
      cy.get('#turn-exploration-on')
        .should('be.visible')
        .and('contain.text', 'On the laptop, in')
        .and('contain.text', 'Send past journals');
      nothingScrollsSideways();
      cy.checkA11y('#turn-exploration-on');
      cy.get('[data-testid=turn-exploration-on-close]').click();
      cy.focused().should('contain.text', 'Turn it on');
    });
  }

  // fixtures/journeys/haul/where-to-buy.json is the site's own answer for the
  // first of these builds, among real stations (tests/test_haul_sellers.py
  // holds the file to the code).
  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [390, 844, 'hud'],
  ] as const) {
    it(`finds where to buy, sees the stops on the map, and goes back, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOpensHaul();
      aMembersNotes();
      cy.intercept('GET', '/api/v1/haul/colonies', {
        claims_known: true,
        planned: [],
        colonies: [],
      });
      cy.window().then((page) =>
        page.localStorage.setItem('ed-finder:look:v1', look),
      );
      cy.fixture('journeys/haul/where-to-buy.json').then((told) => {
        const answer = told.within_150;
        const flown = flownFromSol<(typeof answer.stops)[number]>(answer.stops);
        const [first, , far] = flown;
        // A player has looked at the first of them since the night's file.
        Object.assign(first.station, {
          live: true,
          market_updated_at: minutesAgo(12),
        });
        cy.intercept(
          'GET',
          `/api/v1/haul/builds/${answer.market_id}/sellers*`,
          answer,
        ).as('sellers');
        openTheList(width);
        cy.get(`[data-testid=haul-build-${answer.market_id}]`).click();
        // What was chosen is in view, and the list is one line again.
        if (width < 901) {
          cy.get('[data-testid=haul-list-open]').should('have.focus');
          cy.get('[data-testid=haul-list]').should('not.be.visible');
          cy.get('[data-testid=haul-now]').should(([panel]) =>
            expect(panel.getBoundingClientRect().top).to.be.within(-1, height),
          );
        }
        cy.get('[data-testid=haul-where-open]').click();
        cy.wait('@sellers');

        // The one stop that is a long flight from its star says so.
        cy.get('[data-testid=haul-stops] > li').should('have.length', 5);
        cy.get('[data-testid=haul-stops] [data-long-flight]').should(
          'have.length',
          1,
        );
        cy.get('[data-testid=haul-stops-order]').should(
          'have.text',
          `In the order of the shortest way from Sol to the build in ${answer.system_name}: 513.5 ly. We do not know how far off HR 3635 is, where ABC-011 is.`,
        );
        // Each is so far from the one before it, and what is no stop from Sol.
        for (const [at, far] of [
          '0 ly from Sol',
          '0 ly from stop 1',
          '83.6 ly from stop 2',
          '92.1 ly from stop 3',
          '337.8 ly from stop 4',
        ].entries())
          cy.get('[data-testid=haul-stops] > li')
            .eq(at)
            .should('contain.text', far);
        cy.get('[data-testid=haul-stops] > li > .stop-head > strong').should(
          (names) =>
            expect(
              [...names].slice(0, -1).map((name) => name.textContent),
            ).to.deep.equal(flown.map((stop) => stop.station.station_name)),
        );
        cy.contains(
          '[data-testid=haul-stops] > li',
          far.station.station_name,
        ).should('contain.text', 'A long flight in');
        cy.contains('[data-testid=haul-stops] > li', first.station.station_name)
          .contains('Seen 12 minutes ago')
          .should('be.visible');
        cy.get('[data-testid=haul-where-summary]').should(
          'contain.text',
          'and from players since',
        );
        // Nothing in the panel is wider than it is, with every list open.
        cy.get('[data-testid=haul-by-good] > summary').click();
        for (const wide of width < 900
          ? [360, 390, 640, 760]
          : [768, 901, 1568]) {
          cy.viewport(wide, height);
          cy.get('#haul-where-panel .side-panel-body').should(([body]) =>
            expect(
              body.scrollWidth,
              `the panel's width at ${wide}`,
            ).to.be.at.most(body.clientWidth),
          );
        }
        cy.viewport(width, height);
        cy.injectAxe();
        cy.checkA11y('#haul-where-panel');

        cy.contains('button', 'Show on map').click();
        cy.location().should((now) =>
          expect(now.pathname + now.search).to.eq(
            `/map?buy=${answer.market_id}`,
          ),
        );
        // It opens on the stops in their order; every layer is one press away, with the
        // other stations.
        if (width < 900) cy.contains('button', 'Key and list').click();
        cy.get('#map-tools [data-map-view=hauling]').should(
          'have.attr',
          'aria-pressed',
          'true',
        );
        cy.get('#map-tools ol.next')
          .first()
          .find('li')
          .should((lines) => {
            // The shops, and then where the goods go.
            expect(lines).to.have.length(5);
            expect(lines[4].textContent).to.contain('Then to ');
            flown
              .slice(0, 4)
              .forEach(({ station }, n) =>
                expect(lines[n].textContent).to.contain(station.station_name),
              );
          });
        cy.contains('#map-tools button', 'All layers').click();
        cy.get('[data-buying-stop]').should('have.length', 4);
        cy.contains('[data-buying-stop=3]', far.station.station_name)
          .should('contain.text', '83.6 ly from stop 2')
          .and('contain.text', 'large pad')
          .and('contain.text', 'days old')
          .and('contain.text', 'Steel')
          .and('contain.text', '4,262 t');
        const itFits = () => {
          cy.window().should((page) => {
            const { scrollWidth, scrollHeight } = page.document.documentElement;
            expect(scrollWidth, 'width of the page').to.be.at.most(width);
            expect(scrollHeight, 'height of the page').to.be.at.most(height);
          });
          cy.get('#map-tools').should(([panel]) =>
            expect(panel.scrollWidth, 'width of the panel').to.be.at.most(
              panel.clientWidth,
            ),
          );
        };
        itFits();
        cy.injectAxe();
        cy.checkA11y('#map-tools');
        cy.get('[data-buying-others] summary').click();
        itFits();
        cy.checkA11y('#map-tools');

        // The far stop's card: five goods to a line each, then the rest, and
        // where to go from it still in view however much is open.
        cy.get('[data-buying-stop=3] [data-map-pick]').click();
        cy.get('[data-card-stop=3]')
          .should('contain.text', 'A long flight in')
          .find('li')
          .should('have.length', 5);
        cy.contains('[data-card-stop=3] button', 'and 4 more').click();
        cy.get('[data-card-stop=3] li').should('have.length', 9);
        cy.get('[data-map-card]').should(([card]) => {
          const box = card.getBoundingClientRect();
          expect(box.top, 'top of the card').to.be.at.least(0);
          expect(box.bottom, 'foot of the card').to.be.at.most(height);
          expect(card.scrollWidth).to.be.at.most(card.clientWidth);
        });
        cy.contains('[data-map-card] a', 'System page').should('be.visible');
        itFits();
        cy.checkA11y('[data-map-card]');

        // Asked for once, and Haul has it open again on the way back.
        cy.contains('a', 'Back to Where to buy').click();
        cy.get('[data-testid=haul-where-panel]').should('be.visible');
        cy.get('[data-testid=haul-stops] > li').should('have.length', 5);
        cy.get('@sellers.all').should('have.length', 1);
      });
    });
  }

  for (const [width, height, look] of [
    [1568, 1000, 'hud'],
    [390, 844, 'steel'],
  ] as const) {
    it(`ends the list at their carrier, or once at the building site, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOpensHaul();
      cy.window().then((page) =>
        page.localStorage.setItem('ed-finder:look:v1', look),
      );
      const kept = aMembersStops([
        { journal_fid: 'F1000061', commander_name: 'Test Commander One' },
      ]);
      cy.fixture('journeys/haul/where-to-buy.json').then((told) => {
        const answer = told.within_150;
        // Haul has that carrier with 24,660 t of room, and 15,661 t are to be bought.
        cy.intercept('GET', '/api/v1/haul/carriers*', {
          ready: true,
          carriers: [
            {
              carrier_id: '3700000011',
              callsign: 'ABC-011',
              commander_name: 'Test Commander One',
              system_id64: SOL.system.id64,
              system_name: SOL.system.name,
              place: SOL.place,
              seen_at: minutesAgo(120),
            },
          ],
        });
        cy.intercept(
          'GET',
          `/api/v1/haul/builds/${answer.market_id}/sellers*`,
          answer,
        );
        openTheList(width);
        cy.get(`[data-testid=haul-build-${answer.market_id}]`).click();
        cy.get('[data-testid=haul-where-open]').click();
        cy.get('[data-testid=haul-bring-to]').should(
          'contain.text',
          'Your carrier. Bring what you bought here',
        );
        cy.contains('[data-testid=haul-end] button', 'ABC-011').should(
          'have.attr',
          'aria-pressed',
          'true',
        );
        cy.injectAxe();
        cy.checkA11y('#haul-where-panel');
        nothingScrollsSideways();
        cy.get('[data-testid=haul-end] button').last().click();
        cy.get('[data-testid=haul-bring-to]').should('not.contain.text', 'ABC');
        cy.get('[data-testid=haul-stops-order]').should(
          'contain.text',
          `to the build in ${answer.system_name}`,
        );
        cy.checkA11y('#haul-where-panel');
        cy.get('#haul-where-panel .side-panel-body').should(([body]) =>
          expect(body.scrollWidth, "the panel's width").to.be.at.most(
            body.clientWidth,
          ),
        );
        cy.get('[data-testid=edmc-send]').click();
        cy.get('[data-testid=edmc-sent]').should('be.visible');
        cy.get('[data-testid=haul-end]').should('not.exist');
        cy.then(() =>
          expect(kept[0].stops.at(-1)?.system).to.equal(answer.system_name),
        );
      });
    });
  }

  // The site is played by its own rule here: a move counts only from where the
  // list is (tests/test_my_route.py holds the real one to it).
  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [929, 900, 'hud'],
    [390, 844, 'hud'],
  ] as const) {
    it(`sends the stops to EDMC and follows them, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOpensHaul();
      cy.window().then((page) =>
        page.localStorage.setItem('ed-finder:look:v1', look),
      );
      const soldOut: Parameters<typeof aMembersStops>[1] = [];
      const kept = aMembersStops([], soldOut);
      cy.get('[data-testid=route-box]').should('not.exist');
      cy.fixture('journeys/haul/where-to-buy.json').then((told) => {
        const answer = told.within_150;
        const flown = flownFromSol<(typeof answer.stops)[number]>(answer.stops);
        const names = flown.map((stop) => stop.station.station_name);
        cy.intercept(
          'GET',
          `/api/v1/haul/builds/${answer.market_id}/sellers*`,
          answer,
        );
        openTheList(width);
        cy.get(`[data-testid=haul-build-${answer.market_id}]`).click();
        cy.get('[data-testid=haul-where-open]').click();
        // Nothing has left the page until the button is pressed.
        cy.get('[data-testid=edmc-send]').should('be.visible');
        cy.get('@send.all').should('have.length', 0);
        cy.get('[data-testid=haul-stops-order]').should(
          'contain.text',
          'from Sol to the build',
        );
        cy.get('[data-testid=edmc-send]').click();
        cy.wait('@send')
          .its('request.body.stops')
          .should((stops) =>
            expect(
              stops
                .slice(0, -1)
                .map((stop: { station: string }) => stop.station),
              'in the order they stood in',
            ).to.deep.equal(names),
          );
        cy.get('[data-testid=edmc-sent]').should('contain.text', 'stop 1 of 5');
        // After the last shop comes the site that it is all for.
        cy.get('[data-testid=haul-bring-to]').should(
          'contain.text',
          'Bring what you bought here',
        );
        cy.contains('[data-testid=haul-stops] > li', names[0]).should(
          'contain.text',
          'Next',
        );
        cy.injectAxe();
        cy.checkA11y('#haul-where-panel');
        cy.get('[data-testid=haul-where-panel-close]').click();

        // At the top of the page, for a phone beside the game.
        cy.get('[data-testid=route-box]')
          .scrollIntoView()
          .should('contain.text', names[0])
          .and('contain.text', 'Stop 1 of 5');
        nothingScrollsSideways();
        cy.checkA11y('[data-testid=route-box]');
        cy.get('[data-testid=route-sold-out]').should('not.exist');
        // Somebody buys the last of a good there while the member is on the way.
        cy.then(() => {
          const { station, goods } = flown[1];
          soldOut.push({
            market_id: station.market_id,
            symbol: goods[0].symbol,
            seen_at: minutesAgo(20),
          });
        });
        cy.get('[data-testid=route-box] [data-testid=route-next]').click();
        cy.get('[data-testid=route-place]').should('have.text', 'Stop 2 of 5');
        cy.get('[data-testid=route-sold-out]')
          .should('be.visible')
          .and('contain.text', 'sold out 20 minutes ago');
        nothingScrollsSideways();
        cy.checkA11y('[data-testid=route-box]');
        // EDMC moved it on meanwhile: the page does not take that back.
        cy.then(() => (kept[0].done = 2));
        cy.get('[data-testid=route-box] [data-testid=route-next]').click();
        cy.get('[data-testid=route-place]').should('have.text', 'Stop 3 of 5');
        cy.get('[data-testid=route-box]')
          .should('contain.text', names[2])
          .and('contain.text', 'A long flight in');
        cy.contains('[data-testid=route-box] summary', 'All 5 stops').click();
        cy.get('[data-testid=route-box] ol > li').should(([first, , third]) => {
          expect(first.textContent).to.contain('Done');
          expect(third.textContent).to.contain('Next');
        });
        nothingScrollsSideways();
        cy.checkA11y('[data-testid=route-box]');
        cy.get('[data-testid=route-box] [data-testid=route-next]').click();
        cy.get('[data-testid=route-place]').should('have.text', 'Stop 4 of 5');
        cy.get('[data-testid=route-box] [data-testid=route-next]').click();
        cy.get('[data-testid=route-place]').should('have.text', 'Stop 5 of 5');
        cy.get('[data-testid=route-box]').should(
          'contain.text',
          'Bring what you bought here',
        );
        nothingScrollsSideways();
        cy.checkA11y('[data-testid=route-box]');
        cy.get('[data-testid=route-box] [data-testid=route-next]').click();
        cy.get('[data-testid=route-box]').should('not.exist');
        cy.get('[data-testid=route-done]')
          .should('be.visible')
          .and('contain.text', 'All 5 stops done');
        nothingScrollsSideways();
        cy.checkA11y('[data-testid=route-done]');
        cy.get('[data-testid=route-done] [data-testid=route-back]').click();
        cy.get('[data-testid=route-place]').should('have.text', 'Stop 5 of 5');
        cy.get('[data-testid=route-box] [data-testid=route-off]').click();
        cy.get('[data-testid=route-box]').should('not.exist');
      });
    });
  }

  for (const [width, height, look] of [
    [1568, 1000, 'hud'],
    [390, 844, 'steel'],
  ] as const) {
    it(`sends stops to each of two commanders, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOpensHaul();
      cy.window().then((page) =>
        page.localStorage.setItem('ed-finder:look:v1', look),
      );
      const kept = aMembersStops([
        { journal_fid: 'F1000062', commander_name: 'Test Commander Two' },
        { journal_fid: 'F1000061', commander_name: 'Test Commander One' },
      ]);
      opensHaulAgain();
      cy.fixture('journeys/haul/where-to-buy.json').then((told) => {
        const answer = told.within_150;
        cy.intercept(
          'GET',
          `/api/v1/haul/builds/${answer.market_id}/sellers*`,
          answer,
        );
        openTheList(width);
        cy.get(`[data-testid=haul-build-${answer.market_id}]`).click();
        cy.get('[data-testid=haul-where-open]').click();
        cy.get('[data-testid=edmc-for]')
          .should('have.length', 2)
          .first()
          .should('contain.text', 'Send to Test Commander Two');
        cy.injectAxe();
        cy.checkA11y('#haul-where-panel');
        nothingScrollsSideways();
        cy.get('[data-testid=edmc-for]').first().click();
        cy.get('[data-testid=edmc-sent]').should(
          'contain.text',
          'Test Commander Two: stop 1 of 5 is next.',
        );
        cy.contains('button', 'Send to Test Commander One too').click();
        cy.get('[data-testid=edmc-sent]').should('have.length', 2);
        cy.checkA11y('#haul-where-panel');
        nothingScrollsSideways();
        cy.get('[data-testid=haul-where-panel-close]').click();

        // Each one's at the top of the page, and each moves on by itself.
        cy.get('[data-testid=route-box]')
          .should('have.length', 2)
          .first()
          .scrollIntoView();
        cy.contains('[data-testid=route-box]', 'Test Commander Two')
          .find('[data-testid=route-next]')
          .click();
        cy.contains('[data-testid=route-box]', 'Test Commander Two').should(
          'contain.text',
          'Stop 2 of 5',
        );
        cy.contains('[data-testid=route-box]', 'Test Commander One').should(
          'contain.text',
          'Stop 1 of 5',
        );
        cy.checkA11y('[data-testid=route-box]');
        nothingScrollsSideways();
        cy.then(() =>
          expect(kept.map((one) => [one.commander, one.done])).to.deep.equal([
            ['F1000061', 0],
            ['F1000062', 1],
          ]),
        );
      });
    });
  }

  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [390, 844, 'hud'],
  ] as const) {
    it(`shops for a build that is only planned, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOpensHaul();
      cy.intercept('GET', '/api/v1/plan/catalogue', {
        fixture: 'journeys/plan-catalogue.json',
      });
      cy.intercept('GET', `/api/v1/plan/systems/${LP_634_1}/bodies`, {
        fixture: 'journeys/lp-634-1/plan-bodies.json',
      });
      theCargoFigures();
      // The Coriolis there was seen standing a day ago, long after the member
      // last read the site: it has left the list by itself.
      const seen = new Date(AN_HOUR_AFTER - 24 * 3_600_000).toISOString();
      cy.fixture('journeys/haul/haul.json').then((haul) =>
        cy.intercept('GET', /^\/api\/v1\/haul(\?counted=.*)?$/u, {
          ...haul,
          finished: [
            {
              ...haul.builds[0],
              market_id: 5,
              system_id64: LP_634_1,
              system_name: 'LP 634-1',
              site_name: 'Womack Landing',
              standing_at: seen,
            },
          ],
        }),
      );
      cy.intercept('GET', '/api/v1/haul/sites', {
        sites: [
          {
            market_id: 5,
            read_at: '2026-10-01T10:00:00Z',
            finished_at: seen,
            system_id64: LP_634_1,
            system_name: 'LP 634-1',
            site_name: 'Womack Landing',
            site_type: 'ColonisationShip',
            progress: 1,
            state: 'complete',
            left_t: 0,
          },
        ],
        claims: [],
        my_commanders: [],
      });
      // A link to the mining outpost of the plan, such as Home's.
      cy.visit(`/build/haul?system=${LP_634_1}&step=mining-outpost`, {
        onBeforeLoad: (page) => {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
          // The member's plan for LP 634-1, with its second build to come.
          const { state, version } = A_SMALL_PLAN;
          const [plan] = Object.values(state.projects);
          const [port, next] = plan.build_plan_placements;
          const projects = {
            [plan.id]: {
              ...plan,
              build_plan_placements: [port, { ...next, status: 'planned' }],
            },
          };
          page.localStorage.setItem(
            'ed_colony_projects_v1',
            JSON.stringify({ version, state: { projects } }),
          );
        },
      });
      cy.get('[data-testid=haul-none-here]').should(
        'contain.text',
        'Nothing is being built in LP 634-1 now.',
      );
      cy.get(`[data-testid=haul-finished-${LP_634_1}]`).should(
        'contain.text',
        'Womack Landing is finished. Next in your plan: step 2, Mining installation, about 6,700 t.',
      );
      cy.get('[data-testid=haul-plan-mining-outpost]').should(
        'have.attr',
        'aria-pressed',
        'true',
      );
      // By the sheet a Mining installation takes 6,723 t.
      cy.get('[data-testid=haul-left-total]').should('contain.text', '6,723 t');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y('main');
      // Ticked, it is what there is to buy for in this system, and it is in the
      // total beside the two real builds elsewhere.
      openTheList(width);
      ticksAreBigEnough();
      cy.get('[data-testid=haul-count-plan-mining-outpost]')
        .should('not.be.checked')
        .check();
      cy.get('[data-testid=haul-all]')
        .should('contain.text', 'Ticked builds in LP 634-1')
        .and('contain.text', '1 planned')
        .click();
      cy.get('[data-testid=haul-left-total]').should('contain.text', '6,723 t');
      cy.contains('[data-testid=haul-side] button', 'All ticked (3)').click();
      cy.get('[data-testid=haul-all]').should('contain.text', 'and 1 planned');
      cy.get('[data-testid=haul-left-total]').should(
        'contain.text',
        `${(18_318 + 6_723).toLocaleString('en-US')} t`,
      );
      nothingScrollsSideways();
      cy.get('[data-testid=haul-finished-seen]').click();
      cy.get(`[data-testid=haul-finished-${LP_634_1}]`).should('not.exist');
      cy.get('[data-testid=haul-show-others]').click();
      cy.get('[data-testid=haul-none-here]').should('not.exist');
      cy.location('search').should('not.contain', LP_634_1);
      openTheList(width);
      // One that is not finished after all can still be put back in the list.
      cy.contains('summary', 'Show finished (1)').click();
      cy.get('[data-testid=haul-finished-builds]').should(
        'contain.text',
        'Womack Landing LP 634-1. Its port was seen on',
      );
      nothingScrollsSideways();
      cy.checkA11y('main');
      cy.get('[data-testid=haul-put-back-5]').click();
      cy.get('[data-testid=haul-build-5]').should(
        'have.attr',
        'aria-pressed',
        'true',
      );
      cy.get('[data-testid=haul-finished-builds]').should('not.exist');
    });
  }

  // Two who fly at the same time: each has a part of it, and both are sent in
  // one press.
  for (const [width, height, look] of [
    [1568, 1000, 'hud'],
    [390, 844, 'steel'],
  ] as const) {
    it(`shares the shopping out between two commanders, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      const two = [
        { journal_fid: 'F1000061', commander_name: 'Test Commander One' },
        { journal_fid: 'F1000062', commander_name: 'Test Commander Two' },
      ];
      aMemberOpensHaul();
      const kept = aMembersStops(two);
      cy.fixture('journeys/haul/haul.json').then((haul) =>
        cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
          ...haul,
          commanders: two.map((one, at) => ({
            ...one,
            hold_size_t: [784, 1232][at],
            hold_size_at: haul.carrier_at,
          })),
        }),
      );
      cy.window().then((page) =>
        page.localStorage.setItem('ed-finder:look:v1', look),
      );
      opensHaulAgain();
      cy.fixture('journeys/haul/where-to-buy.json').then((told) => {
        const answer = told.within_150;
        cy.intercept(
          'GET',
          `/api/v1/haul/builds/${answer.market_id}/sellers*`,
          answer,
        );
        openTheList(width);
        cy.get(`[data-testid=haul-build-${answer.market_id}]`).click();
        cy.get('[data-testid=haul-where-open]').click();
        cy.get('[data-testid=haul-share-it]').click();
        cy.get('[data-testid=haul-share]')
          .should('have.length', 2)
          .invoke('text')
          .should('match', /trips of\s+784 t/u)
          .and('match', /trips of\s+1,232 t/u);
        cy.injectAxe();
        cy.checkA11y('#haul-where-panel');
        cy.get('#haul-where-panel .side-panel-body').should(([body]) =>
          expect(body.scrollWidth, "the panel's width").to.be.at.most(
            body.clientWidth,
          ),
        );
        nothingScrollsSideways();
        cy.get('[data-testid=haul-share-send]').click();
        cy.get('[data-testid=haul-share-send]').should('not.exist');
        cy.then(() => {
          expect(kept.map((one) => one.commander).sort()).to.deep.equal([
            'F1000061',
            'F1000062',
          ]);
          const bought = kept
            .flatMap((one) => one.stops)
            .flatMap((stop) => stop.goods ?? [])
            .reduce((all, good) => all + good.tonnes, 0);
          expect(bought, 'all of it, and once').to.equal(
            answer.stops.reduce(
              (all: number, stop: { tonnes: number }) => all + stop.tonnes,
              0,
            ),
          );
        });
        cy.get('[data-testid=haul-where-panel-close]').click();
        cy.get('[data-testid=route-box]')
          .should('have.length', 2)
          .first()
          .should('contain.text', 'Your stops: Test Commander One');
        nothingScrollsSideways();
      });
    });
  }

  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [390, 844, 'hud'],
  ] as const) {
    it(`adds up and shops for the system Haul was opened from, or for all that is ticked, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOpensHaul();
      const kept = aMembersStops([
        { journal_fid: 'F1000061', commander_name: 'Test Commander One' },
      ]);
      cy.window().then((page) =>
        page.localStorage.setItem('ed-finder:look:v1', look),
      );
      cy.intercept('GET', '/api/v1/notes', { ready: true, notes: [] });
      cy.intercept('GET', '/api/v1/my-factions/population', { systems: [] });
      cy.fixture('journeys/haul/haul.json').then(({ builds, together }) => {
        const [here, there] = builds;
        cy.intercept('GET', '/api/v1/haul/sites', {
          sites: builds.map(({ needs, ...site }: (typeof builds)[number]) => ({
            ...site,
            state: 'building',
            left_t: needs.left_t,
          })),
          claims: [],
          my_commanders: [],
        });
        cy.fixture('journeys/haul/where-to-buy.json').then((told) =>
          cy
            .intercept('GET', '/api/v1/haul/sellers?*', told.within_150)
            .as('sellers'),
        );
        const t = (tonnes: number) => `${tonnes.toLocaleString('en-GB')} t`;
        const side = (name: string) =>
          cy.contains('[data-testid=haul-side] button', name);
        /** Every figure is of these builds: the top, the list and the goods. */
        const isFor = (needs: typeof together) => {
          cy.get('[data-testid=haul-now]')
            .should('contain.text', t(needs.to_buy_t))
            .and('contain.text', t(needs.left_t));
          cy.get('[data-testid=haul-all]').should(
            'contain.text',
            `${t(needs.left_t)} still to deliver`,
          );
          cy.get('[data-testid=haul-buy-total]').should(
            'have.text',
            t(needs.to_buy_t),
          );
        };
        /** Where to buy looks for these builds, and no other. */
        const shopsFor = (markets: number[]) => {
          cy.get('[data-testid=haul-where-open]').click();
          cy.wait('@sellers').then(({ request }) =>
            expect(
              new URL(request.url).searchParams.get('counted')?.split(','),
            ).to.have.members(markets.map(String)),
          );
          cy.get('[data-testid=haul-stops] > li')
            .first()
            .scrollIntoView()
            .should('be.visible');
        };
        const shut = () =>
          cy.get('[data-testid=haul-where-panel-close]').click();

        cy.visit('/build', { onBeforeLoad: withoutGraphics });
        cy.contains(
          `[data-system-card="${here.system_id64}"] a`,
          /^\s*Haul\s*$/u,
        ).click();
        cy.location('search').should('eq', `?system=${here.system_id64}`);
        side('This system (1)').should('have.attr', 'aria-pressed', 'true');
        // At a desk and on a phone, above every figure it changes.
        cy.get('[data-testid=haul-side]').should(([box]) => {
          const { top, bottom } = box.getBoundingClientRect();
          const figures = box.parentElement!.querySelector('.haul-numbers')!;
          expect(top, 'its top').to.be.at.least(0);
          expect(bottom, 'its foot').to.be.at.most(
            Math.min(height, figures.getBoundingClientRect().top),
          );
        });
        isFor(here.needs);
        cy.injectAxe();
        cy.checkA11y('[data-testid=haul-now]');
        nothingScrollsSideways();
        shopsFor([here.market_id]);
        // The stops that go to EDMC end at this system's site.
        cy.get('[data-testid=edmc-send]').click();
        cy.get('[data-testid=edmc-sent]').should('be.visible');
        cy.then(() =>
          expect(kept[0].stops.at(-1)?.system).to.equal(here.system_name),
        );
        shut();

        side('All ticked (2)').click();
        isFor(together);
        nothingScrollsSideways();
        shopsFor([here.market_id, there.market_id]);
        shut();
        openTheList(width);
        cy.get(`[data-testid=haul-count-${here.market_id}]`).should(
          'be.checked',
        );

        // The address keeps the side: it is there when the page is opened again.
        cy.location('search')
          .should('eq', `?system=${here.system_id64}&ticked=all`)
          .then((search) =>
            cy.visit(`/build/haul${search}`, { onBeforeLoad: withoutGraphics }),
          );
        side('All ticked (2)').should('have.attr', 'aria-pressed', 'true');
        isFor(together);
      });
    });
  }

  // One load of the carrier for the build that is going on, and the plan's next
  // one bought for at the same time.
  for (const [width, height, look] of [
    [1568, 1000, 'hud'],
    [390, 844, 'steel'],
  ] as const) {
    it(`puts the plan's next build on the same carrier load, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOpensHaul();
      cy.intercept('GET', '/api/v1/plan/catalogue', {
        fixture: 'journeys/plan-catalogue.json',
      });
      cy.intercept('GET', `/api/v1/plan/systems/${LP_634_1}/bodies`, {
        fixture: 'journeys/lp-634-1/plan-bodies.json',
      });
      theCargoFigures();
      // The outpost that is being built, as if it were in the plan's system.
      cy.fixture('journeys/haul/haul.json').then((haul) =>
        cy.intercept('GET', /^\/api\/v1\/haul(\?counted=.*)?$/u, {
          ...haul,
          builds: [
            {
              ...haul.builds[0],
              system_id64: LP_634_1,
              system_name: 'LP 634-1',
            },
            haul.builds[1],
          ],
        }),
      );
      cy.fixture('journeys/haul/loads.json').then((told) =>
        cy
          .intercept(
            'GET',
            '/api/v1/haul/sellers/goods*',
            told.loads.one.answer,
          )
          .as('search'),
      );
      cy.visit(`/build/haul?system=${LP_634_1}`, {
        onBeforeLoad: (page) => {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
          const { state, version } = A_SMALL_PLAN;
          const [plan] = Object.values(state.projects);
          const [port, next] = plan.build_plan_placements;
          const projects = {
            [plan.id]: {
              ...plan,
              build_plan_placements: [port, { ...next, status: 'planned' }],
            },
          };
          page.localStorage.setItem(
            'ed_colony_projects_v1',
            JSON.stringify({ version, state: { projects } }),
          );
        },
      });
      // 24,660 t free, and 15,661 t for the build: 8,999 t are left.
      cy.get('[data-testid=haul-next]').should(
        'contain.text',
        'carrier finishes it.',
      );
      cy.get('[data-testid=haul-room-for-next]').should(
        'have.text',
        "There is room for your plan's next too: step 2, Mining installation, 6,723 t more.",
      );
      cy.injectAxe();
      cy.checkA11y('[data-testid=haul-now]');
      nothingScrollsSideways();

      cy.get('[data-testid=haul-fit-open]').click();
      cy.get('[data-testid=haul-fit-next]')
        .should('contain.text', 'Step 2: Mining installation')
        .and('contain.text', '6,723 t more to load');
      const fitsThePanel = () =>
        cy
          .get('#haul-fit-panel .side-panel-body')
          .should(([body]) =>
            expect(body.scrollWidth, "the panel's width").to.be.at.most(
              body.clientWidth,
            ),
          );
      fitsThePanel();
      cy.checkA11y('#haul-fit-panel');
      cy.get('[data-testid=haul-fit-add]').click();
      cy.get('[data-testid=haul-fit-result]').should(
        'contain.text',
        'Load 22,384 t to finish the site and bring 1 planned build. That leaves 2,276 t of room.',
      );
      cy.get('[data-testid=haul-fit-load-total]').should(
        'have.text',
        '22,384 t',
      );
      fitsThePanel();
      cy.checkA11y('#haul-fit-panel');

      // One list to buy, for both of them. (The recorded answer is for other
      // goods, so its stops cannot be sent here: HaulBoard.next-build.test.ts.)
      cy.get('[data-testid=haul-fit-where]').click();
      cy.wait('@search').then(({ request }) => {
        const goods = new URL(request.url).searchParams.get('goods')!;
        expect(
          goods
            .split(',')
            .reduce((sum, one) => sum + Number(one.split(':')[1]), 0),
          'tonnes asked for',
        ).to.equal(22_384);
      });
      cy.get('[data-testid=haul-where-load-note]')
        .should('contain.text', 'Confessor Prospect')
        .and('contain.text', 'Step 2: Mining installation');
      cy.get('[data-testid=haul-where-panel-close]').click();

      // The page goes on with the same load: its top, and the list's tick.
      cy.get('[data-testid=haul-next]').should(
        'contain.text',
        'finishes Confessor Prospect and brings 1 planned build.',
      );
      cy.get('[data-testid=haul-buy-total]').should('have.text', '22,384 t');
      nothingScrollsSideways();
      cy.get('[data-testid=haul-fit-open]').click();
      cy.get('[data-testid=haul-fit-off-mining-outpost]').click();
      cy.get('[data-testid=haul-fit-load-total]').should(
        'have.text',
        '15,661 t',
      );
      cy.get('[data-testid=haul-fit-next]')
        .scrollIntoView()
        .should('be.visible');
    });
  }

  it('works out a load for a carrier and opens Where to buy for that load', () => {
    cy.viewport(1280, 800);
    aMemberOpensHaul();
    cy.get('[data-testid=haul-fit-open]').click();
    cy.get('[data-testid=haul-fit-panel]').should('be.visible');
    cy.get('[data-testid=haul-fit-result]').should('contain.text', 'Load');
    // The way there with the load aboard: more than is in the tank.
    cy.get('[data-testid=haul-fit-panel] [data-testid=haul-carrier-fuel]')
      .should('contain.text', '2 jumps, about 140 t of tritium')
      .and('contain.text', 'In the tank: 100 t.')
      .and(
        'contain.text',
        'Nearest seller: Test Port, Shinrarta Dezhra, 12 ly',
      );
    // Nothing in it is wider than the panel, on a phone either.
    for (const wide of [390, 1280]) {
      cy.viewport(wide, 800);
      cy.get('#haul-fit-panel .side-panel-body').should(([body]) =>
        expect(body.scrollWidth, `the panel's width at ${wide}`).to.be.at.most(
          body.clientWidth,
        ),
      );
    }
    cy.fixture('journeys/haul/where-to-buy.json').then((answers) =>
      cy.intercept('GET', '/api/v1/haul/sellers?*', answers.within_150),
    );
    cy.get('[data-testid=haul-fit-where]').click();
    cy.get('[data-testid=haul-fit-panel]').should('not.be.visible');
    cy.get('[data-testid=haul-where-panel]').should('be.visible');
    cy.get('[data-testid=haul-where-load-note]').should(
      'contain.text',
      'in the load',
    );
    // It looks by itself.
    cy.get('[data-testid=haul-stops] > li').should('have.length', 5);
    // Shut it with Escape: the page is as it was.
    cy.get('body').type('{esc}');
    cy.get('[data-testid=haul-where-panel]').should('not.be.visible');
    // Opened again, Fill a carrier shows which carrier is chosen: it has an
    // edge of its own, not the other one's.
    cy.get('[data-testid=haul-fit-open]').should('have.focus').click();
    cy.get('.fit-carriers button[aria-pressed=true]')
      .should('have.length', 1)
      .then(($chosen) => {
        cy.get('.fit-carriers button[aria-pressed=false]').should(($other) => {
          expect(getComputedStyle($chosen[0]).boxShadow).not.to.equal(
            getComputedStyle($other[0]).boxShadow,
          );
        });
      });
  });

  // A Coriolis as a system's first port takes 70,533 t: three loads of a
  // carrier. fixtures/journeys/haul/loads.json has the site's own answers for
  // what is still to buy and for each load the page makes of it, among real
  // stations; a search for any other goods is one no journey answers.
  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [390, 844, 'hud'],
  ] as const) {
    it(`takes a port bigger than a carrier load by load, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOpensHaul();
      cy.intercept('GET', '/api/v1/plan/catalogue', {
        fixture: 'journeys/plan-catalogue.json',
      });
      cy.intercept('GET', `/api/v1/plan/systems/${LP_634_1}/bodies`, {
        fixture: 'journeys/lp-634-1/plan-bodies.json',
      });
      theCargoFigures();
      cy.fixture('journeys/haul/haul.json').then((haul) =>
        cy.intercept('GET', /^\/api\/v1\/haul(\?counted=.*)?$/u, {
          ...haul,
          // The second carrier as big as the first.
          carriers: haul.carriers.map((one: object) => ({
            ...one,
            capacity_t: 25_000,
          })),
        }),
      );
      cy.fixture('journeys/haul/loads.json').then((told) => {
        const inOrder = (goods: string[]) => goods.sort().join(',');
        const answers = [told.still_to_buy, ...Object.values(told.loads)] as {
          goods: Record<string, number>;
          answer: object;
        }[];
        cy.intercept('GET', '/api/v1/haul/sellers/goods*', (request) => {
          const asked = new URL(request.url).searchParams.get('goods') ?? '';
          const found = answers.find(
            ({ goods }) =>
              inOrder(Object.entries(goods).map((one) => one.join(':'))) ===
              inOrder(asked.split(',')),
          );
          if (found) request.reply(found.answer);
        }).as('search');
        const kept = aMembersStops([
          { journal_fid: 'F1000061', commander_name: 'Test Commander One' },
          { journal_fid: 'F1000062', commander_name: 'Test Commander Two' },
        ]);
        cy.visit(`/build/haul?system=${LP_634_1}&step=primary-port`, {
          onBeforeLoad: (page) => {
            withoutGraphics(page);
            page.localStorage.setItem('ed-finder:look:v1', look);
            // The member's plan for LP 634-1, with its first port to come.
            const { state, version } = A_SMALL_PLAN;
            const [plan] = Object.values(state.projects);
            const [port] = plan.build_plan_placements;
            const projects = {
              [plan.id]: {
                ...plan,
                build_plan_placements: [{ ...port, status: 'planned' }],
              },
            };
            page.localStorage.setItem(
              'ed_colony_projects_v1',
              JSON.stringify({ version, state: { projects } }),
            );
          },
        });
        openTheList(width);
        cy.get('[data-testid=haul-count-plan-primary-port]').check();
        cy.get('[data-testid=haul-fit-open]').click();

        // Both carriers at once: a load each, and no good in both.
        cy.get('[data-testid=haul-loads-count]').should(
          'contain.text',
          '3 loads',
        );
        cy.get('[data-testid=haul-load-3700000011]')
          .should('contain.text', '24,372 t')
          .and('contain.text', 'Steel')
          .and('not.contain.text', 'Titanium');
        cy.get('[data-testid=haul-load-3700000012]')
          .should('contain.text', '24,778 t')
          .and('contain.text', 'Titanium')
          .and('not.contain.text', 'Steel');
        // Each load's stops go to the commander whose carrier it is, with no
        // question asked, and one leaves the other's alone.
        // After the shop comes the carrier, where the site knows its system.
        for (const [carrier, name, stops] of [
          ['3700000011', 'Test Commander One', 2],
          ['3700000012', 'Test Commander Two', 1],
        ] as const) {
          cy.get(`[data-testid=haul-load-${carrier}]`).within(() => {
            cy.get('[data-testid=edmc-send]').click();
            cy.get('[data-testid=edmc-sent]').should(
              'contain.text',
              `${name}: stop 1 of ${stops} is next`,
            );
          });
        }
        cy.get('[data-testid=haul-fit-panel] [data-testid=edmc-sent]').should(
          'have.length',
          2,
        );
        cy.then(() =>
          expect(kept.map((one) => one.commander)).to.deep.equal([
            'F1000062',
            'F1000061',
          ]),
        );
        cy.injectAxe();
        cy.checkA11y('#haul-fit-panel');

        // One of them alone: the next load, and where to buy it.
        cy.get('[data-testid=haul-fit-carrier-3700000011]').click();
        cy.get('[data-testid=haul-load-3700000012]').should('not.exist');
        cy.get('[data-testid=haul-load-sum]')
          .should('contain.text', '24,660 t')
          .and('contain.text', '1 stop');
        cy.get('#haul-fit-panel .side-panel-body').should(([body]) =>
          expect(body.scrollWidth, "the panel's width").to.be.at.most(
            body.clientWidth,
          ),
        );
        nothingScrollsSideways();
        // More goods than it was sent for, so it can be sent again.
        cy.get('[data-testid=haul-fit-panel] [data-testid=edmc-send]').click();
        const [stop] = told.loads.one.answer.stops;
        cy.get('[data-testid=haul-fit-panel] [data-testid=edmc-sent]')
          .should('contain.text', 'Test Commander One: stop 1 of 2 is next')
          .then(() => {
            const [{ commander, stops }] = kept;
            expect(commander).to.equal('F1000061');
            // The shop, and then the carrier the load is for.
            expect(stops).to.have.length(2);
            expect(stops[0]).to.include({ market_id: stop.station.market_id });
            expect(stops[1]).to.include({ market_id: 3700000011 });
          });

        // Where to buy opens on what the load has found already.
        cy.get('@search.all').then((before) => {
          cy.get('[data-testid=haul-load-where]').click();
          cy.get('#haul-where-panel')
            .should('be.visible')
            .and('contain.text', 'Load 1 for Test Commander One')
            .find('[data-testid=haul-stops] > li')
            .should('have.length', 2)
            .and('contain.text', stop.station.station_name);
          cy.checkA11y('#haul-where-panel');
          cy.get('[data-testid=haul-back-to-loads]').click();
          cy.get('[data-testid=haul-fit-panel]').should('be.visible');
          cy.get('@search.all').should('have.length', before.length);
        });
      });
    });
  }

  for (const width of [1568, 390]) {
    it(`counts a friend's build, tells them what is coming and shares one back, at ${width} wide`, () => {
      cy.viewport(width, 1000);
      cy.fixture('journeys/haul/haul.json').then((answer) => {
        // The recorded answer's second site as a friend's, and what the site
        // would say after each press.
        const [mine, theirs] = answer.builds;
        const friend = 'Test Commander Two';
        const now = {
          helping: false,
          bringing: [] as object[],
          sharing: null as object | null,
        };
        aMemberOpensHaul();
        const inBothLooks = (): void => {
          for (const look of ['hud', 'steel']) {
            cy.document().then((page) => {
              page.documentElement.dataset.look = look;
            });
            cy.checkA11y();
          }
        };
        cy.intercept('PUT', '/api/v1/haul/shared/*/ticked', (request) => {
          now.helping = request.body.ticked;
          request.reply({ statusCode: 204 });
        }).as('ticked');
        cy.intercept('PUT', '/api/v1/haul/builds/*/bringing', (request) => {
          const until = new Date(AN_HOUR_AFTER + 172_800_000).toISOString();
          now.bringing = [{ ...request.body, who: null, until }];
          request.reply({ statusCode: 204 });
        });
        cy.intercept('PUT', '/api/v1/haul/builds/*/share', (request) => {
          now.sharing = { everyone: false, names: [request.body.add] };
          request.reply(now.sharing);
        });
        cy.intercept(
          'GET',
          /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u,
          (request) => {
            request.reply({
              ...answer,
              sharing_ready: true,
              builds: [{ ...mine, sharing: now.sharing }],
              shared: [
                {
                  ...theirs,
                  owner_name: friend,
                  read_by: friend,
                  helping: now.helping,
                  bringing: now.bringing,
                },
              ],
            });
          },
        );
        cy.get('[data-testid=haul-refresh]').click();
        openTheList(width);
        cy.contains('section', 'Shared with me').should(
          'contain.text',
          `${friend}'s build`,
        );
        cy.get('[data-testid=haul-all]').should('contain.text', '1 of 1 build');
        cy.get(`[data-testid=haul-shared-tick-${theirs.market_id}]`).check();
        cy.wait('@ticked');
        cy.get('[data-testid=haul-all]').should(
          'contain.text',
          '2 of 2 builds',
        );

        cy.get(`[data-testid=haul-shared-${theirs.market_id}]`).click();
        const [good] = theirs.needs.goods;
        cy.get('[data-testid=haul-bring-good]').select(good.symbol);
        cy.get('[data-testid=haul-bring-tonnes]').type('90');
        cy.get('[data-testid=haul-bring-say]').click();
        cy.get('[data-testid=haul-on-the-way]').should(
          'contain.text',
          'You are bringing 90 t',
        );
        nothingScrollsSideways();
        cy.injectAxe();
        inBothLooks();

        openTheList(width);
        cy.get(`[data-testid=haul-build-${mine.market_id}]`).click();
        cy.get('[data-testid=haul-share-open]').click();
        cy.get('[data-testid=haul-share-named]').check();
        // As long a name as the game allows, near enough.
        const long = 'Test Commander Longname';
        cy.get('[data-testid=haul-share-name]').type(`${long}{enter}`);
        cy.get('[data-testid=haul-share-said]').should(
          'contain.text',
          `${long} can see it now.`,
        );
        cy.get('#haul-share-panel .side-panel-body').should(([body]) =>
          expect(body.scrollWidth).to.be.at.most(body.clientWidth),
        );
        inBothLooks();
        cy.get('[data-testid=haul-share-panel-close]').click();
        cy.get('[data-testid=haul-share-open]')
          .should('have.focus')
          .and('contain.text', `Shared with ${long}`);
        nothingScrollsSideways();
        // What is said above the goods never lies over their headings.
        cy.get('[data-testid=haul-bring-say]').then(([say]) =>
          cy
            .get('[data-testid=haul-table] thead')
            .should(([head]) =>
              expect(
                head.getBoundingClientRect().top,
                'top of the headings',
              ).to.be.at.least(say.getBoundingClientRect().bottom),
            ),
        );
      });
    });
  }

  it('sets up a carrier in a side panel, beside the goods at a desk and over the whole screen on a phone', () => {
    const panel = '[data-testid=haul-carrier-panel]';
    cy.viewport(1568, 1000);
    aMemberOpensHaul();
    // The goods are what the page opens on: their table starts in the top
    // half of the window, with nothing opened by itself.
    cy.get('[data-testid=haul-table]').should(($table) => {
      expect($table[0].getBoundingClientRect().top).to.be.lessThan(500);
    });
    cy.get(panel).should('not.be.visible');
    cy.get('[data-testid=haul-carrier-open]')
      .should('contain.text', 'Carrier: updated')
      .click();
    cy.get(panel).should('be.visible').contains('Your carrier');
    cy.get('[data-testid=haul-carrier-where]')
      .should('contain.text', 'HR 3635')
      .and('contain.text', 'seen 2 hours ago')
      .and('contain.text', 'Leaves for Shinrarta Dezhra in 15 min')
      .and('contain.text', '2 carrier jumps, about 90 t of tritium')
      .and('contain.text', 'In the tank: 100 t. That is enough.');
    // It keeps to the right: the names of the goods stay in view.
    cy.get(panel).should(($panel) => {
      const box = $panel[0].getBoundingClientRect();
      expect(box.right, 'right edge').to.equal(
        $panel[0].ownerDocument.documentElement.clientWidth,
      );
      expect(box.left, 'left edge').to.be.greaterThan(900);
    });
    cy.injectAxe();
    cy.checkA11y(panel);
    cy.contains(`${panel} button`, /^Close$/).should('have.focus');
    // On a phone it fills the screen.
    cy.viewport(390, 844);
    cy.get(panel).should(($panel) => {
      const box = $panel[0].getBoundingClientRect();
      const page = $panel[0].ownerDocument.documentElement;
      expect(box.left, 'left edge').to.equal(0);
      expect(box.width, 'width').to.equal(page.clientWidth);
      expect(box.height, 'height').to.equal(844);
    });
    cy.checkA11y(panel);
    cy.focused().type('{esc}');
    cy.get(panel).should('not.be.visible');
    cy.get('[data-testid=haul-carrier-open]').should('have.focus');
    // Fill a carrier keeps its last column, what to load, on the screen.
    cy.get('[data-testid=haul-fit-open]').click();
    cy.get('.fit-scroll')
      .scrollIntoView()
      .should('be.visible')
      .should(($table) => {
        expect($table[0].scrollWidth, 'table width').to.be.at.most(
          $table[0].clientWidth,
        );
      });
    cy.checkA11y('[data-testid=haul-fit-panel]');
  });

  it('says what a word at the top means, whole, at the edge of a phone', () => {
    cy.viewport(390, 844);
    aMemberOpensHaul();
    for (const [place, word] of [
      ['.haul-status', 'Plugin'],
      ['[data-testid=haul-trips]', 'Trips left'],
    ]) {
      cy.contains(`${place} button`, word).click();
      cy.get('[role=tooltip]').should(($help) => {
        const box = $help[0].getBoundingClientRect();
        expect(box.left, 'left edge').to.be.at.least(0);
        expect(box.right, 'right edge').to.be.at.most(390);
        // Nothing is drawn over it.
        const page = $help[0].ownerDocument;
        const top = page.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        expect($help[0].contains(top), 'it is on top').to.equal(true);
      });
      cy.contains(`${place} button`, word).click();
      cy.get('[role=tooltip]').should('not.exist');
    }
  });

  it('removes a build that was demolished in the game, in two presses', () => {
    // The game writes nothing when a site is demolished, so the member takes
    // it off the list. The smaller of the two builds is the one to go.
    const GOING = 3963439106;
    const STAYING = 3954301442;
    cy.viewport(1280, 800);
    aMemberOpensHaul();
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const staying = answer.builds.find(
        (build: { market_id: number }) => build.market_id === STAYING,
      );
      const going = answer.builds.find(
        (build: { market_id: number }) => build.market_id === GOING,
      );
      let removed = false;
      // Once it is removed, the site answers with the other build alone.
      cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, (request) =>
        request.reply(
          removed
            ? { ...answer, builds: [staying], together: staying.needs }
            : answer,
        ),
      );
      cy.intercept('DELETE', `/api/v1/haul/builds/${GOING}`, (request) => {
        removed = true;
        request.reply({
          market_id: GOING,
          removed_at: new Date(AN_HOUR_AFTER).toISOString(),
        });
      }).as('removed');
      cy.get('[data-testid=haul-system-select]').select(going.system_id64);
      // The bin is on the build's own card, in view without opening the
      // build or scrolling the page: where the member sees the build.
      cy.get(`[data-testid=haul-build-${GOING}]`).then(($card) => {
        const card = $card[0].getBoundingClientRect();
        cy.get(`[data-testid=haul-remove-${GOING}]`)
          .should('be.visible')
          .then(($bin) => {
            const bin = $bin[0].getBoundingClientRect();
            expect(bin.top, 'the bin is on the card').to.be.at.least(card.top);
            expect(bin.bottom, 'the bin is on the card').to.be.at.most(
              card.bottom,
            );
            expect(bin.right, 'the bin is on the card').to.be.at.most(
              card.right,
            );
            expect(bin.bottom, 'the bin is in the window').to.be.at.most(800);
          });
      });
      // First press: the bin. It asks, under the card, and removes nothing.
      cy.get('[data-testid=haul-remove-yes]').should('not.exist');
      cy.get(`[data-testid=haul-remove-${GOING}]`).click();
      cy.get('[data-testid=haul-remove]')
        .should('be.visible')
        .contains('If you dock there again, it comes back.');
      cy.get('[data-testid=haul-remove-no]').should('have.focus');
      // Second press: it goes, and the page is on what is left.
      cy.get('[data-testid=haul-remove-yes]').should('be.visible').click();
      cy.wait('@removed');
      cy.get(`[data-testid=haul-build-${GOING}]`).should('not.exist');
      cy.get(`[data-testid=haul-build-${STAYING}]`).should('be.visible');
      cy.get('[data-testid=haul-remove]').should('not.exist');
      cy.get('[data-testid=haul-left-total]').should(
        'contain.text',
        `${staying.needs.left_t.toLocaleString('en-GB')} t`,
      );
    });
  });

  it("copies a system's name in one press, and ticks nothing", () => {
    // For the galaxy map: to plot a route, or to set a carrier's destination.
    // The icon sits inside the heading's label, whose box counts the system's
    // builds: a real browser must not tick that box when the icon is pressed.
    cy.viewport(1280, 800);
    aMemberOpensHaul();
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const [build] = answer.builds;
      cy.get('[data-testid=haul-system-select]').select(build.system_id64);
      cy.window().then((page) => {
        cy.stub(page.navigator.clipboard, 'writeText').as('copied').resolves();
      });
      const box = `[data-testid=haul-count-system-${build.system_id64}]`;
      cy.get(box).should('be.checked');
      cy.get(`[data-testid=haul-system-${build.system_id64}] label`)
        .find('[data-testid=copy-text]')
        .should('be.visible')
        .click();
      cy.get('@copied').should('have.been.calledOnceWith', build.system_name);
      // It shows that it worked, and the box is as it was.
      cy.get('.kit-hint').should('have.text', 'Copied');
      cy.get(box).should('be.checked');
    });
  });
});
