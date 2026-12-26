# Roadmap

As it stands on 25 December 2026. The plan this follows is
[`plan-2026-11-08.pdf`](plan-2026-11-08.pdf). What was decided, built and
measured, and why, is in [`history`](history/README.md): this page only says
where things stand and what is open. When something is finished, its line here
goes or changes; it does not grow.

The journey is **Find → System → Build (Plan, then Haul)**, with the galaxy map
underneath, Exobiology alongside, and BGS to come.

## Where things stand

- **The site runs on the Raspberry Pi at home** since 14 November
  ([`pi-move.md`](pi-move.md)). The Pi looks after itself: the galaxy twice a
  day, who lives where and what stations sell each night, small backups each
  night and a full one on Sundays, and an email when a job fails or says nothing.
  Migrations to `064` are in (`051` was not needed). A
  new build goes in with one command, `deploy/update.py`, which first says what is new and changes nothing.
- **The plan's order has changed.** The move, the map and Find came first, then
  Haul (moved up on 25 November), then Plan, which was brought up to Raven
  Colonial's planner in December. BGS is last, and its first part is written.
- **The ratings rebuild is finished** but for clearing away its old code
  ([record](history/ratings.md)). Find gives no made-up scores.
- **The layout solver runs on the Pi**, in 0.3 to 2.1 seconds a request. Where it
  runs for good is not settled: a gaming PC or a small server was the idea.
- **Written so far:** plugin 0.22.0 (panels over the game, likely species, what a planet likely pays before it is mapped); rulebook `cre-knowledge-v0.5.0+edfinder.3`.

## What each page does today

| Page | In a few words | The record |
|---|---|---|
| Home | For a member: the next stop, what to do now, each claim's clock and pace, where they left off after some weeks away, what has happened since they were last here, a friend's build to help with, and a search. For a visitor: what the site does | [site](history/site.md) |
| Find | The best systems for one economy or a pair, near a system or across everything within 250 or 500 ly of where people live. "Why here?" gives the rules behind each number. Whether a system can be claimed now, and from which station; a switch for only what can be claimed now; whether the station that sells the claim is run by your faction; "Go and claim it" sends the station and then the system to EDMC. Compare, bookmarks | [ratings](history/ratings.md) |
| Map | The real stars within 15 ly of a system. Layers: my colonies, my carriers, where I've been, bookmarks, Find's results, where to buy. The flight log, with named trips, and trips planned ahead: a list of systems in a good order with a note at each, what is worth a stop near the way, sent to EDMC one at a time; it goes into the flight log by itself, and says at the end what came of it | [site](history/site.md), [journals](history/exobiology-and-journals.md) |
| System | Any system by name: its map, bodies, stations, seven economies, what each port sells, who runs it and which way that is going, your notes, your history there, who was there first | [site](history/site.md) |
| Build | A card for each system you colonise, for all commanders or one, with how many people live there and how that has grown since it was first counted | [plan](history/plan.md) |
| Build: Plan | The planner, which can start from what already stands in a colony: bodies, slots, points, build order, economies, stats, cargo, what needs attention. It finds out itself on which body most of what stands is. "Work it out for me" proposes layouts for a good, an economy or a stat, and "What could this body have?" the best for one body; it may take down a build that you name and tick. How many people the system will have when full. It says what a port will sell, and beside a finished one what it really became. It follows the game, goes to and from Raven Colonial, and is kept on the account | [plan](history/plan.md) |
| Build: Haul | What each build still needs, from the game's own list; what your carriers hold; where to buy it in the fewest stops, by last night's file or by what a player saw there since, whichever is newer, what sold out minutes ago left out, long flights counted in, and those stops sent to EDMC one at a time, the building site last, while a trip you are on waits and is back afterwards; how far a carrier's fuel goes and who sells more; what each carrier loads next, and what one load can finish; shopping for a build that is only planned, and what comes next. A build can be shared with a friend. A finished build and a claim given up leave by themselves | [haul](history/haul.md) |
| Exobiology | Planets near whichever commander is flying where high-value life is likely, or Stratum Tectonicas alone, best first, also on the map: the measured chance, what it pays on average and if all of it is there, how far out it is, and whether anyone has walked there. Your own scans come before any estimate. Systems nobody has reported. Life you flew past and never sampled, each to add to a trip or send to EDMC. My codex: which species, colours, stars and planets you have found in which of the 42 regions, with players' pictures, what others have reported, and where to go for one you have not found. Done and Skip are the same on every device and in EDMC. The nearest place to sell, your own ports first if you like. My samples: what you would lose by dying, as of when, whose journals end when, and what is not sure because some are missing; "Nothing on board any more" for what the site could not see; income by month | [journals](history/exobiology-and-journals.md) |
| Account | Frontier sign-in, journals, the plugin itself, and Your PCs: a key for each, and what each of them sends of which commander. All that is yours in one file. For the owner: members and invites | [haul](history/haul.md) |
| EDMC plugin | Sends builds and carriers. Each of these only if its box is ticked: exploration, where you are, where your carrier is, your next target, for the same two choices as the page. What was flown while EDMC was closed goes at its next start. In the system you are in it says which planet first, what lives there and what is left, also over the game, and it can copy the next system's name when you are done. A small window beside the game, or lines drawn over it, show what is still needed, planned builds among it, and the next stop with a key to copy its name. With EDMCModernOverlay both are panels over the game, with the samples taken, what they pay, the carrier's clock, what is unsold on board, the nearest place to sell it and short notes. It says what this PC sends and what it does not, and when more came from elsewhere, with a button to do the same here. It counts down to a carrier's jump and to when it can jump again. Each commander has stops of their own | [haul](history/haul.md), [journals](history/exobiology-and-journals.md) |

