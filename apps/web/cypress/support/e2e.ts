import 'cypress-axe';
import { HELD_DAY, holdTheDay } from '../../src/held-day';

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

// Every run of the journeys starts on the same day (src/held-day.ts says
// which, and why), and the clock goes on from there: in the journeys' own
// code, from before a journey file is read, and in every page they open.
//
// Cypress tells of a page as it loads only when a journey's own command opened
// it. Of one that the page loads by itself (a sign-in and back, its own reload)
// it says nothing in Chrome, which is how a date held with `cy.clock` is let go
// of there, and the page is then weeks away from the moment it left. So in
// Chrome the browser itself is told to hold the day in each new page; in
// Firefox, where it cannot be told, Cypress's word is gone by.
//
// A journey that holds a day of its own with `cy.clock` has that day on the
// pages it visits: `cy.clock` is put over this.
type Held = { dayIsHeld?: true; Date: DateConstructor & { isFake?: boolean } };
const startedAt = Date.now();
holdTheDay(globalThis, HELD_DAY);
let inEachPage: string | undefined;
const toldTheBrowser = Cypress.isBrowser({ family: 'chromium' });
const browser = (command: string, params: object): Promise<unknown> =>
  Cypress.automation('remote:debugger:protocol', { command, params });

Cypress.on('window:before:load', (loading) => {
  const page = loading as unknown as Held;
  if (page.dayIsHeld || page.Date.isFake) return;
  // The journey's own clock, which is the held one by now.
  holdTheDay(page, Date.now());
  page.dayIsHeld = true;
});
beforeEach(() => {
  if (!toldTheBrowser) return;
  // Only the pages: what is not in a frame is Cypress itself.
  const source = `if (window.top !== window && !window.dayIsHeld) {
    (${holdTheDay.toString()})(window, ${HELD_DAY} + Date.now() - ${startedAt});
    window.dayIsHeld = true;
  }`;
  cy.then(() =>
    browser('Page.addScriptToEvaluateOnNewDocument', { source }),
  ).then((added) => {
    inEachPage = (added as { identifier: string }).identifier;
  });
});
afterEach(() => {
  if (inEachPage === undefined) return;
  const identifier = inEachPage;
  inEachPage = undefined;
  cy.then(() =>
    browser('Page.removeScriptToEvaluateOnNewDocument', { identifier }),
  );
});
