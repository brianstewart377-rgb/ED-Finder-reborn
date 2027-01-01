# Exobiology, and the member's own journals

The record, moved from `docs/roadmap.md` on 22 December 2026, word for word.
What is open today is in [`../roadmap.md`](../roadmap.md). "Next", "to do" and
"below" are as of each entry's own date.

<!-- word for word from here -->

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
  estimate, and what a death takes is what players report. Since the end of
  December the answer to the plugin about what is on board also lists the
  samples from the system where the commander sampled last, finished and begun,
  and plugin 0.25.0 marks them on the planet in EDMC: a member who samples on
  one PC and sits down at the other no longer sees empty boxes there. Nothing
  new is sent for it and nothing new is kept. **After the maths
  check of 27 December:** samples sold on a PC that sends no exploration stay on
  board here. As long as such a PC was played on after the oldest of them was
  taken, the page, Home and EDMC (plugin 0.25.0) name it and say that they may be
  sold; the sum stays. Since when a PC does not send is kept in `plugin_heard`, and
  so outlives a start of the API. A sample that a death took is no longer counted
  as one that could be in a later sale, so more sales of samples "not in your
  journals" are found. Scans are counted before a hired pilot's share, as samples
  are. One whose three scans are taken and which the game has not analysed yet says so.
  **The game's own count (the owner said yes on 27 December):** at each start the
  game writes how many samples a commander has ever sold, what those paid, and how
  many ships they have lost. The plugin (0.25.0, reader v7) and the upload send those
  three numbers of the `Statistics` line and nothing else of it; the plugin holds
  them back until a member who ticked the box before has pressed Save with the new
  words before them. Migration `068` lets the journal table take that kind of line;
  until it is in, the build leaves the line out. Where the count rose by more than
  the sales that are here, the samples that were on board here are off, or told
  apart where fewer were sold than were there; the same where a ship more was
  lost. And what a sale of samples left out is told apart ("Not in your last sale"),
  as a sale is of everything: it is in no sum until the next sale or a death.
