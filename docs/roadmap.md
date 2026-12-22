# Roadmap

As it stands on 3 December 2026. The plan this follows is
[`plan-2026-11-08.pdf`](plan-2026-11-08.pdf). Where the order has changed
since, the owner's decision and its date are given here.

The journey is **Find → Look up → Plan → Haul**, with BGS alongside and the
galaxy map underneath.

## Done

- **The move to the Raspberry Pi.** The Pi has served the site since
  14 November. The old server ended on 15 November. The record of the move is
  [`pi-move.md`](pi-move.md).
- **The Pi looks after itself each night.** The galaxy is brought up to date
  twice a day and changed systems are given new scores; which systems are
  within 500 ly of an inhabited one is worked out afresh each week; the
  system state (who lives where, what is being claimed) is refreshed each
  night; what users have written is backed up each night and the whole
  database each week, onto the 12 TB drive; an email follows when a job
  fails, says nothing, or its timer has stopped.
- **The EDDN listener** has kept station sightings since 14 November. Nothing
  on the site reads them yet.
- **Find** hides systems that are inhabited or being claimed, and shows
  systems within 250 ly of inhabited space by default, 500 ly on request.
- **The galaxy map** (Almanac's, on Explore) and the **System Map** (drawn
  with Cosmos pictures). "Show on map" from a Find result is in: the first of
  the map's three jobs.
- **Plan**: ground slots are predicted by Raven Colonial's rule, which was
  right for 99.93% of the 4,599 bodies on the owner's sheet of in-game counts.

**The pages, since 22 December** (the owner's choice): Find (it was Explore),
Map (a page of its own, no longer on Explore), System (it was Inspect), Build
(Plan and Haul in one, with a switch, as Raven Colonial has it) and
Exobiology. Old addresses go to the new ones for good. Entries below from
before that day use the old names. The map's layers are one list in the code
(`apps/web/src/lib/galaxy-map/layers.ts`), made for the ones that come next.

**Less on the page (22 December, the owner's wish).** A result in Find is one
line to press; its panel at the side has "Why here?", the details and the ways
on. The explanations in the form are tooltips. The bar with the selected system
is gone from the whole site. No box scrolls inside the System page. On Plan, Needs attention comes
first in the Summary, the key and every other panel slide in from the side
(all of them the shared `SidePanel`), and the explanations are tooltips.
- **The new look** (22 December): two looks, Steel (orange and brushed steel,
  what everyone starts with) and HUD (orange lines on black), chosen by a
  switch in the header and kept in the browser. Colours, metal, corners,
  letters and logo change; nothing moves. Every page is rebuilt on shared parts
  (`lib/components/kit`; the guide is `docs/look.md`) and opens on what matters
  most, on gauges and large numbers. Plan has a third view, Bodies | Line |
  Table: Line stands the planets on one line, with what is in orbit over each
  and what is on the ground under it.
- **The map's region borders from the start** (22 December, the owner's
  remark). The map hid them beyond 30,000 light years and opens at 60,000. Our
  first change to a package, two numbers, kept as a patch
  (`apps/web/patches/README.md`). Where the map cannot start, the page now says
  what to try.
- **Whose each colony is (22 December, migration `044`).** With two or more
  commanders on an account, a switch (All, or one of them) on the Build cards,
  Haul's list and the map's My colonies. A system belongs to who claimed it,
  whoever hauls there. The switch never changes what is counted for buying.
- **Plan, Rows | Columns** (22 December): Bodies as bands across the page, or
  as cards read down columns. Every build's plate is one size.
- **Notes and bookmarks (22 December, migration `045`).** On a system's page,
  kept on the account. Saved systems on Find is the one list; a bookmark takes
  the place of Pin and Watch for members.
- **Plans kept on the member's account (22 December, migration `047`).** The
  same on every PC and phone the member signs in on; the browser still works
  without a connection and catches up. Each browser that has plans asks once
  before it sends them. A plan changed in two places is never written over: the
  other one becomes a named copy. Signed out, plans stay in the browser.
- **Where to buy, and Bookmarks, on the map** (22 December). Haul's "Show on
  map" puts its stops there, numbered, with the shopping list beside them;
  nothing is asked of the site for it. The Layers panel is three groups that
  fold.
- **Haul in a narrow window, and a refused carrier list** (22 December). "Still
  to buy" is in view from 390 wide up. Frontier refuses the carrier list of
  some accounts that play through Epic (status 400): the panel says so, with
  what may help, and does not keep asking.

## Now: the ratings rebuild

Find stops giving made-up scores. You pick what you want to build, one
economy or two together, and each result names the body to build on, with
numbers that come from the game's rules. The design, the decisions and the
reviews are in the document "Ratings rebuild — design".

Eight steps. Seven are done: since 4 December Find opens on the new page
(step 6), and since 5 December Inspect and Compare show the new facts
(step 7). Next is step 8, retiring the old scores.

| Step | What | State |
|---|---|---|
| 1 | Speed trial, and the ground-slot rule put right | Done 22 November |
| 2 | Body facts made without the old scorer | Done 22 November |
| 3 | One set of rules for Find and Plan | Done 23 November |
| 4 | Find's facts for each system, kept every night | Built. The first fill finished on 2 December: 41,149,591 systems |
| 5 | The search on those facts: near a system, and across the whole band | Built as the API, and measured on the Pi on 2 December (below) |
| 6 | Find's page: the economy and pair picker, the new card and its "Why here?" | Done 4 December: the page Find opens with, and its searches in the warm-up (below) |
| 7 | The system page and Compare use the new facts | Done 5 December (below) |
| 8 | Retire the old scores, tier letters and colony types | **Under way** (below) |

Checked on 2 December, before step 6 was started:

- **The new search is quick enough on the Pi, so 250 ly stays the limit for a
  search near a system.** Each one on first asking, and counted in full.
  Around Sol, the busiest place: Refinery within 100 ly in 0.28 s and within
  250 ly in 0.78 s; High Tech by Purest in 0.42 s; Refinery and Industrial
  together in 0.32 s. Agriculture within 250 ly of Maia in 0.69 s. Across the
  whole band: Refinery 1.18 s, High Tech and Tourism together 0.94 s, no
  economy 0.71 s. The 36 lists across the band take 1 min 36 s to write after
  each run.
- **The orbital-slot range holds for ED-Finder's own body counts** (decision
  10 in the design). For 370 systems on the owner's sheet with every orbital
  count read in the game, ED-Finder holds the same number of bodies as the
  sheet lists in 341, and more in the other 29, where the sheet lists only
  part of the system. It never holds fewer. The range on the card is now
  drawn from the 332 of those 341 with 7 or more bodies: 13 to 20 slots for
  10 bodies, 24 to 34 for 20, 35 to 48 for 30. 282 of the 332 (85%) fall
  inside, and at least 8 in 10 at every size. Under 7 bodies the card gives
  no range. Counting stars, moons, gas giants, ringed or icy bodies on their
  own does not make the range narrower, so the body count alone sets it
  (`apps/api/src/find_room.py`, `tests/test_find_room.py`).

Step 6 is built in parts:

- **The card, in the search's answer** (built 2 December). For the systems of
  the page it answers, the search reads their bodies and works each card out
  again with the planner's own code: the body to build on, what each facility
  adds and what a port starts with for each economy asked for, with the rules
  behind every number; the "up to" ground part; the port's other economies,
  marked by the guide's own table for economies in third place or lower
  (p. 72); the system's room, with the orbital-slot range; what is not known
  (reserves, signals, volcanism, tidal lock, bodies not found yet), with the
  numbers at the worst and the best reserves; and the guide's two bugs that
  bear on a pick (orbital sites that can drift out of reach at white dwarfs,
  neutron stars and black holes, and at one of a close pair of bodies; farm
  ports on a planet's surface that produce nothing). Each result
  says what put it below the one before it where the rules call them equal:
  fewer ground slots, no rings for an asteroid base, fewer known bodies, or
  nothing Find can measure.
- **A search near a system with no economy chosen** (built 2 December):
  nearest first. Its cards, and those of the search across the band with no
  economy, show the system's two strongest economies. That is now defined:
  the two economies whose best body stands highest in the Strongest order;
  economies that stand level are shown as level, and since 3 December every
  one level with the second is shown too.
- **The page** (built 3 December): the economy and pair picker, Strongest
  and Purest, a card for each result and its "Why here?", with three browser
  journeys played from what the live site answered that day. It is the
  Explore page with `?by=economy` in the address; until 4 December nothing
  linked to it, and the old Find was what members saw.
- **The cards' speed on the Pi** (measured 3 December, first asking, 50
  systems with their cards): Refinery within 250 ly of Sol 1.2 s, a pair
  there 0.7 s, Refinery across the band 0.8 s, no economy near Sol 0.4 s, no
  economy across the band 2.3 s. The search itself is 0.15 to 0.35 s of
  each; the rest is the cards, about half a millisecond a body, and the list
  with no economy is of the biggest systems (5,038 bodies in its 50). An
  answer is kept for an hour.
- **The page Find opens with** (4 December, after the owner's look on the
  live site: "nothing stopping it going live"). The header's Explore, Home's
  search box and links, Plan's links and Inspect's (where Inspect was not
  opened from a search) open Find by economy. Home's box now asks for an
  economy in place of a colony type; a pair is chosen on Find's page. The
  Find of colony types still answers at its old addresses, which nothing
  links to now, until step 8 retires it, so an old bookmark still opens it.
