import 'cypress-axe';

// SCRATCH, never merged: the journeys' own clock three weeks ahead as well.
{
  const Real = Date;
  const AHEAD = 21 * 86_400_000;
  class Ahead extends Real {
    constructor(...given: unknown[]) {
      // @ts-expect-error scratch
      super(...(given.length ? given : [Real.now() + AHEAD]));
    }
    static now(): number {
      return Real.now() + AHEAD;
    }
  }
  globalThis.Date = Ahead as DateConstructor;
}


const A11Y_TIMEOUT_MS = 60_000;

Cypress.Commands.overwrite(
  'checkA11y',
  (originalFn, context, options, violationCallback, skipFailures) => {
    const previousTimeout = Cypress.config('defaultCommandTimeout');

    cy.then(() => {
      Cypress.config('defaultCommandTimeout', A11Y_TIMEOUT_MS);
    });
    originalFn(context, options, violationCallback, skipFailures);
    cy.then(() => {
      Cypress.config('defaultCommandTimeout', previousTimeout);
    });
  },
);

// A dynamically-imported build chunk can transiently fail to load under the CI
// preview server (observed firefox-only, e.g. during an SPA reload) and surface
// as an unhandled promise rejection. That is environmental noise, not a defect
// in what these specs assert: a genuinely broken build still fails their
// positive assertions (h1 visible, renderer-state=ready, etc.). Swallow ONLY
// that error — returning false prevents Cypress failing the test; every other
// uncaught exception makes this return true and still fails as usual.
Cypress.on(
  'uncaught:exception',
  (err) => !/dynamically imported module/i.test(err.message),
);

// "ResizeObserver loop completed with undelivered notifications": something
// that watches a size on the page changed that size, or one round it, while the
// browser was telling it. Cypress hears that only when it comes in the middle of
// a command, so a page that did it every time failed one run in fifty. Here
// every one is heard, and fails the journey it came in.
const loops: string[] = [];
Cypress.on('window:before:load', (page) => {
  page.addEventListener('error', (event) => {
    if (/ResizeObserver loop/u.test(event.message))
      loops.push(`${page.location.pathname}, ${page.innerWidth} wide`);
  });
});
beforeEach(() => {
  loops.length = 0;
});
afterEach(() => {
  cy.then(() =>
    expect(
      loops,
      'pages that changed a size while the browser was telling it',
    ).to.deep.equal([]),
  );
});

// SCRATCH, never merged: the real clock three weeks ahead where a journey does not hold it.
Cypress.on('window:before:load', (page) => {
  const Real = page.Date as DateConstructor & { isFake?: boolean };
  if (Real.isFake) return;
  const AHEAD = 21 * 86_400_000;
  class Ahead extends Real {
    constructor(...given: unknown[]) {
      // @ts-expect-error scratch
      super(...(given.length ? given : [Real.now() + AHEAD]));
    }
    static now(): number {
      return Real.now() + AHEAD;
    }
  }
  (page as unknown as { Date: unknown }).Date = Ahead;
});
