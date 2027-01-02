import {
  AN_HOUR_AFTER,
  aMembersMarks,
  aMembersNotes,
  aMembersStops,
  aMembersTrips,
  aSignedOutVisitor,
  byKeyboard,
  codexPictures,
  lastSeenIn,
  noStopsSent,
  nothingScrollsSideways,
  placesToSell,
  plansStayInTheBrowser,
  somethingChanged,
  unanswered,
  visit,
  whatLivesIn,
} from './shared';

// ---------------------------------------------------------------------------
// What a member does on the Exobiology page, at a desk and on a phone.
//
// The answers played back (fixtures/journeys/exobiology-near-eta-carinae.json
// and exobiology-high-value.json) are the ones the site's own code gives for
// real systems, as Spansh recorded them on 22 December 2026
// (tests/test_exobiology.py holds the files to the code). The member is made
// up, and so is their having last been seen there. The second answer is about
// another place than the one asked for.
// ---------------------------------------------------------------------------

function aMemberOnExobiology(
  seen: Record<string, unknown> = {},
  marks: () => void = () => {},
  /** What else the site says of them, before the page is opened. */
  besides: () => void = () => {},
): ReturnType<typeof aMembersTrips> {
  aSignedOutVisitor();
  marks();
  cy.intercept('GET', '/api/v1/auth/session', {
    fixture: 'journeys/haul/session-member.json',
  });
  plansStayInTheBrowser();
  aMembersNotes();
  cy.intercept('GET', '/api/v1/exobiology/last-seen', {
    body: {
      system: { id64: '11304103', name: 'Eta Carinae' },
      seen_at: '2026-12-21T20:00:00Z',
      source: 'journal',
      ...seen,
    },
  });
  cy.intercept('GET', '/api/v1/exobiology/targets*', {
    fixture: 'journeys/exobiology-near-eta-carinae.json',
  }).as('targets');
  whatLivesAtATarget();
  // What the site's own code says of real journal lines, most of them moved to
  // another time and place (tests/test_my_samples.py).
  cy.intercept('GET', '/api/v1/exobiology/my-samples', {
    fixture: 'journeys/exobiology-my-samples.json',
  });
  placesToSell();
  noStopsSent();
  const trips = aMembersTrips();
  besides();
  visit('/exobiology');
  return trips;
}

/** While they are at one of the targets the page asks about that system alone: the
 * same planets as in the list (tests/test_in_system.py). `sampled`: those systems
 * where they have sampled all of it by then. */
function whatLivesAtATarget(sampled: () => string[] = () => []): void {
  cy.fixture('journeys/exobiology-near-eta-carinae.json').then((found) =>
    whatLivesIn(
      (id: string) =>
        found.stops.find(
          (stop: { system: { id64: string } }) => stop.system.id64 === id,
        ),
      (id) => (sampled().includes(id) ? '2026-12-21T21:00:00Z' : null),
    ),
  );
}

/** "I sold or lost it all" of the first commander: only what the second one
 * has is left, until it is taken back. */
function theSiteTakesTheirWord(): void {
  cy.fixture('journeys/exobiology-my-samples.json').then((kept) => {
    const [, first, second] = kept.holdings;
    const gone = {
      ...first,
      said_empty_at: new Date().toISOString(),
      samples: [],
      unfinished: [],
      samples_total: 0,
      samples_cr: 0,
      scans: { ...first.scans, bodies: 0, systems: 0, mapped: 0, worth_cr: 0 },
      total_cr: 0,
    };
    const together = { ...second, commander: null, journal_fid: null };
    cy.intercept('POST', '/api/v1/exobiology/nothing-on-board', (request) => {
      expect(request.body.journal_fid).to.equal(first.journal_fid);
      request.reply(
        request.body.nothing
          ? { ...kept, holdings: [together, gone, second] }
          : kept,
      );
    });
  });
}

function aMemberFindsTargets(): ReturnType<typeof aMembersTrips> {
  const trips = aMemberOnExobiology();
  cy.get('#exo-start').should('have.value', 'Eta Carinae');
  cy.get('#exo-range').type('30');
  cy.get('#exo-species')
    .should('have.value', 'high-value')
    .select('Stratum Tectonicas');
  cy.contains('button', 'Find targets').click();
  cy.wait('@targets').then(({ request }) => {
    expect(new URL(request.url).search).to.equal(
      '?system=11304103&radius_ly=50&jump_range_ly=30&species=stratum-tectonicas',
    );
  });
  cy.get('[data-testid=exo-row]').should('have.length', 14);
  return trips;
}