- **The warm-up** (4 December) now runs the page's searches after each
  nightly job, in place of the colony types': galaxy-wide with no economy
  and each economy's strongest at both reaches; each economy's purest and
  each pair at 250 ly; and no economy near Sol, which Home's box starts.
  45 searches, where there were 19. Its first run on the Pi (5 December)
  was refused from the 31st search on: the API lets one address ask 30
  searches a minute. It now asks 20 a minute (a little over two minutes in
  all), and after a refusal waits a minute before asking once more. Its
  lines say how far from inhabited space each search looks ("within 250 ly
  of inhabited space"), where they said "galaxy-wide": none looks beyond
  Find's band.
- **Decided 3 December** (the owner left both to Claude): Purest stays as
  built in step 3. It counts only economies in third place or lower, so a
  port with one other economy stands level with a pure market, and the
  stronger of the two is listed first: the guide says the top two
  economies of a port can be mixed "without any negative repercussions"
  (p. 69). The page says what the order does. And "no signals on record"
  stays in "Why here?" only, not on every card.
- **The owner's first look** (3 December): too much on each result, too
  little to say what the words mean, and everything in one colour. So each
  result is now one line (the economy in its colour, how far it goes, the
  body), with its numbers under "Details"; the words have help when
  pointed at or tapped; "How to read a result" is open on a first visit;
  and the economies that stand level with a system's second strongest are
  shown with it (the API sends them).
- **His second look** (3 December): "How to read a result" took room above
  the list. It now opens over the page once, the first time, and after
  that from a small button. And the guide's page numbers, which were in
  nearly every sentence, are now only in the rules at the foot of "Why
  here?".
- **On Inspect too** (3 December): the system map in the Bodies tab was
  cramped, with room going spare around it. Where the list of bodies
  stands beside the map, the tab now fills the window below its tabs and
  the map fills the tab: in a window 934 pixels tall the map is about 700
  pixels tall, where it was 405. The "System map" heading row has gone
  (the tab says what it is); the number of bodies is in the list's line.

Step 7 is built in parts:

- **One system's economies** (5 December): the API answers
  `GET /api/find/economy/system/{id64}` with every economy a body of the
  system suits, strongest first, each with its best body and its numbers,
  as a card has them (the first are the card's own). Worked out from the
  galaxy tables for the one system asked about, as a card is, and only for
  systems Find keeps facts for (within 500 ly of an inhabited system);
  another gets 404. Kept for an hour.
- **Inspect** (5 December): the Overview leads with a table of the seven
  economies, strongest first: for each, the body that suits it best, what
  each facility adds, what the port starts with, what it adds up to, and
  the port's other economies there; economies no body suits are said to be.
  "How each number is made up" opens Find's "Why here?" under it. The old
  colony-potential panel (score, tier, colony types) and the Ratings V4
  table of economy potentials are off the page; their code goes in step
  8. In "Sources & freshness" the Ratings V4 row became Find's facts: when
  they were worked out, and the rulebook.
- **Compare** (5 December): each system's seven economies side by side,
  what each adds up to at the body that suits it best, the best marked;
  then its bodies known, ground slots and orbital slots; then what was
  saved with it, leaving out any row nothing is known for. The economies
  are read afresh from Find's facts each time (Refresh reads them again);
  the old scores, tiers and colony types are not shown. (The watchlist and
  pins stopped showing a saved score in words in step 8.)

Step 8 is done in four parts, in this order, so that nothing still asks for
what is taken away:

1. The deploy tool's Find check (run before each release goes live) and the
   Pi report's Find timing ask Find by economy, not the colony types' Find
   (5 December). The owner swaps the deploy tool and the Pi report once.
2. The colony types' Find goes from the site; an old Find address opens Find
   by economy, and the watchlist and pins stop showing saved scores in words.
   First (5 December), the web app's Finder switch went: every build is now
   built as the live site's always was, and the code and tests for a build
   with it off, which no one could see, are gone. So is Compare's old
   refresh, which read the colony types' scores and only that build used.
   Then (5 December) Find by economy became the only Find: the colony-type
   picker, its result lines and its "why it scored what it did" pop-out are
   gone from the page. An old Find address opens Find by economy; any
   colony type, lowest tier or weighting in it is dropped, and the page says
   an option it no longer uses was removed. Last (5 December), the
   watchlist and pins stopped showing saved scores and colony types, and
   lost their sort by score; the map's panel for the chosen system lost its
   three lines of them. A new pin or comparison saves none. An older save
   keeps what was saved with it, unread and not rewritten. Part 2 is done.
3. The old Find's API routes are deleted (5 December): `/api/local/search`,
   `/api/archetypes/*` and `/api/ratings/v4/*`, with the code behind them
   and the web client's calls for them. Nothing on the site called them.
4. The nightly work stops running Ratings V4 and scoring colony types, and
   the four old score tables are dropped (89 GB on the Pi, measured
   5 December). Parts 3 and 4 as first written could not be done: Find by
   economy and the system-name search read the Find table, and each of its
   rows is built from two Ratings V4 tables. The way round it, the Find
   table kept and written from the galaxy tables alone, is in "Ratings
   rebuild — design" ("Step 8, the last part"); the owner agreed it on
   5 December. Its steps:
   1. Migration `035` cuts the Find table's tie to Ratings V4 (built
      5 December; the owner applies it after a backup). Until it is
      applied, a system with no Ratings V4 row cannot get a Find row: it
      stays on the waiting list, and gets its row the first night after.
   2. A read-only check on the Pi that the new way builds the same rows
      (built 5 December: `galaxy_update.py check-find-rows`). It builds the
      Find row of 100,000 systems within 500 ly taken at random from the
      galaxy tables alone and compares each with the row stored. On the
      twelve real test systems the new way gives every stored row exactly,
      and again after the nightly work has rewritten and rescored some of
      them. Done: on 6 December, on the Pi, all 100,000 were the same.
   3. The nightly work changed (built 6 December). After each galaxy update
      it writes the Find row of each system on the waiting list again, from
      the galaxy tables alone, and nothing else: no Ratings V4 table is read
      or written, and no colony type is scored. Find's facts, Find's lists
      and Haul's list of goods are kept up to date as before. A system the
      galaxy does not hold, or one with a body whose class is not in its
      row (none on the Pi), keeps its row and waits, and the report says
      why. Live on the Pi since 8 December (build `15c036ee1a5e`).
   4. A few nights watched. The first, on 9 December: 25,677 systems taken
      from the waiting list, every one given its Find row (8,577 of them
      newly found), none left waiting, in 54 minutes.
   5. The API's list of a system's bodies stops reading Ratings V4's body
      table (built 8 December). It read a body's class there when the body's
      own row had none, which never happened on the Pi: when the galaxy was
      copied there, every body row with a score row was given its class
      from it. Missed when the design was written: the list names the table,
      so once `036` dropped it, the list would fail. Its build goes live
      before `036`.
   6. Migration `036` drops Ratings V4's four tables, the three records of
      how they were built, and the four views over them (built 9 December).
      It comes with the code that could not outlive them, because the tests
      build their databases with every migration: the galaxy update's
      fall-back to a body's class in its score row, the colony-type job, and
      the score check. The galaxy update tool on the Pi now calls the
      nightly step the Find-row update and runs `spansh_delta.find_rows`
      itself. Done on 9 December: the owner installed the new tool, put
      the build live (`1c28cd17a666`) and applied `036`. Read-only checks
      on the Pi that afternoon found the new tool in place and the old
      tables gone. The first run on the new tool, at 16:30 that day, had
      no new file from Spansh: its Find-row update ran from the live
      build, found nothing waiting, and ended `DONE`. The first run with
      a new file is the 04:30 one of 10 December.
   7. The rest of the Ratings V4 code deleted: the frozen builder, which
      still makes the test galaxy's rows as the Pi had them, and the loader
      the tests read the real systems with.

Not in step 6: showing counts players have read in the game in place of the
orbital-slot range. ED-Finder keeps no such counts yet (the Plan page takes
them for one plan at a time). The owner agreed on 2 December that it should
be done; the table it needs has to have its design agreed first.

- **"Why here?" leads with the answer (22 December).** It was a wall of text.
  It now opens with what to build and why in two sentences, the sum behind each
  "up to" with its bonuses and penalties, and short "Good to know" and "Watch
  out" lists; everything else is in folds. A count of ground slots always says
  whether it is one body's or the whole system's.
- **Inspect starts with a search (22 December).** With no system chosen it is
  a page to look one up on: the name search, then the systems looked at
  recently, pinned and watched, and planned in this browser. A system that
  cannot be found says so plainly, with the search there to try again. It used
  to say "Choose a valid system" and little else. It is to be called System,
  and the map to have a page of its own.

## Also now: Haul

A shopping list of what your builds are still short of, and where to buy
each thing, as the shopping list in Raven Colonial does. The owner moved Haul
up on 25 November ("Yes move Haul up"), and on 28 November agreed its design
(the document "Haul — design") and decided that its first steps start now,
while the ratings fill runs. Find's new page (step 6 above) still comes once
the fill has finished and been measured.

What was decided on 28 November:

- **The list is the game's own.** Each time a player docks at a construction
  site, the game writes the site's whole list to the journal: for each good,
  how much is needed and how much has been delivered by everyone. Haul keeps
  the newest list and never adds up deliveries, so a load hauled with nothing
  running does not leave it wrong.
- **Fed by our own plugin for EDMC**, downloaded from the Account page (not
  listed in EDMC's plugin browser), with a key per member. It sends the
  journal lines Haul uses, the game's market and cargo files, and EDMC's own
  copy of the member's carrier cargo from Frontier; a "send past journals"
  button catches up.
- **Where to buy** comes from the station markets in the Spansh file the Pi
  already takes each night (the importer leaves them out today): stations
  within 50 ly of the build, up to 150 ly, each market's age shown. Fleet
  carriers are left out as sellers at first.
- **The member's own carrier**: transfers change its totals at once, and the
  game's own figures reset them whenever they arrive.
- **Nine new tables**, agreed: the commodity list, site readings, plugin
  keys, two market tables and their fill record, the carrier pair, and (agreed
  the same evening, before `034` was applied anywhere) the member's ship: its
  hold size and what is in its hold.
- Builds are private, with a switch to share one with all members (a later
  step). Estimates for builds not started yet are a later step.
- **Which builds count (12 December).** The game only says a site is finished
  when the member is docked there, so finished builds stayed on the page for
  ever and the "all together" total grew without end. Each build now has a
  tick-box. A build not read for 14 days starts unticked and is marked "may
  be finished"; the member's own ticks are kept in the browser and win over
  the age. The total adds up only the ticked builds (`counted` on
  `GET /api/v1/haul`). No table changes. Dropping finished builds by
  themselves (for example from the station's own record) is a later change.
  Later the same day: builds are listed system by system, and a system with
  more than one build has a tick-box on its heading that counts or uncounts
  all of them at once. The game's depot line never says whose site it is, so
  another commander's site that the member has docked at was listed too.
  Later still (migration `037`, agreed with the owner on 12 December): only
  sites in systems the member has claimed are listed and counted. The game
  writes `ColonisationSystemClaim` when a commander claims a system; Haul keeps
  the system and the time in `v3_private.haul_system_claim`, one row per
  member and system (a release line is not kept, so a system given up stays
  listed). A build in any other system was at first hidden behind "N builds
  are in systems you have not claimed: show them". On 14 December the owner
  asked for such builds not to be there at all (a member who helps a friend
  build does not want the friend's sites in their own list), and chose no
  link to bring them back: once any claim of the member's is known, the site
  leaves a build in another system, and one whose system is not known, out of
  its answer and out of the total, and the page has no box for them. A site
  named later, by a docking there, is listed from then. If a claim's line
  never reached the site, that system's builds are missing until **Send past
  journals** sends it. Until a member has any claim kept, or until `037` is
  applied, every site is listed as before and the page says to press **Send
  past journals** once. The member's commanders all feed one account, so a
  system claimed by either counts for both. Joining a site to a plan step
  from the step itself ("Docked? Build it", as Raven Colonial does) came on
  21 December; it is noted further down.
  The same evening the page stopped stacking the systems: a drop-down chooses
  the system, and only that system's builds are listed (its heading tick-box
  still counts them all at once). It opens on the system docked at most
  recently, remembers the last choice in the browser, and is not shown when
  there is only one system. "Builds you are counting" still adds up every
  ticked build in any system; each entry in the drop-down says how many of
  its builds are counted.
- **Finished goods (13 December).** The table now keeps a good the site has
  all of: its row stays at the bottom, struck through from end to end, with a
  "Delivered" label, and it is never added into the tonnes left, the buy
  column or the trips (`delivered` on each table of `GET /api/v1/haul`; no
  table changes). A good the carrier and hold already hold all that is left
  of gets a green bar and a "Covered" label, only once the carrier or hold
  figure is known. A short line under the table explains the two labels.
  Next, as separate changes: one column per carrier with an amber "Split"
  label for a good only both carriers together cover, then a "fill this
  carrier" view (what one carrier is short of for the ticked builds).
- **A shorter top of the page (13 December).** The carrier box is one line
  (each commander and when the last list came) until the member opens it; it
  opens by itself when nothing is agreed yet, a commander has to sign in again,
  or the member has just come back from Frontier. The plugin download and keys
  moved below the builds. The carrier box also stops offering its button when
  the short sign-in window the site allows has run out, and says the time to
  press it by (`recent_seconds_left` on `GET /api/v1/haul/carrier-link`; no
  table changes).
- **Whose carrier, and how much it holds (13 December, migration `039`).**
  Three empty columns on the carrier table: which commander owns it, how much
  it can hold, and when that was seen. The owner is the commander the plugin
  sent the status line or carrier list as, or the commander the site read the
  list for. The capacity is the free space plus the cargo aboard in the same
  `CarrierStats` line, so it does not go stale as the carrier is loaded; the
  room left is that minus what Haul counts aboard. A build that is live before
  the migration is applied checks the columns exist and writes nothing to them
  until they do. Rows already there fill as the next status line arrives. The
  room left is shown under each carrier's heading in the goods table and in
  the "Fill a carrier" panel (14 December, below). "The next status line"
  meant one newer than the row's total, so a carrier whose owner had not
  opened Carrier Management since the migration showed no room, however often
  its journals were sent again. Since 17 December the room is kept from the
  newest line that gives it, newer than the total or not, so sending past
  journals fills it.
- **Trips stay counted at the hauler (14 December).** The hold size is kept
  for the whole account, and the newest Loadout of any ship replaced it, so a
  Viper's 6 t, written after the hauler's Loadout, turned a build's trips into
  hundreds. A Loadout of a ship with under 100 t of hold no longer replaces a
  size of 100 t or more; the newest hauler's still does. Two haulers on one
  account still take turns in that one row; the next item gives each
  commander a row of their own, and waits for the owner's say-so. No table
  change here.
- **One column for each carrier (13 December).** With two or more carriers
  counted, the goods table has a column for each, headed by the commander's
  name (the carrier's call sign until the plugin has sent a status line that
  names the owner), and each good says how much of it each carrier holds.
  A good that is covered, but only by both carriers together, is tagged
  amber "Split" so nobody expects one stop to be enough; a good one carrier
  holds all of stays green "Covered". The figures are the same ones as
  before, only split up, and the stop-by-stop totals do not change. With one
  carrier the page looks as it did. Under each heading is the room that
  carrier has left ("24,900 t free"), once the plugin has told Haul how much
  it can hold; until then nothing is said rather than a guess. With one
  carrier the same line sits under "On your carrier". No table change: the
  answer gains a list of carriers and, on each good, what each holds.
- **Fill a carrier (14 December).** A "Fill a carrier" button beside "Where to
  buy" opens a slide-out (the one Where to buy uses) that says which whole
  sites one load of a carrier could finish. For the builds ticked on the left
  in the system being looked at, it takes the carrier's room (what it can hold
  less what Haul counts aboard) and what is already aboard, and picks the
  sites that finish together: the most sites, then the least to load. It shows
  the sites in the load, the tonnes to load and the room left over, the goods
  to load added up (what the sites need, what is already aboard, what to
  load), and the sites left out, each with why: too big for the room, or fits
  alone but not together with the others. With two carriers it asks which. A
  site counts only when every good it still needs is on the carrier, and what
  is aboard is counted once for sites that need the same goods. It is all
  worked out in the browser from the answer the page already has: no new
  question to the site, no table or API change. The search tries every
  combination and stops at half a million steps, saying so if it does. Under
  the load is "Where to buy this load" (the same evening): it opens Where to
  buy for the sites of the load alone, not for every build being counted.
  That list takes off what all the member's carriers and the hold already
  have, as the site counts it, so with two carriers it can be less than the
  load. A carrier with nothing aboard had no figure kept for any good, so
  Haul did not list it and the panel could not open for it. Since later that
  day a carrier whose own status line says it holds no cargo, and that has
  no figure kept at all, is listed as holding nothing (no table change). One
  with added-up transfers alone is still left out, as what is on it is not
  known. The next day that was narrowed to a carrier whose status line gave a
  fleet carrier's call sign: a squadron's carrier writes the same line, and an
  empty one had shown as a second column under the commander's name. A
  squadron's carrier is not listed at all yet. Listing one (for a member who
  uses it as their carrier) is its own piece of work: the carrier table keeps
  only a fleet carrier's call sign, Haul takes 25,000 t as the most a carrier
  can hold, and how the game writes goods put on one has not been seen.
- **The goods table on a phone (14 December).** At 640 px wide or less the
  table's six columns did not fit, and "Still to buy" was the one pushed off
  the side. There each good is now a card: its name, then "Still needed" and
  "Still to buy" (in bold) side by side, then only the carriers and the hold
  that have some of it. The carriers' headings stay at the top as small
  boxes, with each one's room. Wider screens keep the table as it was. Only
  the page's styles and the cells' names changed: no table or API change.
  A browser journey of the Haul page (at the end of
  `cypress/e2e/journeys.cy.ts`, the same evening) now keeps it so: at phone width nothing may run off the side and
  "Still to buy" must be on the screen. It is the first journey of a
  signed-in member, played back from what the site's own code answered for
  two real sites' lists and a made-up member with two carriers.
- **The list of builds keeps its place (17 December).** At a desk the list of
  builds and the goods table could only be scrolled together, so the builds
  at the foot of a long list and the goods at the foot of a long table were
  never on the screen at once. Now the table scrolls with the page, and the
  list stays beside it and scrolls on its own when it is longer than the part
  of the window it is in. That height depends on how far the page has
  scrolled, so the page sets it (`haul/pane-height.ts`). A browser journey in
  `cypress/e2e/journeys.cy.ts` scrolls each and checks the other stays. On a
  phone (one column) nothing changes.
- **Where to buy from the top of the page (13 December).** A shopping-cart
  "Where to buy" button sits in the bar at the top of the Haul page, always
  there. With a build chosen it opens the panel for that build, as before;
  with none chosen it opens it for the builds ticked on the left, added up as
  the page's total adds them (carrier and hold counted once), so nobody has to
  go into each build. It is greyed out when nothing is left to buy.
  `GET /api/v1/haul/sellers?counted=` runs the same lookup over the counted
  builds, measured from the system of the newest-read one with a known system
  unless another is named; no table changes. Once a search has been made, the
  list of what is still to buy (a chip for each good) folds into one line,
  "Still to buy: 11 goods, 6,990 t", that can be opened, so the stations are
  the first thing the panel shows (14 December).
- **"No build is ticked" (14 December).** With every build unticked the goods
  table said "Nothing more is needed.", which reads as if the builds were
  done. It now says no build is ticked and to tick the builds on the left;
  builds that are counted and need nothing still say "Nothing more is
  needed." No table change.
- **Plan and Haul link to each other (14 December).** Plan's "Your sites"
  panel opens Haul on that system (`/haul?system=<number>`), where it used to
  open Haul on whichever system was looked at last; Haul opens on the system
  named in the address, before the one remembered, and falls back to the
  newest when that system has no builds of the member's. Beside the system
  picker Haul now has "Open the plan for this system", for any system the game
  has named (a site grouped by name only has no number, so no plan to open).
  No API or table change.
- **A hold size per commander (agreed on 13 December, written on 14
  December; the table waits for the owner to read its SQL).** The ship table
  holds one row per account, so trips were counted at whichever ship was seen
  last, whoever flew it. Migration 040 adds one small table,
  `v3_private.haul_commander_ship`, with one row for each commander: their
  newest hold size and its time. The plugin already sends every batch as one
  commander, so nothing changes there. The account's own row is still
  written, by the same rule as the commanders' rows (below), and Plan still
  reads it. The build asks first whether the new table exists, so it can go
  live before or after the migration is applied. The
  Haul answer lists each commander that has a hold of their own, in the order
  of their names, and when two or more do, the page counts trips at each
  one's hold side by side ("Carried by A alone: about 72 trips (hold 257 t)")
  and says whose each is; with one, it reads as it did. A commander whose only
  ship seen so far has under 100 t is not counted in trips: the page says so
  and points to "Send past journals", rather than print thousands of trips at a
  small ship's few tonnes.
  The commanders' rows start empty, so one rule now serves them and the
  account's row: a hauler's size (100 t or more) is kept before a smaller
  ship's whatever their times, and of two of a kind the newer Loadout wins, so
  "Send past journals" corrects a row that a small ship set first. Plan's
  trips used the account's one hold until later on 14 December: "Cargo to
  haul" and "Propose builds" now count at each commander's own hold when two
  or more have a hauler's ("287 trips at A's hold of 1,232 t and 303 trips at
  B's hold of 1,168 t"; the proposals table says "389 or 410 trips"), and at
  the one hauler's hold when only one commander has one. They read the same
  Haul answer as before.
- **When the plugin last spoke, and the page keeping itself up to date (13
  December).** A line under the page's title says when the plugin last reached
  the site ("within the last 5 minutes", "12 minutes ago"), amber from 30
  minutes, and says plainly that Haul only learns what happens while the game
  and EDMC are running. It is the newest use of any live plugin key of the
  member's (the site notes a key's use at most every five minutes). The page
  also asks the site again by itself every half minute while it is open and in
  view (every two minutes until 14 December), and when the member comes back to the tab, but not while they are
  typing in a box; this check shows no spinner and, if it fails, leaves what
  is on screen alone. No table change.
