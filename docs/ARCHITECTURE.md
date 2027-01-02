# ED-Finder: the detail behind the rules

`CLAUDE.md` has the short rules and is read every time. This file has the
detail, the limits and the reasons, and is read when the work touches them.
A rule that changes is changed in both. How each part works, from the nightly
jobs to the backups, is in `README.md`; why it came to be so is in
`docs/history`.

## The scale

- 10–20 invite-only users, usually 2–3 at once. One Raspberry Pi 5 at home.
- Build for that. Don't build for 198 million systems or for a public site.
- The whole raw galaxy stays in the database. Scores and Find's facts are
  kept only for the systems within 500 ly of an inhabited system (about 41
  million), and brought up to date every night. Nothing is worked out "on
  request".
- Two exceptions. The first: Plan's layout solver (`apps/api/src/edfinder_api/layout_solver`). It is
  not sized for the Pi, and it works a plan out when it is asked. The owner
  expects to run it on his gaming PC or a small server (`docs/roadmap.md`).
- The second: the Exobiology page's list (`apps/api/src/edfinder_api/exobiology`). The
  owner wants it around wherever the pilot is, mostly far outside the 500 ly
  band, so it is worked out when it is asked, for signed-in members and
  within limits: at most 100 ly, the nearest 10,000 systems, 600 planets of
  the right kind, 50 targets, 5 seconds a statement, and as many searches a
  minute as Find allows. It reads by indexes the database already has.
  "What is worth a stop on the way?", in a planned trip, is the same list along
  the trip instead of round a system: at most 500 ly of the way at a time and
  20 ly to each side of it, within the same limits.
  "Not reported", on the same page, is worked out when it is asked too
  (`exobiology/unreported.py`): 64 looks by the key of `systems` for each box of
  the game's within the distance, about 500 for 50 ly and never more than 5,184.
  Its first list, the systems known by name only (`exobiology/known_by_name.py`), finds
  the systems within at most 50 ly as Targets does, by the 10 ly cells, and takes those
  with no star and no planet on record: at most the nearest 3,000. For the best 100 it
  asks whether anybody has come across them since.
  How near people live to each system of these lists is one look into the
  inhabited systems (`exobiology/people.py`), for at most 600 of them.
- The rule is about the galaxy. A member's own journals are read when they are
  asked for, by an index and within limits. The most at once is "Your 2026"
  (`journal/year.py`): a month's lines at a time, one member at a time, and only
  what they come to is kept, for a day.
  The map's Exploring view (`journal/on_map.py`) reads the same way, the newest month
  first, and stops at a whole month after 40,000 jumps or 12 seconds: the page then says
  from which day on it is. All of it is over in 25 seconds.
  "My samples" has 15 seconds for the whole answer, and its searches for missing time
  5 seconds together, the newest death first (`exobiology/missing_time.py`): after one that
  ran out of time it makes no more, and the page says what is not known.
- A member's own mining sales (`mining_sales.py`) are read when they are asked for too: at most
  10,000 rows of one member, the most that is kept, in 5 seconds. Their rates are worked out from
  those each time and kept nowhere, so that a rule that changes changes older runs as well.
