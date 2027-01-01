# Plan, and the layout solver (steps P0 to P5 and S0 to S5)

The record, moved from `docs/roadmap.md` on 22 December 2026, word for word.
What is open today is in [`../roadmap.md`](../roadmap.md). "Next", "to do" and
"below" are as of each entry's own date.

<!-- word for word from here -->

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
  The first port is not asked for a slot count (1 January 2027): the game
  chose its place, so a slot is there. Every later build at that body is
  asked as before.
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
  as the title row now shows the balance. "Next port" is the price in the view
  that is shown: today's in Built so far (since 27 December; it was the price
  after the plan in both), and after the plan in Whole plan built.
- "System unlocks" and the haul in the Summary, as Raven's system card
  (22 December): under System stats, what the counted builds unlock for the
  whole system (each once, in words: "Universal Cartographics", not "UC"),
  then "Still to haul: about 715,825 t (estimate) for 24 planned builds", and,
  when Haul has real sites here linked to steps, how far their delivery has
  got on average. Port-only unlocks stay on the site card. The sheet does not
  say that Mining settlements unlock the Extraction hub, Agriculture ones the
  Civilian hub and a Relay station the Security station, though they need them
  first: the catalogue says so since 27 December.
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
  is still blocked, and one Undo puts the old order back. Since 27 December it
  also counts, and moves, a later step that is blocked itself for a reason the
  order cures: before, it gave up on some plans that can be ordered.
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
| P3 | Cargo for a plan, from DaftMav's "Colonization Construction" sheet (the owner has the author's permission): tonnes of each good and trips for the whole plan, each facility's figure marked as an estimate with its source, and the first port apart, since it takes more | Built 8 December. Plan holds the sheet's figure (version 3.4) for every facility: tonnes of each of the 55 goods, and the larger figure for the eleven ports that can be a system's first. The solver counts them. Plan's check sends what the sites still only planned take, and the page shows it under "Cargo to haul": the tonnes of each good, the trips at the hold of the member's ship as Haul knows it, each site's own figure, and a planned first port apart. Six of the 55 were put right on 27 December from what real sites ask for (`source.corrected` in `cpe/data/cargo.json` has each beside the sheet's figure). Sites being built are left to Haul, which has the game's own list for each. Live on the Pi since 9 December (build `7c6295154ef0`). Not done: Haul does not show these estimates for builds not started (Haul's step 12, builds planned ahead) |
| P5 | The plan follows the game: Plan's list of the member's real sites (from Haul) used to offer a button to mark a step "being built" or "finished". Now, by default, the plan moves on by itself when the game says so, tells the member what it moved, and never goes backwards. A switch (kept in the browser) turns it off and brings the buttons back. A site is matched to a step by its name, or by the step the member says it is (a choice shown when no step has its name, kept in the browser by the site's number); matching for every member by the site's number comes with Haul step 12 | Built 12 December. No table change |
| P4 | The system stats and score, from the same sheet | Part built 21 December (the owner asked that day for Plan to match Raven Colonial's planner). Plan now adds up each build's security, tech level, wealth, standard of living and development level from the sheet, counted as the port economies are (Now: finished builds; After the plan: every build not demolished), and the Summary shows them as a bar each. The catalogue route also sends each build's pad size, figures, unlocks and link strengths, for the facility picker. The first starport's weighting (RB-0030) is there since 22 December as a choice marked Experimental, on to start with, as the owner asked: the first build counted has its figures raised and every later one lowered, as Raven Colonial does it; which build the game takes as the first is not confirmed. Off gives the plain sums. Not done: population and the system score, which the sheet does not hold; and the 49 market figures the P2 sweep left unexplained. Goes live when the owner deploys the API and web builds together |
| S0 | Speed trial of the solver, with a full-size system, on the machine that will run it (`check` shows it works there; `solve` prints how long a system took). On the machine it was built on, either real test system takes under a second | Done 9 December, on the Pi, by the times the Plan page reports (S5). The first range asked for there, one market with every free slot filled, came to two layouts of 90 builds each in 0.3 seconds. The two real test systems, with the plans Raven Colonial holds for them, took 1.1 to 2.1 seconds for three or four markets; the largest, three markets with every slot filled, came to seven layouts of 154 builds each in 2.1 seconds. The limit is 20 seconds, and the machine the solver was built on takes about as long |
| S1 | Counts and points: slots, points, rising port costs, prerequisites | Built 8 December. It proposes what to build where, and in what order: within the free slots whose count is known (a ground count that is a prediction is used as a guess, and marked), the points at every step that spends them, each big port at its rising cost, prerequisites, and Plan's limit of 300 sites. It starts from what is built or being built, or keeps the member's planned sites when asked. What a build takes to haul counts against it, in tonnes of cargo by Plan's own figures (P3), and a budget in tonnes can be set |
| S2 | Links between facilities and ports, checked exactly by Plan's evaluation | Built 8 December. Each port's market is added up from the engine's own numbers, and no answer is given unless Plan's engine confirms it: every step passes its check in the order given, and each target's economies are its figures to the hundredth. A port that is not a target keeps its strongest economy ahead. Two limits are kept on purpose: a new port never takes over from one already there; and a small port beside one that leads it is built only when asked for, because the engine marks what such a port sends as not measured in the game |
| S3 | What-ifs: leave a slot empty; may demolish | Built 23 December (#430, #436). It takes down only a build that the member names and ticks, and says what is lost with it |
| S4 | Stat floors, such as "security at least medium" | Built 23 December (#389) |
| S5 | The solver on the Plan page. Decided on 9 December: its main control is a slider from the cheapest layout to the strongest, not a hauling budget, with a switch to fill every free slot. Each stop leads with its number of builds and what it adds, then trips and carrier loads; tonnes are the smaller figure. (a) The solver works out that range from one request. (b) A route the page can call. (c) The slider on the page | (a) Built 9 December (`stops.py`, and `stops` on the command line). One request gives the stops, least cargo first: the cheapest layout that gives every port the market asked for; the strongest there is, with the least cargo that builds it; and the layouts between, at eight rates of cargo for strength. With the fill switch every stop uses every slot that can be used. Where a market cannot be reached, every stop comes as near it as a layout can, and says so. A stop that saves under a hundredth of the cargo of the next stronger one is left out, and the range says how many were: the owner's first range on the Pi was two layouts of 90 builds, 241 t apart in 255,918 t, which is no choice. Plan's engine confirms every stop. On the machine it was built on, the range for either real test system takes one to two seconds. (b) Built 9 December: `POST /api/v1/plan/propose` takes the plan the page sends to be checked, the market wanted at each port, and the switches for fill, keeping the member's planned sites, and predicted ground slots. It is the one thing the site works out when it is asked, so: only a signed-in member may ask; one range at a time; 20 seconds for the whole range (`PLAN_SOLVER_SECONDS`; 0 turns it off) on one processor thread; off the web server's own loop; and the solver is loaded on first use, not when the API starts. The answer says how long the range took, which is the speed trial (S0) wherever the site runs. (c) Built 9 December: the pane "Have Plan propose builds", between the port economies and the cargo. A member chooses a body's port and what it should sell first and second, for as many ports as wanted; presses the button; and gets the layouts as a table and a slider, which opens at the strongest. Each stop gives its number of builds, each asked-about port's economies, trips at the hold of the member's ship as Haul knows it, carrier loads, and tonnes; then its steps in build order, each with what it adds. Weak links are made plain, because a weak link is 5% whatever is built: each economy says how much of its figure they give, and a layout says how many of its builds add to the asked-about ports only by weak links, or not at all (in the live test on 9 December, one market on the second real system with every slot filled was 81 builds, 72 of them weak links only). "Take these steps into my plan" puts them in the plan as planned sites, after a warning where the member's planned sites are replaced. Fill every free slot is on to begin with. What was asked is kept in the browser for each system. Live on the Pi since 9 December (build `7c6295154ef0`). Timed there the same day: 0.3 to 2.1 seconds a range (S0). The two changes that followed from those first ranges (a stop that saves next to nothing left out; weak links made plain) went live that evening (build `f3326802cac2`). Not done: carrier loads are counted at a fleet carrier's whole 25,000 t until Haul knows the member's own carrier (Haul's step 7); a port on the ground below an orbital one cannot be asked about from the page, though the route takes it; and the lead a first economy must keep is the usual 0.5 |

- **The solver after the check of the sums (27 December, #801, #804).** Three
  faults in what it worked out, tried before and after on the same 1,357
  questions about 228 public colonies. An economy that cannot be the strongest
  was tried in second place behind one other only: on 305 bodies 37 had an
  economy left out, now none. A port was founded for a market it may never
  have (39 answers, now none): the solver founds a Scientific, Military or
  criminal outpost that is not the first port only where a build that opens
  its market stands or is built too, by the rule the body card has
  ([what a port sells](../development/what-ports-sell.md)). With "May
  demolish" the order was worked out as if what is taken down still stood, and
  Plan's own check then refused the whole answer. What the page said of an
  answer was put right apart: "Nothing more needs building" was untrue 184
  times of 212 on those questions.
- **A first port has its market, and a base in a star's belt counts at the
  star (27 December, #802, #806).** Both measured on public records of real
  colonies; the figures are in
  [what a port sells](../development/what-ports-sell.md) and
  [the rules against real colonies](../development/rulebook-real-colonies.md).
  "I want it to sell" goes by it since 1 January: asked of such a base, the
  builds at its star are its own (strong links), under "At its star" with the
  star named, and the star is not one of the "other bodies". Before, it said
  "On this body: no free slot", as nothing else goes in a belt, and offered a
  build at the star as a weak link.
- **What stands, by the orbits (27 December, #817).** For a station in orbit
  whose body no record names, "Start from what stands here" offered every
  body that can ever be as far from the star, up to twelve. It now offers
  those that were that far each time the station was seen, by the sum the
  System Map uses (`edfinder_api/orbits.py`): seen on two days it is seldom
  more than one. The member still confirms each body.