- **A time far ahead is refused (14 December).** Every figure keeps the time
  of the newest line it took, and takes a line only when it is newer, so one
  line dated far ahead (a PC with a wrong clock) held that figure still until
  that date: a good's amount, the carrier's status, the hold size. An event
  dated more than a day ahead of the site's clock is now refused, with the
  reason in the receipt; a clock a few hours fast is still taken. No table
  change.
- **A session that starts docked at the member's carrier (14 December).** The
  game writes no Docked line when it starts with the ship already docked; it
  writes a Location line with Docked true. The plugin did not send it, so
  every cargo transfer in such a session was left for later and the carrier's
  figures did not move until the member docked again or Frontier's list was
  next read. The plugin (0.4.1) now sends the Location line cut down to where
  the ship is docked (no factions, economies or position), and the site reads
  it as it reads a Docked line. A member needs the new plugin file for this;
  the site's side is safe before it. No table change.
- **A very long number in a "counted" list is refused (14 December, found by a
  read-through of the new code).** The list of build numbers the Haul page and
  "Where to buy" send (`counted=`) took numbers of any length up to 8,000
  characters; a number of over 4,300 digits could not be turned into a number
  and the site answered with an error page. Each number may now be at most 18
  digits (real ones have ten); a longer one is refused with a 422. No table
  change.