- Reading what is stored, for the one system asked about, is no exception either.
  "What a claim opens" (`edfinder_api/claim_opens.py`) reads the 1 to 8 cells of
  Find's facts that a claim's reach touches, by their index: 5 seconds at most,
  60 a minute, and nothing is kept. The map's rare stars (`edfinder_api/rare_stars.py`)
  are read the same way: the cells within 50 ly of where the member is, no more than
  150,000 rows and 50 systems of each kind, in 5 seconds together. What those facts do not
  have (further than 500 ly from people, no star on record, a list that is being written)
  is said to be not known, and never to be none. Where to mine and sell for a power's merits
  (`edfinder_api/mining_places.py`) is read so too: the inhabited systems within 50 or 100 ly, the
  nearest 3,000 that fit, what their stations pay as the nightly work and the listener have written it
  down, and the rings of at most 800 of them, in 5 seconds together. One system by the slots a member counted
  (`POST /api/find/economy/system/{id64}`) is worked out from that system's own
  bodies, 120 a minute, and neither the counts nor the answer are kept. Which
  body a station in orbit is at (`edfinder_api/orbits.py`, through
  `haul/which_body.py`, for the System Map and Plan's "what stands") is a sum
  over the system's bodies, with no table of its own.
- **Strangers' files** are opened in one place only: the pictures for My codex, by the
  nightly work, in a container that has no network, no database and no rights
  (`deploy/codex_pictures.py`). The API and the page never open or fetch one.
- `tests/test_exobiology.py` checks those numbers against `CLAUDE.md`, so a
  limit that changes is changed in the code, in `CLAUDE.md` and here.

## How we work

- **Copy, don't rewrite.** Code here came from the old `ed-finder` repo.
  Improve it one change at a time, through a pull request.
- **Keep the process small.** No governance docs, receipts or sign-off
  ledgers. A pull request needs all of CI green. A Codex review is read and
  answered when one appears, but is not waited for. Once CI is green the
  agent merges its own pull request (the owner's standing instruction).
- **Catch it before pushing.** Run the whole test suite and the linters
  first. A second round of CI for something that could have been caught
  costs the owner an evening.
- **Don't add a changelog file.** Git history and PR descriptions are the
  record. (Every PR editing the same changelog spot caused merge conflicts.)
- **The plan** is `docs/plan-2026-11-08.pdf`. If a change alters the plan,
  say so in the PR. **Where things stand** is `docs/roadmap.md`: when a step
  is finished or the order of work changes, bring it up to date in the same
  PR.

## The database

- The schema stays as it is. A new table, or a change to one, needs the
  owner's agreement to its design first.
- Migrations are reviewed SQL. The owner applies them on the Pi, only after a
  fresh backup.
- **A migration changes the shape of tables and nothing else.** No statement
  in one reads or writes millions of rows. Rows are changed by the nightly
  work, in small batches that can stop and carry on. A change to what a row
  holds gets a new layout name, so that every row is written again that way
  and nothing reads a row written the old way.
- A build and its migration must be safe in either order. Where they cannot
  be, the PR says which comes first and why.

## The Pi

- The agent has no access to the Pi. The owner runs everything there, from
  commands the agent gives him.
- **No heavy one-off job** where the nightly work, in small pieces, can do
  the same thing. (What happened on 25 November 2026 is in
  `docs/pi-move.md`, under migration `033`.)
- One change per restart, so that a Pi that does not come back has one
  possible cause.
- The scripts in `deploy/` run on the Pi as root and use the Python standard
  library only.
- **The site's own keys** are in `/etc/edfinder-keys`, a folder that only root
  can open. The API is shown it read-only, the test copy of a new build is shown
  an empty folder, and **no backup has it**, neither the small nor the full one.

  | File | What it is for | Made by | If it is lost |
  |---|---|---|---|
  | `frontier_token.key` | locks members' Frontier keys (the carrier link) | the owner, once | each member who agreed signs in with Frontier again |
  | `phone_messages.key` | signs messages to members' phones | `edfinder_deploy.py`, before it starts the live site, where there is none | the next update makes another, and each member switches messages on again on their phone |

  Neither is ever printed, logged or sent. Nobody needs to look at them.
- **What the API calls by itself.** Frontier, for a member who agreed to the
  carrier link, and the three companies behind phones' browsers, for a member who
  switched messages on: Google, Mozilla and Apple (`edfinder_api/phones/push.py`
  has the list, and refuses every other address). Each of them sees the network
  address the call comes from, and none sees what a message says or of which kind
  it is. Both only from the live site,
  from a loop inside the API that looks once a minute.

## Tests

- **Vitest**: unit and component tests, every push.
- **Cypress**: pass/fail user journeys in CI, in Chrome and Firefox, with video
  and screenshots.
- **Playwright**: only map recordings on a real GPU, run on the owner's
  gaming PC.
- A test lives in exactly one of these.
- Fixtures come from real data only. The one exception: rows made up only to
  give a test database the Pi's sizes, to check how PostgreSQL goes about a
  query. Those never check an answer.
- Map checks test meaning (star classes differ, markers show, no empty
  frames), not "some pixels changed".
- Flaky tests are quarantined and fixed, never retried until green.
- **A fixture with real dates needs a held clock.** Haul stops counting a build
  whose list is over two weeks old, so a recorded answer goes out of date by
  itself: `main` went red that way on 27 December 2026. A test or a journey that
  plays such an answer back holds the day at the fixture's own (Vitest's fake
  `Date`; `cy.clock` in a journey), and opens the page again with `cy.visit` and
  not `cy.reload`, which lets the held date go. The same for any test that would
  read differently on another day of the year.
- **Every web test and every journey starts on one held day**, noon on
  1 January 2027 (`apps/web/src/held-day.ts`, put on by `vitest-setup.ts` and
  `cypress/support/e2e.ts`), and the clock goes on from there. So a test that
  forgets the rule above does not fail on some later day with no change to the
  code. In Chrome the day is also on a page that loads anew by itself, where
  `cy.clock` is let go of. The Python tests are not held this way.

## Code layout

- `apps/web`: the only frontend. Svelte owns the app; the two map libraries
  (Almanac's Galaxy-Map, Cosmos) only draw.
  Use the generated API client in `apps/web/src/lib/api/`.
- `apps/api`: Python 3.14, FastAPI, asyncpg. Parameterised SQL only.
- `apps/importer`: the nightly work (the galaxy update, Find's rows, facts and
  lists, Haul's markets, what stations pay for mined goods, the histories). It ships inside the API image.
- `apps/eddn_v3`: the listener to the live feed. An image and a container of its
  own; it writes to its own part of the database and to nothing else.
- `apps/edmc-plugin`: ED-Finder's plugin for EDMC, which members install on
  their own PCs. It runs in EDMC's own Python (3.13) with only what EDMC
  provides, and carries its own MIT licence. Its tests are with the other
  Python tests.
- Never commit secrets, passwords, tokens, keys or private `.env` files.
- Nothing in the repo, a pull request or a document may tie a star system, a
  commander's name or a network address to the owner or to any other player.
  Real systems may be test data; never say whose they are.

## Commands for the owner to run

Plain, concrete language, no jargon. He needs this exactness; it is not a
matter of style.

- Anything to run: the exact command, one per block. Before each block say
  what it is (a command to run, an edit to a file, or text not to be run),
  which machine it is for, and what it should print.
- Never "the same as before": give the command again in full.
- A read-only check first, before any step that might already be done.
- No command that has to be ended with Ctrl+C or Ctrl+D. A long job runs in
  the background (`systemd-run`) and is watched with commands that return.
- Fetching a script onto the Pi: the fingerprint check and the swap are one
  command, so the check cannot be skipped.
- Say so plainly when something he suggests will not work, and when you got
  something wrong.
- When to compact (asked for on 24 December 2026): a long conversation is
  shortened at a natural break, when what matters is already in the pull
  request, `docs/roadmap.md` or `docs/history`. What was only said in the
  conversation can be lost, so it is written down first.
- `CLAUDE.local.md` holds the job in progress across a compact. It is on one
  machine only and git ignores it, because the repo is public. What a new
  conversation needs to know goes in `docs/roadmap.md`.
