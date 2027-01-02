# Roadmap

As it stands on 2 January 2027. The plan this follows is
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
  Migrations to `068` are in (`051` was not needed), and `070`; `069` is not written. A
  new build goes in with one command, `deploy/update.py`, which first says what is new and changes nothing.
- **The plan's order has changed.** The move, the map and Find came first, then
  Haul (moved up on 25 November), then Plan, which was brought up to Raven
  Colonial's planner in December. BGS is last, and its first part is written.
- **The ratings rebuild is finished** but for clearing away its old code
  ([record](history/ratings.md)). Find gives no made-up scores.
- **The layout solver runs on the Pi**, in 0.3 to 2.1 seconds a request. Where it
  runs for good is not settled: a gaming PC or a small server was the idea.
- **On the Pi since the morning of 2 January 2027:** build `4442dd72`, with the rulebook release
  `cre-knowledge-v0.5.0+edfinder.4` and everything up to #901. The Account page hands out plugin 0.26.0.
  #902, "Help my power", is on `main` and comes with the next build.

## What each page does today

| Page | In a few words | The record |
|---|---|---|
| Home | For a member it leads with what they are doing now: while exploring, what is worth a landing in the system they are in, and then the next target from there, looked for by itself; the build while hauling, the last flight when nobody plays. Then the next stop, when one trip finishes a build, or one load of a carrier (the large key is then Fill a carrier), the nearest place to sell (their own carrier too), each claim's clock and pace, what has happened since they were last here, a friend's build to help with, and "Your year" around New Year. For a new member: three ways that work at once, for explorers, colonists and those who haul for a friend. For a visitor: what the site does | [site](history/site.md) |
| Find | The best systems for one economy or a pair, near a system or across everything within 250 or 500 ly of where people live. "Why here?" gives the rules behind each number. How strong an economy is stands in per cent, here as in Plan and the game. Whether a system can be claimed now, and from which station: a Human signal no longer hides a system and is said beside the line, and the old bases, abandoned settlements and generation ships the game placed hide one by name; a switch for only what can be claimed now; whether the station that sells the claim is run by your faction; "Go and claim it" goes by the station you choose and sends it and then the system to EDMC. It knows that a commander has one claim at a time. A system's page, "Why here?" and Compare say how many systems nobody can claim today a claim there would open, with the best of them for each economy. How far to fly in, where the first port goes, and the last search again; on a phone the best system stands on the first screen. Compare: up to six side by side, what differs first, for the economy that was looked for, with the figures Find's own card has and by the slots a member counted. Planets that can be landed on are counted by today's rules. Bookmarks | [ratings](history/ratings.md) |
| Map | A view for each thing you do, and it opens on the one used last. Exobiology: the next ten targets with their numbers and what they pay, life flown past, samples on board, lost and sold, how far one and two jumps go, and the nearest place to sell. Exploring: where you flew in the last 30 days, on a trip or in a year; what you found first; systems you began to scan and did not finish; planets worth mapping, by the plugin's own sum; the nearest of what is worth going back for; rare stars and Earth-like worlds, within 50 ly of you from ED-Finder's list (looked up again once you are more than 10 ly further on), which ends 500 ly from where people live, and further off only those you scanned; and the names of nebulae. Colonies: which of the systems you planned in, saved or found can be claimed now and from which station, how far a claim reaches from your systems, and how far each first port is built. Hauling: the stops to buy at in Haul's order and the way to where the goods go, each carrier with its room and its next jump, and the builds ticked in Haul that wait for goods. What is not known is said, and never told as none. A star pressed says what lives there, what you sampled and found first there and which planets are worth a map. All layers is the whole map: it opens where you are, with the real stars within 15 ly of a system, my colonies (with the builds that Haul counts), my carriers, where I've been, bookmarks, Find's results and where to buy. The flight log, with named trips, and trips planned ahead: a list of systems in a good order with a note at each, what is worth a stop near the way, sent to EDMC one at a time; it goes into the flight log by itself, says at the end what came of it, and a trip that was flown is not added to | [site](history/site.md), [journals](history/exobiology-and-journals.md) |
| System | Any system by name: how far it is from you and your carriers, its map with each station in orbit at the body its orbit says, bodies (stars and planets, as the game counts them), drawn in a row with their moons, what each is and how many builds fit on its ground, stations, where to build each of the seven economies (a body of its own for each: what suits it and a clean market before room; those you choose are kept in this browser, and the others are worked out again without them; bodies of your plan and of standing ports start as chosen), what each port sells, what lives there planet by planet, every kind a map has named, what your other commander sampled there, by name, and what it pays (on a phone first, where nobody lives there), who runs it and which way that is going, your notes, your history there, who was there first, and how old each of these is. A colony leads with its people and ports. From there to Compare, to the plan, to Spansh and Inara, or as a few lines for a friend | [site](history/site.md) |
| Build | The systems being worked on first, a card for each, the others a line each; the saved systems, which can be claimed now, and where the next colony could be: a key to Find for whichever commander has no first port to finish, by name where there are two. Every card ends in Haul and Plan. For all commanders or one, with how many people live there and how that has grown since it was first counted | [plan](history/plan.md) |
| Build: Plan | The planner, which can start from what already stands in a colony: bodies, slots, points, build order, economies, stats, cargo, what needs attention. It finds out itself on which body most of what stands is. "Work it out for me" proposes layouts for a good, an economy or a stat, and "What could this body have?" the best for one body; it may take down a build that you name and tick. How many people the system will have when full. It says what a port will sell, and beside a finished one what it really became. One key at its head for how the bodies are shown, one box for the news from the game. The first plan begins with what Find advised, and says what each first port takes. It names the next build that can be started. It follows the game, goes to and from Raven Colonial, and is kept on the account | [plan](history/plan.md) |
| Build: Haul | What is still to buy first, for the system it was opened from or, one press away, for every ticked build in any system; then what each build still needs, from the game's own list, and what was just brought; what your carriers hold; where to buy it in the fewest stops that are as near, with a line where fewer would do further away, also shared out between two commanders so that nothing is bought twice, by last night's file or by what a player saw there since, whichever is newer, what sold out minutes ago left out, long flights counted in. The stops stand in the order of the shortest way from where the one who shops is, there and back counted by the ship's hold, with the light years from stop to stop. They are sent to EDMC one at a time, in that order, and a list that is sent keeps it; the last is their own carrier where it is within the distance searched, unless it is known to have no room for what is still to buy, else the building site, with the reason said; where both are possible, a switch picks the building site for that one list; a trip you are on waits and is back afterwards. How far a carrier's fuel goes and who sells more; what each carrier loads next, and what one load can finish, said first at the top where it finishes the build, with the plan's next build or two put on the same load in one press where they fit whole, or the room it leaves filled for the next site on asking; shopping for a build that is only planned, and what comes next. A build can be shared with a friend. A finished build and a claim given up leave by themselves, and a build not read for two weeks is no longer counted, here or on the Map, the System page and in Plan | [haul](history/haul.md) |
| Mining | Where a full hold of what you mine pays the most merits of the power you are pledged to. One answer first: the ring to mine in, the station to sell at, what to keep and about how many merits that gives, with why; then other places by what is different about each, the nearest among them. A free system is weighed against the power's own, which stay first unless the free one is sure of at least a quarter more. What a free one gives nobody has measured: the page says the least that it should be, by Frontier's percentages, and beside it what players report, about twice as many as at home. Or, one press away, where a hold helps the power most: which of its own systems is short of its level, close to the next or keeps it by little; which free one is nearest to being won, in full holds; and which of another power's has the least left, with no figure of merits until the member has sold in one, and without those where a Stronghold Carrier was seen. Lasers, core or both. What is a guess says so beside it; one merit for 2,560 credits is the usual, in a system of the power's own. Only one far past its level, sold in by a member of a high rank, is known to have paid less: 1 for 4,100. So with one of the two alone, or where the level is not known, it says from how many merits up to how many; where the rank is not known it says so. What was done for a system or against it says nothing of the merits. The plugin goes by the same rule. It says how old the price and the power's figures are, whether the station wants the whole hold, and, where nothing is near, how far it looked and the nearest within 100 ly that pays. The power and the mining ship's hold are asked once for each commander and kept in this browser; the place and the jump range come from the plugin and the journals. From there to the map, to EDMC or to the clipboard; for a free system EDMC gets both stops, the mine and where to sell, and the stop to mine at says which goods to keep. "My runs" has what each of the member's own runs gave, good by good, for both commanders, and what one merit cost them, by system and by kind; the page then goes by their rates in place of ours and says so. The runs come only from a PC where the plugin's box for it is ticked, and "Delete my runs" deletes them all. Where goods must be mined to count is the players' rule: Frontier has never written it down | [README](../README.md) |
| Exobiology  | Planets near whichever commander is flying (where no system of that one's is known, Exobiology, Now, the Map and the System page say whose is missing and what to do, and go back to the other commander's place by themselves once nobody plays; saved systems and Compare measure from the other commander, by name, and from Sol only where no commander's place is known; a planned trip says nothing of it) where high-value life is likely, or Stratum Tectonicas alone, or only what would be new in their codex, the most credits an hour first (the system you are in goes before one that is less than 5% better), also on the map. A card has what it pays an hour, on average and at best, in how long, the measured chance, and whether it likely still pays five times as much; each planet's own sums, the same as in EDMC, are one press away. An hour counts a landing as 27 minutes. While you are in the next target's system its name is not offered to copy or send: the large key is "Done here", and one press leads to what lives there. At a later system of the list with something worth a landing the large card is about that one, and the list stays as it is. "Fly these tonight" makes them the evening's trip without the poor ones (a chance under 1 in 6; one press takes them along), and the page, Home and the Map then go along with it; what is sampled goes off by itself, and a system you sampled in and left is not offered again for what is only likely there, only for what a map names, your own map too. Your own scans come before any estimate. Systems nobody has reported, and those known by name only, near where you are, to add to a trip or fly in one evening. Life you flew past and never sampled, each to add to a trip or send to EDMC. My codex: which species, colours, stars and planets you have found in which of the 42 regions, with players' pictures, what others have reported, where on the planet an entry was reported, and where to go for one you have not found. Done and Skip are the same on every device and in EDMC. The nearest place to sell, your own carrier among them, your own ports first if you like. My samples: what you would lose by dying, as of when, whose journals end when, and what is not sure because some are missing, by the game's own count of samples sold where the plugin sends it; "I sold or lost it all" for what the site could not see; after a death, what it took and on which planets, each system one press from EDMC or a trip, for two weeks or until it is sampled again, after another death the newest is open and each earlier one is a line that opens, and one line on Home that day; what could not be worked out in time is said, without a figure; an Earth-like's scan and map are counted by the players' sum as a planet that can be terraformed, which no sale of a member's has shown yet; income by month | [journals](history/exobiology-and-journals.md) |
| Account | Frontier sign-in (30 days without a visit, 90 at most), where you are signed in and a key to end one, messages on your phone ("your carrier can jump again", "your claim runs out"), journals, the plugin itself, and Your PCs: a key for each, and what each of them sends of which commander. All that is yours in one file. For the owner: members and invites | [haul](history/haul.md) |
| EDMC plugin | Sends builds and carriers. Each of these only if its box is ticked: exploration, where you are, where your carrier is, your next target, for the same two choices as the page. What was flown while EDMC was closed goes at its next start. In the system you are in it says which planet first, what lives there and what is left, what was sampled on another PC or on an earlier visit among it, sold or lost as it is, and which kinds are small and not worth the walk, also over the game, and it can copy the next system's name when you are done. A small window beside the game, or lines drawn over it, show what is still needed, planned builds among it, and the next stop with a key to copy its name. With EDMCModernOverlay both are panels over the game, which let the game show through, with the samples taken, what they pay, the carrier's clock, what is unsold on board, the nearest place to sell it and short notes. It says what this PC sends and what it does not, and when more came from elsewhere, with a button to do the same here. It counts down to a carrier's jump and to when it can jump again, and says when the carrier's bank runs out (worked out on that PC and never sent). EDMC's window has what you do now on top; the system's name opens its page here; the next stop, or without a trip the next target, is ready to paste when the galaxy map opens, and a name the member copied since they arrived is left alone. The jumps to either are counted from the route plotted in the game, once that ends there. It says when the fuel does not last until the next star on that route that gives some, when a sampled planet is about to be left unfinished while the drive still charges, and, on one quiet line, a planet nobody has mapped whose map alone pays 2 million or more (the member's own limit). It remembers the last 20 systems when you come back to one. Back in a system where a death took samples, it says so on arriving, with what they pay. A second panel, for who ticks its box, stands on the left: where next and what you carry, while the right one says what to do here. It warns before the SRV runs out of fuel, and says whether you have what it takes to make some. Each commander has stops of their own. Nothing of the game's beta is sent, by what its journal says and not by its file's name; a line that cannot be read costs only itself. To who is pledged to a power and mines it shows how the hold fills and which rocks are worth it by their own limits, and says as they dock whether the hold gives merits there, why not and where it would, and about how many, and after a sale what it gave; its own rates are learnt from the member's sales and kept on the PC: nothing of that is sent | [haul](history/haul.md), [journals](history/exobiology-and-journals.md) |

On every page: **Go to** (`/` or Ctrl+K) opens any system or page; "What the words mean" is at the foot, from
one glossary that a test holds to the code; every place that names one system to fly to has a key that puts it
next in EDMC; on a phone the menu stands at the foot, where Exobiology is called "Exo", and Back shuts the panel that covers the page. **Your 2026**
(`/year`) looks back on a year or a month, from the member's own journals and builds.

Both looks, Steel and HUD, are described in [`look.md`](look.md).

**Step names used in the code and in older pull requests:** P0 to P5 and S0 to S5
are Plan's ([plan.md](history/plan.md)); Haul's are 1 to 12
([haul.md](history/haul.md)); the ratings' are 1 to 8
([ratings.md](history/ratings.md)).

## Being built now

Now: "My runs" on the Mining page, which goes by a member's own sales in the place of our figures (the plugin sends
them, 0.27.0, with a box of its own that starts unticked; migration `071`); the System page saying where to build what,
with a body to choose for each economy; Find in plain words, opening on the cleanest markets and with only what can
be claimed now; and plainer words on Now, Exobiology, Build, Plan and Mining. All else that was built is on `main`.

On 26 and 27 December the whole site was walked
through page by page, as an explorer, a colonist, a hauler and a newly invited friend, and mended where it was in
the way; the parts were joined up; the plugin went from 0.21.0 to 0.25.2, and to 0.25.5 since. Messages on a member's phone came last; no real
phone has had one yet. The nightly work and the listener now
send an email when they run well but bring or save nothing.

On the evening of 27 December every sum the site relies on was checked against the game's own lines and public
records of real systems, and what was wrong was mended: what six builds take, the next port's price, a first
port's market, a base in a star's belt, one count of a system's bodies and one of its builds on every page, what
the solver answers and says of its answers, light years flown apart from those on a carrier, a carrier's jump,
where to buy in fewer stops, trips by the ship that hauls (#808), a distance just over a claim's reach (#810),
a station in orbit at the body its orbit says (#815), the jump range of the ship flown today (#818), what
stops a claim (#820), what was sampled on another PC (#821), the game's own count of samples sold (#822,
migration `068`), and in Exobiology the right Clypeus round a brown dwarf, from how many life signals to land,
a sample taken late or the evening before, a landing as 27 minutes (#824) and the kinds of life that are
small (#825). The rulebook release `edfinder.4` came of it too (#814). They are pull requests #793 to #825;
what was decided and measured is in [`history`](history/README.md).

On New Year's night the site and the plugin were walked through once more by six readers, and about forty changes
came of it (#832 to #872): what a death took, two commanders of whom one has no known place, one carrier load that
finishes a build, per cent everywhere, plain words, a second panel over the game, failures of the Pi's own jobs
that nobody would have read, and two journeys that passed or failed by chance.

On 1 January the map got its views, in five steps: Exobiology (#878), the card of a system (#879), Exploring
(#880), rare stars and the names of nebulae (#881), and Colonies and Hauling (#883, #885). The stops of Where to buy got
the order of the shortest way, and the list its end at the carrier (#882, #884, #888).

**Mining for merits** came on the same evening: what stations pay for 20 mined goods and how much they want (#891,
migration `070`), the page (#894), and in the plugin what a hold gives before a sale (#890), what it gave after
one (#892) and how it fills while mining (#893). A walk through all of it gave #898 to #900, and on 2 January came "Help my power" (#902). Two faults of the Map, seen on the Pi, were mended too (#895): what is still
to buy is now Haul's own figure, and all of a view is in the picture.

## Next, in this order

**New features are paused** (the owner, 2 January 2027), once what is being built now is in. The work after that is to
make better what is there: what members find in use, mining above all; every page again with a player's eyes; the small
faults below; speed on the Pi. Ideas wait in a list of their own, further down.

1. **The next build**, with #902 and what is being built now. Migration `071` needs a fresh backup first.
2. **Plugin 0.26.0 on every PC.** A member who ticked "Send my exploration" before 0.25.5 presses Save once, so that the
   game's count of samples sold, and its note that a jump was boosted, are sent too; one notice in EDMC's window asks
   for it. None of 0.25.5 or 0.26.0 has been tried by us in the game, with a real second PC or over the game on Windows.
3. **The refill of Find's facts**, for the rulebook release `edfinder.4`: it began by itself with the first
   nightly run after the build went live, takes about fourteen runs of two hours, so about a week, and Find
   answers all the while. On 1 January more than half was done. It should end in the first week of January. `galaxy_update.py status` says how far it is. Going back to an older build would
   start another week. To note when it ends: how long the last run took to put the rows in order on disk.
4. **To try in the game:** the first message to a real phone; the pair of figures beside a real planet; the
   stops and a trip in EDMC; the next name when the galaxy map opens; selling at one's own carrier; the map's
   mark for where you are; and of plugin 0.25.2 the kinds marked small, the panel that lets the game show
   through, what was sampled on the other PC, and a system sampled and sold before, which says "sold" and
   is not the next target again; and of plugin 0.25.3 and 0.25.4 the SRV's warning: the amber line at a
   reading of 0.22 in a Scorpion, the red one at 0.05, the minutes left while standing and while driving,
   and the timer when the shields drop; and of plugin 0.25.5, without a trip: the next target pasted in the
   galaxy map, again after a jump with nothing copied in between, and a name copied in the browser left alone
   there; "You are leaving ... unsampled" while the drive charges; a system left and come back to; the fuel
   warning on a route; and the second panel: whether the left edge is free in the ship, that it goes with a map,
   on foot and in the SRV, and comes back; and of the site since 1 January: whether the order of the stops is the way one
   would fly them; a list that ends at one's own carrier, in EDMC, between two loads and after the carrier has
   jumped, and one whose carrier has no room; the Map's Hauling with two carriers, one of them about to jump; what the card of a neutron star and of a
   white dwarf says of their jets, which goes by the players' wiki; and the Map's views on
   a real phone. And of Mining: a run by laser to the first place the Mining page names, what it pays and what is in the
   hold against what the page said; one hold sold in a free system, for which nobody has a measured figure, with both stops in EDMC: the
   galaxy map, opened at the mine, should have the name of the system to sell in ready to paste; a few
   tons that were on a carrier; and of plugin 0.26.0 the panel while mining, a good sale,
   a port in the wrong system, and a game started again with a full hold. With the next build: one of "Hold ours" before
   and after a full hold, how many points it moved for how many merits (the page guesses 4 merits a point); and a sale at
   the power's own Stronghold Carrier, of which nobody knows whether it counts. And with the box of plugin 0.27.0
   ticked: whether a run stands under My runs as the game paid it.

**The tests and the calendar.** Main was green on 1 January 2027 by the real clock. The journey "all that is
theirs is downloaded by itself", which failed once with the clock moved ahead, was never wrong by the calendar:
the trial held the page's date with `cy.clock`, Chrome let go of it when the page came back from the sign-in,
and the two moments were weeks apart. Every web test and journey now starts on one held day
(`docs/ARCHITECTURE.md`, "Tests"). Not held: the Python tests.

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
- **To ask others:** EDCD, how long a Frontier key lasts.
- **To measure on the Pi:** Where to buy with the surface ports in; an Exobiology
  search at 100 ly; the live feed's rows a day, a week after `042`; the Map's
  count of bodies for the systems a member has been in; "What a claim opens"; the
  Map's Colonies with many systems to ask about; My samples after a death; the
  Mining page round Sol at 50 and at 100 ly, and its "Weaken another" at 100; and after the first night
  with `070` the look that stands in #891 (about 100,000 stations and 35 MB are expected).
- **Old branches on GitHub** can go, and only the owner may delete them: `samples-sold-elsewhere`,
  `still-to-deliver` and every one that begins with `try-suite-`.

- **Small words and ways:** "ground" or "surface" slots; "Primary Port" or "first port"; fewer questions in Plan
  where Undo brings it back; a key that copies the invitation with a few lines of text; whether members may see that
  another has planned the same system.

## Ideas for later

Nothing here is promised, and none is begun while new features are paused. The best gain stands first. What waits only
for a yes is in the list above.

- **Is a planet still unwalked, where few have been?** In quiet parts of space the first-time bonus may be nearly sure,
  whatever a planet weighs. Needs: the read-only question for the Pi, which is ready; only if its answer agrees, a small
  nightly table (`v3_state.walk_area`, migration `069`, to which the owner agreed on 28 December on that condition).
- **Which stars of a plotted route are worth a stop**, said in EDMC. Needs: a yes to sending the systems of the route.
- **What a station pays for mined goods, on the System page.** Then any station says whether it is
  worth flying there with a hold. Needs: only the page, the prices are kept.
- **Tons an hour, the length of a run and its ring in "My runs"**: which ring really pays. Needs: a yes to sending and
  keeping more.
- **What your colonies cannot do yet**: "none of your ports buys samples", "they sell 14 of 22 goods". Needs: a look on
  the Pi at how much of it is known.
- **The bodies you choose on the System page, handed to Plan**, so that they are not put in twice. Needs: the new System page in use first.
- **One stop for several things missing in your codex**, and not a trip for each. Needs: a count first, whether there are such systems.
- **Where to mine, as numbers on the Map**, with how far a power reaches from its own systems: the
  places beside each other at a glance. Needs: nothing new.
- **Your own marks at a ring**: good rocks, overlapping hotspots, pirates. No public record has them. Needs: a table.
- **How many tons a rock of 34% gives**, from your own last rocks, in EDMC: whether to stay at it. Needs: only the
  plugin, and nothing is sent.
- **Who of two commanders buys at which stop, on the Map.** It stands in Haul only. Needs: a sign that is not told apart
  by colour alone.
- **Your note's mark on Now, Build and Haul**, as on Find and the Map, so that no note is
  forgotten. Needs: nothing new.
- **A mining target for several members together**, so that their holds go to one system. Needs: a shared table, and a word on what members see of each other.
- **How far to the next exobiology rank**, in EDMC after a sale. Needs: only the plugin, and
  nothing is sent.
- **The line between your colonies as it really was**, and not guessed from the dates. Needs: a column for the
  station where each claim was bought, and a yes to keeping it.
- **Now at once on a phone**: the last answers, "as of 21:40", while the new ones come. Needs: to measure the wait first.
- **The right body for more stations in orbit** (about 1 in 10 cannot be told). Needs: a column in the galaxy tables.
- **Mining on a planet's surface.** Needs: data, which the site has none of.

## Small faults known

- The flight log shows a day as whole where the search for missing time took too long.
- A jump from journals uploaded on the Account page comes without the game's note that it was boosted.
- "Pads: 8 large, 13 medium, 6 small" can change at a starport from one docking to the next.
- Your year has no link of its own but around New Year; else only Go to finds it.
- Plan, signed out: "Sign in, with the button above", in a panel that has no button.
- EDMC: at a planet where a death took samples the name of a long kind is cut; and one where something was sold, and
  nothing lost, has no sum before it is mapped.
- EDMC: the SRV's warning can say "About 0% of a tank of fuel left".
- EDMC, while mining: every rock with a core gives a note, to who mines by laser too, until they take "core" out of
  the box; and void opals give none where the game leaves out their written name.
- The database's own comment on `landable_count` (migration `033`) still says "copied from the search row". The next
  migration that is written anyway can mend it.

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
map; fleet carriers as sellers; a squadron's
carrier in Haul; the stored air pressure's unit (it is put right where it is read).

## Rules learnt the hard way

- **No heavy one-off job on the Pi** where the nightly work, in small pieces, can
  do the same. On 25 November the Pi froze during one statement over 7.4 million
  rows ([`pi-move.md`](pi-move.md), under migration `033`).
- **Count from what the game says, never from added-up movements.** They drift.
- **Two jobs that wait for each other never run,** and a timer that has stopped
  tells nobody. Both happened to the weekly backup in November.
- **A folder is still there when its drive is off.** Backups check for the drive.
- **A new rulebook release makes the Pi write Find's facts again,** for about a
  week. Collect the changes and make them at once.
- **Build what the owner asked for, not what his words might mean.** Ask.