- **Old transfers no longer add stock the game's list left out (14 December).**
  Frontier's list holds every good aboard, so a good it does not name is at
  nothing from the list's time on. A transfer from before the list that
  arrived afterwards (the plugin's "Send past journals" sends the old ones
  again) still added stock for such a good, because the good had no figure yet
  to hold it back: the page showed tonnes the carrier did not have. A good
  with no figure now gets one only from a transfer made after the carrier's
  newest list. The list's goods are also matched by the name the game shows
  when that is not the symbol (five construction goods: Agri-Medicines, H.E.
  Suits, Microbial Furnaces, Muon Imager, Land Enrichment Systems), so a list
  that names them so no longer makes a good no build asks for and sets the
  right one to nothing. No table change.
- **A typed carrier counts only the goods that were typed (14 December).** One
  typed figure made the whole carrier count, including goods whose only figure
  was added-up transfers, the sums that wander and are not counted anywhere
  else. On a carrier with nothing but typed figures, a good with only
  transfers is now left out until a figure is typed for it or Frontier's list
  is read for that carrier (the list gives every good a figure). A carrier
  the list was read for counts as before. No table change.
- **"Where to buy": two small accessibility faults fixed (14 December, found by
  running an accessibility checker in a real browser over Plan and Haul).** The
  column headings of the stations table were a hair too dim to read on the
  panel's background (4.45 to 1, where 4.5 to 1 is the rule), and the two
  headings "Fewest stops" and "Stations" were one level too deep once "Still to
  buy" was folded away, so a screen reader jumped from the panel's heading over
  a level. Both are fixed; the Plan page, and the Explore, Find, Inspect and
  Plan journeys, had no faults. Looks and wording are otherwise unchanged. No table
  change.
- **Plugin 0.4.2: four ways it could lose events (14 December, found by reading
  the plugin against the owner's real journals).** (1) A journal file the game
  had not written to for two hours was never looked at again, so a game left
  open overnight, or a PC that slept, sent nothing after it woke. A quiet file
  is now looked at once a minute and read again when it grows. (2) A batch the
  site answered with anything outside a short list (a tunnel with the Pi down
  answers 530) was dropped as refused; every server-side answer, and 408, 425
  and 429, now keep it for the next try. (3) A batch that began with Frontier's
  carrier list lost where the ship was docked, so the first transfer after it
  could be ignored; it now takes the docking from its first journal line. (4)
  "Send past journals" could push the oldest events out of a full queue; it now
  waits while the queue is half full, and the log says when events are dropped.
  Members need the new plugin file; the site's side is unchanged. Found and
  not done: a carrier is not known to the site until a status line has been
  sent (opening Carrier Management), so transfers before that are lost; the
  game's CarrierLocation line, written at the start of most sessions, names the
  member's carrier and could stand in for it.
- **Plugin 0.4.3: the window says when the site refused events (14 December,
  found by a second reading of what was merged that day).** The window said
  "Sent" whenever the site answered OK, even when the site had refused some or
  all of the events (a PC whose clock is days fast, an event it cannot read),
  and a refused event is never sent again, so the loss was silent. The
  window now adds how many were refused, a running total like the count of
  events sent ("Sent 12 events · 14:05 · 3 refused, see EDMC's log"), and the
  log gives the first three reasons the site gave. The count in "Sent" no
  longer includes refused events. Members need the new
  plugin file; the site's side is unchanged (its answer already carried the
  count and the reasons), and an older site, which has no count, is read as
  "none refused".
- **Plugin 0.4.4: new journal lines are seen as the game writes them (14
  December).** A build's last delivery was made at 17:32 and its finished list
  reached the site at 17:47, only because past journals were sent again then.
  The site had refused nothing and EDMC's log held no error: the plugin had
  not noticed the new lines. It told whether a journal had grown by asking
  Windows about the file by its name, and for a file the game still holds
  open Windows can go on giving the length it had earlier. The plugin now
  opens the file and asks that, as EDMC's own reader does, which gives what
  is there now. A file seen to grow also counts as written to just now
  whatever time it gives, so a long session is not dropped to a look once a
  minute. The cause is the likeliest one, not a proven one: it could not be
  tried on Windows here. Members need the new plugin file; the site's side
  is unchanged.
- **Where to buy accounts for every good (18 December).** The fewest stops
  are picked by tonnes, five at most, so the goods a build needs little of
  were the ones left out, and all the page said was "Not covered by these
  stops" with their names. Now each good the stops do not cover says where
  the rest of it can be had: the best three other stations in the reach
  searched; or, when there is none, the nearest three within 150 ly and then
  within 500 ly, with the same pad and narrowing (only the goods still with
  nowhere are looked for further out); or that no station within 500 ly sells
  it. The page lists them under "Not at these stops". An answer kept on a
  browser from before says to press Find stations again. Beyond 500 ly
  nothing is looked for: a search of the whole galaxy for every good a far
  outpost lacks is too much for the Pi at one press, and "search near another
  system" is there for that.