- **5. The flight log (22 December, built).** The sending (plugin 0.6.0):
  a tick-box, "Send my exploration to ED-Finder", off until the member ticks
  it. It sends jumps, scans, mapping, samples, and sales of both, about every
  two minutes, to `POST /api/v1/plugin/journal`, and a line that comes from an
  upload too counts once. No table changed: the row of a file the plugin is
  following is brought up to date as the game writes more of it. Plugin 0.7.0
  also sends deaths, once the member has said yes to that. Plugin 0.17.0 also
  sends codex entries (the owner agreed on 25 December), once the member has said
  yes to that too. Not sent, as the
  owner has not agreed to them: landings. The log itself
  (#361) is beside the map, a day at a time, with the route drawn. It needed
  no table. Since the end of December its light years are those a member flew, as
  the game counts them, and what a carrier carried them stands beside them; the
  trips, "Your 2026" and Home say the same. And nobody is said to have been the
  first to discover a star or a planet of a system the game shipped with: there
  the game can write "not discovered" of what everybody has always known.
- **6. Notes, where my carriers are, and named trips (22 December, built).**
  Notes are migration `045`; the other two are migration `046` (#366).
  Where a carrier is shows in Haul's carrier panel and on the map. It comes from
  docking at it; its jumps come too when the member ticks "Tell ED-Finder where
  my fleet carrier is" in the plugin (0.8.0, off to start with). Frontier's own
  answer is not used for it: members agreed to that being asked for the goods
  only. A trip is a name and two days in the flight log; its route and its
  figures are worked out from the journals each time. Trips may overlap.

## After the check of the sums (27 and 28 December)

What the check found in Exobiology and the journals, and what the owner
decided. The words on the page are in the pull requests.

- **The right Clypeus round a brown dwarf (#809).** How far a planet is from
  its star was measured from the brightest star, and it is the first one the
  planet goes round that counts. Of planets 2,500 ls or more out that go round
  a brown dwarf, and it round a brighter star, 1,067 of 1,067 on Spansh had
  Clypeus Lacrimam, where the page had promised Speculumi. `rules.way_up` is
  now the one walk from a planet up to its stars.
- **From how many life signals to land (#809)** comes from the table of
  measured chances for each kind of air, and no longer from one number for
  all. A map that finds nothing is counted too: about 4 minutes, where a
  planet's signals are counted and nobody has mapped it.
- **A landing is 27 minutes (#824; the owner, 28 December).** It was 37.5, from
  whole stops with every pause in them. The time for a system that is looked
  at and left, for a map that finds nothing and for the jumps stays, so a
  planet that is nearly sure gains more than a long shot. The rules are
  `exobiology-11`, and a test holds the glossary's "An hour" to them.
- **One counted life signal (#824)** was asked about and left as it is. Once a
  scan has counted a planet's signals, the chance by its weight is not used.
  Tried on 1,327 mapped planets under thin sulphur dioxide with one signal,
  none of them in the draw the figures were made from: 17.8% said in all, and
  18.5% had Stratum. There is no rule that one signal is only Bacterium.
- **Small kinds of life (#825; the owner, 28 December).** In EDMC a kind that
  pays under 40 M with the first-time bonus is marked small, and a planet
  where only such kinds are left, none begun, is not offered again. The limit
  can be changed on each PC, and nothing is sent for it. The panel over the
  game hid 85 in 100 of what is behind it and now hides 50, with a darker
  strip behind each run of words; the owner asked for that the same day,
  because it covered the system map's own keys.
- **Sent back to a system already sampled and sold (plugin 0.25.2; the owner,
  29 December).** "Next" named a system he had sampled in and sold on his
  other PC, and there the plugin showed the kinds with empty boxes. Two
  causes. The list of targets left out the planet he had sampled, as ever, but
  not the planets beside it, where the same kind was only likely by their make
  or their count of signals: so the system came back for them. Now a system
  where a commander has finished a sample and not lost it, and which that
  commander has left, is offered again only for what a map or a sighting
  names there, or for a planet where they died with a sample unsold
  (`targets.left_behind`, `after_a_visit`). A map counts whoever made it:
  since 31 December their own map of a planet there is read from their
  journals for such systems (`targets._own_maps`), as it reaches the galaxy's
  data only where their PC sends to EDDN. While they are in it every planet
  is offered as before: the owner chose that softer rule the same day, as the
  harder one took the planet beside the one just sampled off the list during
  the visit. Run over the 61 public systems of the tests, it hides 43 of 54
  likely planets once one sample is finished there and the system is left,
  19 of them at 95 in 100 or more; those stay on the system's own page and
  under "Life you flew past". It goes by commander, and by a sample of any
  age. And
  the plugin was told only of samples still on board, of the system sampled
  last. Now ED-Finder's answer with the stops also says what the commander
  sampled before in the system it last saw them in, with what became of each:
  on board, sold, lost with a death, or gone with no line to say how
  (`my_samples.became`, worked out with what is on board and kept in memory
  with it; for it one row of the journals is read, the newest that names a
  system). The plugin marks them and says "sold" or "lost before", and "You
  sampled all of it here before" where nothing else is left. Nothing new is
  sent or stored. The system's page says the same of each planet.
- **Leaving a system (1 January 2027).** Two joins of an evening without a
  trip. Opening the galaxy map copied only a trip's next stop; now, with no
  list that leads anywhere, it copies the next target's name, each time the
  map opens, under the same box, also while life is left where he is, and
  never the system he is in (`edfinder_window._at_the_map`,
  `edfinder_target.at_the_map`). And "You are leaving A 1 unsampled" came with
  the journal's `StartJump`, when the jump can no longer be stopped: it is now
  said when Status.json's `Flags2` has bit 19, "Fsd hyperdrive charging" in
  Frontier's journal manual (Status File). `Flags` bit 17, "Fsd Charging", is
  set for a hop into supercruise too and is not asked. `StartJump` still says
  it where the file did not. It is said once for a planet and no longer once
  for a system, so who stays for one planet is told of the next. Not tried in
  the game: how many seconds the charge leaves. Nothing is sent for either.
  What he copied himself since he arrived in the system stays; after the next
  jump it has done its work. That is the place to sell at, copied with the
  window's own key (a trip's stop took its place too, before), and with no
  list whatever another program put on the clipboard. For that Windows is
  asked at each arrival and at the map whose the clipboard is
  (`GetClipboardOwner`, `GetClipboardSequenceNumber`); what is on it is not
  read, and elsewhere than on Windows it is not known. Not tried on Windows.
- **A panel that was not there (plugin 0.25.1; the owner, 28 December).** On
  one PC the system's panel and its example had gone, while the tracker's
  panel came. Run in EDMC beside EDMCModernOverlay 0.9.2 itself, plugin 0.25.0
  did the same after `!ovr off` in the game's chat: the overlay switches off
  the groups of panels it knows of at that moment, drops what is sent for
  them, and tells the sender nothing. The plugin named the tracker's group
  only when a build was first drawn, so that one stayed on. Whether that is
  what happened on his PC was not known when this was written. Now all three
  groups are named together; the example asks nothing of the system first and
  waits for nothing; and the Settings tab says in one line what stands in the
  way (switched off in the overlay, the game not seen, what the overlay
  refused, or when the panel was last sent). The same line goes to EDMC's log.
  To know what is switched off the plugin reads one file in the overlay's
  folder on the PC; nothing is sent. What the overlay takes is written down in
  our own words in `tests/test_plugin_overlay_contract.py`, which holds every
  piece of the panels to it.
- **Coming back to a system (1 January 2027).** The plugin forgot a system's
  planets on leaving it and kept only those with a finished sample. The game
  writes its scans once, so back there the same evening the panel was empty,
  and when ED-Finder answered it said "Only small kinds left here" and copied
  the next system's name, with the well paid planet he had left never named.
  Now what the game said of the last 20 systems is kept for each commander
  (`Planets._keep` and `_back` in `edfinder_life.py`: the planets, the count
  of bodies, which were scanned, the stars) and put back on arriving. A death,
  a sale, a sample begun elsewhere and a third sample written late are marked
  on the planets that are kept. In memory only, until EDMC is shut: nothing is
  written or sent. Not tried in the game.
- **Before the SRV runs dry (plugin 0.25.3; the owner, 29 December).** An SRV
  out of fuel loses its power and shields and blows up after four or five
  minutes of sitting in it, with the unsold samples; the ship does not fill
  it, so one put away nearly empty comes out nearly empty. The plugin now
  reads Status.json (`dashboard_entry`), where the fuel is the SRV's own tank
  while "In SRV" is set, and warns in a small amber line at half a tank, in
  red at a tenth, and with a timer when the shields drop in the seat
  (`edfinder_srv.py`); the owner chose half and a tenth after reading 0.19
  tonnes an hour off a parked Scorpion, which is also the most that is ever
  said of how long the fuel lasts. The count goes by two losses in the game: five minutes
  in the seat without a break, and four minutes in the seat over twenty on
  the clock, in and out. So it stops on foot, starts at four minutes, and
  says "GET OUT NOW" with 30 seconds left; on foot the samples are safe, as
  the SRV can be left behind. Shields drop from a knock too, so what is said
  goes by the tank's reading: a tenth or less is "SRV OUT OF FUEL" with the
  timer, more is one amber line that there is fuel, and with no
  reading it says to check. Every line names what it is about: the owner
  found "if you're out of fuel" and "of sitting in it left" no use. No game
  file says how
  large a tank is, and players' figures differ, so the fullest reading seen
  for a type is kept on the PC and no tank is taken to be under half a tonne.
  The journal's `ShieldState` does not say whose shields, and a fresh SRV
  writes that they are up some minutes after the launch with no line before
  it; whether Status.json's "Shields Up" is kept for an SRV was not seen. The
  first counts only in the seat, the second only when it changes there. Not
  checked in the game when this was written: what a full tank of each type
  reads. Nothing is sent for it.
- **The SRV's real tank (plugin 0.25.4; the owner, 31 December).** He read
  the figures in the game: a full Scorpion reads 0.45 tonnes, a parked one
  burns about 0.19 tonnes an hour, and about 0.07 with premium fuel. With half
  a tonne as the least, a full Scorpion had read 90%. Now a Scorpion's tank is
  0.45, and a type nobody has read goes by the fullest reading seen and never
  by less than 0.45. With the boxes empty the levels are his: low at a reading
  of 0.22 and nearly gone at 0.05, kept as those shares of 0.45 so that the
  boxes stay in %. How long the fuel lasts is no longer capped by a fixed
  rate: it is measured over the last three minutes in the seat, starts again
  when the tank is filled, and until two minutes were measured is a first
  guess (0.19, or 0.07 after a `Synthesis` named "Fuel Premium") that says
  "up to" where the measured one says "about" or "some". Premium fuel stays
  in a docked SRV, so that guess holds for the same SRV (the type and `ID` of
  `LaunchSRV`) until other fuel is made or the SRV is lost. The timer begins
  only by what the tank reads; under ten minutes by the pace alone is red
  with no timer. And the blocks with a
  timer no longer say what the tank reads: under "SRV OUT OF FUEL", "About 8%
  of a tank of fuel left" read as the opposite. Not tried in the game: any of
  it. Not known: what a full Scarab reads, whether premium fuel fills a tank
  to the same reading, and what an SRV burns while nobody sits in it.
- **The SRV's warning, small things left (1 January 2027).** A time left
  that rounds to no minute says "under a minute left" and not "0 minutes". A
  reading above a full tank is the ship's, which Status.json can give with the
  SRV's flag as the game switches between the two: for a Scorpion nothing
  goes by it; for a type whose full tank is not known it is taken back when
  the next reading is far under it at one step, and it is not kept as that
  type's full tank. A fall of more than a tenth of a tank from one reading to
  the next is not counted as fuel burnt. The guide's examples are played by a
  test, and a test holds the plugin's number against the guide's "New in
  version" line. The plugin's tests have one plugin however the files are
  run: `tests/test_edmc_plugin.py` was loaded under two names and loaded the
  plugin twice. Not tried in the game; not known: whether the game ever gives
  the ship's tank with the SRV's flag.
- **The SRV's warning: can fuel be made, and four small things (1 January
  2027).** EDMC hands its own count of the raw materials over with every
  journal line; the plugin dropped it. Now the warning reads the two that SRV
  Refuel takes: with both it adds "You have sulphur 291, phosphorus 282"; with
  none of one it no longer says to make fuel, and says "You have no
  phosphorus: SRV Refuel needs 1 sulphur and 1 phosphorus". Nothing of it is
  kept or sent. In EDMC's window the line is red or amber, in colours for a
  dark and for a light window. While the game does not run nothing is said,
  and a timer that stood at 0:00 for a minute in the seat is taken away: after
  a crash "GET OUT NOW: 0:00" stood for hours. And the warning is drawn over
  the game with "Draw what to do here over the game" unticked too: it has its
  own box. Seen in the real EDMC here, in its three looks; not tried in the
  game, on Windows, or with the real overlay program.
- **The SRV's warning says any amount on board (the owner, 1 January 2027).**
  "Samples on board" is said from 100 million on, which he chose; so the red
  block said nothing of 60 million that were about to be lost. In that warning
  alone it is now any amount ("1.4 M", "under 0.1 M"), and nothing where there
  is nothing on board. The line under its box in Settings says that it is
  drawn over the game with "Draw what to do here over the game" unticked too.
- **A sample's late last line (#799, #800).** The game writes the last line of
  a sample when the tool is next in the hand, which can be on the next planet
  or in the next system, and it names the system of the plant. The plugin took
  it for where the commander is and forgot the planets; the flight log had a
  stop there and back with no jump. Both now put it where it was taken.
- **Jumps by the ship as it flies (#799, #818).** The plugin's number of jumps
  went by the game's "MaxJumpRange", which is for an empty hold and fuel for
  one jump. It goes by a full tank and what is in the hold. The range the site
  fills in was the longest jump of 30 days, whatever made it. Now only jumps
  count that burnt fuel as the newest three did for their length (fuel over
  length to the power 2.45, within 1.6 times of the middle one), which leaves
  out a jump made longer with materials and another ship. The game's
  `BoostUsed` says it surely: see "A boosted jump", below.
- **A boosted jump (plugin 0.25.5; the owner, 1 January 2027: yes).** The
  game writes `BoostUsed` in the line of a jump made longer with materials or
  by a star. The plugin sends it with the jump, and the site leaves that jump
  out before it looks at the fuel: two boosted jumps among the newest three
  were taken for how the ship burns fuel, and the range filled in was theirs.
  A line without the field goes by the fuel, as before: older plugins, and the
  page's upload, which does not send it (the yes was for the plugin). Who had
  "Send my exploration" ticked before sends the jump without it until they
  press Save, and is told so once, as for the three numbers. The plugin's
  reader is v8; a file read by v7 is no reason to ask for an upload. No
  migration: the field stands in the jump's own row. The value was read in
  Frontier's manual ("whether FSD boost was used") and not in a real journal,
  so a number or a yes both count.
- **"Not reported" says "give or take 25" (#818),** not 20. A system is
  somewhere in a box 40 ly to a side: of places and boxes within 100 ly of each
  other, taken at random 300,000 times, 20 held 93 times in 100 and 25 holds 99.
- **Quiet areas (the owner, 28 December): study first, change nothing yet.**
  The owner asked whether the first-time bonus goes by how busy an area is
  more than by a planet's weight. Journals alone could not choose between the
  two. What may decide it is whether planets near by have been mapped, so a
  read-only question for the Pi's own listener rows comes first, and the bonus
  chance is not touched until its answer is in. Where it stands is in the
  roadmap.
