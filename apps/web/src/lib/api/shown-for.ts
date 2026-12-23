// Which member this tab is showing the pages of. The sign-in itself is a
// cookie, shared by every tab of the browser: when another member signs in in
// one tab, the others go on showing the first one until they are told.
//
// So every request says whose page it comes from (client.ts), and the site
// refuses one that comes from another member's page than the one signed in
// (apps/api/src/edfinder_api/auth.py). The tab then asks who is signed in now.

/** The header both ways: whose page asks, and that somebody else is signed in. */
export const SHOWN_FOR = 'X-Signed-In-As';

let account: string | null = null;
let ask: (() => void) | null = null;

/** Said by the sign-in (auth.ts) each time it learns who is there. */
export function showingFor(whose: string | null): void {
  account = whose;
}
/** What to do when the site says that somebody else is signed in. */
export function whenSomebodyElse(then: () => void): void {
  ask = then;
}

/** Puts the member on a request, unless it already says whose it is. */
export function sayWhose(request: Request): void {
  if (account && !request.headers.has(SHOWN_FOR))
    request.headers.set(SHOWN_FOR, account);
}
export function hear(response: Response): void {
  if (response.status === 403 && response.headers.has(SHOWN_FOR)) ask?.();
}