- **"Docked? Build it" on a plan step (21 December; the owner's choice).**
  The game never says what kind of facility a construction site is, or which
  body it is at; a step of the plan says both. So a build starts as a step in
  Plan, and once the member has placed it in the game and docked at it (EDMC
  running), the step itself says which real site it is. Each planned step in
  the build order has a quiet "Docked? Build it" button beside "Why?" (a
  step already marked as being built has it only when Haul has a site it
  could be). It opens a box under the step, with no browser box: the
  member's sites in that system that are no step yet and are in orbit or on
  the surface as the step is, the one docked at most recently first and
  already chosen. "Yes, this is it" links the two, moves the step on to what
  the game says, and (unless unticked) gives the step the game's name for
  the site. With no such site the box says to dock with EDMC running and
  offers "Look again". A linked step shows "In game: 62%" in place of the
  button, and follows the site as steps matched by name already did. Above
  the steps, one line says which sites being built here are not in the plan
  yet. Nothing new is asked of the site: it is Haul's "sites" answer, asked
  once for the page, and the links are kept in the browser, where the plans
  are, shared with "Your sites" (whose "Not this step" undoes one). The
  owner chose this over adding a site to the plan from "Your sites", which
  would have had to guess the facility from the goods list (it narrows the
  kind but cannot tell an outpost's three kinds apart) and ask for the body.
  **Demolishing from Plan (21 December):** when a step that is a real site
  still being built is set to "demolished" (in the step's Edit, as before),
  the page asks under that step "Take <site> off Haul too?". "Yes, take it
  off Haul" uses the removal Haul's own bin uses (migration 041's table),
  forgets the link, and asks Haul again, so the site is no longer listed as
  "not in the plan yet"; "Leave it in Haul" changes nothing. It is not asked
  for a finished site (Haul does not list those as builds), nor for a
  visitor. Haul's bin stays, for a site that was never in a plan. A removal
  made with Haul's bin does not mark the step: the links are in the browser,
  so Haul cannot tell which step a site is.
- **A system's name copies in one press (19 December; the owner's ask).**
  Beside each system's name in Haul there is a small copy icon: one press
  puts the name on the clipboard, to paste into the game's galaxy map (a
  route, or a carrier's destination). It is beside the system heading in the
  list of builds, in one build's title, and in Where to buy beside the system
  of every stop, of every station in the table, and of every "not at these
  stops" seller. The icon turns to a tick for a moment. It only copies: in
  the list it sits inside the heading that ticks the system's builds, and
  does not tick it. A name in the middle of a sentence has no icon. The part
  is `$lib/components/CopyText.svelte`, for the other pages to use.
- **Removing a build that was demolished (19 December; the table waits for
  the owner to apply it).** Haul lists a site until the game's own list for it
  says it is finished or has failed. The game writes nothing at all when a
  site is demolished, so a site put down by mistake and demolished stayed in
  the list for good, at its last reading. The owner agreed to one small new
  table for it, `v3_private.haul_build_removed` (migration 041): one row for
  each build a member has removed, with the site's market number and when.
  Each build's card has a small bin under its tick box. Pressing it opens a
  strip under that card which says what will happen and asks "Keep it" or
  "Yes, remove it": two presses, no browser box. (It was first put under the
  goods table of a build the member had opened; the owner pointed out the
  same day that nobody would look for it there, so it moved to the card,
  where the build is seen.) The build then leaves the member's list, the
  totals, Where to buy and Plan's "Your sites". Nothing is deleted: the
  readings stay, and
  "Send past journals" does not bring the build back, because every list it
  sends was written before the removal. A list the game writes after the
  removal does bring it back (the member docked there again, so the site
  stands), even when it says just what the last one said, so a build removed
  by mistake needs nothing undone. It is each member's own: one member
  removing a site changes nothing for another. The build asks first whether
  the table exists, so it can go live before or after the migration is
  applied; until the table is there the list is as it was and the button says
  removing is not set up yet.
- **Surface ports were never in the markets (found 18 December).** Where to
  buy never found a seller of CMM Composite, however near one was. Spansh's
  records list a system's stations in two places: the ones it has placed at a
  body in that body's list, and the rest in the system's own. Every port and
  settlement on a surface is in a body's list, and the nightly market work
  read only the system's own (the galaxy update itself has always read both).
  So no surface port was kept, and nor was any good only they sell. Both
  lists are read now (`haul_markets.listed_stations`). No table change. The
  nightly run writes the stations it did not have in its usual batches within
  its 40 minutes, so the surface ports arrive over the first night or few
  after the build goes live. There are several times as many stations to keep
  (most of the new ones are settlements, with small stocks); how long Where
  to buy takes with them is to be looked at on the Pi once they are in.
- **What is in the hold: built, and taken out the next day (17 and 18
  December, plugins 0.4.6 and 0.4.7).** The Haul page had code for an "In
  your hold" column from step 4, and the ship table has columns for it
  (`034`), but nothing wrote them. On 17 December the site began keeping the
  hold from the game's `Cargo` line, and plugin 0.4.6 read the game's
  `Cargo.json` to fill in the goods the journal leaves out. On 18 December
  the owner had the column removed: nobody reads Haul between filling a ship
  and emptying it, and it was one more column in the table. All of it went:
  the column, the hold in the site's answer and in "Still to buy", the site's
  reading of `Cargo` lines, and the plugin's reading of `Cargo.json` (0.4.7;
  0.4.6 still works, its extra list is ignored). Where an older note on this
  page says "the carrier and the hold", only the carriers are counted now.
  The table's two columns stay as they are, unread; a row written in that one
  day is left alone. The hold **size** (for counting trips) is a different
  thing and is unchanged.
- **Plugin 0.4.5: the key only goes to an https address, and a busy site is
  left alone for as long as it asks (14 December).** The key goes with every
  batch, so over plain http anybody on the way could read it and send events
  as the member. The plugin now sends, and tests the connection, only to an
  address that starts with `https://` (or to one on the same PC, as a
  developer runs); otherwise it keeps the events and the window says to put
  the address right. When the site answers "busy" with a `Retry-After` in
  seconds, the plugin waits at least that long, and never more than 15
  minutes, before trying again; its own wait still grows with each failure
  in a row. Redirects are left as they were: EDMC's web library already
  takes the key off a request it sends on to another host. The site's side
  is unchanged.
- **The carrier reader tries again, and waits longer for Frontier (14
  December).** A read that stopped part-way (something broke, the pass took
  too long, a deploy restarted the API) was never tried again until the
  plugin next reported carrier activity, although the code said it would be
  after 15 minutes. It is now marked wanted again and read once its 15
  minutes are over. Frontier's carrier list is also given 60 seconds to come,
  the wait EDMC uses, instead of 12: a slow list counted as no answer, and
  each no answer made the next wait longer (15, 30, 60, then 240 minutes). No
  table change.

| Step | What | State |
|---|---|---|
| 1 | The tables (migration `034`; the ship's table added in 4a) | Built 28 November; applied on the Pi after the next full backup |
| 2 | Plugin keys (2a) and the address that takes the plugin's data (2b) | Built 28 November |
| 3 | The plugin | Built 28 November |
| 4 | The Haul page: my builds, what each still needs, carrier and hold. Built as two pull requests: 4a the ship's table, the hold size and the commodity list; 4b the page | Built 28 and 29 November |
| 5 | Markets kept each night | Built 29 November |
| 6 | Where to buy and fewest stops, under each build on the Haul page | Built 1 December. Speed measured on the Pi the same day ("Haul — design", part 10), all 55 goods around Sol, the busiest place: 50 ly in 0.04 s; 150 ly in 0.6 s, or 2.4 s straight after the night's market fill. On 2 December, after a look at Raven Colonial's market search: nothing is looked up until Find stations is pressed, the last answer per build is kept on the browser, and four more options (only stations with enough, no surface ports, a limit on distance from the star, and searching near another system). On 12 December the page was changed to lead with a table of stations, as Raven Colonial's does: the stations that have the most of what is still to buy first (counted over every market in reach, up to 60 stations), each opening to show its goods, prices and stock; fewest stops became one short line, and the old list by good sits behind a "By good" button. Later on 12 December, after the first look at it on the Pi (Find stations took under a second there, so speed is not the problem): Where to buy slides out from the right of the page as a panel, opened with a "Where to buy these goods" button on the chosen build, as Raven Colonial's does, instead of sitting at the bottom of the page. It lists what is still to buy at the top, folds the criteria away once a search is made, writes the goods and how much of each the station has on the station's own row (with Pad, Matches, System, Distance, Arrival and Market columns), and names the goods to buy at each stop. A market read in the last 30 days is now taken before one that may be out of date when they cover the same. No table or migration change |
| 7 | The carrier figures in full, including the carrier's cargo from EDMC's own copy of the member's carrier data | Part built 12 December: the journal's part. The carrier's total comes from its status line and each good's figure is added up from transfers made while docked at the member's own carrier (never at another), so pressing **Send past journals** again changes nothing. The page says how much of the carrier's total the journal accounts for. No table change. The starting figure is built too (12 December): on the Haul page, **Type what is on your carrier** keeps what the member types for each good (`PUT /api/v1/haul/carrier/stock`, kept as `typed`), and the journal's later transfers are added to it; a transfer stamped before the figure was typed is taken to be in it already. On 12 December the owner showed the page's "On your carrier" column was nonsense (more of one good than a 25,000 t carrier can hold): added-up transfers wander, since the journal leaves out lines and a figure that would go below nothing is set to nothing, so errors only grow. So Haul now counts a carrier only from a starting figure, and the added-up transfers alone are never taken off; the page says when it does not know what is on the carrier, and says so when it counts more than the carrier's total. Frontier's own list is built too (12 December): the plugin (0.4.0) sends it from EDMC's fleet carrier data (`capi_fleetcarrier`; EDMC's "Enable Fleetcarrier CAPI Queries" must be on, EDMC follows one commander at a time) as a `CapiFleetCarrier` line; the site sets every good from it (goods not on it become nothing) and adds later transfers on top, so it replaces the added-up figure. No table change (`frontier` was already an allowed source). The field names are those of EDMC's documentation and two published plugins; no real answer was available to test with, so the first real list confirms them. Not done: a game session that starts while docked at the member's own carrier writes a `Location` line, not `Docked`, so transfers then are not placed (a separate change) On 13 December the owner agreed a design for the site reading the carrier's goods from Frontier itself, for members who agree ("ED-Finder fetches your carrier's goods itself"): a Frontier key is kept locked for each commander, and the key that locks it stays outside the backups. Five steps, one change per restart. Step 1 is migration 038 (applied on the Pi on 13 December): the table `v3_private.haul_frontier_link` and `CARRIER` as a third reason for a sign-in. Nothing reads or writes the table yet. Before step 2, the nightly backup stopped copying `/etc/edfinder` (the folder of passwords and keys); it leaves a list of names there instead, and refuses to copy `/etc/edfinder-keys`, ever (applied on the Pi on 13 December). Step 2 (built 13 December; the owner made the empty, root-only folder `/etc/edfinder-keys` on the Pi that morning): `deploy/compose.yml` shows that folder to the API read-only as `/run/edfinder-keys` (setting `EDFINDER_KEYS_DIR`), as a folder so a key file made later needs no restart, and the deploy tool refuses to try, go live or roll back while the folder is missing or open to other users. Applied on the Pi on 13 December (build `5953453a12f4`): the mount shows exactly `/etc/edfinder-keys` to the API as `/run/edfinder-keys`, read-only. Step 3 (built 13 December; live on the Pi since that afternoon, build `f13c6fffe679`): the code that locks a Frontier key (AES-256-GCM, the new `cryptography` library; the lock key is one line of 64 hex digits in `/etc/edfinder-keys/frontier_token.key`, read each time it is needed, never kept or logged; a locked key opens only for its own account and commander), and the screens. `POST /api/v1/auth/frontier/carrier` begins a Frontier sign-in of the new reason `CARRIER` (same origin, a session, a sign-in within 15 minutes, and the wording's number as the member read it); the callback treats `CARRIER` like `LINK`, then keeps the refresh key locked in `v3_private.haul_frontier_link` (`wanted_at` set at once) and adds `?carrier=kept` (or the reason nothing was kept) to the address it sends the member back to. Whenever a member who agreed signs in again, the newest key for that commander and Frontier sign-in is swapped in, which also ends "sign in again"; no other sign-in keeps anything; and nothing about locking can stop a sign-in. `GET /api/v1/haul/carrier-link` says whether the button is offered (the lock key works and migration 038 is applied) and lists the member's own commanders with a state, never a key; `DELETE /api/v1/haul/carrier-link/{journal_fid}` deletes a commander's row at once (same origin and a session only); unlinking a Frontier sign-in deletes the keys kept through it. The Haul page gets the box "Your carrier's goods from Frontier": the agreed consent wording above the button, a line and a Remove button for each commander. The button stays hidden until the lock key file exists, so deploying this changes nothing for members. Step 5 (built 13 December): the reader. A loop that lives as long as the API (`haul/carrier_runner.py`), started only in the live container: the deploy tool now tells the API whether it is the live site (`CARRIER_READER_ENABLED`, from `EDFINDER_CARRIER_READER`) and shows the test copy of a new build an empty folder (`no-keys`, under the tool's state folder) in place of `/etc/edfinder-keys`, because the test copy shares the live database and must never read anyone's carrier. So `deploy/compose.yml` and `deploy/edfinder_deploy.py` change, and both are fetched onto the Pi before the new build is started; with the old tool and the new build the reader simply stays off. Once a minute it takes the oldest commander who is due (state `ready`, a read wanted, `next_try_at` passed), pushes `next_try_at` 15 minutes ahead before it asks anything, and reads one commander at most. It gets an access key with a plain form post of the refresh key (an access key is held in memory only, for what Frontier says and at most 4 hours, and is used while more than 10 minutes of it are left), saves the new locked refresh key first (only while the row still holds the key just used, so a sign-in made meanwhile is never overwritten and a removed link is never brought back), asks `/fleetcarrier`, and sets the goods through the same code the plugin's lists use. A 401 from the carrier address means the access key expired (refresh once, ask again), never that the refresh key is refused. Frontier refusing the key (a 401, `invalid_grant` or `invalid_token` from its sign-in address) turns the row to "sign in again"; Frontier down or slow (a 5xx, 418, 429, a web page, a time-out) waits 15, 30, 60, then 240 minutes with the state unchanged; a problem on our side (the lock key missing or wrong, the client's settings missing, or Frontier saying the client itself is wrong) stands the reader down for that pass without changing any member. No key and nothing Frontier said is ever put in a log. A read is wanted when the member agrees and whenever the member's plugin sends a carrier status line, a move of goods, a purchase or a new game session. A commander Frontier says has no carrier (204) is not asked again until the journal shows one (the design page said a daily retry; the wording the member agrees to says only after the plugin has reported carrier activity, so the code follows the wording). A list for a call sign Haul has not seen in a status line is set aside, as the plugin's are. Two facts from the owner's own check on 13 December: Frontier's account site has an Authorised Applications page with a **Deauthorise** button for each application, which is where a member cancels the key; and the ED-Finder client is registered with the AUTH and CAPI scopes. Next: step 4, the lock key made on the Pi (the button then shows for every member, so the owner tells the others first, or switches nobody else on until his own account has run through a first refresh); that first real refresh settles how long a key lasts, Frontier's exact answers and the real list's field names. Other members are not switched on until EDCD has been asked how long a key lasts, or the owner takes the 25-day figure |
| 8 | Sharing a build | Dropped on 12 December (the owner): hauls are solo, or the owner and an alternative account, each with its own sign-in. No crew view, no deliveries-by-commander table |
| 9 | The plugin's part of EDMC's main window: the docked site's trips in the ship flown, and **Send past journals** and **Open Haul page** there rather than only in Settings (plugin 0.3.0) | Built 2 December |
| 10 | A tracker window from the plugin: goods still needed, what is in the ship and on the carrier, and trips left, for one build or for all builds or the builds the member ticks, added together (as Raven Colonial's "Track All"); no other plugin needed | To do |
| 11 | The same tracker drawn over the game, through the separate EDMCModernOverlay plugin for members who have it: on the left by default, with a right-hand setting that grows leftwards so no column falls off the screen, and a nudge setting | To do |
| 12 | Builds planned ahead: a build started on ED-Finder (from a Plan layout) before its site exists, joined to the construction site the first time the member docks there. Builds already join their sites on their own, from docking | To do |

The two read-only checks that had to come first were done on 28 November:
Spansh's stations file carries each station's market, and a construction
site's needs are only in the docked player's journal (no public feed carries
them). A survey of 129 other colonisation projects is in the document
"Colonisation projects on GitHub: what they are and what we can use".

The order from here, set on 1 December (the owner left it to what makes
sense in the code): Haul step 6 first, since it needs nothing from the
ratings fill (built 1 December); Find's new page (ratings step 6) once the
fill has finished; then Haul steps 7 and 8; then the Plan work below.
On 2 December, after a look at a community plugin for Raven Colonial (MIT,
github.com/Fenris159/ravencolonial_edmc), the owner asked for the plugin's
buttons in EDMC's main window (step 9, done), an in-game overlay, and for
ED-Finder's plugin to cover what that one does: steps 10 to 12, after Haul
steps 7 and 8. ED-Finder keeps its own plugin rather than adapting that one,
which is built around Raven Colonial's own server.

- **Less on the page, more at the side (22 December, the owner's wish).**
  Everything about the member's carrier (the Frontier link, the EDMC steps,
  typing it in) is in one panel at the side, and its button says how things
  stand. The plugin and the hold share one status row, with the explanations
  in tooltips. The goods table starts about 290 px higher on a desk. The
  consent text for Frontier is unchanged: shorter words need the owner's yes.
  The panel (`components/SidePanel.svelte`) and the mended tooltip
  (`Term.svelte`) are for the whole site; Plan's own panels can move to it.

## Plan: a layout solver, and what comes before it

Agreed on 1 December, from the second tab ("Plan and Haul: what to take
next") of the document "Colonisation projects on GitHub: what they are and
what we can use". You say what a system should be good at, and Plan proposes
which facilities to build on which body, within its slots and points. The
method is EDCPS's (gaborauth/ed-colonisation-planner, GPL-3.0: read for the
idea, nothing copied); the solver is HiGHS (MIT). It uses the same rules as
Find and Plan's check.

Where it will run is not settled. On 8 December the owner said it will likely
be on his gaming PC or a small server, and that it is not to be sized for the
Pi. So the solver is a package of its own (`apps/api/src/layout_solver`) that
needs only Plan's engine and HiGHS: no database and no web server. A plan goes
in and a plan comes out, wherever it is put. Since 9 December the Plan page
asks it through a route in the API (step S5), which is where the site runs
today; it also runs from a command line
(`python -m edfinder_api.layout_solver`).

**Plan's page, made to work more like Raven Colonial's (from 13 December,
asked for by the owner: popouts are good, cluttered screens are bad).** Done
in small front-end changes, none of which changes what Plan works out. First:
Port economies, Cargo to haul and Propose builds no longer sit in a long
column under the layout. Each is a panel that opens from a button beside the
two tabs, slides in from the right without darkening the page (the layout
can still be edited while it is open), and closes with its Close button or
Escape. One opens at a time, and a panel keeps what is in it when closed, so
a worked-out proposal is not lost. The member's real sites from Haul (which
sat in a block above the tabs) are a fourth panel, "Your sites (N)", on the
same toolbar, shown only when there are some; choosing a step from it or from
Cargo closes the panel and shows the step. (14 December) On a wide screen the
system and the build order no longer sit in boxes with a scroll bar of their
own; the page scrolls as one, and only the summary, which stays beside it,
scrolls inside itself when it is taller than the window. Also on 14 December,
"Choose another system" sits on the same line as the system's id, and the
title area takes less height; the bar above the header that says "Selected
system ... Open plan" is no longer shown on a plan, which is that system's
plan already (it still shows on the list of plans). Also: the economies panel leads with the bars,
and the rule notes fold into a closed "Notes on how these figures are worked
out" below them (the same note for several ports of one name is said once);
the system map labels a body by its short name, not the system's name again;
and a row of the build order shows what a build costs or earns only when that
is something. On a wide screen the top of the page is two short lines: the
system's name with its id and "Choose another system" beside it, and the page's
own label ("Colony planner") is left to screen readers, as the menu already
says which page this is. On a phone those wrap, but the top still takes about a
fifth less height than before. (14 December) The header's buttons are down to
two: "Review & export", and a "More" menu that holds Export DRAFT plan, the
three imports and Abandon plan (each group set apart by a line; Abandon in red
when it can be used). Nothing it does has changed. The selected body has an
"Add a build here" button under its builds, which opens the same choices as the
small + in its row (the + stays on every body). Still to do, from a look at
Raven's own screens: the build order as a slide-out (one toolbar and the card
for the selected site came on 21 December, below). Nothing is copied from
Raven's code; ideas only.

