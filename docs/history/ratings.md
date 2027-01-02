# Find, and the ratings rebuild (steps 1 to 8)

The record, moved from `docs/roadmap.md` on 22 December 2026, word for word.
What is open today is in [`../roadmap.md`](../roadmap.md). "Next", "to do" and
"below" are as of each entry's own date.

<!-- word for word from here -->

## Now: the ratings rebuild

Find stops giving made-up scores. You pick what you want to build, one
economy or two together, and each result names the body to build on, with
numbers that come from the game's rules. The design, the decisions and the
reviews are in the document "Ratings rebuild — design".

Eight steps. Seven are done: since 4 December Find opens on the new page
(step 6), and since 5 December Inspect and Compare show the new facts
(step 7). Next is step 8, retiring the old scores.

| Step | What                                                                       | State                                                                              |
| ---- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1    | Speed trial, and the ground-slot rule put right                            | Done 22 November                                                                   |
| 2    | Body facts made without the old scorer                                     | Done 22 November                                                                   |
| 3    | One set of rules for Find and Plan                                         | Done 23 November                                                                   |
| 4    | Find's facts for each system, kept every night                             | Built. The first fill finished on 2 December: 41,149,591 systems                   |
| 5    | The search on those facts: near a system, and across the whole band        | Built as the API, and measured on the Pi on 2 December (below)                     |
| 6    | Find's page: the economy and pair picker, the new card and its "Why here?" | Done 4 December: the page Find opens with, and its searches in the warm-up (below) |
| 7    | The system page and Compare use the new facts                              | Done 5 December (below)                                                            |
| 8    | Retire the old scores, tier letters and colony types                       | **Under way** (below)                                                              |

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
  table of economy potentials are off the page; their code goes in step 8. In "Sources & freshness" the Ratings V4 row became Find's facts: when
  they were worked out, and the rulebook.
- **Compare** (5 December): each system's seven economies side by side,
  what each adds up to at the body that suits it best, the best marked;
  then its bodies known, ground slots and orbital slots; then what was
  saved with it, leaving out any row nothing is known for. The economies
  are read afresh from Find's facts each time (Refresh reads them again);
  the old scores, tiers and colony types are not shown. (The watchlist and
  pins stopped showing a saved score in words in step 8.)
- **The same numbers everywhere** (27 December): Compare knew only the seven
  economies, each at its own best body. For a pair it so gave each of the two
  all the ground slots, mostly at another body than Find named, and after
  "Purest" it showed the strongest body. Now the same address takes the
  economies and the order of a search (`economies`, `order`) and gives beside
  the seven the card that search has of the system (`asked`), by the same code
  (`find_card.build_card`). Compare, "Plan here" and the System page opened
  from a search say what that card says. Compare calls a figure for a pair or
  for Purest the best only where it is the most in its row and no other system
  beside it is ahead by what Find goes by first: the fewest economies in third
  place, and for Purest a port that starts with the economy. A pair has two
  rows, one for each economy, and each row is marked by itself. So two systems
  can each have a "best", one in each row: it says which goes further in which
  economy, not which of them Find lists first. Find lists first the one whose
  weaker economy goes further; of two systems side by side, that one is never
  without a mark while the other has one.
- **The slots a member counted** (27 December): what is typed in Plan is sent
  with the question (`POST`, `ground_slots`), and all numbers are worked out
  with it: another body can then be the best one. Compare, "Why here?" and the
  System page say that. Find's lists are made for everybody at night, so they
  go by the predicted slots; a result's card has the member's own in a line
  under them. The counts are not kept by this, nor is the answer.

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
- **What a claim opens (27 December, #790).** A claim reaches 15 ly from a
  system with a station that sells one, so a new colony brings systems within
  reach that nobody could claim before. A system's page, "Why here?" and
  Compare say how many, with the best of them for each economy. It is a fact
  beside the others: nothing is put in order by it and Find's list does not
  have it. It is put together from the parts of "Only what I can claim now",
  for the one system, when it is asked (`edfinder_api/claim_opens.py`); how
  long that takes on the Pi has not been measured.
- **What the game has said (27 December, #798).** The game writes "no
  volcanism" as an empty word, and Spansh's file then has no word at all. A
  planet with a temperature has been scanned, so no word there means none; it
  was shown as "Not known" on most planets. The sums always counted not known
  as none, so no figure changed and no fill was needed. The filter "Walkable"
  is called "Landable, no air", which is what it counts.
- **Just over 15 ly (27 December, #810).** A seller 15.0008 ly away was said
  to be "15.0 ly away" beside "a claim reaches 15 ly". Where a distance rounds
  down onto a limit, the line says "just over".
- **Landable by today's rules (28 December, #814).** How many planets of a
  system can be landed on is counted when Find's facts are written, and no
  longer copied from old records: the rulebook release `edfinder.4`, whose
  evidence is in
  [`rulebook-landable-and-locks.md`](../development/rulebook-landable-and-locks.md).

## The System page has an order of its own (2 January 2027)

Until then its table named the body that Find's Strongest order puts first: what a
port starts with, plus a facility on every ground slot. In most systems one body
with many slots won all seven rows, also where a port there starts with four
economies at once. It answered "how high could the number go", and a player asks
"where should I build it".

`apps/api/src/edfinder_api/where_to_build.py` puts the bodies of one system in the
order of the Mega Guide's table (p. 51, 52): room for two builds; then, for
Extraction, Industrial, Military and Refinery, the fewest other economies, and for
Agriculture, High Tech and Tourism the body that helps each build most; then room.
It is worked out for the one system that is asked about, from the same rows as
before, and nothing of it is stored: Find's facts, lists and orders are as they were.

Held against the guide's table on real systems (`tests/test_where_to_build.py`), how
often the body named is of the best class the system has:

| Systems                                       | This order | Strongest |
| --------------------------------------------- | ---------- | --------- |
| 431 with ground slots counted in the game     | 88 in 100  | 71 in 100 |
| 24 with every body, ring and signal on record | 81 in 100  | 68 in 100 |

Where it still differs: Military, for which the guide wants the star itself, whose
slots in orbit are on no record (the row says so); and High Tech, for which the
guide likes an icy body with geology better than another with as much to help it.
Tourism is not in the guide's table.

The page then gives each economy a body of its own (`rowsOf` in
`explore/where-to-build.ts`): first those that a body suits, so that as little as can
be is lost in all, and only then those that take a body for its room.