Both looks, Steel and HUD, are described in [`look.md`](look.md).

**Step names used in the code and in older pull requests:** P0 to P5 and S0 to S5
are Plan's ([plan.md](history/plan.md)); Haul's are 1 to 12
([haul.md](history/haul.md)); the ratings' are 1 to 8
([ratings.md](history/ratings.md)).

## Being built now

Nothing is half done: everything built so far is on `main`. On 25 December: My codex
(names, colours and regions from EDDI and Canonn; the pictures are Canonn's, by the
players who took them, fetched by the Pi and never in this repository), the first-time
bonus by how far a planet is from where people live, and then how the parts hand over to
each other: a claim and the shopping as stops that end where the job ends, a trip that
waits meanwhile, the carriers' clock, how a colony grows, where a codex entry was
reported, and a member's own data as one file.

## Next, in this order

1. **The next build on the Pi** (migrations `065` and `066`, plugin 0.22.0 on every PC), then in the game: the
   next target for each choice, how often the life is where the page says, the stops and a
   trip in EDMC, the carrier's fuel, a planned build in the tracker's window, and both
   commanders on both PCs.
2. **What its use shows.** Much was built in four days; a few evenings of flying with it
   will say what is in the way.

## Waits for the owner

- **Security under a criminal faction** in the rulebook: needs a look in the game
  first. It changes nothing in Find.
- **May Find, Map, System and Plan stay open to people who are not signed in?**
  Advice: yes; what is a member's own is behind the sign-in.
- **Where an encrypted copy of the small backup may live outside the house.**
- **Sights along a trip from EDAstro's catalogue?** It may be used with their name on it
  and not for money. A small table, filled once a week.
- **Does the solver stay on the Pi?** Advice: yes, until it is too slow there.
- **More of BGS** (the daily tick, what each member did, a report to Discord)?
  Advice: not until the first part has been used for some weeks.
- **May members see each other's slot counts?** Advice: yes, without names.
- **May the old density map's tables (14 GB) be dropped?** Advice: yes.
- **To ask others:** Spansh, whether its finds may be used for the species table;
  EDCD, how long a Frontier key lasts.
- **To measure on the Pi:** Where to buy with the surface ports in; an Exobiology
  search at 100 ly; the live feed's rows a day, a week after `042`.

## Housekeeping on the Pi

None of these stops the site working. In rough order of worth:

- **The backup drive:** a health check; then the first full backup's spare copy can
  come off the Pi's own drive. Its power button has a cover since 23 December.
- **A cable to the Pi**, by way of a repeater: its Wi-Fi froze for ten hours on
  1 December. The network check restarts it now if that happens.
- **The containers' memory limits are not kept.** It needs a change to the file
  the Pi starts from, and a restart of its own.
- **See that the new power supply holds:** `vcgencmd get_throttled` should say
  `throttled=0x0` the morning after a night's work.
- **A restore of the whole database** at full size has never been tried.

## Parked, or proposed to drop

**Parked by the owner:** heatmaps on the map; thousands of markers at once, a heat
layer or an Almanac of our own; a Windows program like SRV Survey.

**Proposed to drop** (22 December; say so if one should stay): an error tracker
and a health page (the hourly look at the site, the drives and the heat does their job); a full restore test every week; a
slice of the real database and replays for the tests; where members are, on the
map; fleet carriers as sellers; the live feed's market messages; a squadron's
carrier in Haul; the stored air pressure's unit (it is put right where it is read);
a rulebook change for planets locked to a pair of stars and for moons of a locked
planet (seen at one port each).

## Rules learnt the hard way

- **No heavy one-off job on the Pi** where the nightly work, in small pieces, can
  do the same. On 25 November the Pi froze during one statement over 7.4 million
  rows ([`pi-move.md`](pi-move.md), under migration `033`).
- **Count from what the game says, never from added-up movements.** They drift.
- **Two jobs that wait for each other never run,** and a timer that has stopped
  tells nobody. Both happened to the weekly backup in November.
- **A folder is still there when its drive is off.** Backups check for the drive.
- **A new rulebook release makes the Pi write Find's facts again,** for about five
  days. Collect the changes and make them at once.
- **Build what the owner asked for, not what his words might mean.** Ask.
