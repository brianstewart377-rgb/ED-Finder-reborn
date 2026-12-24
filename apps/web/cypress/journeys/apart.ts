// Each journey is over before the next one's answers are laid out: its page can
// ask nothing more, and nothing that it asked is still on its way.
//
// What a page saves as it is left it sends with `keepalive`: the browser lets
// that live longer than the page. (Notes, marks and trips are always sent so.)
// Cypress waits two seconds for word of such a request from the page, which is
// no longer there, and then gives it the answers of that moment. By then they
// were the next journey's, or the one's after it: on 24 December 2026 "Who gets
// in" was asked to save the plan of a journey three before it. The same day, in
// Firefox, an ordinary question asked at the very end came over as well.
//
// shared.ts brings this in, so it holds for every journey.

/** Questions the page asked that no journey has an answer for. */
export const unanswered: string[] = [];

/** The number a question goes by, for the look below. */
const NUMBER = 'x-journey-question';
/** Longer than Cypress holds one back. */
const HERE_BY_THEN = 8_000;
/** An ordinary question goes with its page. It is given this long to arrive, and
 * is then called off: the browser may never have sent it. */
const CALLED_OFF_AFTER = 2_000;

let journey = { over: false };
let asked = 0;
/** Asked, and not with Cypress yet: with `keepalive`, and the ordinary ones. */
const outliving = new Map<string, string>();
const ordinary = new Map<string, AbortController>();

Cypress.on('window:before:load', (page) => {
  const mine = journey;
  const send = page.fetch.bind(page);
  // The browser drops these itself, with the page.
  let leaving = false;
  const ofThisPage = new Set<string>();
  page.addEventListener('pagehide', () => {
    leaving = true;
    for (const number of ofThisPage) ordinary.delete(number);
  });
  const never = () => new Promise<Response>(() => {});
  page.fetch = async (...question: Parameters<typeof fetch>) => {
    // The journey is over: this never leaves, and is never answered.
    if (mine.over) return never();
    const request = new page.Request(...question);
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return send(request);
    asked += 1;
    const number = String(asked);
    request.headers.set(NUMBER, number);
    const callOff = new page.AbortController();
    if (request.keepalive)
      outliving.set(number, `${request.method} ${pathname}`);
    else if (!leaving) {
      ordinary.set(number, callOff);
      ofThisPage.add(number);
    }
    try {
      return await (request.keepalive
        ? send(request)
        : send(request, {
            signal: page.AbortSignal.any([request.signal, callOff.signal]),
          }));
    } catch (error) {
      if (mine.over) return never();
      throw error;
    } finally {
      ordinary.delete(number);
      // A page being closed says that a save has failed while the browser is
      // still sending it: then only its arrival counts.
      if (!leaving) outliving.delete(number);
    }
  };
});

beforeEach(() => {
  journey = { over: false };
  unanswered.length = 0;
  outliving.clear();
  ordinary.clear();
  // Only looks: the answers are the journey's.
  cy.intercept(
    { url: '/api/**', headers: { [NUMBER]: '*' }, middleware: true },
    (request) => {
      const number = String(request.headers[NUMBER]);
      outliving.delete(number);
      ordinary.delete(number);
    },
  );
});

// After each group's own look at what went unanswered. That can have missed
// only what was still on its way then.
afterEach(() => {
  let seen = 0;
  let since = 0;
  cy.then(() => {
    journey.over = true;
    seen = unanswered.length;
    since = performance.now();
  });
  cy.wrap(null, { log: false, timeout: HERE_BY_THEN }).should(() => {
    if (performance.now() - since > CALLED_OFF_AFTER)
      for (const [number, callOff] of [...ordinary]) {
        callOff.abort();
        ordinary.delete(number);
      }
    expect(ordinary.size, 'ordinary questions still on their way').to.equal(0);
    expect(
      [...outliving.values()],
      'saves of this journey that are still on their way',
    ).to.deep.equal([]);
  });
  cy.then(() =>
    expect(
      unanswered.slice(seen),
      'questions asked as a page was left that this journey has no answer for',
    ).to.deep.equal([]),
  );
});
