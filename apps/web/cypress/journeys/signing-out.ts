import {
  AN_HOUR_AFTER,
  aMembersNotes,
  aMembersTrips,
  aSignedOutVisitor,
  noStopsSent,
  nothingScrollsSideways,
  placesToSell,
  plansStayInTheBrowser,
  unanswered,
  visit,
} from './shared';

// ---------------------------------------------------------------------------
// Signing out: from Account, and never by one press too many. A side panel's
// Close lies over the header's right end. While Sign out was there, a second
// press on Close signed the member out (27 December 2026).
// ---------------------------------------------------------------------------

describe('Signing out', () => {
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

  /** Two presses at the middle of this, one soon after the other, each on
   * whatever is there by then. */
  function pressTwice(selector: string): void {
    cy.get(selector).then(async ($key) => {
      const page = $key[0].ownerDocument;
      const { left, top, width, height } = $key[0].getBoundingClientRect();
      const [clientX, clientY] = [left + width / 2, top + height / 2];
      for (const detail of [1, 2]) {
        page.elementFromPoint(clientX, clientY)!.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            clientX,
            clientY,
            detail,
          }),
        );
        await new Promise((done) => setTimeout(done, 120));
      }
    });
  }

  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [1280, 800, 'hud'],
    [390, 844, 'steel'],
  ] as const)
    it(`is done on Account, and never by pressing Close twice, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      aMembersNotes();
      aMembersTrips();
      noStopsSent();
      placesToSell();
      cy.intercept('GET', '/api/v1/exobiology/last-seen', {
        body: {
          system: { id64: '11304103', name: 'Eta Carinae' },
          seen_at: new Date(AN_HOUR_AFTER - 600_000).toISOString(),
          source: 'plugin',
        },
      });
      cy.intercept('GET', '/api/v1/exobiology/targets*', {
        fixture: 'journeys/exobiology-near-eta-carinae.json',
      });
      cy.intercept('GET', '/api/v1/exobiology/my-samples', {
        fixture: 'journeys/exobiology-my-samples.json',
      });
      cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
      cy.intercept('GET', '/api/v1/auth/identities', { body: [] });
      cy.intercept('GET', '/api/v1/auth/commanders', { body: [] });
      cy.intercept('GET', '/api/v1/journal/send-again', { files: 0 });
      cy.intercept('POST', '/api/v1/auth/logout', {
        fixture: 'journeys/session-guest.json',
      }).as('logout');
      cy.clock(AN_HOUR_AFTER, ['Date']);
      visit('/exobiology');
      cy.document().then((page) => {
        page.documentElement.dataset.look = look;
      });
      cy.get('#exo-start').should('have.value', 'Eta Carinae');
      cy.get('#exo-range').type('30');
      cy.contains('button', 'Find targets').click();
      cy.get('[data-testid=exo-row]').should('have.length', 14);

      const panel = '.side-panel:not([hidden])';
      cy.scrollTo('top');
      // Its Close can be pressed from the first moment, while the panel is
      // still on its way in, and a quick press is not lost.
      cy.contains('button', 'Why this one?').then(async ($open) => {
        const page = $open[0].ownerDocument;
        $open[0].click();
        await new Promise((next) =>
          page.defaultView!.requestAnimationFrame(next),
        );
        const close = page.querySelector(`${panel} header button`)!;
        const { left, top, width, height } = close.getBoundingClientRect();
        const there = page.elementFromPoint(left + width / 2, top + height / 2);
        expect(page.querySelector(panel)!.getAnimations()).to.have.length(1);
        expect(close.contains(there), 'Close can be pressed').to.equal(true);
      });
      pressTwice(`${panel} header button`);
      cy.get(panel).should('not.exist');
      // Still in, and still here.
      cy.get('@logout.all').should('have.length', 0);
      cy.location('pathname').should('eq', '/exobiology');
      cy.get('.commander-link').should('be.visible');
      cy.contains('.workspace-header button', 'Sign out').should('not.exist');

      // Out is one page away, at its top. On a phone the way there is right
      // under Close, so not before the half second is over.
      cy.wait(600);
      cy.get('.commander-link').click();
      cy.location('pathname').should('eq', '/account');
      cy.get('[data-testid=sign-out]').should(($key) =>
        expect($key[0].getBoundingClientRect().bottom).to.be.lessThan(320),
      );
      nothingScrollsSideways();
      cy.get('[data-testid=sign-out]').click();
      cy.wait('@logout');
      cy.contains('.workspace-header button', 'Sign in').should('be.visible');
    });

  for (const [width, height, look] of [
    [1568, 1000, 'steel'],
    [390, 844, 'hud'],
  ] as const)
    it(`is done for a phone that is gone, from Account, ${width} wide, ${look}`, () => {
      cy.viewport(width, height);
      aSignedOutVisitor();
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/haul/session-member.json',
      });
      plansStayInTheBrowser();
      cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
      cy.intercept('GET', '/api/v1/auth/identities', { body: [] });
      cy.intercept('GET', '/api/v1/auth/commanders', { body: [] });
      cy.intercept('GET', '/api/v1/journal/send-again', { files: 0 });
      const [here, desk, phone] = [
        ['2026-12-24T09:00:00Z', '2026-12-26T19:00:00Z'],
        ['2026-12-01T20:15:00Z', '2026-12-25T12:30:00Z'],
        ['2026-11-30T08:40:00Z', '2026-12-20T21:04:00Z'],
      ].map(([signed_in_at, last_visit_at], at) => ({
        sign_in_id: `00000000-0000-4000-8000-00000000000${at + 1}`,
        signed_in_at,
        last_visit_at,
        this_browser: at === 0,
      }));
      let there = [here, desk, phone];
      cy.intercept('GET', '/api/v1/auth/sign-ins', (request) =>
        request.reply(there),
      );
      cy.intercept('DELETE', '/api/v1/auth/sign-ins/*', (request) => {
        there = there.filter((one) => !request.url.endsWith(one.sign_in_id));
        request.reply({ statusCode: 204 });
      }).as('end');
      visit('/account');
      cy.document().then((page) => {
        page.documentElement.dataset.look = look;
      });
      cy.get('[data-testid=sign-in]').should('have.length', 3);
      cy.get('[data-testid=sign-in]')
        .first()
        .should('contain.text', 'This browser')
        .find('button')
        .should('not.exist');
      cy.contains('[data-testid=sign-in]', 'Last visit 20 Dec 2026')
        .should('contain.text', 'Signed in since 30 Nov 2026')
        .contains('button', 'Sign out')
        .click();
      cy.get('[data-testid=ask]')
        .should('contain.text', 'with the last visit 20 Dec 2026')
        .contains('button', 'Sign it out')
        .click();
      cy.wait('@end')
        .its('request.url')
        .should('match', /000000000003$/u);
      cy.contains('[role=status]', 'That browser is signed out.').should(
        'have.focus',
      );
      cy.get('[data-testid=sign-in]').should('have.length', 2);
      // Still in, here.
      cy.get('[data-testid=sign-out]').should('be.visible');
      nothingScrollsSideways();
    });

  it('asks before a Frontier account is unlinked, and Back on a phone is no', () => {
    cy.viewport(390, 844);
    aSignedOutVisitor();
    cy.intercept('GET', '/api/v1/auth/session', {
      fixture: 'journeys/haul/session-member.json',
    });
    plansStayInTheBrowser();
    const linked = ['One', 'Two'].map((name, at) => ({
      external_identity_id: `00000000-0000-4000-8000-00000000000${at + 1}`,
      provider: 'frontier',
      linked_at: `2026-12-1${at}T10:00:00Z`,
      commander_names: [`Test Commander ${name}`],
    }));
    cy.intercept('GET', '/api/v1/auth/identities', linked);
    cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
    cy.intercept('GET', '/api/v1/auth/commanders', { body: [] });
    cy.intercept('GET', '/api/v1/journal/send-again', { files: 0 });
    cy.intercept('DELETE', '/api/v1/auth/identities/*', { statusCode: 204 }).as(
      'unlink',
    );
    visit('/account');
    for (const answer of ['back', 'Keep it', 'Unlink it']) {
      cy.contains('li', 'Test Commander Two')
        .contains('button', 'Unlink')
        .click();
      cy.get('[data-testid=ask]')
        .should('be.visible')
        .and(
          'contain.text',
          'Unlink the Frontier account of Test Commander Two?',
        );
      nothingScrollsSideways();
      cy.get('@unlink.all').should('have.length', 0);
      if (answer === 'back') {
        cy.window()
          .its('history.state')
          .should('have.property', 'ed-finder:over', 1);
        cy.go('back');
      } else cy.get('[data-testid=ask]').contains('button', answer).click();
      cy.get('[data-testid=ask]').should('not.exist');
      cy.location('pathname').should('eq', '/account');
    }
    cy.wait('@unlink')
      .its('request.url')
      .should('match', /000000000002$/u);
  });
});