**Plan brought up to Raven Colonial's planner (from 21 December, asked for by
the owner: the same features as Raven's planner, and its look and feel).** Each
change is a small pull request of its own. Ideas only: nothing is copied from
Raven's code, catalogue or numbers.

- Needs attention lists every problem, as Raven's warnings do (21 December):
  how many points the plan is short of; every blocked step, grouped by why
  (short of Tier 2 or Tier 3 points, saying by how many; a missing
  prerequisite, named; no free slot; a body that cannot be landed on; not
  placed); bodies with more builds than slots; the plan checks; the steps that
  need information; and bodies whose slot counts are not known. Each line has
  a button for each step or body it is about, which shows it (six at most,
  then "+N more").
- A sites table, and Filter bodies, as Raven's Table view and body filters
  (21 December). "Bodies / Table" in the System heading switches to a table of
  every build (step, body, name, facility, status, result, points, remove),
  each edited in place with the Primary Port's locks, sorted by body, name,
  facility or status; pressing a build's name opens its card. "Filter bodies"
  hides empty bodies (remembered) or shows only, or hides, bodies with chosen
  features (landable, rings, signals, volcanism, terraformable, tidally
  locked, atmosphere). The browser remembers Bodies or Table.
- A tidier System layout, closer to Raven's body map (21 December, from a look
  over the page as a member): each body is one short line (name, marks, "+"
  and slot counts), with its builds in a box beside it on a wide screen and
  under it on a phone; every build is called by the same name everywhere
  ("Military outpost", not "Military"); no mark means two things any more,
  and "What the marks mean" lists all of them; the body card's heading says
  what the body is; the system drawing is smaller, folds away (remembered),
  and opens a body's card when a body in it is pressed. The page with a
  fifty-site plan is a quarter shorter.
  After a second look the same evening: the System pane's controls wrap onto
  the screen on a phone and stay under the command bar while the list
  scrolls; build names show their state at a glance (planned in grey
  italics, being built in yellow, demolished struck through, as Raven shows
  planned sites differently); and bodies are coloured by their type, in the
  list and the drawing. Since 22 December Plan's bodies answer also sends
  each body's class (as Look Up has it), so stars are coloured by class (O
  to M, brown dwarfs) and gas giants by class (I to V, helium, water- and
  ammonia-based life, water giant), and the body card says "K-type star
  (yellow-orange)" or "Class II gas giant". A water giant is still a body
  Plan's economy check does not know the kind of: that would be a rule
  change, for the owner.
- A card for every system being colonised (22 December), on Plan's opening
  page, after Raven's Architect summary: how many builds are finished, being
  built and planned, and, for a plan kept in this browser, its points and
  system stats now (weighted or not, as chosen in the Summary). Favourites
  come first. It joins Haul's sites with the kept plans. Not there: a choice of
  commander, because a site or claim is kept for the account and not for the
  commander, which needs a new column and the owner's agreement; and a system
  claimed but not yet docked in.
- Build order is a side panel (22 December, the owner's choice: wanted "just
  when you wanted to see what to build next"). System layout is always the
  page, and a button opens the order over it; on a wide screen a step's card
  stands beside the order, and on a narrow one in its place. "Docked? Build
  it" is on a build's card only, as Raven has it, and no longer on the rows.
  The two views are called "Built so far" and "Whole plan built" (they were
  "Now" and "After the plan"; older entries here use the old names).
- Snapshots (22 December), for Raven's camera buttons: take one in the Summary
  or on a site's card, change the plan, and each figure shows its own change
  beside it, in place of a frozen copy to compare by eye. Built so far is never
  compared with the whole plan, nor weighted stats with plain ones. A snapshot
  is not saved and is no step for Undo.
- Named copies (22 December), like Raven's "Save a named copy": the More menu
  saves the plan under a name and opens, renames or deletes a copy, up to 20 a
  system. Opening one asks first and is one Undo. A finished Primary Port stays
  finished. Copies are kept in this browser only, as the plan is.
- System stats in the Summary (21 December): see step P4 below.
- The card beside the Summary, and one way to go to a site (21 December, from
  the same look over the page). On a screen 1,400 px or wider an open site
  or body card has its own column between the plan and the Summary, so the
  points, Needs attention and Now / After stay in view, as Raven keeps its
  site card and system stats side by side. Narrower, the card takes the
  column, and a one-line strip (points, blocked, Needs attention) opens the
  whole Summary as a side panel; on a phone the strip stays at the top and
  the Summary is no longer at the foot of a long page. Needs attention's
  steps and "Building now" open that site's card (body buttons the body's
  card) without changing tab. "Skip to Summary" is the first thing a
  keyboard reaches. The Summary's two big points boxes became one line,
  as the title row now shows the balance.
- "System unlocks" and the haul in the Summary, as Raven's system card
  (22 December): under System stats, what the counted builds unlock for the
  whole system (each once, in words: "Universal Cartographics", not "UC"),
  then "Still to haul: about 715,807 t (estimate) for 24 planned builds", and,
  when Haul has real sites here linked to steps, how far their delivery has
  got on average. Port-only unlocks stay on the site card.
- Economies on the system layout (21 December). Every site in System layout has
  a small square in its economy's colour (a port: its strongest economy in the
  Now / After the plan view; a facility: the economy it gives out), and the
  main port of each body has a thin bar of its economies under it. "Charts"
  switches the bars to every port, to the market links (the strong and weak
  links of each economy, one strong link drawn as wide as eight weak ones), or
  off; the browser remembers the choice. The economy colours are now the hues
  members know from Raven's planner (Agriculture lime, Extraction red, High
  Tech cyan, Industrial yellow, Military magenta, Refinery orange, Tourism
  purple), on Find and Inspect as well as Plan.
- A facility picker that knows the system, as Raven's build type list
  (21 December). Each choice shows its economy (a colour square and the word;
  a colony port "takes the body's economies"), its largest landing pad, the
  stats it changes, and an Unlocks list where it has any. Its prerequisite is
  checked against the plan ("Has a Relay Station", or "Needs a … first"), and a
  choice the plan cannot afford says "Not enough Tier 2 points" (or Tier 3).
  Facilities that share a name say which kind they are, and the preview uses
  words in place of the catalogue's own ids.
  "Compare all" in the picker opens a table of all 55 facilities, as Raven's
  build type table: where each goes, tier, pad, economy, base points, the five
  stats, what each needs first and unlocks, filtered by place, tier, economy or
  name and sorted by any column; where a facility fits the body being added
  to, "Add here" adds it.
