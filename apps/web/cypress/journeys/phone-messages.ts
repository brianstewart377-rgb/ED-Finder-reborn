import {
  aSignedOutVisitor,
  nothingScrollsSideways,
  plansStayInTheBrowser,
  unanswered,
  withoutGraphics,
} from './shared';

// ---------------------------------------------------------------------------
// Messages on a phone: On, a test, Off, and signing out. A browser under test has
// no company behind it that brings messages, so those parts of it are stand-ins:
// what the phone gives, and that a message has come. What the site answers has the
// shape of its own answers (tests/test_member_phones.py), and the address is made up.
// ---------------------------------------------------------------------------

const ADDRESS = 'https://fcm.googleapis.com/fcm/send/made-up';
/** Its SHA-256, by which the site speaks of it. */
const KNOWN_BY =
  '1408d4d7ecd8398d3cdfebc787a10a6f05f99dcfb83a13799ae7812a9600e37f';

describe('Messages on a phone', () => {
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

  /** A phone's browser, with what it has of messages. */
  function aPhone(win: Window) {
    const has = { address: null as string | null, asked: 0 };
    const hears = new Set<(event: MessageEvent) => void>();
    const subscription = () =>
      has.address && {
        endpoint: has.address,
        options: { applicationServerKey: null },
        toJSON: () => ({
          endpoint: has.address,
          keys: { p256dh: 'the-key', auth: 'the-secret' },
        }),
        unsubscribe: async () => ((has.address = null), true),
      };
    const registration = {
      pushManager: {
        getSubscription: async () => subscription(),
        subscribe: async () => ((has.address = ADDRESS), subscription()),
      },
      unregister: async () => true,
    };
    const stands = (on: object, name: string, value: unknown) =>
      Object.defineProperty(on, name, { configurable: true, value });
    stands(win.navigator, 'serviceWorker', {
      ready: Promise.resolve(registration),
      register: async () => registration,
      getRegistration: async () => registration,
      addEventListener: (_: string, hear: (event: MessageEvent) => void) =>
        hears.add(hear),
      removeEventListener: (_: string, hear: (event: MessageEvent) => void) =>
        hears.delete(hear),
    });
    stands(win, 'PushManager', function PushManager() {});
    stands(win, 'Notification', {
      permission: 'default',
      requestPermission: async () => ((has.asked += 1), 'granted'),
    });
    const { matchMedia } = win;
    stands(win, 'matchMedia', (query: string) =>
      query === '(pointer: coarse)'
        ? { matches: true }
        : matchMedia.call(win, query),
    );
    return {
      has,
      comes: (mark: string) =>
        hears.forEach((hear) =>
          hear(new MessageEvent('message', { data: { phoneMessage: mark } })),
        ),
    };
  }

  /** What the site keeps of the member's phones. */
  function theSitesPhones() {
    let phones: Record<string, unknown>[] = [];
    cy.intercept('GET', '/api/v1/phones', (request) =>
      request.reply({ ready: true, site_key: `BA${'A'.repeat(85)}`, phones }),
    );
    cy.intercept('POST', '/api/v1/phones', (request) => {
      const { name, carrier, claim, says_little } = request.body;
      const one = {
        phone_id: '00000000-0000-4000-8000-000000000001',
        ...{ name, carrier, claim, says_little },
        added_at: '2026-12-27T10:00:00Z',
        signed_in: true,
        reached_at: null,
        through: 'Google',
        known_by: KNOWN_BY,
      };
      phones = [one];
      request.reply(one);
    }).as('on');
    cy.intercept('PUT', '/api/v1/phones/*', (request) => {
      phones = [{ ...phones[0], ...request.body }];
      request.reply(phones[0]);
    }).as('changed');
    cy.intercept('DELETE', '/api/v1/phones/*', (request) => {
      phones = [];
      request.reply(204);
    }).as('off');
    cy.intercept('POST', '/api/v1/phones/off', (request) => {
      phones = [];
      request.reply(204);
    }).as('left');
    cy.intercept('POST', '/api/v1/phones/*/test', {
      outcome: 'taken',
      mark: 'test-1',
    }).as('tried');
  }

  function openAccount(): Cypress.Chainable<ReturnType<typeof aPhone>> {
    let phone: ReturnType<typeof aPhone>;
    cy.visit('/account', {
      onBeforeLoad: (win) => {
        withoutGraphics(win);
        phone = aPhone(win);
      },
    });
    return cy.then(() => phone);
  }

  beforeEach(() => {
    aSignedOutVisitor();
    cy.intercept('GET', '/api/v1/auth/session', {
      fixture: 'journeys/haul/session-member.json',
    });
    plansStayInTheBrowser();
    cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
    cy.intercept('GET', '/api/v1/auth/identities', { body: [] });
    cy.intercept('GET', '/api/v1/auth/commanders', { body: [] });
    cy.intercept('GET', '/api/v1/journal/send-again', { files: 0 });
    cy.intercept('POST', '/api/v1/auth/logout', {
      fixture: 'journeys/session-guest.json',
    }).as('logout');
    theSitesPhones();
  });

  for (const look of ['steel', 'hud'])
    it(`are switched on, tried and switched off again on a phone, ${look}`, () => {
      cy.viewport(390, 844);
      openAccount().then((phone) => {
        cy.document().then((page) => {
          page.documentElement.dataset.look = look;
        });
        cy.get('[data-testid=phone-messages]').as('panel').scrollIntoView();
        cy.get('@panel')
          .should('contain.text', 'Messages on this phone')
          .then(() => expect(phone.has.asked, 'asked by itself').to.equal(0));
        cy.get('@panel').contains('button', /^On$/u).click();
        cy.wait('@on').its('request.body').should('deep.include', {
          push_address: ADDRESS,
          carrier: true,
          claim: true,
        });
        cy.get('@panel').contains('button', 'Send me a test').click();
        cy.wait('@tried');
        cy.get('[data-testid=phone-test]')
          .should('contain.text', 'Google has it. Look at your phone.')
          .then(() => phone.comes('test-1'));
        cy.get('[data-testid=phone-test]').should(
          'contain.text',
          'It has come to this phone.',
        );
        nothingScrollsSideways();
        cy.get('@panel').contains('label', 'Your claim runs out').click();
        cy.wait('@changed')
          .its('request.body')
          .should('deep.include', { carrier: true, claim: false });
        cy.get('@panel').contains('button', 'Off').click();
        cy.wait('@off');
        cy.get('@panel').contains('button', /^On$/u).should('be.visible');
        cy.then(() => expect(phone.has.address).to.equal(null));
      });
    });

  it('stand first on Account on a phone, and move nothing when the site has answered', () => {
    cy.intercept('GET', '/api/v1/phones', (request) =>
      request.reply({
        delay: 1_500,
        body: { ready: true, site_key: `BA${'A'.repeat(85)}`, phones: [] },
      }),
    ).as('phones');
    cy.viewport(390, 844);
    openAccount();
    const next = '#plugin-keys-heading';
    let top = 0;
    cy.document().then((page) => cy.wrap(page.fonts.ready));
    cy.get(next).then(([heading]) => {
      top = heading.getBoundingClientRect().top;
      const panel = heading.ownerDocument.querySelector(
        '[data-testid=phone-messages]',
      )!;
      expect(panel.getBoundingClientRect().bottom).to.be.at.most(top);
    });
    cy.wait('@phones');
    cy.get('[data-testid=phone-messages]')
      .contains('button', /^On$/u)
      .should('be.visible');
    cy.get(next).should(([heading]) =>
      expect(heading.getBoundingClientRect().top).to.be.closeTo(top, 1),
    );
  });

  it('stop on a phone where the member signs out', () => {
    cy.viewport(390, 844);
    openAccount().then((phone) => {
      cy.get('[data-testid=phone-messages]')
        .contains('button', /^On$/u)
        .click();
      cy.wait('@on');
      cy.get('[data-testid=phone-messages]').contains(
        'button',
        'Send me a test',
      );
      cy.get('[data-testid=sign-out]').click();
      cy.wait('@left').its('request.body').should('deep.equal', {
        push_address: ADDRESS,
      });
      cy.wait('@logout');
      cy.contains('.workspace-header button', 'Sign in').should('be.visible');
      cy.then(() => expect(phone.has.address).to.equal(null));
    });
  });
});
