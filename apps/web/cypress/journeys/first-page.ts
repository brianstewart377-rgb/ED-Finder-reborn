import {
  A_SMALL_PLAN,
  aMembersMarks,
  AN_HOUR_AFTER,
  aSignedOutVisitor,
  lastSeenIn,
  LP_634_1,
  nobodySeenYet,
  noPaceYet,
  noStopsSent,
  nothingScrollsSideways,
  aMembersStops,
  placesToSell,
  SOL,
  somethingChanged,
  plansStayInTheBrowser,
  theCargoFigures,
  unanswered,
  whatLivesIn,
  withoutGraphics,
} from './shared';

// ---------------------------------------------------------------------------
// What a member meets first: the front page, on a phone beside the game and at
// a desk. The builds and the samples are the answers the Haul and Exobiology
// journeys play back. The carrier's whereabouts and the day the system was
// claimed are made up, as the member is.
// ---------------------------------------------------------------------------
describe('What a member meets first', () => {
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

  for (const [width, height, look] of [
    [390, 844, 'steel'],
    [390, 844, 'hud'],
    [1280, 800, 'hud'],
    [1568, 1000, 'steel'],
  ] as const) {
    it(`sees what is going on now, and goes on to where to buy, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      noPaceYet();
      const kept = aMembersStops();
      aMembersMarks({ faction: { 'Kumo Council': 'follow' } });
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
      // Haul's page asks these three as well.
      cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
      cy.intercept('GET', '/api/v1/haul/carrier-link', {
        fixture: 'journeys/haul/carrier-link.json',
      });
      cy.intercept('GET', '/api/v1/haul/sites', {
        sites: [],
        claims: [],
        my_commanders: [],
      });
      cy.intercept('GET', '/api/v1/exobiology/my-samples', {
        fixture: 'journeys/exobiology-my-samples.json',
      });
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
            jump: {
              system_id64: '3932277478106',
              system_name: 'Shinrarta Dezhra',
              leaves_at: new Date(AN_HOUR_AFTER + 900_000).toISOString(),
            },
          },
        ],
      });
      cy.fixture('journeys/haul/haul.json').then((haul) => {
        const [build, ship] = haul.builds;
        cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
          ...haul,
          hold_size_t: 784,
          first_ports: [
            {
              system_id64: ship.system_id64,
              system_name: ship.system_name,
              claimed_at: new Date(
                AN_HOUR_AFTER - 23 * 86_400_000,
              ).toISOString(),
              first_port: 'building',
              due_at: new Date(AN_HOUR_AFTER + 5 * 86_400_000).toISOString(),
            },
          ],
        });
        cy.clock(AN_HOUR_AFTER, ['Date']);
        cy.visit('/', {
          onBeforeLoad(page) {
            withoutGraphics(page);
            page.localStorage.setItem('ed-finder:look:v1', look);
          },
        });
        cy.contains('h1', 'Now');
        // The first thing on the screen, with nothing scrolled.
        cy.get('[data-testid=now-build]').within(() => {
          cy.contains('h2', build.site_name).should('be.visible');
          cy.contains('24%').should('be.visible');
          cy.get('[data-testid=now-goods] li').should('have.length', 3);
          cy.contains('Trips, carrier to site').should('exist');
        });
        cy.get('[data-testid=now-claims]').should('contain.text', '5');
        cy.get('[data-testid=now-carriers]').should(
          'contain.text',
          'Leaves for Shinrarta Dezhra in 15 min',
        );
        cy.get('[data-testid=now-unsold]').should(
          'contain.text',
          '120 million credits',
        );
        // Their own port is one press from being next in EDMC; the press
        // stays on the page.
        cy.contains(
          '[data-testid=now-sell] summary',
          'Nearest place to sell: The Pipework, 3,118.5 ly from Test Commander One',
        ).click();
        cy.get('[data-testid=now-sell] [data-sell=own]').within(() => {
          cy.contains('button', 'Your own port');
          cy.contains(
            'Run by your faction, Kumo Council: scans sold there lift its influence.',
          );
          cy.contains('button', 'Next stop in EDMC').click();
          cy.contains('Next in EDMC').should('be.visible');
        });
        cy.then(() =>
          expect(kept[0].stops[0]).to.include({ system: 'CPD-65 2513' }),
        );
        cy.location('pathname').should('eq', '/');
        cy.get('.home-find-form').should('be.visible');
        cy.window().then((page) =>
          expect(
            page.document.documentElement.scrollWidth,
            'page width',
          ).to.be.at.most(width),
        );
        cy.injectAxe();
        cy.checkA11y();
        // It looks by itself: the stops are there with nothing more pressed.
        cy.fixture('journeys/haul/where-to-buy.json').then((answers) =>
          cy.intercept(
            'GET',
            `/api/v1/haul/builds/${build.market_id}/sellers*`,
            answers.within_150,
          ),
        );
        // One carrier load finishes it: the orange key fills the carrier for it,
        // and Haul says the same of it.
        cy.get('[data-testid=now-trip]').then(([said]) => {
          const words = said.textContent!.replace(/\s+/gu, ' ').trim();
          expect(words).to.contain("One load of Test Commander One's carrier");
          cy.contains(
            '[data-testid=now-build] a.main',
            'Fill a carrier',
          ).click();
          cy.location('pathname').should('eq', '/build/haul');
          cy.get('[data-testid=haul-fit-panel]')
            .should('be.visible')
            .find('[data-testid=haul-fit-in]')
            .should('contain.text', build.site_name);
          cy.get('[data-testid=haul-next]').should(([top]) =>
            expect(top.textContent!.replace(/\s+/gu, ' ').trim()).to.equal(
              words,
            ),
          );
        });
        if (width < 700) {
          // The step has the whole width, and the two large figures come before
          // the trips; a word that is explained wraps as its line does.
          cy.get('[data-testid=haul-now]').should(([now]) => {
            const box = (which: string) =>
              now.querySelector(which)!.getBoundingClientRect();
            expect(box('.haul-next').width).to.be.above(300);
            expect(box('.haul-numbers').top).to.be.at.least(
              box('.haul-next').bottom,
            );
            expect(box('.haul-trips').top).to.be.at.least(
              box('.haul-numbers').bottom,
            );
          });
        }
        cy.go('back');
        cy.contains('[data-testid=now-build] a', 'Where to buy').click();
        cy.location('pathname').should('eq', '/build/haul');
        cy.get('[data-testid=haul-where-panel]')
          .should('be.visible')
          .and('contain.text', build.site_name)
          .find('[data-testid=haul-stops] > li')
          .should('have.length', 5);
      });
    });
  }

  // The systems are those of the Exobiology journeys, as the page keeps what its
  // last search found. Who plays, and whose the build is, is made up.
  for (const [width, height, look] of [
    [390, 844, 'hud'],
    [1568, 1000, 'steel'],
  ] as const) {
    it(`sees where to go next while one of two explores, the other’s build beside it, ${width} wide, ${look}`, () => {
      const ONE = 'F1000001';
      const TWO = 'F1000002';
      cy.viewport(width, height);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      noPaceYet();
      aMembersMarks();
      placesToSell();
      const kept = aMembersStops([
        { journal_fid: ONE, commander_name: 'Test Commander One' },
        { journal_fid: TWO, commander_name: 'Test Commander Two' },
      ]);
      cy.fixture('journeys/exobiology-near-eta-carinae.json').then((found) => {
        const [stop] = found.stops;
        // They are at the one with four planets, and sample all of it.
        const here = found.stops.find(
          ({ targets }: { targets: unknown[] }) => targets.length === 4,
        );
        const poor = found.stops.at(-1);
        let sampled: string | null = null;
        whatLivesIn(here, () => sampled);
        cy.intercept('GET', '/api/v1/exobiology/targets*', {
          ...found,
          start: here.system,
        }).as('targets');
        // What the day has brought: made up, in the shape of the flight log's.
        cy.intercept('GET', '/api/v1/journal/flight-log/days?*', {
          commanders: [
            {
              commander_id: 'one',
              journal_fid: ONE,
              name: 'Test Commander One',
              days: ['2026-12-15'],
            },
          ],
          time_zone: 'UTC',
        });
        cy.intercept('GET', '/api/v1/journal/flight-log/days/2026-12-15?*', {
          commander_id: 'one',
          time_zone: 'UTC',
          day: '2026-12-15',
          jumps: 12,
          light_years: 500,
          carrier_jumps: 0,
          carried_ly: 0,
          bodies_scanned: 20,
          earned_cr: 1_200_000_000,
          stops: [],
        });
        cy.intercept('GET', '/api/v1/exobiology/last-seen', (request) => {
          const [one, two] = lastSeenIn(
            AN_HOUR_AFTER,
            {
              system: here.system,
              place: found.places[here.system.id64],
              who: 'One',
              ago: 1,
              ly: 30,
              pc: 'Gaming PC',
            },
            { ...SOL, who: 'Two', ago: 2900, ly: 30, pc: null },
          ).commanders;
          const exploring = {
            ...one,
            explored_at: new Date(AN_HOUR_AFTER).toISOString(),
          };
          request.reply({ ...exploring, commanders: [exploring, two] });
        });
        cy.fixture('journeys/exobiology-my-samples.json').then((samples) => {
          const [, one] = samples.holdings;
          cy.intercept('GET', '/api/v1/exobiology/my-samples', {
            ...samples,
            holdings: [
              one,
              {
                ...one,
                commander: 'Test Commander One',
                journal_fid: ONE,
                read_to: new Date(AN_HOUR_AFTER).toISOString(),
              },
              {
                ...one,
                commander: 'Test Commander Two',
                journal_fid: TWO,
                samples: [],
                samples_total: 0,
                samples_cr: 0,
                scans: null,
                total_cr: 0,
              },
            ].map((each, at) =>
              at === 0 ? { ...each, commander: null, journal_fid: null } : each,
            ),
          });
        });
        cy.fixture('journeys/haul/haul.json').then((haul) =>
          cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
            ...haul,
            claims_known: true,
            my_commanders: [
              { journal_fid: ONE, commander_name: 'Test Commander One' },
              { journal_fid: TWO, commander_name: 'Test Commander Two' },
            ],
            builds: [
              {
                ...haul.builds[0],
                journal_fid: TWO,
                read_at: new Date(AN_HOUR_AFTER - 6 * 86_400_000).toISOString(),
              },
            ],
          }),
        );
        cy.fixture('journeys/haul/session-member.json').then((session) => {
          cy.clock(AN_HOUR_AFTER, ['Date']);
          cy.visit('/', {
            onBeforeLoad(page) {
              withoutGraphics(page);
              page.localStorage.setItem('ed-finder:look:v1', look);
              page.localStorage.setItem(
                `ed-finder:next-targets:v1:${session.user.account_id}`,
                JSON.stringify({
                  whose: ONE,
                  // A search of last night, from another place.
                  found_at: new Date(AN_HOUR_AFTER - 13 * 3_600_000),
                  start: SOL.system.name,
                  range_ly: 30,
                  stops: [
                    {
                      id64: poor.system.id64,
                      name: poor.system.name,
                      jumps: poor.jumps,
                      distance_ly: poor.distance_ly,
                      place: found.places[poor.system.id64],
                      star: 'K',
                      known: true,
                      planets: [
                        {
                          id: poor.targets[0].body_id,
                          name: 'A 3',
                          check: 'land.',
                          worth_cr: poor.targets[0].pay_cr,
                          chance: 0.09,
                        },
                      ],
                    },
                  ],
                }),
              );
            },
          });
        });
        // What is right there comes first, whatever was searched for last night.
        cy.get('[data-testid=now-flight]').within(() => {
          cy.contains('Exploring now · Test Commander One').should(
            'be.visible',
          );
          cy.contains('h2', here.system.name).should('be.visible');
          cy.contains('4 planets here are worth a landing').should(
            'be.visible',
          );
          cy.contains('and 1 more planet, 186 M together').should('exist');
          // They are there: only where to sell has a key for EDMC.
          cy.get(`button[aria-label$=": ${here.system.name}"]`).should(
            'not.exist',
          );
        });
        // And the next one is by a search from there, that nobody has pressed for.
        cy.wait('@targets').then(({ request }) =>
          expect(new URL(request.url).searchParams.get('system')).to.equal(
            here.system.id64,
          ),
        );
        nothingScrollsSideways();
        cy.injectAxe();
        cy.checkA11y();
        cy.then(() => {
          sampled = new Date(AN_HOUR_AFTER).toISOString();
          somethingChanged('flown');
        });
        cy.tick(90_000);
        cy.window().then((page) =>
          page.document.dispatchEvent(
            new page.Event('visibilitychange', { bubbles: true }),
          ),
        );
        cy.get('[data-testid=now-flight]').within(() => {
          // With the next beat of the page, a quarter of a minute at most.
          cy.contains('h2', stop.system.name, { timeout: 20_000 }).should(
            'be.visible',
          );
          cy.contains('Next target: ').should('be.visible');
          cy.contains('69%').should('be.visible');
          cy.contains('Not sold yet').should('exist');
          cy.contains('Sold today').should('exist');
          cy.contains('12 jumps, 500 ly').should('exist');
          // Not the one to where the samples can be sold, folded away beside it.
          cy.get(`button[aria-label$=": ${stop.system.name}"]`).click();
          cy.contains('Next in EDMC').should('be.visible');
        });
        cy.then(() => {
          expect(kept[0].commander).to.equal(ONE);
          expect(kept[0].stops[0]).to.include({ system: stop.system.name });
        });
      });
      cy.get('[data-testid=now-build-tile]').should(
        'contain.text',
        'Building: Test Commander Two',
      );
      cy.get('[data-testid=now-build]').should('not.exist');
      // Where to sell, opened: nothing of it runs under the box beside it.
      cy.get('[data-testid=now-flight] [data-testid=now-sell] summary').click();
      cy.get('[data-testid=now-flight] [data-testid=now-unsold]').should(
        ([box]) => {
          const { right } = box.getBoundingClientRect();
          for (const one of box.querySelectorAll('button, strong, span'))
            expect(
              one.getBoundingClientRect().right,
              one.textContent ?? '',
            ).to.be.at.most(right + 1);
        },
      );
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();
    });
  }

  // The port is one of a real system's, with the figures of a docking there
  // (tests/test_ports_seen.py), as if it were the member's. The rest is made
  // up: what a member is told is tests/test_last_visit.py's.
  for (const [width, height, look] of [
    [390, 844, 'steel'],
    [1568, 1000, 'hud'],
  ] as const) {
    it(`comes back after a night, reads what is new and puts it away for good, ${width} wide, ${look}`, () => {
      const WREGOE = '7780836610810';
      const PORT = 4351760899;
      const until = new Date(AN_HOUR_AFTER - 60_000).toISOString();
      cy.viewport(width, height);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      noPaceYet();
      nobodySeenYet();
      noStopsSent();
      const kept = aMembersMarks();
      cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
      cy.intercept('GET', '/api/v1/haul/carrier-link', {
        fixture: 'journeys/haul/carrier-link.json',
      });
      cy.intercept('GET', '/api/v1/exobiology/my-samples', { holdings: [] });
      cy.intercept('GET', `/api/v1/systems/${WREGOE}/ports`, {
        fixture: 'journeys/ports/system-ports.json',
      });
      cy.intercept('POST', '/api/v1/last-visit', {
        since: new Date(AN_HOUR_AFTER - 15 * 3_600_000).toISOString(),
        until,
        box: 'home.1765758000',
        lived_in: [{ system_id64: LP_634_1, system_name: 'LP 634-1' }],
        fights: [
          {
            system_id64: '182276082019',
            system_name: '32 Lyncis',
            kind: 'election',
          },
        ],
        claimed: [{ system_id64: '10477373803', system_name: 'Sol' }],
        shared: [3963439106],
      });
      cy.fixture('journeys/haul/haul.json').then((haul) => {
        const [build, ship] = haul.builds;
        const friends = {
          ...ship,
          owner_name: 'Test Commander Two',
          read_by: 'Test Commander Two',
          helping: false,
        };
        cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
          ...haul,
          builds: [build],
          sharing_ready: true,
          shared: [friends],
        });
        cy.intercept('GET', '/api/v1/haul/sites', {
          sites: [
            {
              market_id: PORT,
              read_at: new Date(AN_HOUR_AFTER - 8 * 3_600_000).toISOString(),
              system_id64: WREGOE,
              system_name: 'Wregoe ZN-X c28-28',
              site_name: 'Test Port 3',
              progress: 1,
              state: 'complete',
              left_t: 0,
              becomes_port: true,
            },
          ],
          claims: [],
          my_commanders: [],
        });
      });
      const open = (path: string) => {
        cy.clock(AN_HOUR_AFTER, ['Date']);
        cy.visit(path, {
          onBeforeLoad(page) {
            withoutGraphics(page);
            page.localStorage.setItem('ed-finder:look:v1', look);
          },
        });
      };
      open('/');
      cy.get('[data-testid=now-since] li').should(($lines) => {
        expect(
          [...$lines].map((line) => line.querySelector('span')!.textContent),
        ).to.deep.equal([
          'Test Port 3 is finished: Extraction 695%, Refinery 365%',
          'Test Commander Two shared a build with you: Judson Depot',
          'People live in LP 634-1 now',
          'Election in 32 Lyncis',
          'Sol, which you saved, has been claimed',
        ]);
      });
      // It comes last, and pushes nothing down: the build in hand is above it.
      cy.get('[data-testid=now-build]').then(([build]) =>
        cy
          .get('[data-testid=now-since]')
          .should(([box]) =>
            expect(box.getBoundingClientRect().top).to.be.greaterThan(
              build.getBoundingClientRect().bottom,
            ),
          ),
      );
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();
      // Each line opens its page: here the friend's build, on Haul.
      cy.get('[data-news=shared]').click();
      cy.location('pathname').should('eq', '/build/haul');
      cy.get('[data-testid=haul-shared-3963439106]').should(
        'have.attr',
        'aria-pressed',
        'true',
      );
      // Haul says of the same port that it is finished, until it is put away.
      cy.get(`[data-testid=haul-finished-${WREGOE}]`).should('be.visible');
      open('/');
      cy.contains('[data-testid=now-since] button', 'Got it').click();
      cy.get('[data-testid=now-since]').should('not.exist');
      cy.wait('@marked');
      cy.then(() =>
        expect(kept.news).to.deep.equal({
          'home.1765758000': 'seen',
          [`finished.${PORT}`]: 'seen',
        }),
      );
      open('/build/haul');
      if (width < 901) cy.get('[data-testid=haul-list-open]').click();
      cy.get('[data-testid=haul-shared-3963439106]').should('be.visible');
      cy.get(`[data-testid=haul-finished-${WREGOE}]`).should('not.exist');
    });
  }

  // The build is the one of the Haul journeys, as if it were a friend's, and
  // the search is the site's own answer for it.
  for (const [width, height, look] of [
    [390, 844, 'hud'],
    [1568, 1000, 'steel'],
  ] as const) {
    it(`has a first evening: a friend’s build to help with, from Home to telling the others, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      noPaceYet();
      nobodySeenYet();
      aMembersMarks();
      aMembersStops();
      cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
      cy.intercept('GET', '/api/v1/haul/carrier-link', {
        fixture: 'journeys/haul/carrier-link.json',
      });
      cy.intercept('GET', '/api/v1/exobiology/my-samples', { holdings: [] });
      cy.intercept('GET', '/api/v1/haul/sites', {
        sites: [],
        claims: [],
        my_commanders: [],
      });
      cy.fixture('journeys/haul/haul.json').then((haul) => {
        const [build] = haul.builds;
        const now = { helping: false, bringing: [] as object[] };
        cy.intercept(
          'GET',
          /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u,
          (request) =>
            request.reply({
              ...haul,
              plugin_seen_at: null,
              hold_size_t: null,
              commanders: [],
              builds: [],
              together: { goods: [], left_t: 0, to_buy_t: 0 },
              claims_known: true,
              sharing_ready: true,
              shared: [
                {
                  ...build,
                  owner_name: 'Test Commander Two',
                  read_by: 'Test Commander Two',
                  ...now,
                },
              ],
            }),
        );
        cy.intercept(
          'POST',
          `/api/v1/haul/builds/${build.market_id}/bringing`,
          (request) => {
            const until = new Date(AN_HOUR_AFTER + 172_800_000).toISOString();
            now.helping = true;
            now.bringing = request.body.goods.map((good: object) => ({
              ...good,
              who: null,
              until,
            }));
            request.reply({ statusCode: 204 });
          },
        ).as('told');
        cy.fixture('journeys/haul/where-to-buy.json').then((answers) =>
          cy.intercept(
            'GET',
            `/api/v1/haul/builds/${build.market_id}/sellers*`,
            answers.within_150,
          ),
        );
        cy.clock(AN_HOUR_AFTER, ['Date']);
        cy.visit('/', {
          onBeforeLoad(page) {
            withoutGraphics(page);
            page.localStorage.setItem('ed-finder:look:v1', look);
          },
        });
        cy.contains('[data-testid=now-first-steps] a', 'Help haul').should(
          'contain.text',
          `Test Commander Two is building ${build.site_name}: 16,201`,
        );
        nothingScrollsSideways();
        cy.injectAxe();
        cy.checkA11y();
        cy.contains('[data-testid=now-first-steps] a', 'Help haul').click();
        cy.location('pathname').should('eq', '/build/haul');
        cy.get(`[data-testid=haul-shared-${build.market_id}]`).should(
          'have.attr',
          'aria-pressed',
          'true',
        );
        cy.get('[data-testid=haul-where-open]').click();
        cy.get('[data-testid=haul-stops] > li').should('have.length', 5);
        cy.get('[data-testid=haul-tell-others]').should('not.exist');
        cy.contains('button', 'Send to EDMC').click();
        cy.get('[data-testid=haul-tell-others]')
          .should('contain.text', '15,661 t of 13 goods')
          .contains('button', "Tell the others I'm bringing these")
          .click();
        cy.wait('@told')
          .its('request.body.goods')
          .should('have.length', 13)
          .and('deep.include', { symbol: 'steel', tonnes: 4262 });
        cy.get('[data-testid=haul-tell-others]').should(
          'contain.text',
          'The others see that you are bringing',
        );
        cy.get('#haul-where-panel .side-panel-body').should(([body]) =>
          expect(body.scrollWidth).to.be.at.most(body.clientWidth),
        );
        cy.checkA11y('#haul-where-panel');
      });
    });

    it(`goes from a claim to the shopping for its planned first port, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      noPaceYet();
      nobodySeenYet();
      noStopsSent();
      const kept = aMembersMarks();
      cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
      cy.intercept('GET', '/api/v1/haul/carrier-link', {
        fixture: 'journeys/haul/carrier-link.json',
      });
      cy.intercept('GET', '/api/v1/exobiology/my-samples', { holdings: [] });
      cy.intercept('GET', '/api/v1/plan/catalogue', {
        fixture: 'journeys/plan-catalogue.json',
      });
      cy.intercept('GET', `/api/v1/plan/systems/${LP_634_1}/bodies`, {
        fixture: 'journeys/lp-634-1/plan-bodies.json',
      });
      theCargoFigures();
      const claim = {
        system_id64: LP_634_1,
        system_name: 'LP 634-1',
        claimed_at: new Date(AN_HOUR_AFTER - 3 * 3_600_000).toISOString(),
        first_port: 'waiting',
        due_at: new Date(AN_HOUR_AFTER + 28 * 86_400_000).toISOString(),
      };
      cy.intercept('GET', '/api/v1/haul/sites', {
        sites: [],
        claims: [claim],
        my_commanders: [],
      });
      cy.fixture('journeys/haul/haul.json').then((haul) =>
        cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
          ...haul,
          first_ports: [claim],
        }),
      );
      cy.clock(AN_HOUR_AFTER, ['Date']);
      cy.visit('/', {
        onBeforeLoad(page) {
          withoutGraphics(page);
          page.localStorage.setItem('ed-finder:look:v1', look);
          // The member's plan there, with nothing of it begun.
          const { state, version } = A_SMALL_PLAN;
          const [plan] = Object.values(state.projects);
          const steps = plan.build_plan_placements.map((step) => ({
            ...step,
            status: 'planned',
          }));
          page.localStorage.setItem(
            'ed_colony_projects_v1',
            JSON.stringify({
              version,
              state: {
                projects: {
                  [plan.id]: { ...plan, build_plan_placements: steps },
                },
              },
            }),
          );
        },
      });
      cy.get('[data-testid=now-claims]').should('contain.text', 'LP 634-1');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();
      cy.contains(
        '[data-testid=now-claims] a',
        'Shop for the first port',
      ).click();
      cy.location('pathname').should('eq', '/build/haul');
      cy.get('[data-testid=haul-plan-primary-port]').should(
        'have.attr',
        'aria-pressed',
        'true',
      );
      cy.get('[data-testid=haul-count-plan-primary-port]').should('be.checked');
      cy.then(() =>
        expect(kept.planned).to.deep.equal({ 'primary-port': 'on' }),
      );
    });
  }
});
