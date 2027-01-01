# Haul, and the plugin for EDMC (steps 1 to 12)

The record, moved from `docs/roadmap.md` on 22 December 2026, word for word.
What is open today is in [`../roadmap.md`](../roadmap.md). "Next", "to do" and
"below" are as of each entry's own date.

<!-- word for word from here -->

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
  size of 100 t or more; the newest hauler's still does. (Since 27 December
  a ship with under half the hold of the one kept takes its place only once
  that one has not been seen for two weeks, so a combat ship with a little
  over 100 t no longer does either.) Two haulers on one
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
- **The goods nearer the top (24 December).** With stops on their way, a build
  just finished and a new site, the page's own figures had gone below the first
  screen. The stops are one low strip, the news is one frame with a line to
  each, and what explains a figure is in its tooltip: the hold stands beside the
  trips it is for ("Trips left"), as on Home. On a phone the list of builds is
  one line, "Choose builds", until it is asked for: the goods come right after
  the figures.
- **Fewest stops was not always the fewest (27 December, #803).** For each
  good only the 50 nearest sellers are read, so a station a little further off
  that sells everything was seen without its common goods. The 60 stations
  with what they sell were read already, for the list further down; the stops
  now look in them as well. Decided with it: nearer stops are mostly the
  quicker flight, so fewer stops take their place only where they are about as
  near (about a jump further at most, no longer flight in, no older markets).
  Otherwise the stops stay and one line names the fewer ones and how far they
  are. No new statement and no more rows: a sum over the rows in hand, stopped
  after 5,000 tries, 1 or 2 ms for a usual list on the machine it was built on.
- **One rule for which builds count (27 December, #807).** Haul stops counting
  a build whose list is over two weeks old, because the game says "finished"
  only to somebody docked there. The Map, a system's page and Plan had no such
  rule, added up tonnes that nobody will ever haul, and gave other figures
  than Haul for the same system. All of them go by `tracker.Ticks` now, with
  the member's own ticks, and say how many builds are not counted. Plan's
  "Being built" is by tonnes, as Haul's dial is; it was the plain middle of
  the shares.
- **A carrier's jump stays until the carrier leaves (27 December, #800).** A
  carrier goes to another planet of the same system by a jump as well, so
  "seen in the system it goes to" ended the countdown at once. A line now
  counts as the jump made only from half a minute before the time to leave:
  the game can write that the carrier has arrived some seconds early. With
  the same good on two carriers, each ship is given what it can take.
- **The carrier and the second commander at Haul's top (1 January 2027).**
  Three seams found by walking a first port of 21,835 t with a carrier and two
  commanders. (1) With less left to buy than a carrier has free, the top
  counted ship trips and led with Where to buy. It now says "One load of your
  carrier finishes it", with the tonnes and the room, in the words of a ship's
  last trip, and Fill a carrier is the orange key then. A ship's own last trip
  is still said before it. (2) "Trips left: A 64, B 41" stood above a
  share-out of 24 and 25 trips. Each figure is one commander alone, so they
  read "A 64 alone, or B 41 alone, or together, up to 25 each": what is left
  over both holds added up, which is the figure the share-out goes by
  (`tripsTogether` in `haul.ts`, used by `share-out.ts`). Plan's cargo words
  joined the two with "and", which read as a sum; they say "or" and the same
  third figure. (3) Fill a carrier takes the most whole sites and then the
  least to load, so of two sites that each fit alone it took the smaller and
  left most of the room empty. Under the result it now says what the room that
  is left would take of the next site in the list, and "Fill the rest" puts
  that on: the most of a good first, the last one cut to fit, what is aboard
  counted once. Where to buy is then for that one load, to the tonne. (4) The
  panel opens on what the top has named: that carrier (or both together, for
  one load of each), and a load that always holds that build, ticked or not,
  also where two smaller sites would fit instead. Without that it chose both
  for itself, and could open on the other carrier or leave the build out. What
  the build needs from another carrier is said at the top ("Bring the 200 t on
  B's carrier too"). Not done: among sets of as many sites, preferring one
  whose first port has a clock.
- **This system | All ticked (1 January 2027, the owner's choice).** Haul
  opened from one system listed that system's builds and added up, and shopped
  for, every ticked build in every system (the choice of 13 December, above).
  Where builds are ticked elsewhere too, a switch now stands over the figures.
  Opened from a system (an address with `?system=`), it starts on This system;
  from the menu, and from Home's key that names "more builds", on All ticked.
  It goes for the dial, what is still to buy and to deliver, the trips, the
  goods, what is on the way, Where to buy, the stops sent to EDMC and where
  they end. It is no tick and changes none. Fill a carrier is for one system on
  either side, as a carrier is in one, and says so under All ticked. EDMC's
  tracker and the other pages go on by the ticks. The switch is not there where
  it would change nothing: nothing is ticked elsewhere, nothing in the system
  can be ticked, or one build is pressed. With none ticked in the system it
  says so, and shows no other system's goods. Nothing is kept of it but
  `&ticked=all` in the address, so a page loaded again is as it was. One
  system's sum is made on the page from the builds it has (`tableFor`, held by
  a test to the site's own sum of the same two), and nothing more is asked.
  Each side keeps its own last search (`here:` and the system).
- **The plan's next build on the same carrier load (1 January 2027, the
  owner's way of hauling: he always uses the carrier, and buys for the next
  build or two at the same time).** Fill a carrier offers them once every real
  site is in the load: the next two at most, in the plan's order, each whole,
  with the tonnes it adds on top of what is in and aboard. "Add it" is the tick
  the planned build has in the list already, and "Take it off" takes it away,
  so the top, Where to buy, the stops sent to EDMC and EDMC's tracker all go on
  with that load over the evenings it takes to buy; nothing new is kept. Where
  the next one does not fit whole, no smaller one after it is offered: a plan's
  order is the order to build in, and goods for a later build would lie aboard
  until the ones before it stand. Any can still be ticked by hand. A ticked
  planned build used to compete with the real sites for the room (the most
  sites, then the least to load) and could push one out; now the real ones come
  first and the planned ones after, in the plan's order. The top says in one
  line that there is room for the next one, and with planned ones ticked what
  one load does ("finishes … and brings 1 planned build"). Not done: an offer
  where the load is shared out between two carriers.
- **The stops in the order of the shortest way (1 January 2027; the owner's
  yes).** The site gives the stops nearest first from where the search looked
  (the build's system, or the one named in "Search near"), which is not where
  he is and says nothing of the way from one stop to the next. The page now
  puts them in the order of the shortest way: in Haul, for each of two
  commanders who share the shopping out, for a carrier's load, on the map and
  in the list sent to EDMC. It begins where the one who shops is (for a load,
  the one whose carrier it is) and ends where the list ends: at the carrier the
  load is for, else at the building site. Where it is not known where they are,
  the page says so and the way begins at the first stop. Every order is looked
  at (five stops have 120) and its way added up as it is flown: there and back
  as often as the ship's hold asks, and the flight in from the star each time,
  weighed as Where to buy weighs it already (5,000 ls as 10 ly). Of orders that
  are as long to a tenth of a light year, one that keeps the stations of a
  system together is taken, and then the nearest first. With more than one load
  two stations of one system can come apart, where that is shorter. A list that
  is in EDMC keeps its order, wherever they fly. The sum is in
  `shortest-way.ts` alone, where it begins and ends in `in-order.ts`; the
  site's answer, the plugin and what is sent are as they were.
- **The way from stop to stop, and the list ends at the carrier (1 January
  2027; both the owner's yes).** The light years beside a stop are from the
  stop before it, "92.1 ly from stop 3", and beside the first from where the
  one who shops is; they add up to the whole that is said over them, which is
  the way once through. Where nobody knows where they are, the first says how
  far it is from where the search looked, by name, and is left out of the
  whole. Every distance that is not of the way (a station that is no stop,
  "further away", the table) is from where the search looked and says so. Where
  the one who shops has a carrier of their own within the reach that was
  searched, the list and its way end there and no longer at the building site,
  in EDMC too, and the page says whose it is. Two commanders who
  both take the whole list each get their own end. A carrier that is about to
  jump counts as where it goes (its place is a new field of `GET
  /api/v1/haul/carriers`, looked up already); the list in EDMC follows it once
  it has jumped, as it did. A list sent before keeps its order and its end. The
  plugin is as it was: lists for a carrier's load have ended so since December,
  and 0.23.0, 0.25.0 and 0.25.5 were each tried on one by their own code. What
  the list no longer says is that the goods go on from the carrier to the site:
  Haul's top says that, once the carrier has all of it.
- **Where the list ends is a rule and a switch (1 January 2027; the owner's
  answer "23a").** It ends at the shopper's own carrier where that is within
  the distance searched and has room for what the list still buys; else at the
  building site, and the line over the stops says why: "ABC-012 has no room for
  6,090 t: it has 1,000 t free", too far off, or not known where. Where two
  share the shopping out it is each one's own part that has to fit. What has
  come aboard since the search takes up room already and is not counted as
  still to buy. A room that Haul does not know, or that is over two days old,
  says nothing against the carrier: it stays the end, and the line says what to
  do about the figure. Where both are possible two keys under the line, the
  carrier's name and the site's, pick the end for that one list; the order, the
  light years, the map and the list for EDMC follow. A new search starts from
  the rule again, so that one odd trip does not change the later ones; the pick
  is held in memory alone. A list that is in EDMC keeps its end, and a load from
  Fill a carrier always ends at its carrier. The plugin is as it was.
