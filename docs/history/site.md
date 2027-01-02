# The site as a whole: the pages, the look, the map, the Pi

The record, moved from `docs/roadmap.md` on 22 December 2026, word for word.
What is open today is in [`../roadmap.md`](../roadmap.md). "Next", "to do" and
"below" are as of each entry's own date.

<!-- word for word from here -->

As it stands on 3 December 2026. The plan this follows is
[`plan-2026-11-08.pdf`](../plan-2026-11-08.pdf). Where the order has changed
since, the owner's decision and its date are given here.

The journey is **Find → Look up → Plan → Haul**, with BGS alongside and the
galaxy map underneath.

## Done

- **The move to the Raspberry Pi.** The Pi has served the site since
  14 November. The old server ended on 15 November. The record of the move is
  [`pi-move.md`](../pi-move.md).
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
- **What stops a claim** (27 December, after the maths audit): the claim line
  and "Only what I can claim now" took any Guardian, Thargoid, Human or Other
  signal as a sign that the game refuses a system. Counted on Spansh's
  records: 110 colonies had a Human signal before anybody could claim, and it
  is mostly a fleet carrier that was parked there. So a Human signal hides
  nothing now, and is said behind "You can claim it now" with when it was
  seen. Guardian and Other still hide a system (no colony among 115 and 74
  such systems). Thargoid hides it only if seen since players could first
  claim, 26 February 2025 (none of 257 is a colony; of 19 from the war, 17
  are). The 36 empty systems where the game itself put an old INRA base, an
  abandoned settlement or a generation ship are hidden by name
  (`apps/api/src/edfinder_api/placed_sites.json`, with its sources): not one
  is a colony, and eight of them have no signal on record. Frontier has said
  none of this; the line still says to check in the game.
- **The galaxy map** (Almanac's, on Explore) and the **System Map** (drawn
  with Cosmos pictures). "Show on map" from a Find result is in: the first of
  the map's three jobs. Since 27 December the System Map works out which
  body a station in orbit is at, from how far it was from the star on the day
  it was seen and where every body was that day (`edfinder_api/orbits.py`).
  The galaxy file names no body for such a station, and the body nearest in
  the file, which the map took before, was wrong about as often as right.
  Where two bodies fit it says both, and where it cannot be known it lists
  the station as not placed.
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
- **The map for one thing at a time: Exobiology** (1 January 2027, the owner chose
  it from pictures). Keys over the map's panel: Exobiology, All layers, Flight log.
  All layers is the map as it was. The Exobiology view has signs of its own, told
  apart by shape first and colour second: the ten next targets with the numbers of
  the Exobiology page, life flown past, samples on board, lost and sold, a circle
  for one jump and for two, and a board that points to the nearest buyer. What has
  which sign is the Exobiology page's own code
  (`apps/web/src/lib/features/map/exobiology-view.ts`); the drawing is a canvas of
  ours over Almanac's map (`apps/web/src/lib/galaxy-map/marks`), which has no way to
  ask where a system is on the screen, so that is worked out from its view. Limits:
  10 targets, the 50 best paid and the 50 nearest flown past, 100 systems on board
  and 100 lost, 200 sold, and the key says when there are more. Exploring, Colonies
  and Hauling get their keys when they are built. The star under a sign has the
  colour of its class only where the samples' answer gives the main star; a target's
  answer names the star its life goes by, which can be another.
  The other three views came the same day, and with them the main star of a target.
  Timed in a browser on the site on the Pi that evening, with a member's real
  journals: a year of Exploring 0.4 seconds, 30 days and the rare stars 0.1 each, My
  samples for the map 1.1, life flown past 1.9. So nothing was made quicker.
- **Where to buy, and Bookmarks, on the map** (22 December). Haul's "Show on
  map" puts its stops there, numbered, with the shopping list beside them;
  nothing is asked of the site for it. The Layers panel is three groups that
  fold.
- **Haul in a narrow window, and a refused carrier list** (22 December). "Still
  to buy" is in view from 390 wide up. Frontier refuses the carrier list of
  some accounts that play through Epic (status 400): the panel says so, with
  what may help, and does not keep asking.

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
cannot. What happened is in [`pi-move.md`](../pi-move.md), under migration `033`.

## After the check of the sums (27 December)

- **One count of a system's bodies (27 December, #805).** Two bodies that
  circle each other circle an empty point. Spansh's file lists the scanned
  ones among the bodies, and the game's own count leaves them out. Find left
  them out already; every other page counted them, so a system all scanned
  could read as six still to do. Every page now counts stars and planets
  (`find_inputs.known_bodies`, and `known_bodies_sql` for the Map and a shared
  link, held together by a test). The Map's question now counts the bodies of
  each system asked about, 500 systems at most, under the 5 second limit it
  had; that has not been timed on the Pi.
