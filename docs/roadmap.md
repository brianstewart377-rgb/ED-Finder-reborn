# Roadmap

As it stands on 22 December 2026. The plan this follows is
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
- **The plan's order has changed.** The move, the map and Find came first, then
  Haul (moved up on 25 November), then Plan, which was brought up to Raven
  Colonial's planner in December. BGS is last, and its first part is being built.
- **The ratings rebuild is finished** but for clearing away its old code
  ([record](history/ratings.md)). Find gives no made-up scores.
- **The layout solver runs on the Pi**, in 0.3 to 2.1 seconds a request. Where it
  runs for good is not settled: a gaming PC or a small server was the idea.
- **Written so far:** migrations up to `047`, plugin 0.8.0, rulebook
  `cre-knowledge-v0.5.0+edfinder.2`.

## What each page does today

| Page | In a few words | The record |
|---|---|---|
| Home | What the site does, and a search that opens Find | [site](history/site.md) |
| Find | The best systems for one economy or a pair, near a system or across everything within 250 or 500 ly of where people live. "Why here?" gives the rules behind each number. Compare, bookmarks | [ratings](history/ratings.md) |
| Map | The real stars within 15 ly of a system. Layers: my colonies, my carriers, where I've been, bookmarks, Find's results, where to buy. The flight log, with named trips | [site](history/site.md), [journals](history/exobiology-and-journals.md) |
| System | Any system by name: its map, bodies, stations, seven economies, your notes, your history there, who was there first | [site](history/site.md) |
| Build | A card for each system you colonise, for all commanders or one | [plan](history/plan.md) |
| Build: Plan | The planner: bodies, slots, points, build order, economies, stats, cargo, what needs attention. It proposes layouts, follows the game, goes to and from Raven Colonial, and is kept on the account | [plan](history/plan.md) |
| Build: Haul | What each build still needs, from the game's own list; what your carriers hold; where to buy it in the fewest stops; what one carrier load can finish | [haul](history/haul.md) |
| Exobiology | High-value targets near you, best first, and whether anyone has walked there. My samples: what you would lose by dying, and income by month | [journals](history/exobiology-and-journals.md) |
| Account | Frontier sign-in, journals, plugin keys and the plugin itself | [haul](history/haul.md) |
| EDMC plugin | Sends builds and carriers. Each of these only if its box is ticked: exploration, where you are, where your carrier is, your next target | [haul](history/haul.md), [journals](history/exobiology-and-journals.md) |

Both looks, Steel and HUD, are described in [`look.md`](look.md).

**Step names used in the code and in older pull requests:** P0 to P5 and S0 to S5
are Plan's ([plan.md](history/plan.md)); Haul's are 1 to 12
([haul.md](history/haul.md)); the ratings' are 1 to 8
([ratings.md](history/ratings.md)).

## Being built now

- Backups that come back as written, and are read to the end (#373).
- BGS, first part: who runs my systems, and a history from now on (#374, `048`).
- Invites: who may come in, and stopping an account (`049`).
- A build shared with a friend (`050`); ticks and "done" marks kept on the
  account (`051`).
- Can I claim it, and from where? The claim's clock. A front page for the member.
- Planned builds in Haul before they are started (Haul step 12); buying trips
  that count long flights in from the star.
- What a port will sell; what a finished port became, from the live feed (`052`).
- The solver: ask for stats, such as "security not below zero" (S4).
- Exobiology: targets on the map, and the nearest place to sell.
- A newer web server, tighter limits, and the faults found on 22 December.

## Next, in this order

1. **Say when the site itself is down**, when errors pile up, a drive is nearly
   full, or the Pi is hot or short of power. Nothing does that today.
2. **A window from the plugin** with what is still needed, on the ship and on the
   carrier, and the trips left (Haul step 10); then **the same drawn over the
   game** for those who have EDMCModernOverlay, on the left (step 11).
3. **Your own slot counts wherever a range is guessed**: Find, System, Compare.
   Agreed 2 December; it needs no table, as plans are on the account.
4. **The solver:** leave a slot empty; may demolish (S3); loads by your own
   carrier's room; a port on the ground under one in orbit.
5. **Haul tidies up after itself:** a finished build goes by itself; a claim given
   up in the game goes too (one column).
6. **Find near me, or near my carrier.**
7. **Small ones for the Pi:** the database's `jit` off for every question; Find
   warmed up after a restart; the two newest big tables on the clean-up list.
8. **Exobiology: Stratum Cucumisis**, which needs the galactic region.
9. **Clearing away:** the old ratings code (ratings step 8.7) and code nothing
   uses. The word `Record Cleaner` goes in with the next migration.

## Waits for the owner

- **One rulebook release for all that December showed** (water giants, Earth-like
  worlds, security under a criminal faction)? Advice: yes, all at once.
  Security first needs a look in the game.
- **Where an encrypted copy of the small backup may live outside the house.**
- **Which of migrations `040` to `047` are on the Pi:** one command that reads.
- **Does the solver stay on the Pi?** Advice: yes, until it is too slow there.
- **More of BGS** (the daily tick, what each member did, a report to Discord)?
  Advice: not until the first part has been used for some weeks.
- **May the plugin send codex entries?** Advice: yes. Landings: no.
- **May members see each other's slot counts?** Advice: yes, without names.
- **May the old density map's tables (14 GB) be dropped?** Advice: yes.
- **To ask others:** Spansh, whether its finds may be used for the species table;
  EDCD, how long a Frontier key lasts.
- **To measure on the Pi:** Where to buy with the surface ports in; an Exobiology
  search at 100 ly; the live feed's rows a day, a week after `042`.

## Housekeeping on the Pi

None of these stops the site working. In rough order of worth:

- **The backup drive:** a health check; a cover for its power button; then the
  first full backup's spare copy can come off the Pi's own drive.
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
and a health page (item 1 above does their job); a full restore test every week; a
slice of the real database and replays for the tests; where members are, on the
map; fleet carriers as sellers; the live feed's market messages; a squadron's
carrier in Haul; the stored air pressure's unit (it is put right where it is read).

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