describe('What a member does on the Exobiology page', () => {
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

  it('finds targets, looks at one, and works down the list', () => {
    cy.viewport(1568, 900);
    aMemberFindsTargets();
    cy.injectAxe();
    cy.checkA11y();
    cy.get('[data-testid=exo-next]').should(
      'contain.text',
      'NGC 3324 Sector WU-F c11-1',
    );
    cy.get('[data-testid=exo-open]').first().click();
    cy.get('[data-testid=exo-panel]')
      .should('be.visible')
      .and('contain.text', 'Why this one')
      .and('contain.text', 'Before you land');
    cy.checkA11y();
    cy.get('[data-testid=exo-panel]').contains('button', 'Done').click();
    cy.get('[data-testid=exo-panel]').should('not.exist');
    // Its system has other planets, so it is still the next stop.
    cy.get('[data-testid=exo-next]')
      .should('contain.text', 'NGC 3324 Sector WU-F c11-1')
      .and('contain.text', 'Planet A 2')
      .and('not.contain.text', 'Planet A 4');
    // One button, in one place: copy, then done and on to the next.
    cy.get('[data-testid=exo-go]').click();
    cy.get('[data-testid=exo-go]')
      .should('contain.text', 'Done, copy the next')
      .click();
    cy.get('[data-testid=exo-next]').should(
      'contain.text',
      'Bleia Eork YR-U c19-2',
    );
    // What is marked is off the list, and still is on the next visit.
    cy.reload();
    cy.get('#exo-range').should('have.value', '30');
    cy.contains('button', 'Find targets').click();
    cy.contains('label', 'Show the 4 you marked or have sampled').should(
      'be.visible',
    );
  });

  it('looks for every high-value species, at a desk and on a phone', () => {
    cy.viewport(1568, 900);
    aMemberFindsTargets();
    cy.intercept('GET', '/api/v1/exobiology/targets*', {
      fixture: 'journeys/exobiology-high-value.json',
    }).as('all');
    cy.get('#exo-species').select('All high-value species');
    cy.contains('button', 'Find targets').click();
    cy.wait('@all').then(({ request }) => {
      expect(new URL(request.url).searchParams.get('species')).to.equal(
        'high-value',
      );
    });
    cy.contains('[data-testid=exo-planet]', 'Fumerola Extremus').should(
      'contain.text',
      'Fumerola Extremus 99%, Osseus Discus 45%',
    );
    cy.contains('[data-testid=exo-stop]', 'Tussock Virgam').should(
      'contain.text',
      'Clypeus Margaritus',
    );
    cy.injectAxe();
    cy.checkA11y();
    nothingScrollsSideways();
    cy.viewport(390, 844);
    nothingScrollsSideways();
    cy.get('[data-testid=exo-go]').should('be.visible');
  });

  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const) {
    it(`puts the targets in a good order, sees them on the map, and goes back, ${width} wide`, () => {
      cy.viewport(width, height);
      aMemberFindsTargets();
      cy.intercept('GET', '/api/v1/haul/colonies', {
        claims_known: true,
        planned: [],
        colonies: [],
      });
      cy.intercept('GET', '/api/v1/haul/carriers*', {
        ready: true,
        carriers: [],
      });
      // What the map's view asks for besides (tests/test_my_samples.py).
      cy.intercept('GET', '/api/v1/exobiology/my-samples?on_map=true', {
        fixture: 'journeys/exobiology-my-samples-on-map.json',
      });
      cy.intercept('GET', '/api/v1/exobiology/flown-past*', {
        fixture: 'journeys/exobiology-flown-past.json',
      });
      // And its card of a system: what lives there, and what their journals say.
      cy.intercept('GET', '/api/v1/exobiology/system/*', {
        fixture: 'journeys/exobiology-system.json',
      }).as('lives');
      cy.intercept('GET', '/api/v1/journal/systems/*/firsts', (request) =>
        request.reply({
          system_id64: new URL(request.url).pathname.split('/').at(-2),
          visits: 1,
          first_visited_at: '2026-12-20T20:00:00Z',
          last_visited_at: '2026-12-20T20:00:00Z',
          by_commander: [],
          every_body_scanned: true,
          bodies: [],
        }),
      );
      cy.contains('button', 'First 10 with the fewest jumps').click();
      cy.get('[data-testid=exo-order-said]').should(
        'contain.text',
        '10 stops, ',
      );
      cy.get('[data-testid=exo-trip]')
        .eq(1)
        .should('contain.text', 'from the stop before');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();
      cy.get('[data-testid=exo-row] h3')
        .first()
        .invoke('text')
        .then((first) => {
          cy.contains('a', 'Show on map').click();
          cy.location().should((now) =>
            expect(now.pathname + now.search).to.eq('/map?buy=targets'),
          );
          if (width < 900) cy.contains('button', 'Key and list').click();
          // Numbered as on the page, in the map's own view of them.
          cy.get('#map-tools [data-map-pick]')
            .first()
            .should('contain.text', first)
            .and('contain.text', '1');
          for (const [sign, many] of Object.entries({
            target: '10',
            aboard: '1',
            lost: '2',
          }))
            cy.get(`[data-map-many=${sign}]`).should('have.text', many);
          cy.get('[data-testid=map-buyer]').should('contain.text', ' ly');
          cy.injectAxe();
          cy.checkA11y('#map-tools');
          nothingScrollsSideways();
          cy.get('#map-tools').should(([panel]) =>
            expect(panel.scrollWidth).to.be.at.most(panel.clientWidth),
          );
          cy.get('@lives.all').should('have.length', 0);
          cy.get('#map-tools [data-map-pick]').first().click();
          cy.get('[data-map-card]')
            .should('contain.text', 'Target 1: ')
            .and('contain.text', 'Stratum Tectonicas and 6 more')
            .and('contain.text', 'Every body scanned by you');
          cy.contains('[data-map-card] a', 'System page').should('be.visible');
          cy.contains('[data-map-card] button', 'Add to trip').should(
            'be.visible',
          );
          cy.get('[data-map-card]').should(([card]) => {
            expect(card.scrollWidth).to.be.at.most(card.clientWidth);
            expect(card.getBoundingClientRect().bottom).to.be.at.most(height);
          });
          cy.checkA11y('[data-map-card]');
          nothingScrollsSideways();
          cy.get('@lives.all').should('have.length', 1);
          cy.get('[data-map-card] .map-card-close').click();
          if (width < 900) cy.contains('button', 'Key and list').click();
          cy.get('#map-tools [data-map-sign=passed]')
            .click()
            .should('have.attr', 'aria-checked', 'false');
          // All the layers are one press away, with the same targets among them.
          cy.contains('#map-tools button', 'All layers').click();
          cy.get('[data-map-list=targets] li')
            .first()
            .should('contain.text', first)
            .and('contain.text', 'Stop 1');
        });
      cy.checkA11y('#map-tools');
      nothingScrollsSideways();
      // The list is as it was left.
      cy.contains('a', 'Back to Exobiology').click();
      cy.contains('h2', 'The way with the fewest jumps').should('be.visible');
      cy.get('@targets.all').should('have.length', 1);
    });
  }

  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const)
    it(`puts targets in a planned trip and opens it, ${width} wide`, () => {
      cy.viewport(width, height);
      const trips = aMemberFindsTargets();
      cy.get('[data-testid=exo-planned]').should('not.exist');
      cy.get('[data-testid=exo-row] [data-add-to-trip]').first().click();
      cy.get('[data-testid=exo-row] [data-added-to-trip]')
        .contains(/Added to Exobiology, \d+ \p{L}+\./u)
        .parent()
        .should('contain.text', 'Undo');
      cy.contains('button', 'First 10 with the fewest jumps').click();
      // The one that is in already is counted out.
      cy.contains('button', 'Add these 10 to trip').click();
      cy.contains('[data-added-to-trip]', '9 added to Exobiology, ');
      // And a way to it that stays, at the top of the page.
      cy.contains(
        '[data-testid=exo-planned]',
        'Your trip: Exobiology, ',
      ).should(
        'have.attr',
        'href',
        '/map?log=planned-00000000-0000-4000-8000-000000000010',
      );
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();
      cy.then(() => {
        expect(trips).to.have.length(1);
        expect(trips[0].stops[0].words).to.match(
          /^Stratum Tectonicas on .+ M on average/u,
        );
      });

      noStopsSent();
      cy.intercept('GET', '/api/v1/haul/colonies', {
        claims_known: true,
        planned: [],
        colonies: [],
      });
      cy.intercept('GET', '/api/v1/haul/carriers*', {
        ready: true,
        carriers: [],
      });
      cy.intercept('GET', '/api/v1/journal/flight-log/days?*', {
        commanders: [],
        time_zone: 'Europe/London',
      });
      cy.contains('[data-added-to-trip]', '9 added')
        .contains('a', 'Open the trip')
        .click();
      if (width < 901) cy.get('[data-map-log-show]').click();
      cy.get('[data-planned-stop]')
        .should('have.length', 10)
        .first()
        .should('contain.text', 'Stratum Tectonicas on ');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y('#map-tools');
    });

  it('flies the targets as the evening’s trip, with the same next one here, on Home and in EDMC', () => {
    cy.viewport(390, 844);
    let sent: ReturnType<typeof aMembersStops> = [];
    // Where the plugin sees them later on, and the systems they have sampled all
    // of by then.
    let seen: (() => object) | null = null;
    const sampled: string[] = [];
    aMemberOnExobiology(
      {
        seen_at: new Date(Date.now() - 3_600_000).toISOString(),
        source: 'plugin',
        longest_jump: { ly: 30, at: new Date().toISOString() },
      },
      undefined,
      () => {
        // Until then the answer above stands: a rule that does not answer leaves
        // the question to the one before it.
        cy.intercept('GET', '/api/v1/exobiology/last-seen', (request) => {
          if (seen) request.reply(seen());
        });
        whatLivesAtATarget(() => sampled);
        sent = aMembersStops();
        cy.intercept('GET', /\/api\/v1\/journal\/trips/u, {
          ready: true,
          trips: [],
        });
        cy.intercept('GET', '/api/v1/exobiology/where-to-sell?near=*', {
          fixture: 'journeys/exobiology-where-to-sell.json',
        });
      },
    );
    // Without those where they would most likely find nothing, unless they say so.
    cy.contains('button', /^Fly these 11 tonight, about \d+ jumps$/u);
    cy.contains(
      '[data-left-out]',
      'Leaves out 3 with a chance under 1 in 6 of finding any.',
    )
      .contains('button', 'Take them too')
      .click();
    cy.contains('button', /^Fly these 14 tonight, about \d+ jumps$/u);
    cy.contains('[data-left-out] button', 'Leave them out').click();
    cy.contains('button', /^Fly these 11 tonight, about \d+ jumps$/u).click();
    cy.wait('@send');
    cy.get('[data-flown-tonight]').should('contain.text', '11 stops, ');
    cy.get('[data-left-out]').should('not.exist');
    cy.contains('h2', 'Your trip first').should('be.visible');
    const isNext = (at: number) =>
      cy.then(() => {
        const [{ done, stops }] = sent;
        expect(done, 'the stop that is next').to.equal(at);
        cy.get('[data-testid=exo-next]')
          .should('contain.text', stops[at].system)
          .and('contain.text', 'Next in EDMC');
      });
    isNext(0);
    // One press goes on along the trip, and leaves its order alone.
    cy.contains('[data-testid=exo-next] button', 'Done, send the next').click();
    cy.wait('@move');
    isNext(1);
    cy.get('@send.all').should('have.length', 1);
    nothingScrollsSideways();
    cy.injectAxe();
    cy.checkA11y();
    // They are there, and sample all of it: the one after it is next, and nothing
    // was pressed for that.
    cy.fixture('journeys/exobiology-near-eta-carinae.json').then((found) => {
      const [{ stops }] = sent;
      const { system_id64: id, system: name } = stops[1];
      // Both answers change in one step: the page may look where they are at any
      // moment, and it keeps what it is told of a system for a minute.
      cy.then(() => {
        sampled.push(id);
        seen = () =>
          lastSeenIn(Date.now(), {
            who: 'One',
            system: { id64: id, name },
            place: found.places[id],
            ago: 0,
            ly: 30,
            pc: 'gaming PC',
          });
        somethingChanged('place');
      });
      cy.window().then((page) =>
        page.document.dispatchEvent(
          new page.Event('visibilitychange', { bubbles: true }),
        ),
      );
      // With the next beat of the page, a quarter of a minute at most.
      cy.wait('@here', { timeout: 20_000 });
      cy.get('[data-testid=exo-next]')
        .should('contain.text', stops[2].system)
        .and('contain.text', `Nothing is left for you in ${name}.`);
    });
    nothingScrollsSideways();
    cy.checkA11y();
  });

  it('sees what they would lose, where to sell it and what they earned, at a desk and on a phone', () => {
    cy.viewport(1568, 900);
    aMemberFindsTargets();
    cy.get('[data-testid=exo-at-risk]')
      .should('contain.text', '120 million credits not sold, as far as we know')
      .and('contain.text', 'Sold or lost since?')
      .and('contain.text', 'Nearest place to sell: 3,118.5 ly.')
      .contains('button', 'See My samples')
      .click();
    cy.get('[data-testid=exo-sell]')
      .should('contain.text', 'The Pipework')
      .and('contain.text', 'large pad')
      .contains('a', 'Show on map')
      .should('have.attr', 'href', '/map?system=2957217181161');
    // Their own port beside it, and one press from being next in EDMC.
    cy.get('[data-testid=exo-sell-own]')
      .should('contain.text', 'Your own port')
      .and('contain.text', 'Zhuravleva Landing')
      .and('contain.text', 'seen on');
    cy.get('[data-testid=exo-sell] [data-next-in-edmc=no]').should(
      'have.length',
      2,
    );
    // And the sample that was begun, with what is left of it.
    cy.get('[data-testid=exo-sample] [data-next-in-edmc=no]').should(
      'have.length',
      1,
    );
    cy.get('[data-testid=exo-lose]').should(
      'contain.text',
      'As far as we know',
    );
    // What this very member has to do. Two commanders: the one who carries the
    // most of it.
    cy.get('[data-testid=exo-lose]')
      .contains('button', 'Send the missing flights')
      .click();
    cy.get('#bring-up-to-date')
      .should('be.visible')
      .and('contain.text', 'Test Pilot’s journals here end on')
      .and('contain.text', 'upload your newer journals');
    cy.get('[data-testid=bring-up-to-date-close]').click();
    cy.get('[data-testid=exo-sample]').should('have.length', 5);
    cy.injectAxe();
    cy.checkA11y();
    // They sold it where the site could not see, and take that back.
    theSiteTakesTheirWord();
    cy.contains('button', 'I sold or lost it all').click();
    cy.contains('[data-testid=nothing-on-board] button', 'Test Pilot').click();
    cy.get('[data-testid=said-empty]').should(
      'contain.text',
      'that Test Pilot had nothing on board.',
    );
    cy.get('[data-testid=exo-sample]').should('have.length', 1);
    cy.checkA11y();
    cy.get('[data-testid=said-empty]').contains('button', 'Undo').click();
    cy.get('[data-testid=said-empty]').should('not.exist');
    cy.get('[data-testid=exo-sample]').should('have.length', 5);
    cy.get('[data-testid=exo-month]').eq(7).focus();
    cy.get('[data-testid=exo-income-said]').should(
      'contain.text',
      'August 2026: 57.9 M from samples',
    );
    cy.contains('summary', 'Every month in figures').click();
    cy.contains('[data-testid=exo-income-table] tr', 'August 2023').should(
      'be.visible',
    );
    cy.checkA11y();
    nothingScrollsSideways();
    cy.viewport(390, 844);
    nothingScrollsSideways();
    cy.get('[data-testid=exo-whose]').should('have.length', 5);
    cy.contains('.commander-switch button', 'Second Pilot').click();
    cy.get('[data-testid=exo-sample]').should('have.length', 1);
    // The search is as it was left.
    cy.contains('[role=tab]', 'Targets').click();
    cy.get('[data-testid=exo-row]').should('have.length', 14);
  });

  // The site's own answer for real journal lines moved to another evening: a
  // commander who died on foot with three samples on board, four minutes ago
  // (tests/test_my_samples.py holds the file to the code).
  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const)
    it(`after a death, is told what went and where, and is led back to it, ${width} wide`, () => {
      cy.viewport(width, height);
      cy.clock(Date.UTC(2026, 11, 22, 20, 4), ['Date']);
      let stops: ReturnType<typeof aMembersStops> = [];
      const trips = aMemberOnExobiology(
        {},
        () => {},
        () => {
          cy.intercept('GET', '/api/v1/exobiology/my-samples', {
            fixture: 'journeys/exobiology-my-samples-died.json',
          });
          stops = aMembersStops([
            { journal_fid: 'F1000001', commander_name: 'Test Pilot' },
            { journal_fid: 'F1000003', commander_name: 'Second Pilot' },
          ]);
          // What Home asks besides: nothing is being built, and no carrier.
          cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
            ready: true,
            builds: [],
            shared: [],
            first_ports: [],
          });
          cy.intercept('GET', '/api/v1/haul/carriers*', {
            ready: true,
            carriers: [],
          });
        },
      );
      cy.get('#exo-start').should('have.value', 'Eta Carinae');
      // Home says it in one line, the evening it happened.
      visit('/');
      cy.get('[data-testid=now-lost]')
        .should(
          'contain.text',
          'Test Pilot died 4 minutes ago and lost 3 samples that would have paid 115 M in 2 systems.',
        )
        .click();
      cy.location('search').should('equal', '?view=mine');
      // My samples says it first: what, on which planets, and what it paid.
      cy.get('[data-testid=exo-lost]').within(() => {
        cy.contains('h2', 'Lost when Test Pilot died 4 minutes ago').should(
          'be.visible',
        );
        cy.contains('3 samples that would have paid 115 M.').should(
          'be.visible',
        );
        cy.contains('They were on foot or in the SRV, and kept their scans.');
        cy.get('[data-testid=exo-lost-system]').should('have.length', 2);
        cy.get('[data-testid=exo-lost-system]')
          .first()
          .should('contain.text', 'NGC 3324 Sector YU-P d5-18')
          .and('contain.text', '1 sample to take again, 95.1 M')
          .and('contain.text', 'Planet D 4')
          .and('contain.text', 'Stratum Tectonicas')
          .contains('button', 'Next stop in EDMC')
          .click();
      });
      // One press, and the system is the next stop of the one who died, with
      // what to sample again there.
      cy.wait('@send').then(() => {
        expect(stops).to.have.length(1);
        expect(stops[0].commander).to.equal('F1000001');
        expect(stops[0].stops[0]).to.include({
          system_id64: '630496135763',
          system: 'NGC 3324 Sector YU-P d5-18',
          words: 'Sample again: Stratum Tectonicas on D 4',
        });
      });
      // The other system goes into a planned trip.
      cy.get('[data-testid=exo-lost-system]')
        .eq(1)
        .should('contain.text', 'NGC 3324 Sector WU-F c11-1')
        .and('contain.text', 'Planet A 3')
        .and('contain.text', 'Planet A 2')
        .contains('button', 'Add to trip')
        .click();
      cy.get('[data-testid=exo-lost]')
        .should('contain.text', 'Undo')
        .then(() => {
          expect(trips).to.have.length(1);
          expect(trips[0].stops[0]).to.include({
            system: 'NGC 3324 Sector WU-F c11-1',
            words: 'Sample again: Concha Labiata on A 3; Frutexa Acus on A 2',
          });
        });
      // What the other commander carries stands under it, and the death is
      // said once.
      cy.get('[data-testid=exo-lose]')
        .should('contain.text', 'nothing worth selling')
        .and('not.contain.text', 'You last died');
      cy.injectAxe();
      cy.checkA11y();
      nothingScrollsSideways();
    });

  // The site's own answer for real planets and real journal lines moved to
  // them (tests/test_flown_past.py holds the file to the code).
  it('sees the life they flew past, at a desk and on a phone', () => {
    cy.viewport(1568, 900);
    aMemberFindsTargets();
    aMembersStops();
    cy.intercept('GET', '/api/v1/exobiology/flown-past', {
      fixture: 'journeys/exobiology-flown-past.json',
    });
    cy.contains('[role=tab]', 'Flown past').click();
    cy.get('[data-testid=exo-flown-row]')
      .should('have.length', 4)
      .first()
      .contains('a', 'Show on map')
      .should('have.attr', 'href')
      .and('match', /^\/map\?system=\d+$/u);
    cy.injectAxe();
    cy.checkA11y();
    nothingScrollsSideways();
    // The nearest of them is where they fly next.
    cy.get('[data-testid=exo-flown-row]').first().as('nearest');
    cy.get('@nearest').contains('button', 'Next stop in EDMC').click();
    cy.wait('@send')
      .its('request.body.stops.0.words')
      .should('match', /^Stratum Tectonicas on .+ on average$/u);
    cy.get('@nearest').should('contain.text', 'Next in EDMC');
    cy.get('@nearest').contains('button', 'Add to trip');
    cy.checkA11y();
    cy.contains('button', 'Best paid').click();
    cy.get('[data-testid=exo-flown-row]')
      .first()
      .should('contain.text', 'ly away, passed on');
    cy.viewport(390, 844);
    nothingScrollsSideways();
    cy.checkA11y();
  });

  // The site's own answer for real journal lines (tests/test_codex.py holds the
  // file to the code).
  it('looks through their codex, by region and by colour, at a desk and on a phone', () => {
    cy.viewport(1440, 900);
    aMemberOnExobiology({}, undefined, () => {
      codexPictures();
      cy.intercept('GET', '/api/v1/exobiology/codex', {
        fixture: 'journeys/exobiology-codex.json',
      }).as('codex');
    });
    cy.contains('[role=tab]', 'My codex').click();
    cy.wait('@codex');
    cy.get('[data-testid=codex-groups]').should('be.visible');
    cy.get('[data-testid=codex-counts]').should(
      'contain.text',
      'of 42 regions',
    );
    // The galaxy is drawn: it is not one colour all over.
    cy.get('.galaxy canvas').should(($canvas) => {
      const canvas = $canvas[0] as HTMLCanvasElement;
      const at = (x: number, y: number) =>
        canvas
          .getContext('2d')!
          .getImageData(canvas.width * x, canvas.height * y, 1, 1).data[3];
      expect(at(0.495, 0.505)).to.be.greaterThan(at(0.02, 0.02) + 60);
    });
    cy.injectAxe();
    cy.checkA11y();
    nothingScrollsSideways();

    // A region on the map: only what is known there.
    cy.get('[data-region="35"]').click();
    cy.contains('h2', 'Outer Orion Spur').should('be.visible');
    cy.contains('[data-testid=codex-group]', 'Stratum').within(() => {
      cy.get('button').first().click();
      cy.contains('button', 'Lime').click();
    });
    cy.get('[data-testid=codex-entry]')
      .should('be.visible')
      .and('contain.text', 'Found 3 times')
      .and('contain.text', 'First found here');
    // Its picture, as large as there is; Escape shuts that and not the panel.
    cy.get('[data-testid=codex-picture]')
      .should('contain.text', 'CMDR Test Commander One, Canonn Research Group')
      .find('img')
      .should(($image) =>
        expect(($image[0] as HTMLImageElement).naturalWidth).to.be.above(0),
      );
    cy.get('[data-testid=codex-picture] button').click();
    cy.get('[data-testid=codex-picture-large]').should('be.visible');
    cy.checkA11y();
    cy.focused().type('{esc}');
    cy.get('[data-testid=codex-picture-large]').should('not.exist');
    cy.get('[data-testid=codex-entry]').should('be.visible');
    cy.checkA11y();
    cy.get('[data-testid=codex-entry-close]').click();
    cy.get('[data-testid=codex-entry]').should('not.be.visible');

    // One that is not found yet: where players reported it lately.
    cy.intercept('GET', '/api/v1/exobiology/codex/places?*', {
      fixture: 'journeys/exobiology-codex-places.json',
    }).as('places');
    cy.contains('[aria-label="What to show"] button', 'All').click();
    cy.get('[data-species=stratum_07]').contains('button', 'Green').click();
    cy.wait('@places')
      .its('request.query')
      .should('deep.include', { species: 'stratum_07', region: '35' });
    cy.get('[data-testid=codex-places] li').should('have.length', 5);
    cy.contains('[data-testid=codex-places] li', 'Bleia Eork XF-L d9-8')
      .should('contain.text', '45.6 ly')
      .contains('button', 'Add to trip')
      .should('be.visible');
    nothingScrollsSideways();
    cy.checkA11y();
    cy.viewport(390, 844);
    cy.get('[data-testid=codex-places]').scrollIntoView();
    nothingScrollsSideways();
    cy.checkA11y();
    cy.get('[data-testid=codex-entry-close]').click();
    cy.get('[data-testid=codex-entry]').should('not.be.visible');
    nothingScrollsSideways();
    cy.contains('button', 'List').click();
    cy.contains('[data-testid=codex-region-list] button', 'Inner Orion Spur')
      .should('contain.text', 'You are here.')
      .click();
    cy.contains('h2', 'Inner Orion Spur').should('be.visible');
    cy.get('[data-testid=codex-kind-planets]').click();
    cy.contains('button', 'High metal content world').click();
    cy.get('[data-testid=codex-entry]').should('contain.text', 'LP 634-1 3');
    nothingScrollsSideways();
    cy.checkA11y();

    // To another page and back: the codex, and not Targets. The same by F5.
    cy.viewport(1440, 900);
    cy.contains('nav a', 'Find').click();
    cy.contains('h1', 'Find a system');
    cy.go('back');
    cy.get('[data-testid=codex-groups]').should('be.visible');
    cy.location('search').should('eq', '?view=codex');
    cy.contains('[role=tab]', 'Targets').click();
    cy.location('search').should('eq', '');
    // The bar at the top names no view, and that is Targets.
    cy.contains('[role=tab]', 'My codex').click();
    cy.location('search').should('eq', '?view=codex');
    cy.contains('nav a', 'Exobiology').click();
    cy.contains('[role=tab]', 'Targets').should(
      'have.attr',
      'aria-selected',
      'true',
    );
  });

  // The site's own answer for the real systems near a place far out
  // (tests/test_unreported.py holds the file to the code).
  it('copies the name of a system nobody has reported, and is done with it', () => {
    cy.viewport(1477, 900);
    cy.fixture('journeys/exobiology-unreported.json').then((found) => {
      const kept: Record<string, Record<string, string>> = {};
      const [first, second] = found.boxes[0].systems;
      aMemberOnExobiology(
        { system: found.start },
        () => aMembersMarks(kept),
        () => {
          cy.intercept('GET', '/api/v1/exobiology/unreported*', {
            fixture: 'journeys/exobiology-unreported.json',
          }).as('unreported');
        },
      );
      cy.contains('[role=tab]', 'Not reported').click();
      cy.wait('@unreported')
        .its('request.url')
        .should('contain', `system=${found.start.id64}&radius_ly=50`);
      cy.get('[data-testid=exo-unreported-box]').should('have.length', 6);
      cy.window().then((page) =>
        cy.stub(page.navigator.clipboard, 'writeText').as('copied').resolves(),
      );
      cy.get(`button[aria-label="Copy ${first.name}"]`).click();
      cy.get('@copied').should('have.been.calledWith', first.name);
      cy.get(`button[aria-label="Done with ${first.name}"]`).then(byKeyboard);
      cy.wait('@marked').then(() =>
        expect(kept.system).to.deep.equal({ [first.id64]: 'done' }),
      );
      cy.contains(first.name).should('not.exist');
      cy.contains(second.name).should('be.visible');
      // The key has gone with its system: the next one's has the focus.
      cy.focused().should('have.text', 'Done');
      cy.injectAxe();
      for (const [width, height] of [
        [1477, 900],
        [930, 900],
        [390, 844],
      ]) {
        cy.viewport(width, height);
        nothingScrollsSideways();
        cy.checkA11y();
      }
      cy.contains('button', 'parts of space').click();
      cy.get('[data-testid=exo-unreported-box]').should(
        'have.length',
        found.boxes.length,
      );
    });
  });

  // Systems with a name and a place on record, and no star and no planet. Their place
  // is exact, so an evening can go along them.
  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const)
    it(`flies the systems known by name only as the evening's trip, ${width} wide`, () => {
      cy.viewport(width, height);
      cy.fixture('journeys/exobiology-unreported.json').then((found) => {
        const kept: Record<string, Record<string, string>> = {};
        const { systems, total } = found.by_name;
        const [first, second, third] = systems;
        // The plugin has seen them come to the start, and later on to the first.
        let at = found.start;
        let sent: ReturnType<typeof aMembersStops> = [];
        aMemberOnExobiology(
          {},
          () => aMembersMarks(kept),
          () => {
            cy.intercept('GET', '/api/v1/exobiology/last-seen', (request) =>
              request.reply(
                lastSeenIn(Date.now(), {
                  who: 'One',
                  system: at,
                  place: found.places[at.id64],
                  ago: 1,
                  ly: 30,
                  pc: 'gaming PC',
                }),
              ),
            );
            cy.intercept('GET', '/api/v1/exobiology/unreported*', {
              fixture: 'journeys/exobiology-unreported.json',
            }).as('unreported');
            aMembersTrips(found.places);
            sent = aMembersStops([
              { journal_fid: 'F1000001', commander_name: 'Test Commander One' },
            ]);
            cy.intercept('GET', /\/api\/v1\/journal\/trips/u, {
              ready: true,
              trips: [],
            });
            cy.intercept('GET', '/api/v1/exobiology/where-to-sell?near=*', {
              fixture: 'journeys/exobiology-where-to-sell.json',
            });
          },
        );
        cy.contains('[role=tab]', 'Not reported').click();
        cy.wait('@unreported');
        cy.contains(
          'h2',
          `${total} systems within 50 ly of ${found.start.name} are known by name only`,
        ).should('be.visible');
        cy.contains(
          '[data-testid=exo-by-name-listed]',
          `The best ${systems.length} are listed`,
        );
        // Those with a c in the name first, the nearest first.
        const row = '[data-testid=exo-by-name-row]';
        cy.get(row)
          .should('have.length', 15)
          .first()
          .should('contain.text', first.name)
          .and('contain.text', `${first.distance_ly} ly`);
        nothingScrollsSideways();
        cy.injectAxe();
        cy.checkA11y();

        // One that they skip is gone, and the next one's key has the focus.
        cy.get(`button[aria-label="Skip ${second.name}"]`).then(byKeyboard);
        cy.wait('@marked').then(() =>
          expect(kept.system).to.deep.equal({ [second.id64]: 'skip' }),
        );
        cy.contains(row, second.name).should('not.exist');
        cy.focused().should('have.attr', 'aria-label', `Skip ${third.name}`);

        // In this view: Targets, which is hidden by now, may have found a list for
        // where they are by itself, and it has a key of the same name.
        cy.get('#exo-view-unreported')
          .contains('button', 'First 10 with the fewest jumps')
          .click();
        cy.get('#exo-view-unreported').contains(
          '[role=status]',
          /^10 stops, \d+ jumps/u,
        );
        cy.get('#exo-view-unreported')
          .contains('button', /^Fly these 10 tonight, about \d+ jumps$/u)
          .click();
        cy.wait('@send').then(() => {
          expect(sent[0].stops).to.have.length(10);
          expect(sent[0].stops[0].words).to.match(/^Known by name only/u);
        });
        cy.get('[data-flown-tonight]').should('contain.text', '10 stops, ');
        nothingScrollsSideways();
        cy.checkA11y();

        // They come to one of them: it is off the list with nothing pressed.
        cy.then(() => {
          at = first;
          somethingChanged('place');
        });
        cy.window().then((page) =>
          page.document.dispatchEvent(
            new page.Event('visibilitychange', { bubbles: true }),
          ),
        );
        // With the next beat of the page, a quarter of a minute at most.
        cy.contains('[data-testid=exo-unreported-moved]', first.name, {
          timeout: 20_000,
        }).should('contain.text', 'Look from there');
        const done = (name: string) => `button[aria-label="Done with ${name}"]`;
        cy.get(done(first.name)).should('not.exist');
        cy.get(done(third.name)).should('be.visible');
      });
    });

  // Two commanders on two PCs. The one who plays has no system that is known; the
  // other one was last seen two days ago. The systems are those of the recorded
  // answer, and who was where is made up.
  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const)
    it(`does not go by the other commander's place where the one who plays has none, ${width} wide`, () => {
      cy.viewport(width, height);
      cy.clock(AN_HOUR_AFTER, ['Date']);
      cy.fixture('journeys/exobiology-near-eta-carinae.json').then((found) => {
        const start = {
          system: found.start,
          place: found.places[found.start.id64],
        };
        const [first] = found.stops.map(
          (stop: { system: { id64: string; name: string } }) => ({
            system: stop.system,
            place: found.places[stop.system.id64],
          }),
        );
        const one = {
          ...start,
          who: 'One' as const,
          ago: 2 * 24 * 60,
          ly: 30,
          pc: null,
        };
        type Two = Parameters<typeof lastSeenIn>[1];
        let two: Two = { who: 'Two', told: 9, pc: 'laptop' };
        let now = AN_HOUR_AFTER;
        aMemberOnExobiology(
          {},
          () => {},
          () => {
            cy.intercept('GET', '/api/v1/exobiology/last-seen', (request) =>
              request.reply(
                // The one seen last first, as the site gives them.
                two.system
                  ? lastSeenIn(now, two, one)
                  : lastSeenIn(now, one, two),
              ),
            ).as('looked');
          },
        );
        const notKnown = '[data-testid=place-not-known]';
        cy.get(notKnown).should(
          'contain.text',
          'Test Commander Two is playing on the laptop, and ED-Finder does not know in which system.',
        );
        // The box stays empty: the other one's system is not put there, and
        // nothing is searched from it.
        cy.get('#exo-start').should('have.value', '');
        cy.get('[data-testid=exo-last-place]').should('not.exist');
        cy.get('@targets.all').should('have.length', 0);
        // EDMC has said a system, so the box for it is ticked: nothing says to
        // tick it.
        cy.contains(`${notKnown} button`, 'What to do').click();
        cy.get(notKnown)
          .should('contain.text', 'EDMC said a system 9 minutes ago')
          .and('contain.text', 'is ticked and working')
          .and('contain.text', 'Fly one jump with EDMC running')
          .invoke('text')
          .should('not.match', /tick it|Tick "Tell/u);
        cy.get('body').type('{esc}');
        cy.injectAxe();
        cy.checkA11y();
        nothingScrollsSideways();
        // The other one's place is theirs to take, by name.
        cy.contains(
          '[data-testid=whose-place] button',
          'Test Commander One, here 2 days ago',
        ).should('not.exist');
        cy.contains('[data-testid=whose-place] button', 'Test Commander One')
          .should('contain.text', '2 days ago')
          .click();
        cy.get('#exo-start').should('have.value', start.system.name);
        cy.get(notKnown).should('not.exist');
        cy.contains(
          '[data-testid=whose-place] button',
          'Whoever is playing',
        ).click();
        cy.get(notKnown).should('exist');
        // The other one's system is out of the box again, name and all.
        cy.get('#exo-start').should('have.value', '');
        const aMinuteLater = () => {
          cy.tick(60_000).then(() => {
            now += 60_000;
            somethingChanged('place');
          });
          cy.window().then((page) =>
            page.document.dispatchEvent(
              new page.Event('visibilitychange', { bubbles: true }),
            ),
          );
        };
        // They stop, and nobody plays: with nothing pressed the page is back at
        // the other one's place, and says whose it is.
        cy.then(() => (two = { who: 'Two', told: 10, pc: null }));
        aMinuteLater();
        cy.get(notKnown).should('not.exist');
        cy.get('#exo-start').should('have.value', start.system.name);
        cy.get('[data-testid=exo-whose-place]').should(
          'contain.text',
          `Test Commander One was in ${start.system.name} 2 days ago.`,
        );
        cy.checkA11y();
        nothingScrollsSideways();
        // One jump later the system is one that is known: the page goes by the one
        // who plays, from there.
        cy.then(() => {
          two = { ...first, who: 'Two', ago: 0, ly: 14.2, pc: 'laptop' };
        });
        aMinuteLater();
        cy.get(notKnown).should('not.exist');
        cy.get('#exo-start').should('have.value', first.system.name);
        cy.wait('@targets')
          .its('request.url')
          .should('contain', `system=${first.system.id64}`);
        cy.get('[data-testid=exo-last-place]').should(
          'contain.text',
          `Test Commander Two is playing on the laptop, in ${first.system.name}.`,
        );
        nothingScrollsSideways();
      });
    });

  it('is shown targets without asking, where their plugin saw them today', () => {
    cy.viewport(390, 844);
    aMemberOnExobiology({
      seen_at: new Date(Date.now() - 3_600_000).toISOString(),
      source: 'plugin',
      longest_jump: { ly: 30, at: new Date().toISOString() },
    });
    cy.wait('@targets');
    cy.get('[data-testid=exo-row]').should('have.length', 14);
    cy.window().its('scrollY').should('equal', 0);
    cy.contains('[role=tab]', 'My samples').click();
    cy.contains('[role=tab]', 'Targets').click();
    cy.get('[data-testid=exo-row]').should('have.length', 14);
    cy.get('@targets.all').should('have.length', 1);
  });

  // The plugin tells of each jump; the page is looked at again in between.
  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const)
    it(`goes along with them down the list, and says whose place it is, ${width} wide`, () => {
      cy.viewport(width, height);
      cy.clock(AN_HOUR_AFTER, ['Date']);
      cy.fixture('journeys/exobiology-near-eta-carinae.json').then((found) => {
        const [first, second] = found.stops.map(
          (stop: { system: { id64: string; name: string } }) => ({
            system: stop.system,
            place: found.places[stop.system.id64],
          }),
        );
        const start = {
          system: found.start,
          place: found.places[found.start.id64],
        };
        type Pc = string | null;
        let two = {
          ...second,
          who: 'Two' as const,
          ago: 17,
          ly: 14.2,
          pc: null as Pc,
        };
        let one = {
          who: 'One' as const,
          ago: 1,
          ly: 30,
          pc: 'gaming PC' as Pc,
        };
        let [flies, now] = [start, AN_HOUR_AFTER];
        // The page is opened once: a first visit that is slow to go away makes
        // a search too, and it would be counted with the one of the second.
        aMemberOnExobiology(
          {},
          () => {},
          () => {
            // Where stops cannot be sent, the large key copies on a phone too.
            cy.intercept('GET', '/api/v1/route', {
              ready: false,
              routes: [],
              commanders: [],
            });
            cy.intercept('GET', '/api/v1/exobiology/last-seen', (request) =>
              request.reply(lastSeenIn(now, { ...flies, ...one }, two)),
            ).as('looked');
          },
        );
        /** They come back to the page, minutes later. */
        const lookAgain = (minutes: number) => {
          cy.tick(minutes * 60_000).then(() => {
            now += minutes * 60_000;
            somethingChanged('place');
          });
          cy.get('@looked.all').then(({ length }) => {
            cy.window().then((page) =>
              page.document.dispatchEvent(
                new page.Event('visibilitychange', { bubbles: true }),
              ),
            );
            cy.get('@looked.all').should('have.length.above', length);
          });
        };
        cy.get('[data-testid=exo-last-place]').should(
          'contain.text',
          `Test Commander One is playing on the gaming PC, in ${start.system.name}.`,
        );
        cy.get('[data-testid=exo-go]').click();
        cy.contains('[data-testid=exo-go]', 'Done, copy the next');
        cy.then(() => (flies = first));
        lookAgain(9);
        // There: its name is not offered again, and what lives there is one
        // press away.
        cy.get('[data-testid=exo-next]')
          .should('contain.text', 'You are here')
          .and('not.contain.text', 'Next target');
        cy.contains('[data-testid=exo-go]', 'Done here, copy the next');
        cy.get('[data-testid=exo-life-here]').should(
          'have.attr',
          'href',
          `/system?system=${first.system.id64}#life`,
        );
        cy.get('[data-testid=exo-last-place]').should(
          'contain.text',
          `Test Commander One is playing on the gaming PC, in ${first.system.name}. Distances are from there.`,
        );
        cy.get('[data-testid=exo-go]').click();
        cy.get('[data-testid=exo-next]')
          .should('contain.text', second.system.name)
          .invoke('text')
          .should('match', /\d jumps? · [\d.]+ ly/u);
        cy.get('[data-testid=exo-row]').should('have.length', 13);
        cy.injectAxe();
        cy.checkA11y();
        nothingScrollsSideways();
        // What is said under the tile has a place of its own, in large text too.
        for (const size of ['100%', '150%']) {
          cy.document().then(
            (page) => (page.documentElement.style.fontSize = size),
          );
          cy.get('.exo-said').should(([said]) => {
            const { bottom, top } = said.getBoundingClientRect();
            const page = said.ownerDocument;
            const of = (which: string) =>
              page.querySelector(which)!.getBoundingClientRect();
            expect(top, 'under the tile').to.be.at.least(
              of('[data-testid=exo-next] .system-tile').bottom,
            );
            expect(bottom, 'over the heading').to.be.at.most(of('.legend').top);
          });
        }
        cy.document().then(
          (page) => (page.documentElement.style.fontSize = ''),
        );
        // The other one flies as well, on another PC: that is said, and the list
        // stays as it is.
        cy.then(() => (two = { ...two, ago: 0, pc: 'laptop' }));
        lookAgain(9);
        cy.get('[data-testid=exo-other-place]').should(
          'contain.text',
          `Test Commander Two is playing on the laptop, in ${second.system.name}.`,
        );
        cy.get('[data-testid=exo-last-place]').should(
          'contain.text',
          `Test Commander One is playing on the gaming PC, in ${first.system.name}. Distances are from there.`,
        );
        nothingScrollsSideways();
        cy.checkA11y();
        // Nothing was looked for by itself while they fly along the list.
        cy.get('@targets.all').should((all) => {
          const from = (all as unknown as { request: { url: string } }[]).map(
            ({ request }) => new URL(request.url).searchParams.get('system'),
          );
          expect(from.join(', '), 'searched from').to.equal(start.system.id64);
        });
        // The other one's place, with how far that one jumps.
        if (width < 901) cy.contains('button', 'Change').click();
        cy.contains('[data-testid=whose-place] button', 'Two').click();
        cy.get('@targets.all').should('have.length', 2);
        cy.get('@targets').then((search) => {
          const { url } = (search as unknown as { request: { url: string } })
            .request;
          const { searchParams } = new URL(url);
          expect(searchParams.get('system')).to.equal(second.system.id64);
          expect(searchParams.get('jump_range_ly')).to.equal('14.2');
        });
        nothingScrollsSideways();
        cy.checkA11y();
        // The list they flew along is still there, as it was.
        cy.get('[data-testid=exo-aside]').should(
          'contain.text',
          'This list is for Test Commander Two.',
        );
        cy.contains('button', "Back to Test Commander One's list").click();
        // And so is this one: by the answer Two is at one of its targets.
        cy.get('[data-testid=exo-aside]')
          .should('contain.text', 'This list is for Test Commander One.')
          .and('contain.text', "Back to Test Commander Two's list");
        cy.get('[data-testid=exo-last-place]').should(
          'contain.text',
          `Test Commander One is playing on the gaming PC, in ${first.system.name}.`,
        );
        cy.get('[data-testid=exo-next]').should(
          'contain.text',
          second.system.name,
        );
        // They change commander on that PC: it follows, with nothing pressed.
        cy.then(() => {
          one = { ...one, pc: null };
          two = { ...two, pc: 'gaming PC' };
        });
        lookAgain(1);
        cy.get('[data-testid=exo-last-place]').should(
          'contain.text',
          'Test Commander Two is playing on the gaming PC',
        );
        cy.contains('button', "Back to Test Commander One's list");
        cy.get('@targets.all').should('have.length', 2);
      });
    });

  it('is given the same next target on their phone as on their PC', () => {
    cy.viewport(1568, 900);
    const seen = {
      seen_at: new Date(Date.now() - 3_600_000).toISOString(),
      source: 'plugin',
      longest_jump: { ly: 30, at: new Date().toISOString() },
    };
    const kept: Record<string, Record<string, string>> = {};
    aMemberOnExobiology(seen, () => aMembersMarks(kept));
    cy.get('[data-testid=exo-next]')
      .should('contain.text', 'NGC 3324 Sector WU-F c11-1')
      .contains('button', 'Skip')
      .should(
        'have.attr',
        'title',
        'Takes it off the list for all your commanders, until you put it back.',
      )
      .click();
    cy.wait('@marked');
    cy.get('[data-testid=exo-next]').should(
      'contain.text',
      'Bleia Eork YR-U c19-2',
    );
    // Another browser: it holds nothing of its own.
    cy.clearLocalStorage();
    cy.viewport(390, 844);
    visit('/exobiology');
    cy.get('[data-testid=exo-next]').should(
      'contain.text',
      'Bleia Eork YR-U c19-2',
    );
    cy.contains('label', 'Show the 4 you marked or have sampled').click();
    cy.contains('button', 'Put back').click();
    cy.wait('@marked').then(() => expect(kept).to.deep.equal({ planet: {} }));
    // The account is out of reach: what is marked stays, and the page says so.
    cy.intercept('/api/v1/marks?*', { statusCode: 503, body: {} });
    cy.get('[data-testid=exo-next]').contains('button', 'Skip').click();
    cy.get('[data-testid=marks-unreachable]').should('be.visible');
    cy.get('[data-testid=exo-next]').should(
      'contain.text',
      'Bleia Eork YR-U c19-2',
    );
    cy.injectAxe();
    cy.checkA11y();
    nothingScrollsSideways();
  });

  it('fits a phone, list and panel', () => {
    cy.viewport(390, 844);
    aMemberFindsTargets();
    nothingScrollsSideways();
    // The search is one line above what it found, until it is asked for.
    cy.get('#exo-start').should('not.be.visible');
    cy.get('[data-testid=searched-for]')
      .should('contain.text', 'Near Eta Carinae, 50 ly, Stratum Tectonicas')
      .contains('button', 'Change')
      .click();
    cy.get('#exo-start').should('be.visible');
    cy.contains('button', 'Find targets').click();
    cy.get('#exo-start').should('not.be.visible');
    cy.focused().should('have.text', 'Change');
    cy.get('[data-testid=exo-planet]').first().should('contain.text', '69%');
    cy.get('[data-testid=exo-row]')
      .first()
      .find('[data-testid=exo-trip]')
      .should('be.visible')
      .and('contain.text', '2 jumps');
    cy.get('[data-testid=exo-open]').first().click();
    cy.get('[data-testid=exo-checklist]').scrollIntoView().should('be.visible');
    nothingScrollsSideways();
  });
});