- One set of words and figures across the page (21 December, from the same
  look over the page): a status is Planned, Being built, Finished or
  Demolished everywhere; a facility has one name everywhere; "High Tech", not
  "HighTech". A step being built shows, muted, what it will earn when finished
  ("+1 T3 when finished"), so the build order's columns add up to the total
  (the engine already counts it in "After the plan"). A blocked card colours
  only the tier it is short of. Review & export lists the same problems as
  Needs attention. A star is never landable, so it no longer shows an unknown
  surface slot count.
- Each site keeps its layout, as Raven's variants (21 December). A site can
  hold the game's layout name for its facility ("Refinery (Silenus)",
  "Coriolis (Quad truss)"): Import from Raven keeps it, the site card and the
  picker's preview offer the facility's layouts (the most common real one
  first), it shows after the facility's name on the card, in the table and in
  Build order, and Download for Raven Colonial writes it back, so a round trip
  no longer loses it. It is never sent to Plan's check, and Undo covers it.
- Build order like Raven's order panel (21 December). A planned step can be
  dragged to any place among the planned steps, or moved with the arrow keys on
  its grip (Home and End too); finished and building steps keep their places,
  and the Primary Port stays first. Each step shows in columns what it costs or
  earns in Tier 2 and Tier 3 points and the totals after it. A port that pays
  the higher price is in bold and says which extra big port it is, and a step
  short of points says how many it needs. The list ends with the totals after
  the plan.
  "Put in a buildable order" (Raven's "Auto re-order sites", 21 December)
  asks Plan's check again and again, and each time moves the first later
  planned step that earns the missing points, or is the missing prerequisite,
  up in front of the first step blocked for them, until nothing is blocked for
  those reasons or nothing later can help; it then says what it moved and what
  is still blocked, and one Undo puts the old order back.
  After a second look the same evening, Build order's rows are as lean as
  Raven's order list: handle, step, state, name (with layout) and body, the
  points and the totals, the result mark, and "Docked? Build it" as a small
  link at the end (its rule for when it shows is unchanged). Its own Edit form
  is gone: pressing a build's name opens its card, the one editor, which now
  also asks "Take … off Haul too?" when a linked step is set to Demolished.
  Pressing a handle without dragging shows Move up / Move down, for anyone
  who cannot drag.
- A card for the selected site, as Raven's site card (21 December). Pressing a
  site in System layout opens its card (pressing it again closes it); Why is a
  button on the card. The card edits the site in place: its name, its facility
  (names that are shared, such as the three "Military", say which kind each
  is), its body (only bodies it fits) and its status, with the Primary Port's
  locks, and removes it after asking. It shows the points it costs and earns
  and the totals after it, its result in words, and the cargo of a planned
  site. A port shows its economies and its market links (strong and weak, per
  economy) and the sites that link to it strongly, each of which opens its own
  card; a facility says which ports it feeds. On a wide screen the card sits
  above the Summary and the page stays usable; on a narrow one it opens as a
  side panel.
  Since the same evening the card also says what the build adds, as Raven's
  "System effects": its largest pad, each stat it changes with a bar, what it
  unlocks, and, for a planned step, whether the plan has what it needs first
  by then in the build order.
- A card for the selected body, as Raven's body card (21 December). Pressing
  a body's name opens its card in the same place as the site card (one card
  at a time): its type, distance, gravity, temperature, radius, whether it
  can be landed on, its atmosphere and features, and the system's reserves,
  with "Not known" where the data has nothing; its two slot counts; "Add a
  build here"; and its builds, each opening its own card. "What a port here
  would start with", as Raven's "Default economies": the engine is asked
  about a Coriolis on the body (the Asteroid Base in a belt), and the card
  shows that port's own economies, each rise and fall with its reason, and
  what the engine did not know. Links from other builds would add to it.
- Raven's title row, and undo (21 December). Beside the system's name: copy
  buttons for the name and the ID64, the points balance for the view the
  Summary shows ("T2 +5  T3 +6", in the danger colour with a dashed outline
  when short), and the slot totals ("Orbital 34 / 64 · Surface 15 / 42", with
  "?" where a body with builds has no count yet). "More" opens the system on
  Inara, Spansh or EDSM. Undo and Redo (Raven has neither) sit beside Review &
  export: up to 50 changes, kept for the visit only, each named ("Undo:
  Dodecahedron removed"); Ctrl+Z undoes and Ctrl+Shift+Z or Ctrl+Y redoes,
  except while typing. Saying which real site a step is ("Docked? Build it")
  is undone as one change; taking a site off Haul is not, as it changes Haul,
  not the plan.
- A plan can go back to Raven (21 December). "More → Download for Raven
  Colonial" asks Raven for its own record of the system (the same public
  request "Import from Raven" makes), writes the plan's builds into it in plan
  order, and saves the file; on Raven, open the system, press the pencil (Edit
  system data) and Restore. Only Raven's list of builds, its cut line and the
  slot counts the plan knows change: Raven's bodies are kept, a build that
  came from Raven keeps its Raven site (id and layout), any other build gets
  the facility's most common real layout, and Raven's own builds that no step
  stands for are kept, below the cut line. Builds with no body, the colony
  ship and demolished builds are left out, and the page says how many and
  why. Raven saves nothing until the member saves it there.
- One command bar, as Raven's (21 December). Under the title, one row that
  stays at the top while the plan scrolls: System layout or Build order, Now
  or After the plan (one setting for the whole page, moved out of the
  Summary), the four panel buttons, then Undo, Redo, Review & export and
  More. Narrower, the points strip joins the bar and the panel buttons fold
  into More; on a phone it is one row ("Layout | Order", the points, Undo and
  Redo as icons, More). Review & export's builds, "Step N" in Your sites and
  in Cargo to haul open that step's card instead of switching tabs. The
  draft export is called "Export plan (draft)".
  After a second look the same evening: More scrolls inside itself on a
  short screen; choosing a build or body in Review & export closes Review
  and opens its card; the strip, the Summary and Review count the same
  things ("6 blocked · Needs attention: 6"); a phone's bar keeps a short
  "✗ 6"; and a card's heading and Close stay in view while it scrolls.

