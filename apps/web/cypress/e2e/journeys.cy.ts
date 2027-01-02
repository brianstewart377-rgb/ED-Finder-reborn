// What a visitor does on the site, start to finish, in a real browser.
//
// The API's answers are played back from files: real answers the live site
// gave to a signed-out visitor on 15 November 2026 (cypress/fixtures/journeys).
// So these run with no API and no database, and the same on every machine.
// The system looked at, LP 634-1, is a real one near Sol with five bodies and
// no stations, so no player's fleet carrier is named in a fixture.
//
// Any question the page asks the API that is not listed here fails the
// journey: a page that starts asking for something new must be given a real
// answer for it here, not left to fail quietly.
//
// The journeys are in cypress/journeys, a file for each group; what more than
// one group needs is in shared.ts there. They run in the order below, as one
// file to Cypress: a second one stops it between the two with the Chrome used
// here ("* is not a valid URL"), before any journey of the second file runs.
//
// How the galaxy map draws is not tested here. It needs a real graphics card and is
// recorded with Playwright on one (CLAUDE.md, "Tests: one job per tool"). Each
// journey runs as on a device whose graphics cannot draw it, which the site
// promises to cope with: "The rest of the site works without it." What is
// around the map (its panel, the card of a system, the way back to Find) is.

import '../journeys/visitor';
import '../journeys/haul';
import '../journeys/exobiology';
import '../journeys/mining';
import '../journeys/map';
import '../journeys/phone-menu';
import '../journeys/first-page';
import '../journeys/notes';
import '../journeys/words';
import '../journeys/phone-back';
import '../journeys/go-to';
import '../journeys/claiming';
import '../journeys/factions';
import '../journeys/plan';
import '../journeys/hints';
import '../journeys/asking';
import '../journeys/plans-on-every-device';
import '../journeys/year';
import '../journeys/members';
import '../journeys/signing-out';
import '../journeys/phone-messages';
import '../journeys/between-sizes';
