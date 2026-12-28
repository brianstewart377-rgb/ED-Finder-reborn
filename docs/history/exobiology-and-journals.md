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