| Step | What | State |
|---|---|---|
| P0 | Getting a plan into Plan, asked for on 2 December. (a) **Import from Raven** with no file: the member's browser asks Raven Colonial's site for the system once, when the button is pressed; an empty plan shows that button and how to get a file instead. (b) Plan lists the systems the member is building in (from Haul), the plans kept in the browser, and any system by name, and has "Choose another system"; beside a system's plan it shows the member's real construction sites there, how far along each is, and which step of the plan has its name, with a button to move that step on. The game does not say what a site is building, so a site is never added to the plan by itself | Built 2 December |
| P2 | The rulebook checks the survey raised (the Dodecahedron's score, port costs after the fifth port, the first-port weighting, three body rules), each against the Mega Guide | Built 9 December, as one rulebook release (`cre-knowledge-v0.5.0+edfinder.2`) after the owner agreed to each change; the evidence is in `docs/development/p2-rulebook-evidence.md`. CMDR Mechan's guide, read that day, is still version 2.3.0, the one the rulebook was built from, so the changes rest on newer evidence than the guide. (1) Port costs agree for the first five counted ports. From the sixth the engine uses Raven Colonial's figures for a T2 port (12, 14, 16, 18, 21), marked Disputed against the guide's 11, 13, 15; there is no in-game reading either way. (2) The Dodecahedron scores 15 (RB-0026). The first-port weighting is recorded (RB-0030) and not applied: it belongs to the system stats (P4). (3) The terraformable boost to Agriculture applies (RB-0018): markets read from August 2026 show it, as did EDCPS's matched pair of 18 August 2026 (0.9 against 0.5). The guide's note that it is bugged dates from October 2025. (4) The tidal-lock decrease for moons stays as it is, with EDCPS's test of 4 August 2026 (no decrease on three gas-giant moons) on record. (5) Specialised ports: their own economy now takes the system's reserve level and their body's boosts (RB-0009, RB-0028). Their baselines are measured: 1.0 for the orbital Industrial, Scientific and Military outposts and the Asteroid Base, 0.5 for the planetary Industrial and Scientific outposts; only the Criminal Outpost's is unmeasured. Checked against 1,446 market figures from 270 ports in 42 systems: 84 in 100 matched before and 88 in 100 match now; five systems where every figure matches are kept as a test (`tests/test_cpe_real_markets.py`). Spansh's own record of bodies agrees with Raven Colonial's wherever it names one, so wrong bodies are not the main cause of the misses; the 49 figures still unexplained wait for P4. A new release makes the nightly work write Find's facts again for every system in reach (about five days). Find keeps answering from the old facts meanwhile and says it is updating. Goes live when the owner deploys the build; the first nightly run after that starts the fill |
| P3 | Cargo for a plan, from DaftMav's "Colonization Construction" sheet (the owner has the author's permission): tonnes of each good and trips for the whole plan, each facility's figure marked as an estimate with its source, and the first port apart, since it takes more | Built 8 December. Plan holds the sheet's figure (version 3.4) for every facility: tonnes of each of the 55 goods, and the larger figure for the eleven ports that can be a system's first. The solver counts them. Plan's check sends what the sites still only planned take, and the page shows it under "Cargo to haul": the tonnes of each good, the trips at the hold of the member's ship as Haul knows it, each site's own figure, and a planned first port apart. Sites being built are left to Haul, which has the game's own list for each. Live on the Pi since 9 December (build `7c6295154ef0`). Not done: Haul does not show these estimates for builds not started (Haul's step 12, builds planned ahead) |
| P5 | The plan follows the game: Plan's list of the member's real sites (from Haul) used to offer a button to mark a step "being built" or "finished". Now, by default, the plan moves on by itself when the game says so, tells the member what it moved, and never goes backwards. A switch (kept in the browser) turns it off and brings the buttons back. A site is matched to a step by its name, or by the step the member says it is (a choice shown when no step has its name, kept in the browser by the site's number); matching for every member by the site's number comes with Haul step 12 | Built 12 December. No table change |
| P4 | The system stats and score, from the same sheet | Part built 21 December (the owner asked that day for Plan to match Raven Colonial's planner). Plan now adds up each build's security, tech level, wealth, standard of living and development level from the sheet, counted as the port economies are (Now: finished builds; After the plan: every build not demolished), and the Summary shows them as a bar each. The catalogue route also sends each build's pad size, figures, unlocks and link strengths, for the facility picker. The first starport's weighting (RB-0030) is there since 22 December as a choice marked Experimental, on to start with, as the owner asked: the first build counted has its figures raised and every later one lowered, as Raven Colonial does it; which build the game takes as the first is not confirmed. Off gives the plain sums. Not done: population and the system score, which the sheet does not hold; and the 49 market figures the P2 sweep left unexplained. Goes live when the owner deploys the API and web builds together |
| S0 | Speed trial of the solver, with a full-size system, on the machine that will run it (`check` shows it works there; `solve` prints how long a system took). On the machine it was built on, either real test system takes under a second | Done 9 December, on the Pi, by the times the Plan page reports (S5). The first range asked for there, one market with every free slot filled, came to two layouts of 90 builds each in 0.3 seconds. The two real test systems, with the plans Raven Colonial holds for them, took 1.1 to 2.1 seconds for three or four markets; the largest, three markets with every slot filled, came to seven layouts of 154 builds each in 2.1 seconds. The limit is 20 seconds, and the machine the solver was built on takes about as long |
| S1 | Counts and points: slots, points, rising port costs, prerequisites | Built 8 December. It proposes what to build where, and in what order: within the free slots whose count is known (a ground count that is a prediction is used as a guess, and marked), the points at every step that spends them, each big port at its rising cost, prerequisites, and Plan's limit of 300 sites. It starts from what is built or being built, or keeps the member's planned sites when asked. What a build takes to haul counts against it, in tonnes of cargo by Plan's own figures (P3), and a budget in tonnes can be set |
| S2 | Links between facilities and ports, checked exactly by Plan's evaluation | Built 8 December. Each port's market is added up from the engine's own numbers, and no answer is given unless Plan's engine confirms it: every step passes its check in the order given, and each target's economies are its figures to the hundredth. A port that is not a target keeps its strongest economy ahead. Two limits are kept on purpose: a new port never takes over from one already there; and a small port beside one that leads it is built only when asked for, because the engine marks what such a port sends as not measured in the game |
| S3 | What-ifs: leave a slot empty; may demolish | To do |
| S4 | Stat floors, such as "security at least medium" | To do |
| S5 | The solver on the Plan page. Decided on 9 December: its main control is a slider from the cheapest layout to the strongest, not a hauling budget, with a switch to fill every free slot. Each stop leads with its number of builds and what it adds, then trips and carrier loads; tonnes are the smaller figure. (a) The solver works out that range from one request. (b) A route the page can call. (c) The slider on the page | (a) Built 9 December (`stops.py`, and `stops` on the command line). One request gives the stops, least cargo first: the cheapest layout that gives every port the market asked for; the strongest there is, with the least cargo that builds it; and the layouts between, at eight rates of cargo for strength. With the fill switch every stop uses every slot that can be used. Where a market cannot be reached, every stop comes as near it as a layout can, and says so. A stop that saves under a hundredth of the cargo of the next stronger one is left out, and the range says how many were: the owner's first range on the Pi was two layouts of 90 builds, 241 t apart in 255,918 t, which is no choice. Plan's engine confirms every stop. On the machine it was built on, the range for either real test system takes one to two seconds. (b) Built 9 December: `POST /api/v1/plan/propose` takes the plan the page sends to be checked, the market wanted at each port, and the switches for fill, keeping the member's planned sites, and predicted ground slots. It is the one thing the site works out when it is asked, so: only a signed-in member may ask; one range at a time; 20 seconds for the whole range (`PLAN_SOLVER_SECONDS`; 0 turns it off) on one processor thread; off the web server's own loop; and the solver is loaded on first use, not when the API starts. The answer says how long the range took, which is the speed trial (S0) wherever the site runs. (c) Built 9 December: the pane "Have Plan propose builds", between the port economies and the cargo. A member chooses a body's port and what it should sell first and second, for as many ports as wanted; presses the button; and gets the layouts as a table and a slider, which opens at the strongest. Each stop gives its number of builds, each asked-about port's economies, trips at the hold of the member's ship as Haul knows it, carrier loads, and tonnes; then its steps in build order, each with what it adds. Weak links are made plain, because a weak link is 5% whatever is built: each economy says how much of its figure they give, and a layout says how many of its builds add to the asked-about ports only by weak links, or not at all (in the live test on 9 December, one market on the second real system with every slot filled was 81 builds, 72 of them weak links only). "Take these steps into my plan" puts them in the plan as planned sites, after a warning where the member's planned sites are replaced. Fill every free slot is on to begin with. What was asked is kept in the browser for each system. Live on the Pi since 9 December (build `7c6295154ef0`). Timed there the same day: 0.3 to 2.1 seconds a range (S0). The two changes that followed from those first ranges (a stop that saves next to nothing left out; weak links made plain) went live that evening (build `f3326802cac2`). Not done: carrier loads are counted at a fleet carrier's whole 25,000 t until Haul knows the member's own carrier (Haul's step 7); a port on the ground below an orbital one cannot be asked about from the page, though the route takes it; and the lead a first economy must keep is the usual 0.5 |

## Exobiology

The owner's plan (20 December): a list of nearby planets where high-value life
is likely and the first-sale bonus probably still there, best first. The owner
agreed to its tables, and to making it a tab of its own, on 22 December.

- **1. Keep what the feed says about planets (22 December; migration 042 is for
  the owner to apply, before the new listener).** The EDDN listener also keeps
  which landable planets with an atmosphere have been walked on or mapped, how
  many life signals a planet has, and which species were seen. It can only be
  gathered as it happens. "Not said" is kept as not known, never as "no", and
  once walked on is final. It has its own thread and connection, so it cannot
  hold up the station sightings. The nightly small backup holds all of it.
  Measure the rows a day after a week: 2 to 5 GB a year is an estimate.
- **2. The Exobiology tab (22 December).** Signed-in members get a ranked list
  around a system (filled in from their newest uploaded journal, or typed):
  the chance the life is there, its worth with the first-time bonus counted,
  the jumps, and whether the bonus is likely still there. One press opens the
  reasons and what to check before landing. It is worked out when it is asked,
  within the limits in `CLAUDE.md`.
- **3. Walked on or free, more species, one stop a system (22 December).** The
  page reads step 1's tables where they are there: walked on, or seen free and
  when (which counts for less the older it is, over two years: a working rule).
  Eleven species of 13 million credits or more: Stratum Tectonicas with its
  measured chances, and ten that "can grow" on a planet, never with a
  percentage, from a table made from players' finds in Spansh. Planets of one
  system are one stop, and the next stop is one large line with one button.
  Open: Spansh's terms for reusing that table; Stratum Cucumisis, which needs
  the galactic region; and how long a search takes on the Pi.
- **4. The plugin (0.5.0, 22 December; migration 043 is for the owner to
  apply, before or after the build).** EDMC's window says of each planet
  scanned whether anyone has walked there, from the game's own line, with the
  number of life signals. With "Tell ED-Finder which system I'm in" ticked (it
  is off to start with), the Exobiology page starts from where the member is.
  The site keeps the latest system for each commander and nothing older, for
  the member alone, and forgets it when the box is unticked.
- **5. The next target in the plugin (0.7.0, 22 December, built).** EDMC's
  window shows the next target, with Copy name and Skip. It is off to start
  with.

## The member's own journals (what EDSM does, for colonising and exobiology)

The owner asked on 22 December for the EDSM features that help with colonising
and exobiology, so that the site is a one-stop shop. In this order:

- **1. My colonies on the map (22 December, built).** A layer and a list of the
  systems the member has claimed, with builds under way, finished, and tonnes
  to deliver; "Planned too" adds those that have only a plan.
- **2. What have I done here? (22 December, built)** "Where I've been" on the
  map marks nearby stars and Find's results, with a "Still to scan" list; a
  system's page has "Your history here"; a result in Find says "You've been
  here". All from the uploaded journals, of the member alone.
- **3. Who was there first (22 December, built).** An uploaded journal now
  keeps whether a body had been discovered, mapped or walked on before the
  member's scan, and a system's page shows it. A journal the site already has
  can be sent again: only what is missing is added, and nothing kept is
  changed. The Account page says how many files are worth sending again.
- **4. My samples, unsold data and income (22 December, built).** The
  Exobiology page has a second view: what a commander would lose by dying now,
  the samples on board, and income by month, from the uploaded journals. A
  planet already sampled is left off the target list. What a scan pays is an
  estimate, and what a death takes is what players report.
- **5. The flight log (22 December, built).** The sending (plugin 0.6.0):
  a tick-box, "Send my exploration to ED-Finder", off until the member ticks
  it. It sends jumps, scans, mapping, samples, and sales of both, about every
  two minutes, to `POST /api/v1/plugin/journal`, and a line that comes from an
  upload too counts once. No table changed: the row of a file the plugin is
  following is brought up to date as the game writes more of it. Plugin 0.7.0
  also sends deaths, once the member has said yes to that. Not sent, as the
  owner has not agreed to them: landings and codex entries. The log itself
  (#361) is beside the map, a day at a time, with the route drawn. It needed
  no table.
- **6. Notes, where my carriers are, and named trips (22 December, built).**
  Notes are migration `045`; the other two are migration `046` (#366).
  Where a carrier is shows in Haul's carrier panel and on the map. It comes from
  docking at it; its jumps come too when the member ticks "Tell ED-Finder where
  my fleet carrier is" in the plugin (0.8.0, off to start with). Frontier's own
  answer is not used for it: members agreed to that being asked for the goods
  only. A trip is a name and two days in the flight log; its route and its
  figures are worked out from the journals each time. Trips may overlap.

## Next, in this order

1. **BGS.** (The last of the map's three jobs, where to buy, is on it since
   22 December.)

## Housekeeping on the Pi

None of these stops the site working. In rough order of worth:

- **New words from the game's update of 9 December** (4.5.0.0, "Law &
  Disorder"). The nightly work leaves a word it does not know blank, or
  out, and lists it in its log. The first was the station service
  `UnderworldContact`. Frontier's notes rename the Anarchy government and
  add security levels, so more are likely. Once a few nights have shown
  them, one migration adds them to the word lists.
- **See that the new power supply holds through a night's work** (fitted
  27 November; `vcgencmd get_throttled` should say `throttled=0x0` the
  morning after).
- **The containers' memory limits are not kept.** Putting that right means
  changing the file the Pi starts from, and a restart of its own.
- **The 12 TB backup drive:** a health check of the drive; a cover for the
  caddy's power button, which was pressed by accident on 14 November; then
  the spare copy of the first full backup can come off the Pi's own drive.
- **Backups do not leave the house yet.** Not built: an encrypted copy
  off-site, and a restore test that runs by itself. A restore of the whole
  database at full size has not been tried on the Pi.

## Not planned, or parked

- **Heatmaps on the map:** parked.
- **A program of our own like SRV Survey** (a separate Windows program that
  draws over the game): not planned. The shopping list goes on our own site.
- **Thousands of markers on the map at once, a heat layer on the 3D map, a
  version of Almanac of our own:** left out unless the owner asks. The map's
  three jobs do not need them.

## One rule learnt the hard way

No heavy one-off job on the Pi where the nightly work, in small pieces, can do
the same thing. On 25 November a single statement over 7.4 million rows was
running when the Pi froze and restarted itself. The Pi was on a power supply
too weak for it at the time, which is the most likely cause, but the rule
stands on its own: small steps can stop and carry on, and one big statement
cannot. What happened is in [`pi-move.md`](pi-move.md), under migration `033`.
