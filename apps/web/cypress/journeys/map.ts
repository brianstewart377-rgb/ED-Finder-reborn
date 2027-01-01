import solBox from '../../src/lib/galaxy-map/fixtures/map-systems-sol-box.json';
import {
  aCardOfAnUnknownSystem,
  aMembersNotes,
  aMembersStops,
  claimsAnswer,
  LP_634_1,
  marksStayInTheBrowser,
  nothingHasChanged,
  plansStayInTheBrowser,
  unanswered,
  withoutGraphics,
  noStopsSent,
} from './shared';

// ---------------------------------------------------------------------------
// What a member does on the Map page: their own systems, beside the map. The
// map itself needs a graphics card, so what is looked at here is the panel:
// long lists that scroll inside it, at a desk and on a phone.
//
// The systems are real, from the live site's answer for the space around Sol.
// The member is made up, and so is what they have claimed and visited.
// ---------------------------------------------------------------------------

describe('What a member does on the Map page', () => {
  const systems = solBox.response.systems.slice(0, 20);
  const [first, second] = systems;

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

  function aMemberOnTheMap() {
    cy.intercept({ url: '/api/**' }, (request) => {
      unanswered.push(`${request.method} ${new URL(request.url).pathname}`);
      request.reply({ statusCode: 501, body: {} });
    });
    nothingHasChanged();
    aCardOfAnUnknownSystem();
    claimsAnswer();
    marksStayInTheBrowser();
    cy.intercept('GET', '/api/v1/auth/session', {
      fixture: 'journeys/haul/session-member.json',
    });
    plansStayInTheBrowser();
    noStopsSent();
    aMembersNotes();
    cy.intercept('GET', '/api/v1/haul/carriers*', {
      ready: true,
      carriers: [
        {
          carrier_id: '3700000007',
          callsign: 'AAA-000',
          commander_name: 'Test Pilot',
          system_id64: String(first.id64),
          system_name: first.name,
          seen_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
          place: { x: first.x, y: first.y, z: first.z },
        },
      ],
    });
    cy.intercept('GET', '/api/v1/exobiology/last-seen', {
      system: { id64: String(second.id64), name: second.name },
      seen_at: new Date().toISOString(),
      source: 'plugin',
      place: { x: second.x, y: second.y, z: second.z },
    });
  }

  // fixtures/journeys/flight-log.json is what the site's own code says of a
  // made-up flight between real systems (tests/test_flight_log.py holds the
  // file to the code).
  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [1280, 800, 'hud'],
    [390, 844, 'steel'],
    [390, 844, 'hud'],
  ] as const) {
    it(`reads their flight log a day at a time, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOnTheMap();
      cy.intercept('GET', '/api/v1/haul/colonies', {
        claims_known: true,
        planned: [],
        colonies: [],
      });
      cy.fixture('journeys/flight-log.json').then((story) => {
        cy.intercept('GET', '/api/v1/journal/flight-log/days?*', story.days);
        cy.intercept('GET', /\/flight-log\/days\/\d/u, (request) => {
          const { pathname, searchParams } = new URL(request.url);
          const whose = searchParams.get('commander_id');
          const days = whose ? story.day[whose] : story.everybody;
          request.reply(days[pathname.split('/').pop()!]);
        });
      });
      // The same flight's two trips, one inside the other
      // (tests/test_journal_trips.py holds this file to the code).
      cy.fixture('journeys/trips.json').then((named) => {
        cy.intercept('GET', /\/journal\/trips(\?.*)?$/u, (request) => {
          const whose = new URL(request.url).searchParams.get('commander_id');
          request.reply(named.trips[whose ?? 'everybody']);
        });
        cy.intercept('GET', /\/journal\/trips\/[0-9a-f-]{36}/u, (request) => {
          request.reply(
            named.trip[new URL(request.url).pathname.split('/').pop()!],
          );
        });
      });
      cy.visit('/map', {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
        },
      });
      const openLog = () =>
        width < 900
          ? cy.get('[data-map-log-show]').click()
          : cy.contains('#map-tools button', 'Flight log').click();
      openLog();
      cy.get('[data-flight-sums]').should('contain.text', '72.9 M');
      cy.get('[data-flight-stop]').should('have.length', 7);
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

      // Another day, by the calendar.
      cy.get('[data-flight-date]').click();
      itFits();
      cy.checkA11y('#map-tools');
      cy.get('[aria-label="17 December 2026"]').click();
      cy.get('[data-flight-date]').should('contain.text', '17 Dec 2026');
      cy.get('[data-flight-newer]').click().click();
      cy.get('[data-flight-stop]').should('have.length', 7);

      // A stop, its System page, and back to the same day.
      cy.contains('[data-flight-stop]', 'YU-P d5-18').click();
      cy.get('[data-map-card]')
        .should('contain.text', '19:14, Test Pilot, 8 first discoveries')
        .contains('a', 'System page')
        .should('have.attr', 'href', '/system?system=630496135763');
      if (width < 900) openLog();

      // Naming a trip from the day, and one that is there already.
      cy.contains('button', 'Start a trip here').click();
      cy.get('[data-trip-form]').should('be.visible');
      itFits();
      cy.checkA11y('#map-tools');
      cy.contains('[data-trip-form] button', 'Cancel').click();
      cy.contains('[data-flight-trip]', 'Carina, the long way').click();
      cy.get('[data-trip-came]').should('contain.text', 'at least 3 visited');
      cy.get('[data-trip-sums]')
        .should('contain.text', 'And 47 light years on a carrier')
        .and('contain.text', 'First discoveries');
      itFits();
      cy.checkA11y('#map-tools');
      cy.contains('button', 'All trips').click();
      cy.get('[data-trip]').should('have.length', 2);
      itFits();
      cy.checkA11y('#map-tools');
      cy.contains('.kit-switch-row button', 'Days').click();
      cy.get('[data-flight-sums]').should('contain.text', '72.9 M');

      // All of theirs at first, each stop with whose it is; then one's.
      cy.get('[data-flight-whose]')
        .should('have.length', 7)
        .first()
        .should('have.text', 'Test Pilot');
      cy.contains('.commander-switch button', 'Second Pilot').click();
      cy.get('[data-flight-date]').should('contain.text', '30 Nov 2026');
      cy.get('[data-flight-death]')
        .scrollIntoView()
        .should('be.visible')
        .and('contain.text', 'You died here at 13:31. Lost unsold: 1 sample');
      itFits();
      cy.checkA11y('#map-tools');
      cy.location('search').should('eq', '?log=latest');
    });
  }

  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const) {
    it(`looks through their colonies and what is still to scan, ${width} wide`, () => {
      cy.viewport(width, height);
      aMemberOnTheMap();
      cy.intercept('GET', '/api/v1/haul/colonies', {
        claims_known: true,
        planned: [],
        colonies: systems.map((one) => ({
          system_id64: String(one.id64),
          system_name: one.name,
          place: { x: one.x, y: one.y, z: one.z },
          claimed_at: '2026-11-14T01:51:22Z',
          building: 1,
          complete: 2,
          left_t: 830,
        })),
      }).as('colonies');
      cy.intercept('POST', '/api/v1/journal/systems/history', {
        systems: [],
        bodies_on_record: { [String(first.id64)]: 40 },
      }).as('history');
      cy.visit('/map', { onBeforeLoad: withoutGraphics });
      cy.wait('@colonies');
      const openPanel = () => {
        if (width < 900) cy.contains('button', 'Search and layers').click();
      };
      openPanel();
      // Every layer is one line, and at a desk all of them are in the window.
      cy.get('[data-layer-switch=colonies]').should('contain.text', '20');
      if (width > 900)
        cy.get('#map-tools').should(([panel]) =>
          expect(panel.scrollHeight, 'the panel').to.be.at.most(
            panel.clientHeight,
          ),
        );
      cy.get('[data-layer-details=colonies]').click();
      cy.get('[data-map-list=colonies] [data-map-pick]').should(
        'have.length',
        20,
      );
      // The lists scroll inside the panel: the page stays the window's size.
      const theWindowIsTheWholePage = () =>
        cy.window().should((page) => {
          const { scrollWidth, scrollHeight } = page.document.documentElement;
          expect(scrollWidth, 'width of the page').to.be.at.most(width);
          expect(scrollHeight, 'height of the page').to.be.at.most(height);
        });
      theWindowIsTheWholePage();
      cy.injectAxe();
      cy.checkA11y('#map-tools');

      // One of them, and what is still to scan around it. The map cannot
      // draw here, so no stars are asked for: the colony itself is listed.
      cy.contains('[data-map-pick]', first.name).click();
      cy.get('[data-map-card]').within(() => {
        cy.contains('Your colony');
        cy.contains('Your carrier · AAA-000, Test Pilot · seen 2 hours ago');
        cy.contains('a', 'Haul').should(
          'have.attr',
          'href',
          `/build/haul?system=${first.id64}`,
        );
        cy.contains('button', 'Show the stars around it').click();
      });
      openPanel();
      cy.get('[data-layer-switch=been]').click();
      cy.get('[data-layer-details=been]').click();
      cy.wait('@history')
        .its('request.body')
        .should('deep.equal', { systems: [String(first.id64)] });
      cy.get('[data-map-list=been] [data-map-pick]')
        .should('have.length', 1)
        .and('contain.text', 'not in your journals')
        .and('contain.text', '40 bodies on record');
      cy.checkA11y('#map-tools');
      theWindowIsTheWholePage();
    });
  }

  // The systems and where they are: the site's own answer for the space round
  // Eta Carinae (tests/test_exobiology.py holds the file to the code), and
  // where to sell from there (tests/test_to_sell.py).
  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [929, 900, 'hud'],
    [390, 844, 'hud'],
  ] as const) {
    it(`plans a trip and sends it to EDMC, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOnTheMap();
      const pilot = {
        journal_fid: 'F1000001',
        commander_name: 'Test Commander One',
      };
      const sent = aMembersStops([pilot]);
      cy.intercept('GET', '/api/v1/haul/colonies', {
        claims_known: true,
        planned: [],
        colonies: [],
      });
      // No journals: a trip can be planned without any.
      cy.intercept('GET', '/api/v1/journal/flight-log/days?*', {
        commanders: [
          {
            commander_id: '00000000-0000-0000-0000-000000000065',
            journal_fid: pilot.journal_fid,
            name: pilot.commander_name,
            days: [],
          },
        ],
        time_zone: 'Europe/London',
      });
      // Sending it starts it in the flight log, as the site does it
      // (tests/test_my_route.py). What came of it is the recorded trip's.
      const flown: Record<string, unknown>[] = [];
      cy.intercept('PUT', '/api/v1/route', ({ body }) => {
        if (body.starts)
          flown.push({
            trip_id: '00000000-0000-4000-8000-000000000046',
            commander_id: '00000000-0000-0000-0000-000000000065',
            journal_fid: pilot.journal_fid,
            name: 'Round Carina',
            first_day: body.starts.first_day,
            last_day: null,
            planned: body.starts.planned,
          });
      });
      cy.intercept('GET', /\/journal\/trips(\?.*)?$/u, (request) =>
        request.reply({ ready: true, trips: flown }),
      );
      cy.intercept('POST', '/api/v1/journal/trips/*/end', (request) => {
        expect(request.body).to.deep.equal({
          system_id64: '2957217181161',
          time_zone: 'Europe/London',
        });
        flown[0].last_day = flown[0].first_day;
        request.reply(flown[0]);
      });
      cy.fixture('journeys/trips.json').then(({ trip }) => {
        const [came] = Object.values(trip as Record<string, object>).filter(
          (one) => (one as { stops_planned: unknown }).stops_planned !== null,
        );
        cy.intercept('GET', /\/journal\/trips\/[0-9a-f-]{36}/u, (request) =>
          request.reply({ ...came, trip: flown[0] }),
        );
      });
      cy.intercept('GET', '/api/v1/exobiology/where-to-sell?near=*', {
        fixture: 'journeys/exobiology-where-to-sell.json',
      });
      const id = '00000000-0000-4000-8000-000000000059';
      cy.fixture('journeys/exobiology-near-eta-carinae.json').then((found) => {
        const { places, start } = found;
        // Where the station is, by the galaxy data.
        places['2957217181161'] = { x: 6497.40625, y: -638.625, z: 5278.8125 };
        const systems = found.stops
          .slice(0, 8)
          .map(({ system }: { system: { id64: string; name: string } }) => ({
            system_id64: system.id64,
            system: system.name,
          }));
        cy.intercept('GET', '/api/v1/exobiology/last-seen', {
          system: start,
          seen_at: new Date().toISOString(),
          source: 'plugin',
          longest_jump: { ly: 20, at: new Date().toISOString() },
          place: places[start.id64],
        });
        aMembersNotes([
          {
            system_id64: systems[7].system_id64,
            system_name: systems[7].system,
            place: null,
            bookmarked: true,
            note: 'Two moons near the ring',
            changed_at: new Date().toISOString(),
          },
        ]);
        let trip: Record<string, unknown> | null = null;
        cy.intercept('GET', '/api/v1/trips-ahead', (request) =>
          request.reply({ ready: true, trips: trip ? [trip] : [], places }),
        );
        cy.intercept('POST', '/api/v1/trips-ahead', (request) => {
          trip = {
            ...request.body,
            // As if they had been added one by one.
            stops: systems.slice(0, 7),
            trip_id: id,
            version: 1,
            changed_at: new Date().toISOString(),
          };
          request.reply({ saved: true, now: trip, places });
        });
        cy.intercept('PUT', `/api/v1/trips-ahead/${id}`, (request) => {
          const { was, ...plan } = request.body;
          expect(was, 'the version it was changed from').to.equal(
            trip!.version,
          );
          trip = { ...trip, ...plan, version: was + 1 };
          request.reply({ saved: true, now: trip, places });
        }).as('kept');
        cy.intercept('DELETE', `/api/v1/trips-ahead/${id}`, (request) => {
          trip = null;
          request.reply(204);
        });
        cy.intercept('GET', '/api/local/autocomplete?*', {
          results: [
            {
              id64: systems[7].system_id64,
              name: systems[7].system,
              ...places[systems[7].system_id64],
            },
          ],
        });
      });

      cy.visit('/map?log=planned', {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
        },
      });
      if (width < 901) cy.get('[data-map-log-show]').click();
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
      cy.get('[data-planned-empty]').should('be.visible');
      itFits();
      cy.injectAxe();
      cy.checkA11y('#map-tools');
      cy.get('[data-planned-new]').click();
      cy.get('[data-planned-name]').clear();
      cy.get('[data-planned-name]').type('Round Carina{enter}');
      cy.wait('@kept');
      cy.get('[data-planned-stop]').should('have.length', 7);
      cy.get('[data-planned-whole]').should('contain.text', 'jumps');
      itFits();
      cy.checkA11y('#map-tools');

      // One more by its name, then all of them in order, and one by hand.
      cy.get('#system-search').type('Bleia');
      cy.get('#system-suggestions [role=option]').first().click();
      cy.get('[data-planned-stop]').should('have.length', 8);
      // What they wrote about it in Bookmarks comes along.
      cy.get('[data-planned-stop]')
        .last()
        .should('contain.text', 'Two moons near the ring');
      // And a line of their own at the first one.
      cy.get('[data-planned-stop]').first().find('[data-write]').click();
      cy.focused().type('Land by the lake, on the day side');
      itFits();
      cy.checkA11y('#map-tools');
      cy.focused().type('{enter}');
      cy.get('[data-planned-stop]')
        .first()
        .should('contain.text', 'Land by the lake, on the day side');
      cy.focused().should('have.attr', 'data-write');
      cy.get('[data-planned-order]').click();
      cy.get('[data-planned-said]').should('contain.text', 'instead of');
      cy.get('[data-planned-undo]').should('be.visible');
      cy.get('[data-planned-stop]').eq(1).find('.name button').as('second');
      cy.get('@second')
        .invoke('text')
        .then((name) => {
          // The rows are where they go, and not on their way there.
          cy.get('[data-planned-stop]').should((rows) =>
            expect(
              rows.toArray().flatMap((row) => row.getAnimations()),
            ).to.have.length(0),
          );
          // Dragged over the first one, and seen there before it is let go.
          cy.get(`[aria-label="Move ${name}"]`).then(([handle]) => {
            const { left, top } = handle.getBoundingClientRect();
            const at = (y: number) => ({
              pointerId: 1,
              isPrimary: true,
              button: 0,
              clientX: left + 5,
              clientY: y,
              bubbles: true,
            });
            const page = handle.ownerDocument.defaultView!;
            const first = handle.ownerDocument.querySelector(
              '[data-planned-stop]',
            )!;
            const over = first.getBoundingClientRect().top + 2;
            handle.dispatchEvent(
              new page.PointerEvent('pointerdown', at(top + 5)),
            );
            page.dispatchEvent(new page.PointerEvent('pointermove', at(over)));
            page.dispatchEvent(new page.PointerEvent('pointerup', at(over)));
          });
          cy.focused().should('have.attr', 'aria-label', `Move ${name}`);
          cy.get('[data-planned-stop]').first().should('contain.text', name);
        });

      // It ends where samples are sold, and goes to EDMC.
      cy.get('[data-planned-sell]').click();
      cy.get('[data-planned-choice]').should('contain.text', 'Your own port');
      itFits();
      cy.contains('[data-planned-choice] p', 'The Pipework')
        .contains('button', 'End here')
        .click();
      cy.get('[data-planned-stop]')
        .should('have.length', 9)
        .last()
        .should('contain.text', 'Sell samples at The Pipework')
        .and('contain.text', 'jumps');
      cy.get('[data-planned-ends]').should('be.checked');
      cy.get('[data-planned-start]').should('be.checked');
      cy.get('[data-planned-edmc] [data-testid=edmc-send]').click();
      cy.get('[data-planned-edmc]').should(
        'contain.text',
        'In EDMC: stop 1 of 9 is next.',
      );
      cy.then(() => {
        expect(sent[0]).to.include({ kind: 'trip', done: 0 });
        expect(
          (sent[0].stops as { words?: string }[]).flatMap(({ words }) =>
            words && !words.startsWith('Sell ') ? [words] : [],
          ),
          'their own lines',
        ).to.have.members([
          'Land by the lake, on the day side',
          'Two moons near the ring',
        ]);
      });
      // One trip: it is in the flight log by the same press.
      cy.get('[data-in-the-log=going]').should(
        'contain.text',
        'in the flight log since',
      );
      cy.get('[data-planned-start]').should('not.exist');
      itFits();
      cy.checkA11y('#map-tools');

      cy.contains('button', 'All planned trips').click();
      cy.get('[data-planned-trip]')
        .should('contain.text', 'Round Carina')
        .and('contain.text', '9 systems')
        .and('contain.text', 'In EDMC')
        .click();

      // They fly it, and after the last stop it is asked whether it ends here.
      for (let stop = 2; stop <= 9; stop += 1) {
        cy.get('[data-planned-edmc] [data-testid=route-next]').click();
        cy.get('[data-planned-edmc]').should(
          'contain.text',
          `stop ${stop} of 9 is next.`,
        );
      }
      cy.get('[data-end-trip]').should('not.exist');
      cy.get('[data-planned-edmc] [data-testid=route-next]').click();
      cy.get('[data-end-trip]').should('contain.text', 'End the trip here?');
      itFits();
      cy.checkA11y('#map-tools');
      cy.contains('[data-end-trip] button', 'End it').click();
      cy.get('[data-end-trip]').should('not.exist');
      cy.get('[data-in-the-log=ended]').should(
        'contain.text',
        '4 stops planned, at least 3 visited, at least 105 M sampled',
      );
      itFits();
      cy.get('[data-planned-remove]').click();
      cy.contains('[data-planned-delete] button', 'Delete trip').click();
      cy.get('[data-planned-empty]').should('be.visible');
      cy.location('search').should('eq', '?log=planned');
    });
  }

  // From Eta Carinae by a stop 46 ly off to the station, 3,201 ly in all. What
  // is worth a stop on the way is the answer of the site's own code for the
  // real systems there (tests/test_on_the_way.py holds the file to it): twelve
  // in the first piece, and nothing anybody has reported in the second.
  for (const [width, height, look] of [
    [1568, 1000, 'hud'],
    [390, 844, 'steel'],
  ] as const) {
    it(`finds what is worth a stop on the way, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOnTheMap();
      aMembersStops();
      cy.intercept('GET', '/api/v1/haul/colonies', {
        claims_known: true,
        planned: [],
        colonies: [],
      });
      cy.intercept('GET', '/api/v1/journal/flight-log/days?*', {
        commanders: [],
        time_zone: 'Europe/London',
      });
      const id = '00000000-0000-4000-8000-000000000059';
      const way = ['11304103', '371145512098', '2957217181161'];
      const places: Record<string, unknown> = {
        [way[1]]: { x: 7375.75, y: -75.96875, z: 2301.46875 },
        [way[2]]: { x: 6497.40625, y: -638.625, z: 5278.8125 },
      };
      let trip = {
        trip_id: id,
        name: 'Home by the long way',
        version: 1,
        changed_at: new Date().toISOString(),
        ends_there: true,
        stops: [
          { system_id64: way[1], system: 'NGC 3324 Sector WU-F c11-1' },
          { system_id64: way[2], system: 'NGC 5315 Sector PD-S b4-1' },
        ],
      };
      cy.intercept('GET', '/api/v1/exobiology/last-seen', {
        system: { id64: way[0], name: 'Eta Carinae' },
        seen_at: new Date().toISOString(),
        source: 'plugin',
        longest_jump: { ly: 60, at: new Date().toISOString() },
        place: { x: 7339.25, y: -84.625, z: 2327.6875 },
      });
      cy.intercept('GET', '/api/v1/trips-ahead', (request) =>
        request.reply({ ready: true, trips: [trip], places }),
      );
      cy.intercept('PUT', `/api/v1/trips-ahead/${id}`, (request) => {
        const { was, ...plan } = request.body;
        trip = { ...trip, ...plan, version: was + 1 };
        request.reply({ saved: true, now: trip, places });
      }).as('kept');
      cy.fixture('journeys/exobiology-on-the-way.json').then((pieces) => {
        Object.assign(places, pieces[0].places);
        cy.intercept('GET', '/api/v1/exobiology/on-the-way?*', (request) => {
          const { searchParams } = new URL(request.url);
          expect(searchParams.getAll('way')).to.deep.equal(way);
          const from = Number(searchParams.get('from_ly'));
          request.reply(
            pieces.find((one: { from_ly: number }) => one.from_ly === from),
          );
        });
      });
      cy.visit(`/map?log=planned-${id}`, {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
        },
      });
      if (width < 901) cy.get('[data-map-log-show]').click();
      cy.get('[data-worth-a-stop]').click();
      cy.get('[data-testid=worth-a-stop]').as('panel').should('be.visible');
      cy.get('[data-way-found]').should(
        'have.text',
        '16 planets in 10 systems so far',
      );
      cy.get('@panel')
        .should('contain.text', '500 of 3,201 ly')
        .and('contain.text', 'only 14 systems near this much of the way')
        .and('contain.text', 'You flew past on 19 December 2026');
      cy.get('[data-way-stop]').should('have.length', 10);
      cy.injectAxe();
      const itFits = () => {
        cy.window().should((page) =>
          expect(
            page.document.documentElement.scrollWidth,
            'width of the page',
          ).to.be.at.most(width),
        );
        cy.get('.side-panel-body').should(([body]) =>
          expect(body.scrollWidth, 'width of the panel').to.be.at.most(
            body.clientWidth,
          ),
        );
        cy.checkA11y('#worth-a-stop');
      };
      itFits();

      // The best paid goes between the two stops, and can be taken off again.
      cy.get('[data-way-stop]').first().as('best');
      cy.get('@best').contains(/About 2\.7\sly more/u);
      cy.get('@best').find('[data-way-add]').click();
      cy.wait('@kept');
      cy.get('@best')
        .should('contain.text', 'Stop 2 of your trip')
        .find('[data-way-add]')
        .should('have.text', 'Take off')
        .and('have.focus');

      cy.get('[data-way-next]').click();
      cy.get('@panel').should('contain.text', '1,000 of 3,201 ly');
      itFits();
      cy.get('[data-testid=worth-a-stop-close]').click();
      cy.get('[data-worth-a-stop]').should('have.focus');
      cy.get('[data-planned-stop]')
        .should('have.length', 3)
        .eq(1)
        .should('contain.text', 'Bleia Eork VJ-P b39-1')
        .and('contain.text', '208 M on average');
    });
  }

  // fixtures/journeys/exploring.json is what the site's own code says of a made-up
  // evening among real systems (tests/test_journal_on_map.py).
  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [1280, 800, 'hud'],
    [390, 844, 'hud'],
  ] as const)
    it(`sees where they flew and what is worth going back for, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOnTheMap();
      cy.intercept('GET', '/api/v1/journal/on-map?*', (request) => {
        request.reply({ fixture: 'journeys/exploring.json' });
      }).as('way');
      // The site's answer round Sol, from real systems (tests/test_rare_stars.py).
      cy.fixture('journeys/rare-stars.json').then(({ near }) =>
        cy.intercept('GET', '/api/v1/rare-stars?*', near).as('rare'),
      );
      // Whether one of their PCs sends no exploration.
      cy.intercept('GET', '/api/v1/plugin/keys', []);
      cy.visit('/map?view=exploring', {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
        },
      });
      const openPanel = () => {
        if (width < 900) cy.contains('button', 'Key and list').click();
      };
      openPanel();
      cy.get('[data-testid=map-light-years]').should('contain.text', '282');
      cy.get('[data-map-many=first]').should('have.text', '2');
      cy.contains('#map-tools h2', 'Worth going back for');
      cy.wait('@rare');
      cy.get('[data-map-many=rare]').should('have.text', '2');
      cy.get('[data-testid=map-nearest-rare]').should(
        'contain.text',
        'LP 634-1',
      );
      // The keys of the views, and of the map as a whole, each with all of its name.
      cy.get('#map-tools [data-map-view]')
        .should('have.length', 6)
        .each(($key) =>
          expect($key[0].scrollWidth, $key.text()).to.be.at.most(
            $key[0].clientWidth,
          ),
        );
      const itFits = () => {
        cy.get('#map-tools').should(([panel]) =>
          expect(panel.scrollWidth, 'width of the panel').to.be.at.most(
            panel.clientWidth,
          ),
        );
        cy.window().should((page) => {
          const { scrollWidth, scrollHeight } = page.document.documentElement;
          expect(scrollWidth, 'width of the page').to.be.at.most(width);
          expect(scrollHeight, 'height of the page').to.be.at.most(height);
        });
      };
      itFits();
      cy.injectAxe();
      cy.checkA11y('#map-tools');

      cy.contains('#map-tools button', 'A trip').click();
      cy.location('search').should('contain', 'span=00000000-');
      cy.contains('label', 'Which trip')
        .find('select')
        .find(':selected')
        .should('have.text', 'Out to Eta Carinae, still going');
      cy.get('@way.all').should('have.length', 2);
      itFits();
      cy.checkA11y('#map-tools');

      cy.get('#map-tools [data-map-sign=map-it]')
        .click()
        .should('have.attr', 'aria-checked', 'false');
      cy.get('#map-tools ol [data-map-pick]')
        .first()
        .should('contain.text', '3 of 11 bodies left to find')
        .click();
      cy.get('[data-map-card]')
        .should('contain.text', '3 of 11 bodies left to find')
        .and('contain.text', 'Not in the journals you have uploaded.');
      cy.checkA11y('[data-map-card]');
      itFits();
    });

  // Whether a system can be claimed and from where is the site's own answer for real
  // ones (fixtures/journeys/can-claim.json). Whose the colonies are is made up.
  for (const [width, height, look] of [
    [1568, 1000, 'hud'],
    [1280, 800, 'steel'],
    [390, 844, 'steel'],
  ] as const)
    it(`sees where they can claim next, and goes and claims it, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOnTheMap();
      const commanders = [
        {
          journal_fid: 'F1000011',
          commander_name: 'Test Commander One',
        },
        {
          journal_fid: 'F1000013',
          commander_name: 'Test Commander Two',
        },
      ];
      aMembersStops(commanders);
      const day = (days: number) =>
        new Date(Date.now() + days * 86_400_000).toISOString();
      const own = systems.slice(0, 2);
      cy.intercept('GET', '/api/v1/haul/colonies*', {
        claims_known: true,
        planned: [],
        my_commanders: commanders,
        colonies: own.map((one, n) => ({
          system_id64: String(one.id64),
          system_name: one.name,
          place: { x: one.x, y: one.y, z: one.z },
          claimed_at: day(-40 + 29 * n),
          building: 1,
          complete: n ? 0 : 2,
          left_t: 8_297,
          sells_claims: n === 0,
          journal_fids: ['F1000011'],
        })),
      });
      cy.intercept('GET', '/api/v1/haul/sites', {
        my_commanders: commanders,
        claims: [
          {
            system_id64: String(own[1].id64),
            system_name: own[1].name,
            journal_fid: 'F1000011',
            claimed_at: day(-11),
            first_port: 'building',
            due_at: day(17),
          },
        ],
        sites: [
          {
            market_id: 4_300_000_201,
            read_at: day(0),
            system_id64: String(own[1].id64),
            system_name: own[1].name,
            site_name: 'Test Landing',
            progress: 0.62,
            state: 'building',
            left_t: 8_297,
          },
        ],
      });
      cy.visit('/map?view=colonies', {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
          page.sessionStorage.setItem(
            'ed-finder:results-for-map:v1',
            JSON.stringify({
              pathname: '/find',
              search: '',
              title: 'Near Sol',
              systems: [
                {
                  id64: LP_634_1,
                  name: 'LP 634-1',
                  x: -23.34,
                  y: -9.78,
                  z: 28.19,
                  star: 'M',
                },
              ],
            }),
          );
        },
      });
      if (width < 900) cy.contains('button', 'Key and list').click();
      cy.contains('Test Commander Two can claim now');
      cy.get('[data-testid=map-claim-today]').should('contain.text', '1');
      cy.get('[data-testid=map-first-port-due]').should(
        'contain.text',
        '17 days',
      );
      const itFits = () => {
        cy.get('#map-tools').should(([panel]) =>
          expect(panel.scrollWidth, 'width of the panel').to.be.at.most(
            panel.clientWidth,
          ),
        );
        cy.window().should((page) => {
          const { scrollWidth, scrollHeight } = page.document.documentElement;
          expect(scrollWidth, 'width of the page').to.be.at.most(width);
          expect(scrollHeight, 'height of the page').to.be.at.most(height);
        });
      };
      itFits();
      cy.injectAxe();
      cy.checkA11y('#map-tools');
      cy.contains('#map-tools summary', 'all your commanders').click();
      cy.contains('#map-tools .commander-switch button', 'Commander One');
      itFits();
      cy.checkA11y('#map-tools');

      cy.get('#map-tools ol.next [data-map-pick]')
        .first()
        .should('contain.text', 'LP 634-1')
        .click();
      cy.get('[data-map-card]')
        .should('contain.text', 'Test Commander Two can claim it now')
        .and('contain.text', 'buy the claim here')
        .and('contain.text', 'What a port here would open');
      cy.checkA11y('[data-map-card]');
      itFits();
      cy.contains('[data-map-card] button', 'Go and claim it').click();
      cy.contains('[data-map-card]', 'Next in EDMC for Test Commander Two');
    });

  // The stops, their systems and stations are real; what is bought there, the builds
  // and the carriers are made up.
  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [1280, 800, 'hud'],
    [390, 844, 'hud'],
  ] as const)
    it(`sees what to buy next, and where their carriers are, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aMemberOnTheMap();
      const pilot = {
        journal_fid: 'F1000011',
        commander_name: 'Test Commander One',
      };
      aMembersStops([pilot]);
      const minutes = (many: number) =>
        new Date(Date.now() + many * 60_000).toISOString();
      const needs = (left_t: number) => ({
        goods: [],
        left_t,
        to_buy_t: left_t,
        trips: null,
        delivered: [],
      });
      cy.intercept('GET', '/api/v1/haul/colonies*', {
        claims_known: true,
        colonies: [],
        planned: [],
      });
      cy.intercept('GET', '/api/v1/haul', {
        builds: [
          {
            market_id: 4_300_000_201,
            read_at: minutes(-60),
            system_id64: String(first.id64),
            system_name: first.name,
            site_name: 'Test Landing',
            progress: 0.62,
            needs: needs(8_297),
          },
        ],
        together: needs(8_297),
        carriers: [
          {
            carrier_id: '3700000007',
            callsign: 'AAA-000',
            counted_t: 0,
            aboard_t: 3_360,
            capacity_t: 24_660,
            goods: {},
          },
        ],
      });
      cy.visit('/map?buy=load', {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
          page.sessionStorage.setItem(
            'ed-finder:stations-for-map:v1',
            JSON.stringify({
              account: '00000000-0000-4000-8000-000000000001',
              search: 'load',
              buying: {
                searchedAt: minutes(-20),
                changed: false,
                marketsAsOf: null,
                withinLy: 150,
                build: null,
                from: null,
                goods: 2,
                left: [],
                stations: [
                  {
                    market: 1,
                    name: 'Davy Terminal',
                    id64: '2037701937507',
                    system: 'Deriv-Dar',
                    goods: [
                      { name: 'CMM Composite', tonnes: 3868, short: false },
                      {
                        name: 'Ceramic Composites',
                        tonnes: 1216,
                        short: false,
                      },
                      {
                        name: 'Insulating Membrane',
                        tonnes: 487,
                        short: false,
                      },
                    ],
                  },
                  {
                    market: 2,
                    name: 'Crosby Agricultural Hub',
                    id64: '1109989017963',
                    system: 'Alioth',
                    goods: [{ name: 'Water', tonnes: 996, short: false }],
                  },
                ].map((one, n) => ({
                  distanceLy: 10,
                  arrivalLs: 2297,
                  pad: 'L',
                  updatedAt: minutes(-180),
                  old: false,
                  stop: n + 1,
                  enoughOf: null,
                  ...one,
                })),
                places: {
                  '2037701937507': { x: -4.47, y: 11, z: -82.72 },
                  '1109989017963': { x: -33.66, y: 72.47, z: -20.66 },
                },
              },
            }),
          );
        },
      });
      if (width < 900) cy.contains('button', 'Key and list').click();
      cy.get('[data-testid=map-to-buy]').should('contain.text', '6,567 t');
      cy.get('#map-tools ol.next')
        .first()
        .find('[data-map-pick]')
        .should('have.length', 2)
        .last()
        .should('contain.text', 'Crosby Agricultural Hub')
        .and('contain.text', 'Alioth · 2,297 ls');
      cy.get('[data-map-note=carrier]').should(
        'contain.text',
        'Tell ED-Finder where my fleet carrier is',
      );
      const itFits = () => {
        cy.get('#map-tools').should(([panel]) =>
          expect(panel.scrollWidth, 'width of the panel').to.be.at.most(
            panel.clientWidth,
          ),
        );
        cy.window().should((page) => {
          const { scrollWidth, scrollHeight } = page.document.documentElement;
          expect(scrollWidth, 'width of the page').to.be.at.most(width);
          expect(scrollHeight, 'height of the page').to.be.at.most(height);
        });
      };
      itFits();
      cy.injectAxe();
      cy.checkA11y('#map-tools');
      cy.contains('#map-tools summary', 'Every carrier and build').click();
      cy.contains('#map-tools [data-map-pick]', 'AAA-000').click();
      cy.get('[data-map-card]')
        .should('contain.text', '21,300 t free')
        .and('contain.text', '8,297 t to bring');
      cy.checkA11y('[data-map-card]');
      itFits();
      if (width > 900) {
        // Every layer is one press away, with what it had.
        cy.contains('#map-tools button', 'All layers').click();
        cy.get('[data-buying-stop]').should('have.length', 2);
      }
    });
});
