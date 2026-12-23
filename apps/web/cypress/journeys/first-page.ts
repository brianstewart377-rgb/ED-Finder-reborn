import {
  aMembersMarks,
  AN_HOUR_AFTER,
  aSignedOutVisitor,
  noPaceYet,
  noStopsSent,
  placesToSell,
  plansStayInTheBrowser,
  unanswered,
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
      noStopsSent();
      aMembersMarks({ faction: { 'Kumo Council': 'follow' } });
      placesToSell();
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
          cy.contains('Trips left').should('exist');
        });
        cy.get('[data-testid=now-claims]').should('contain.text', '5');
        cy.get('[data-testid=now-carriers]').should(
          'contain.text',
          'Jumping to Shinrarta Dezhra',
        );
        cy.get('[data-testid=now-unsold]').should('contain.text', '120 M');
        // Their own port is one press from being next in EDMC; the press
        // stays on the page.
        cy.intercept('PUT', '/api/v1/route', (request) =>
          request.reply({
            ready: true,
            route: {
              route_id: '00000000-0000-4000-8000-000000000005',
              sent_at: new Date(AN_HOUR_AFTER).toISOString(),
              ...request.body,
            },
          }),
        ).as('sent');
        cy.get('[data-testid=now-sell] [data-sell=nearest]').should(
          'contain.text',
          'The Pipework',
        );
        cy.get('[data-testid=now-sell] [data-sell=own]').within(() => {
          cy.contains('button', 'Your own port');
          cy.contains(
            'Run by your faction, Kumo Council: scans sold there lift its influence.',
          );
          cy.contains('button', 'Next stop in EDMC').click();
          cy.contains('Next in EDMC').should('be.visible');
        });
        cy.get('@sent')
          .its('request.body.stops.0')
          .should('include', { system: 'CPD-65 2513' });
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
        cy.contains('[data-testid=now-build] a', 'Where to buy').click();
        cy.location('pathname').should('eq', '/build/haul');
        cy.get('[data-testid=haul-where-panel]')
          .should('be.visible')
          .and('contain.text', build.site_name);
      });
    });
  }
});
