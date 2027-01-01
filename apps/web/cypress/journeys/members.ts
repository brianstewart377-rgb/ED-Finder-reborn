import { HELD_DAY } from '../../src/held-day';
import {
  aSignedOutVisitor,
  nothingScrollsSideways,
  plansStayInTheBrowser,
  unanswered,
  visit,
} from './shared';

// Who gets in. The site is for invited players: the owner makes a link, the
// invited player signs in with it, and anybody else is told so on a page.
// Nothing here goes to Frontier: the journey answers in its place.
const THE_SECRET = 'an-invite-link-for-a-test-0123456789abcdefg';

describe('Who gets in', () => {
  beforeEach(() => {
    unanswered.length = 0;
    aSignedOutVisitor();
    plansStayInTheBrowser();
  });
  afterEach(() => {
    cy.then(() =>
      expect(
        unanswered,
        'questions the page asked that this journey has no answer for',
      ).to.deep.equal([]),
    );
  });

  function signedInAs(name: string, owner: boolean): void {
    cy.intercept('GET', '/api/v1/auth/session', {
      authenticated: true,
      user: {
        account_id: owner
          ? '00000000-0000-4000-8000-000000000001'
          : '00000000-0000-4000-8000-000000000002',
        commander_name: name,
        commander_names: [name],
        is_owner: owner,
      },
      owner_claim_available: false,
    });
  }

  function theAccountPageAnswers(name: string): void {
    cy.intercept('GET', '/api/v1/auth/commanders', [
      {
        commander_id: '00000000-0000-4000-8000-000000000012',
        commander_name: name,
        journal_fid: 'F1000012',
        verified_at: '2026-12-22T22:00:00Z',
      },
    ]);
    cy.intercept('GET', '/api/v1/auth/identities', [
      {
        external_identity_id: '00000000-0000-4000-8000-000000000022',
        provider: 'frontier',
        linked_at: '2026-12-22T22:00:00Z',
      },
    ]);
    cy.intercept('GET', '/api/v1/plugin/keys', []);
    cy.intercept('GET', '/api/v1/journal/send-again', { files: 0 }).as(
      'journals',
    );
  }

  for (const [width, height] of [
    [1568, 1000],
    [390, 844],
  ] as const) {
    it(`the owner makes a link, and the invited player is in with it, ${width} wide`, () => {
      cy.viewport(width, height);
      const members = [
        {
          account_id: '00000000-0000-4000-8000-000000000001',
          commander_names: ['Test Commander One'],
          joined: '2026-11-14',
          last_here: '2026-12-22',
          stopped: false,
          is_owner: true,
          invited_as: null as string | null,
        },
      ];
      const invite = {
        invite_id: '00000000-0000-4000-8000-000000000031',
        note: 'a friend',
        made_at: '2026-12-22T22:00:00Z',
        expires_at: '2027-01-05T22:00:00Z',
      };
      let waiting: (typeof invite)[] = [];
      cy.intercept('GET', '/api/v1/members', (request) =>
        request.reply({
          invites_ready: true,
          recently_signed_in: true,
          invites: waiting,
          members,
        }),
      ).as('members');
      cy.intercept('POST', '/api/v1/members/invites', (request) => {
        expect(request.body).to.deep.equal({ note: 'a friend' });
        waiting = [invite];
        request.reply({
          statusCode: 201,
          body: {
            invite,
            link: `https://ed-finder.app/invite#${THE_SECRET}`,
          },
        });
      });

      // The owner comes to the page from Account.
      signedInAs('Test Commander One', true);
      theAccountPageAnswers('Test Commander One');
      visit('/account');
      cy.wait('@journals');
      cy.contains('li', 'Test Commander One · F1000012');
      cy.contains('a', 'Members and invites').click();
      cy.location('pathname').should('eq', '/account/members');
      cy.wait('@members');
      cy.contains('Only you so far');
      cy.contains('label', 'Who is it for?').find('input').type('a friend');
      cy.contains('button', 'Make an invite link').click();
      cy.wait('@members');
      cy.get('[data-new-invite]')
        .should('contain.text', 'The link for a friend')
        .and('contain.text', 'until 5 January 2027')
        .find('code')
        .should('have.text', `https://ed-finder.app/invite#${THE_SECRET}`);
      cy.contains('h2', 'Not used yet');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();

      // The invited player opens it, in a browser where nobody is signed in.
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/session-guest.json',
      });
      const asked: string[] = [];
      // Only looks: the answers are still those above.
      cy.intercept({ url: '**', middleware: true }, (request) => {
        asked.push(`${request.url} ${String(request.headers['referer'])}`);
      });
      cy.intercept('POST', '/api/v1/auth/frontier/invite', (request) => {
        expect(request.body).to.deep.equal({ secret: THE_SECRET });
        // Frontier, and back again, signed in.
        request.reply({ authorization_url: '/account' });
      }).as('invited');
      // A page of its own first, so that the link is a page load and not a
      // jump within the page that is open.
      visit('/');
      visit(`/invite#${THE_SECRET}`);
      cy.contains('h1', 'You are invited to ED-Finder');
      // The secret is gone from the address, and nothing was asked with it.
      cy.location('href').should('match', /\/invite$/u);
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();
      cy.then(() => signedInAs('Test Commander Two', false));
      cy.contains('main button', 'Sign in with Frontier').click();
      cy.wait('@invited');
      cy.location('pathname').should('eq', '/account');
      cy.contains('.commander-names', 'Test Commander Two');
      cy.contains('Members and invites').should('not.exist');
      cy.then(() => {
        expect(asked.join('\n')).not.to.contain(THE_SECRET);
      });
      cy.window().then((page) =>
        expect(page.sessionStorage.getItem('ed-finder:invite:v1')).to.equal(
          null,
        ),
      );

      // A week later, signed out by then, they come back by the same link.
      cy.intercept('GET', '/api/v1/auth/session', {
        fixture: 'journeys/session-guest.json',
      });
      cy.intercept('POST', '/api/v1/auth/frontier/invite', {
        statusCode: 410,
        body: { detail: 'This invite has been used.' },
      });
      cy.intercept('GET', '/api/v1/auth/frontier/login*', (request) =>
        request.redirect('/account'),
      ).as('plainly');
      visit('/');
      visit(`/invite#${THE_SECRET}`);
      cy.contains('main button', 'Sign in with Frontier').click();
      cy.contains('h1', 'This invite no longer works');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();
      cy.then(() => signedInAs('Test Commander Two', false));
      cy.contains('main button', 'Sign in with Frontier').click();
      cy.wait('@plainly');
      cy.contains('.commander-names', 'Test Commander Two');
    });

    it(`a stranger signs in, is told whom the site is for, and goes back to where they were, ${width} wide`, () => {
      cy.viewport(width, height);
      cy.intercept('GET', '/api/v1/auth/frontier/login*', (request) => {
        const from = new URL(request.url).searchParams.get('return_to');
        request.redirect(
          `/sign-in?why=no-invite&to=${encodeURIComponent(from ?? '/')}`,
        );
      });
      visit('/build');
      cy.contains('header button', 'Sign in').click();
      cy.location('pathname').should('eq', '/sign-in');
      cy.contains('h1', 'ED-Finder is for invited players');
      cy.contains('open the link you were sent');
      nothingScrollsSideways();
      cy.injectAxe();
      cy.checkA11y();
      cy.contains('a', 'Back to where you were').click();
      cy.location('pathname').should('eq', '/build');
    });
  }

  it('a member stops being let in, after the owner was asked, and can be let back in', () => {
    cy.viewport(1280, 800);
    const other = {
      account_id: '00000000-0000-4000-8000-000000000002',
      commander_names: ['Test Commander Two'],
      joined: '2026-12-03',
      last_here: '2026-12-20',
      stopped: false,
      is_owner: false,
      invited_as: 'a friend',
    };
    cy.intercept('GET', '/api/v1/members', (request) =>
      request.reply({
        invites_ready: true,
        recently_signed_in: true,
        invites: [],
        members: [other],
      }),
    );
    cy.intercept('POST', '/api/v1/members/*/stop', (request) => {
      other.stopped = true;
      request.reply({ statusCode: 204 });
    });
    cy.intercept('POST', '/api/v1/members/*/let-back-in', (request) => {
      other.stopped = false;
      request.reply({ statusCode: 204 });
    });
    signedInAs('Test Commander One', true);
    visit('/account/members');
    cy.contains('button', 'Stop access').click();
    cy.contains('Nothing of theirs is deleted');
    cy.injectAxe();
    cy.checkA11y();
    cy.contains('button', 'Yes, stop access').click();
    cy.contains('.kit-badge', 'Stopped');
    cy.checkA11y();
    cy.contains('button', 'Let back in').click();
    cy.contains('.kit-badge', 'Stopped').should('not.exist');
    cy.contains('button', 'Stop access');
  });

  it('all that is theirs is downloaded by itself once a member has signed in again', () => {
    cy.viewport(390, 844);
    // No `cy.clock` here. The page keeps when the member left for the sign-in
    // and asks on its return, loaded anew, whether that was under ten minutes
    // ago (auth/go-on.ts). Chrome lets go of a date held with `cy.clock` on
    // that load, so the two moments would be weeks apart and nothing would be
    // downloaded. The day held for every journey (cypress/support/e2e.ts) is
    // put on each page as it loads, and is the same before and after.
    // Frontier, and straight back to where they were, signed in a moment ago.
    const now = { fresh: false };
    cy.intercept('GET', '/api/v1/auth/frontier/login*', (request) => {
      now.fresh = true;
      const from = new URL(request.url).searchParams.get('return_to');
      request.redirect(from ?? '/');
    }).as('again');
    signedInAs('Test Commander Two', false);
    theAccountPageAnswers('Test Commander Two');
    cy.intercept('GET', '/api/v1/my-data', (request) =>
      now.fresh
        ? request.reply({
            headers: { 'content-type': 'application/octet-stream' },
            body: '{"notes": [],\n"complete": true}\n',
          })
        : request.reply({
            statusCode: 403,
            body: { detail: 'Sign in again to download what is yours' },
          }),
    ).as('file');
    visit('/account');
    cy.contains('button', 'Download everything').click();
    cy.contains('section', 'Download all that’s yours').within(() => {
      cy.contains('[role=alert]', 'needs a sign-in from the last 15 minutes');
      cy.contains('button', 'Sign in again').click();
    });
    cy.wait('@again');
    cy.location('pathname').should('eq', '/account');
    cy.window().then((page) =>
      expect(
        page.Date.now() - HELD_DAY,
        'the page that came back is on the held day',
      ).to.be.within(0, 3_600_000),
    );
    cy.contains('[role=status]', 'is ready').should('be.visible');
    cy.get('@file.all').should('have.length', 2);
    nothingScrollsSideways();
  });
});
