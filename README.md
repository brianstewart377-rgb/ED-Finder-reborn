# ED-Finder (reborn)

A colonisation helper for Elite Dangerous, built for one invite-only group of
10–20 commanders (usually 2–3 online at once), served from a Raspberry Pi at
home.

The journey is **Find → System → Plan → Haul**, with the galaxy map, Mining,
Exobiology and the factions of members' systems beside it. The front page, **Now**, leads with what
the member is doing. The full plan is in
[`docs/plan-2026-11-08.pdf`](docs/plan-2026-11-08.pdf). What is built, what is
being built now and what comes next is in [`docs/roadmap.md`](docs/roadmap.md);
what was decided and measured, and why, is in [`docs/history`](docs/history/README.md).

## Where this came from

This repo was copied from the parts of
[`ed-finder`](https://github.com/brianstewart377-rgb/ed-finder) that work, at
commit `8f4d395` (9 November 2026). The old repo is kept read-only as
reference: its history, PRs and research stay there.

## What's here

| Folder | What it is |
|---|---|
| `apps/web` | The app: SvelteKit 2, Svelte 5, TypeScript. Almanac's Galaxy-Map draws the galaxy map and Cosmos draws the System Map. |
| `apps/api` | The API: Python 3.14, FastAPI, asyncpg. |
| `apps/importer` | The nightly work: reads Spansh's files into PostgreSQL and keeps what Find, Haul and Mining go by. It ships inside the API image. |
| `apps/eddn_v3` | The live EDDN listener: what players see at stations, on planets and in members' systems. Running on the Pi since 14 November 2026. |
| `apps/edmc-plugin` | The plugin for EDMC that members install on their own PCs, with a README and a licence of its own. |
| `packages` | Shared TypeScript: how the web app asks the API, and what it reads out of journals. |
| `shared_contracts` | Shared Python used by the API and importer. |
| `sql/v3` | Database migrations. |
| `sql/measure` | Read-only scripts that report on the database. |
| `deploy` | The compose files, the Pi's updater, the deploy tool, the scheduled jobs (galaxy update, system state, backups, the listener's check, Find's warm-up) and how they report a failure. |
| `tests` | Python tests: the importer, the database loaders, the API's searches and the deploy tools. |
| `assets` | Asset provenance records. |

## System state: population, factions and claims

The `v3_state` tables hold the latest picture of every system that has a
population or a station: population, government, economy, factions, Powerplay
and which kinds of station are there (including colonisation construction
sites). Find uses them to tell inhabited, being-colonised and free systems
apart. They are a snapshot, not a history.

- Tables and the merge function: `sql/v3/migrations/024_v3_system_state.sql`
- Loader: `apps/importer/src/spansh_system_state.py` (Python standard library
  only). It reads Spansh's `galaxy_stations.json.gz` and writes a psql script:

```bash
python3 apps/importer/src/spansh_system_state.py --snapshot galaxy_stations.json.gz | psql -X -v ON_ERROR_STOP=1 "$DATABASE_URL"
```

A load is one transaction. If the file is cut off or anything fails, nothing
changes. A newer record always wins over an older one.

A history is kept of the factions in members' own systems
(`v3_state.faction_reading`, migration `048`): one reading a night, for a year.
It is written straight after the refresh, at the start of the run that keeps
Haul's markets (`apps/importer/src/spansh_delta/faction_history.py`, inside the
API image). Which systems those are is in `v3_private.faction_watch`, and no
answer of the site says that another member has one. Right after it, how many
people live in the same systems is kept too (`v3_state.population_reading`,
migration `065`, `population_history.py`): a row only when the number has changed,
for as long as some member has the system.

## Deploying

Every push to `main` that changes the app builds three images and publishes
them to GHCR: `ghcr.io/brianstewart377-rgb/ed-finder-reborn/api`, `.../web`
and `.../eddn` (the EDDN listener), tagged `main` and `git-<commit>`.

### Updating the Pi

`deploy/update.py` (Python standard library only, `/opt/edfinder/update.py` on the
Pi) brings the Pi up to one build: migrations, scripts, systemd units, the listener
and the site, with one command. Two lines are made for every finished build, at the
end of the "Images" run on GitHub ("The two commands for the Pi"). The first looks
and changes nothing, the second does it:

```text
sudo python3 /opt/edfinder/update.py look <commit> <fingerprint>
sudo python3 /opt/edfinder/update.py go <commit> <fingerprint>
```

(That is what they look like, not something to type: the real ones have the two long
numbers in them.) An agent can make the same two lines anywhere with
`python3 deploy/update.py commands <commit>`.

- **One fingerprint for all of it.** It is taken of every file under `deploy/`, every
  migration, and the three images of that commit. The Pi fetches them, works it out
  again, and touches nothing if one byte is different.
- **How it knows what is new.** It looks at the thing itself. A migration says in its
  heading how it is seen in the database (below), a script is compared with the one
  that is there, and the site and the listener say which build they run.
- **The order.** The images are fetched; a small backup; the missing migrations; the
  listener (put back if it does not stay well); the site, by the deploy tool below;
  then the other scripts and units, and last the new timers. The scripts come after
  the site because the nightly ones run programs inside its image: if it stops at the
  site, the old scripts are still with the old site.
- **When it stops half way**, for whatever reason, it says what is done, what is not and
  what to send. The same command, given again, carries on: what is there is left alone.
- **It goes on when the window closes.** `sudo python3 /opt/edfinder/update.py result`
  shows how far it is, or how it went.
- **It does not start** beside a nightly job or within 40 minutes of one, with a drive
  nearly full, or, when there is a migration, without a full backup from the last 8
  days. `sudo python3 /opt/edfinder/update.py check` says how things stand.
- **It never touches** the containers of the database, the cache and the tunnel, and
  never restarts the Pi. When their files ask for something, it says so as a step of
  its own. The Pi's own `deploy.conf` is not compared and not replaced.
- What it replaces is kept in `/var/lib/edfinder-update/before`.

For whoever changes something that goes to the Pi (a test says so when it is
forgotten):

- **A new migration** ends its heading with a question that the database answers with
  yes once it is in, and with no before. CI tries both:

  ```sql
  -- Seen by:
  --   to_regclass('v3_private.the_new_table') IS NOT NULL
  ```

  One that only changes a function reads the function's text (`052`, in `update.py`).
- **A new script or unit** has a line `# New for the Pi: <date>.` in it. Without it, a
  file that is not on the Pi is left out: it may be missing there on purpose. A new
  timer is switched on as well.
- **Something only the owner can do**, in a browser, goes into `deploy/pi/by-hand.md`.

### The deploy tool

On the machine that runs the site, `deploy/edfinder_deploy.py` (Python
standard library only) starts the images with `deploy/compose.yml`. `update.py` uses
it; by hand:

| Command | What it does |
|---|---|
| `check` | Shows what is running and whether the machine is ready. Changes nothing. |
| `try main` | Starts the release on a spare port, tests it, removes it. The live site is not touched. |
| `live main` | Tests the release on the spare port, then switches the site to it. |
| `rollback` | Switches back to the release that was live before. |
| `restore-old` | Stops this app and restarts the containers it first replaced. |
| `status` | Shows what is live. |
| `warm` | Runs the searches visitors start with once, so Find answers them quickly. Changes nothing. |

The tool has to be run as root. On the Raspberry Pi, where you log in as
`pi`, put `sudo` in front, for example
`sudo python3 /opt/edfinder/edfinder_deploy.py check`. Run without it, the
tool says so and changes nothing.

If a release fails its checks after the switch, the previous one is put back
automatically. Settings (network, ports, the API settings file) have defaults
and can be changed in a `deploy.conf` file beside the script; see the top of
the script.

The API is also shown one folder from the machine, read-only: `EDFINDER_KEYS_DIR`
(default `/etc/edfinder-keys`), as `/run/edfinder-keys`. It holds the key
that locks the Frontier keys of members who agree to the carrier link. The
folder has to be made first, closed to other users:

```bash
sudo install -d -m 700 -o root -g root /etc/edfinder-keys
```

`check` says whether it is right, and `try`, `live` and `rollback` refuse to
start anything while it is missing or open to other users. The backup never
copies it.

Only the live site is shown that folder and asks Frontier for members'
carriers (`CARRIER_READER_ENABLED`, set by the tool). The test copy of a new
build, which runs against the same database, is shown an empty folder
(`no-keys` under the tool's state folder) and does not ask.

Before a release goes live the tool also runs three real Find searches against
it. On a machine whose database has no Finder data yet, put
`EDFINDER_FIND_CHECK=0` in `deploy.conf`.

After a release has gone live, the tool removes the site's older images from
the machine, so the drive does not fill a little with every deploy. The live
build's images are kept, and those of the build before it, which `rollback`
starts without fetching. An image a container still uses is left. To keep
them all, put `EDFINDER_KEEP_OLD_IMAGES=1` in `deploy.conf`.

Find counts its matches up to 1,000 ("1,000+ found") and pages through the
first 1,000. Counting is most of a search's work, and the first search after
the database's memory has been emptied has to read it all from the drive.
A search is counted once: the count is kept for an hour for its other pages,
and a page that comes back short shows the count itself.

The rows do not wait for a slow count, and a count cannot fail a search. The
API waits one second for the count (`FIND_COUNT_FIRST_WAIT_MS`); if it is not
in by then, the page is answered with `total_is_counted` false, and the web
app asks the same search again with `wait_for_count`, which gives the count
the whole statement time limit. If it still does not come, the page says
"At least N matches; they could not be counted in time", and the rows stay.

`warm` runs the searches visitors start with against the live site once: across
the whole band for any economy and for each one's strongest (at 250 and 500 ly),
for each one's purest and for each pair (at 250 ly), and round Sol. It takes a
little over two minutes and prints how long each took. A nightly job that reads a lot of the database
pushes what those searches need out of memory, so
`deploy/edfinder-find-warmup.service` runs `warm` whenever the galaxy update
has ended, well or badly, or the weekly full backup has ended well (the
`OnSuccess=` and `OnFailure=` lines in their units), and `deploy/edfinder-find-warmup.timer` runs it ten minutes after the
machine has started. To run it by hand:

```bash
sudo systemctl start edfinder-find-warmup.service
```

## Keeping the system state fresh

Find hides inhabited systems and systems being claimed. It knows which those
are from the `v3_state` tables, which are only as fresh as their last load.
`deploy/state_refresh.py` (Python standard library only) keeps them fresh:

| Command | What it does |
|---|---|
| `run` | Asks Spansh what is new, downloads the changed files (about 9.3 GB for both), and loads them. If nothing is new it does nothing. If anything fails, the database is left as it was. |
| `status` | Shows the last load and the files on disk. |

`deploy/edfinder-state-refresh.timer` runs it every night at 03:30 UTC. It
needs `spansh_system_state.py` beside it and about 20 GB of free disk space.

## Keeping the galaxy fresh

The galaxy itself (systems, bodies, rings, stations) changes too: commanders
scan new bodies, fleet carriers move. Every night Spansh publishes the systems
that changed, as files reaching back one day, 7 days and 32 days.
`deploy/galaxy_update.py` (Python standard library only) fetches the one that
reaches back far enough (see "Which file" below) and applies it:

| Command | What it does |
|---|---|
| `check` | Downloads the file and says what would change. Read only: the database is not touched. |
| `run` | Downloads the file and applies it. If Spansh has nothing new there is nothing to apply. It then writes the Find rows of the systems on the waiting list, either way (the Find-row update). Only where a machine's own `deploy.conf` says `EDFINDER_GALAXY_SCORES=off` is that left out: the run then says so every time, and from the third night of it the run counts as failed. |
| `status` | Shows the last update, how many systems are on the waiting list, whether the Find-row update is switched on, how far Find's facts for each system have got (migration `031`), when Find's lists across the band were last written (migration `033`), whether Haul's markets read their file to its end, which file each run takes, and the file on disk. |
| `markets` | Keeps what stations sell for Haul (migration `034`) and what they pay for mined goods (migration `070`), from the stations file that the state refresh has downloaded, and the histories of the factions and the population. It runs straight after the state refresh and stops at `EDFINDER_MARKETS_STOP_AT` (04:15 UTC unless set); the next night carries on. |
| `check-find-rows` | Builds the Find row of systems within 500 ly taken at random from the galaxy tables alone, and compares each with the row stored. Read only. |
| `score` | The Find-row update: writes the Find rows of the systems on the waiting list. Needs no file. |
| `reach` | Works out afresh which systems are within 500 ly and 250 ly of an inhabited system. Needs migration `028` (the Pi). |
| `catch-up` | For a galaxy that missed some of Spansh's changes. Reads Spansh's whole-galaxy file as it downloads, saves every system changed since the galaxy was imported (less two days, or `--since YYYY-MM-DD`), then applies them like `run`, Find rows included. Run again after a stop, it carries on from the saved file. `--limit N` only tries the first N systems. |

Which file:

- Most nights Spansh's 1-day file (`galaxy_1day.json.gz`, about 1 GB). The one
  of 22 November 2026 held 96,296 systems, against about 5.5 million in that
  night's 7-day file, which the Pi was still reading after nearly 5 hours.
- The 7-day file instead after a missed night, and every sixth night whatever
  happens. Spansh makes its files at a different time each night (02:10 UTC on
  10 November, 03:20 UTC on 11 November). The 1-day file of 22 November held
  the changes from 22:00 to 22:00 UTC, so 1-day files probably follow on from
  each other without a gap, but that has been seen on one night only. The
  7-day file reaches back over the six nights before as well, so it fills any
  gap they leave. Nothing is lost for good; at worst a change arrives a few
  days late.
- The launcher chooses by when the file of the last finished update was made,
  or before the first update, the whole-galaxy file the galaxy was imported
  from. The database records both (`v3_source.source_run.effective_at`), so
  the choice still works after the database is copied to another machine.
  The night after (tonight's files made a day and a half or less after it):
  the 1-day file, or the 7-day file on the sixth night after the last 7-day,
  32-day or whole-galaxy file. 6 days or less: the 7-day file. 7 to 31 days:
  the 32-day file (`galaxy_1month.json.gz`, about 6 GB). More: it stops and
  says so, because only the full galaxy file reaches back that far:
  `catch-up` does that. Files made less than 12 hours after the last update's
  are that same night's, so there is nothing new in them. A day is kept spare
  in the 7-day and 32-day files, because when exactly a file's days begin is
  Spansh's to say.
- `EDFINDER_GALAXY_URL` gives one fixed file instead, for the full galaxy file
  or for trying something out. `run` refuses one that does not reach back to
  the last update (the one-day file, or a 7-day or 32-day file too far on),
  because what Spansh changed in between would be left out for good.
- After a successful run only the file just applied is kept on disk.

How it works:

- The work is done by `python -m spansh_delta.apply`
  (`apps/importer/src/spansh_delta/apply.py`), which ships inside the API
  image. The launcher runs it in a short-lived container made from the image
  the live API is running, so the update is always the same version as the
  app. The container shares the database container's network and connects as
  a local client: no password is stored or passed anywhere. If the database
  refuses that, the container is started on the app's network with the API's
  own settings file instead; the launcher hands docker the file's path and
  never opens it.
- Each system's rows are worked out by the same adapter the full import used
  and compared with what we hold. Identical systems are not touched.
- A system that differs has its rows replaced and is added to
  `v3_state.rescore_queue`, the waiting list, in the same transaction, so
  its Find row gets written again.
- A body, ring or station the file no longer lists is kept and marked
  `RETIRED`, never deleted. Every reader already skips rows that are not
  `ACTIVE`.
- It is safe to interrupt and safe to run twice.
- Each minute it writes a progress line to the log, and at the end a summary.
  Both say where the time went: reading the file (unpacking it and making
  sense of each system), reading our rows for those systems, comparing the
  two, and writing what changed. The run's record in `v3_source.source_run`
  keeps the same (`seconds_by_stage`).

Each system's Find row (`v3_derived.system_search`: its name and place, its
main star, its body and station counts, and the counts Find's body filters
use) is worked out from its rows in the galaxy tables alone
(`apps/importer/src/spansh_delta/find_rows.py`). Until December 2026 the
frozen Ratings V4 code scored each changed system and built the Find row from
the scores; step 8 of the ratings rebuild retired the scores, and the same
query now takes what it took from them from the galaxy tables. One thing it
uses is each body's class ("Earth-like world", "Icy body": Spansh's
sub-type). The galaxy tables hold it in `bodies.body_class` since migration
`027`, and the galaxy update writes it with every row it writes. So a system
the update has changed gets its Find row from the database alone, at any time:
no Spansh file has to be at hand.

A body row written before migration `027` has no class of its own: the column
is empty. The galaxy update then counts the system as changed, and writing it
fills the class in. (Until migration `036` dropped Ratings V4's tables, the
class in the body's old score row stood in for it.) The copy to the Raspberry
Pi filled every row, so on the Pi no body row is without its class.

`score`, the Find-row update (`python -m spansh_delta.find_rows apply`), works
through the waiting list. Each system on it gets its Find row written again
and leaves the list, 200 systems to a transaction. A system whose row cannot
be written stays on the list, keeping the row it had, and the report says why.
`run` does this itself every time, whether or not Spansh had anything new, so a
night when it fails is made up by the next run. That is the setting
`EDFINDER_GALAXY_SCORES=on` (it keeps the name it had when this step scored each
system), which is what the tool takes where `deploy.conf` says nothing. With
`off` the galaxy is kept up to date and Find is not, and each run would still
end well: so a run with it off says so in its log every time, counts the nights
(`find-rows-off.json` beside the downloaded file), and from the third night in a
row ends as failed, so that an email says so. `pi_report.py` names it too.

One reason a row is not written is "the class of one of its bodies is not in
the database". That is a system which a galaxy update from before migration
`027` rewrote, so its rows have no classes. The next galaxy update that lists
the system writes its classes, and its Find row is written then. Another is
that the database refuses the row.

On the Raspberry Pi Find rows are kept only for systems within 500 ly of an
inhabited system ("reach"; migration `028`, `apps/importer/src/spansh_delta/reach.py`).
`v3_state.system_reach` lists those systems and says which are within 250 ly
too. Where that table exists, the nightly work:

- brings reach up to date first, and will not start until it has been worked
  out once (`galaxy_update.py reach`; on the Pi it takes a while);
- works it out afresh once a week, from the systems inhabited at the time
  (`v3_state.system_state`), and in between measures the systems the galaxy
  update has just found against the same inhabited systems;
- takes systems further than 500 ly off the waiting list with no Find row
  written;
- after the waiting list, writes a Find row for any system in reach that has
  none yet.

So a new colony counts within a week. The systems it brings within 500 ly lie
250 to 500 ly from it, far from where anyone colonises next. Working reach out
afresh stops, changing nothing, if the inhabited systems or the systems in
reach have dropped by more than a tenth since last time: colonies do not
vanish, so that would mean the system state is damaged. When three nights in a
row count about the same, the smaller number is taken as true. Without migration
`028` (a database with no reach, as the old server's was) the nightly work
takes every system on the waiting list, as before.

`check-find-rows` writes nothing. It builds the Find row of 100,000 systems
within 500 ly taken at random (`--limit N` for another number) from the
galaxy tables alone, and compares each with the row stored. On 6 December
2026, on the Pi, all 100,000 were the same.

`deploy/edfinder-galaxy-update.timer` runs the galaxy update (`run`) at 04:30 UTC, after Spansh
publishes the file (between 02:00 and 03:30 UTC on the days we have looked),
and again at 16:30 UTC in case the file was late or the first run failed. It
needs `state_refresh.py` beside it (they share the download code) and
migrations `026`, `027` and `029` applied. Apply `027` before deploying a build that
has it: until the column is there the update refuses to run and says so. The
same goes for `029`, which adds a signal type (a planet's mining locations) to
the database's list: apply it first, then deploy the build that knows the word. The
app itself does not mind either way.

The move to the Raspberry Pi is in [`docs/pi-move.md`](docs/pi-move.md).

## Find by economy: the facts, the lists and the search

Find gives no made-up scores: you pick one economy or two, or none, and it lists
systems by what the game's rules say their best body offers. This section is how
that is kept and read; how it came about is in
[`docs/history/ratings.md`](docs/history/ratings.md).

Where migrations `031`, `032` and `033` are applied, the nightly work after the
galaxy update (`score`) keeps Find's facts for each system in reach up to date
(`v3_state.economy_facts`,
`apps/importer/src/spansh_delta/economy_facts.py`). Each row holds how many of the system's bodies we know, its
predicted ground slots, one number per economy and pair that puts it in Find's
order, where the system is (its coordinates and the 32 ly cube of space,
"cell", it is in), and the 19 counts Find's body filters use, copied from the
system's search row whenever the facts row is written (all but how many bodies can be
landed on, which is counted by today's rules and not by old records:
`shared_contracts/landable.py`). Systems whose galaxy
rows changed get new rows, beside
their Find rows. The first fill of every system in reach goes on for up to
2 hours after each run, carrying on where it stopped, until it is done;
`galaxy_update.py status` says how far it has got. When a fill finishes, the
rows are put in cell order on disk (`CLUSTER`), so that a search near a system
reads a few stretches of the table: that writes the table afresh, needs as
much free disk again as the table takes, and nothing can read the table while
it runs. When the rulebook changes, or what a row holds does (the layout,
`find_numbers.LAYOUT`), a new fill starts from the beginning, and Find reads
nothing until a fill for its layout has finished: no search ever meets a row
written the old way. The layout is `facts-2` since the rows carry the body
counts. Without all three migrations the nightly work keeps no facts, says
so and carries on as before. Migration `033` itself only adds the columns and the
list tables; it reads and writes no row.

Once a fill has finished, the nightly work also writes Find's ranked lists across
the whole band afresh after each run (`v3_state.economy_top`, migration `033`;
`apps/importer/src/spansh_delta/economy_top.py`). The band holds about 41
million systems, too many to sort for one search, so the best 20,000 are
written down in order for each of 36 lists: each economy by Strongest, each by
Purest, each pair, and no economy at all (most ground slots, then most known
bodies). A rebuild reads one row in a hundred to find about where each list
will end, reads the table once keeping only the rows above those marks, and
reads a list again whole if it came out short, so the sample only decides how
long the work takes, never what a list holds. The new set replaces the old one
in one step; if anything fails, the old set stays and the run says why.
`galaxy_update.py status` says when the lists were last written.

"Only what I can claim now" (migration `054`): before the lists, the nightly
work writes down which inhabited systems have a station that sells claims
(`v3_state.claim_seller`, about 150,000;
`apps/importer/src/spansh_delta/claim_sellers.py`), changing only the rows that
differ. Then it keeps the same 36 lists a second time (`list_no` 37 to 72), of
only the systems within a claim's reach (15 ly) of one of those that nobody has
taken: about 660,000 systems, not 41 million. If that part fails, the first 36
are still written and Find says that the switch is not ready. Without migration
`054` it does neither and says so.

A night that counts far fewer systems that sell claims (under nine tenths of
before) leaves them as they were and fails: the stations are probably damaged.
It notes the number down (`claim-sellers-refused.json` in the galaxy update's
folder), and when the next two nights count about the same, within 5%, it is
taken as true and the run says so. None at all is never taken as true. Working
reach out afresh goes by the same rule
(`apps/importer/src/spansh_delta/far_fewer.py`).

A part of the Find-row update that fails does not stop the others: they are
finished first. The run then ends with a failure all the same, so that the
email is sent, and its last lines name what went wrong. A few odd systems that
could not be worked out are no failure; more than 25 and more than 2% are.

The API reads the table for `POST /api/find/economy`
(`apps/api/src/edfinder_api/find_economy.py`): the systems within a distance
of a point (250 ly at most), in order for one economy (strongest or purest)
or for a pair. It takes the systems of the cells the sphere touches that pass
the body-count filters (the counts are on the facts row), sorts them, then
applies Find's other rules (claims, reach) to the sorted systems one at a time
until the page is full. It answers once a fill has finished;
until then it answers 503 and says how far the fill has got. The site's Find
asks it, and so do the deploy tool's Find check and the Pi report.

With `"scope": "band"` the same route looks across the whole band and needs no
point: it reads the search's ranked list from its first place down, applies
the body-count filters to the list's own rows and Find's other rules to each
system as it comes to it. `economies` may be empty there (the list for no
economy). It looks within the list's 20,000 places and no further, and the
answer says how deep the list is (`lists.depth`, `lists.places`) and each
system's place in it, so that a page can say "6 of the best 20,000 for
Refinery". It answers 503 with the reason until the lists have been written.

With `"claimable": true` it lists only what can be claimed now: near a point as
one more rule for each system (a seller within 15 ly, no signals that the game
refuses), across the band from the second set of lists. Which signals those are
is in `apps/api/src/edfinder_api/can_claim.py`: Guardian and Other ones, and
Thargoid ones seen since players could first claim. A Human signal hides nothing.
The 36 systems where the game itself put an old base, an abandoned settlement or
a generation ship are left out by name (`placed_sites.json`). The answer says when
that was worked out (`claimable.worked_out_at`). What has been taken since is
left out too: the live feed says so at once (`apps/api/src/edfinder_api/feed_news.py`).

One rule for changes here, learnt on 25 November 2026 (the story is in
`docs/pi-move.md`, under migration `033`): nothing is done to millions of rows
in one statement on the Pi. A change to what a row holds gets a new layout
name, and the nightly fill writes the rows again in its small steps.

## Plan proposes builds: the layout solver

You say what market each port should have, and Plan proposes which
facilities to build on which body (`apps/api/src/edfinder_api/layout_solver`; where it
stands is in [`docs/roadmap.md`](docs/roadmap.md)). It gives a range of
layouts, from the cheapest that gives every port its market to the
strongest, and Plan's own check confirms every one before it is given. A
layout that saves under 1% of the cargo of the next stronger one is left out
as no real choice, and the answer says how many were.

This is the one thing the site works out when it is asked, so it is fenced
in (`apps/api/src/edfinder_api/routers/plan_propose.py`): only a signed-in member may ask;
one range is worked out at a time, and a second asker is told to try again;
the whole range has `PLAN_SOLVER_SECONDS` seconds (20 unless set) on one
processor thread, and gives the layouts it has when they are up; and the
solver is loaded when the first range is asked for, not when the API starts.
`PLAN_SOLVER_SECONDS=0` in the API's settings file turns the route off. The
answer says how long the range took.

It also runs from a command line, with no database and no web server:
`python -m edfinder_api.layout_solver check` shows that it works on a
machine, and `python -m edfinder_api.layout_solver stops REQUEST.json`
prints a request's range and how long it took.

## The EDDN listener (stations, and what is said about planets)

EDDN is the public live feed that players' tools send their game events to.
The listener (`apps/eddn_v3`) keeps one row each time a station's state
changes: its system, name, type, economies, services and landing pads. Fleet
carriers are left out, and who sent a message is never stored. The System
page's Stations tab and the card of a finished port in Plan show the newest of
them (`GET /api/v1/systems/{id}/ports`).

Since migration `042` it also keeps what the feed says about planets: which
have been walked on, mapped and discovered (planets that can be landed on and
have an atmosphere only), how many life signals they have and of which kinds,
and which species were seen or sampled there. "Walked on" is final, and a
message that does not say is kept as "not known", never as "no". This is saved
apart from the station sightings, so trouble there cannot hold those up. What
is kept, and what keeps it small, is in `apps/eddn_v3/README.md`. Until `042`
is applied the listener counts what it had to leave out, and does the rest of
its work as before.

Since migration `055` it also moves on one row for each station
(`v3_observe.station_seen`): when it was last docked at, the planet it stands on
(from players coming near a place on the ground) and who runs it. So the Stations tab can say "seen yesterday" of figures that
have not changed since November. Until `055` is applied the listener and the
site do without it.

Since migration `061` it also writes over one row for each station with what it
has in stock for builders (`v3_observe.market_seen`), as of the last player who
looked. Where to buy, the loads, "Sells" on the System page, a plan's shopping and
a carrier's fuel go by the newer of that and Spansh's nightly file
(`apps/api/src/edfinder_api/haul/markets.py` is the one place that says so), and "Your
stops" says what has sold out since. The nightly work clears what its file
knows as well. Until `061` is applied it is the file alone.

Since migration `070` the site keeps the other half of a market too, for "Mining for
merits": what a station pays for 20 mined goods and how many tonnes of each it wants.
The nightly run that keeps Haul's markets writes it on the way through the same file
(`v3_state.mining_market`, `apps/importer/src/spansh_delta/mining_markets.py`), for the
stations in systems where some power is at work that a player has looked at in the last
180 days; the listener writes it in its own row of each station (three columns of
`market_seen`). `GET /api/v1/mining/places` reads both, and the newer counts
(`apps/api/src/edfinder_api/mining_places.py`), for the Mining page, which works out the
merits itself (`apps/web/src/lib/features/mining/sum.ts`; the figures it goes by, each
with its source, are in `rates.ts` beside it), and where a hold helps the power most
(`help.ts`).

Since migration `071` a member's own sales of what they mined are kept too, where they have ticked the
plugin's box for it (`v3_private.mining_sale`, `apps/api/src/edfinder_api/mining_sales.py`): private, the newest
10,000 of each member, until they delete them. The member's runs and their own rate, credits for one merit, are
read from those when they are asked for. The Mining page shows them under "My runs" and works out what a hold pays by
that rate in place of its own (`my-rates.ts`). Until `071` is applied the plugin is told to wait.

Since migration `062` it does the same for who runs a system, its factions and
its population (`v3_observe.system_seen`), but only for the systems on members' own
lists. That a system is there tells that somebody has it, so the site gives the
newer figures to a member who has the system themselves, and everybody else the
night's (`seen_since` in `apps/api/src/edfinder_api/factions.py`). Until `062` is
applied it is the night's for all.

An economy's share is its strength, so it can be over 100%: 1.55 is 155%. Until
migration `052` the table refused any share over 100%, and until the listener
that came with it so did the listener, with the whole docking: two in five, at
half the stations players dock at, from 14 November 2026 on. What was missed
then is gone; each port comes in with the next player who docks there. Now one
odd value costs a docking that one field at most, and the listener's own health
line says how many it refused.

It is separate from the site: its own image, its own container
(`deploy/pi/eddn.yml`), its own settings file, and it writes to its own part
of the database (`v3_observe`) as a role that can add sightings and nothing
else. Stopping it harms nothing else.

Switching it on, on the Pi, once (done on 14 November 2026):

1. A fresh backup, then migration `030`
   (`sql/v3/migrations/030_v3_observe_station_sightings.sql`), at a quiet
   moment: no nightly job running. It is one transaction and changes nothing
   if anything is not as it expects.
2. `sudo python3 /opt/edfinder/make_eddn_env.py` writes its settings file,
   `/etc/edfinder/eddn.env` (root only, never shown).
3. `sudo docker compose -f /opt/edfinder/eddn.yml up -d` starts it.

To see how it is doing: `sudo python3 /opt/edfinder/pi_report.py` lists it
with the other containers and says so if it is unhealthy. It counts as
unhealthy when a write has failed or the feed has been silent for five
minutes, and restarts itself after five failed writes in a row.

To see that it is saving what is said about planets, on the Pi (it prints
`ok`, one line beginning `planets: recording` and one beginning `stations:`,
with counts since the listener last started):

```bash
sudo docker exec edfinder-eddn python -m edfinder_observe.healthcheck
```

Trouble with the planets alone does not make the listener unhealthy, since a
restart would interrupt the station sightings. The half-hourly check below
reads that line, fails its run if it says `FAILING`, and does not restart it.
The line about stations says `FAILING` too, when what is saved beside the
dockings (when a station was last seen, what it has in stock, who runs members'
systems) has gone wrong three times and for a quarter of an hour, with nothing
saved in between.

Docker starts the listener again when it stops, but does nothing about one
that is still running and no longer working. So `deploy/eddn_check.py` asks
Docker how it is every half hour (`edfinder-eddn-check.timer`). A listener
that is running but unhealthy is started afresh. That run, and any run that
finds the listener not running, counts as failed and is reported like a
nightly job's (next section but one), so an email follows. A listener that is
not running is not started from there, in case it was stopped on purpose; if
you stop it on purpose, stop the timer as well
(`sudo systemctl disable --now edfinder-eddn-check.timer`). The feed goes
quiet during the game's weekly maintenance, so one failed run then is
expected, and the next healthy one clears it. To look without changing
anything: `sudo python3 /opt/edfinder/eddn_check.py --look`.

It also fails, and so sends an email, when the site does not answer (on the
machine itself, or from outside through Cloudflare), when the API does not,
when a drive (the system's, the database's or the backups') has under a tenth of
its room free, and when the Pi is at 80 C or more. The site gets three tries over
a minute, so a new build going live is no trouble. Each trouble is told once, and
once more when it is over: what was wrong at the last look is kept in
`/var/lib/edfinder/eddn-check.json`.

And it fails when the API's own background work does. Two loops run inside the
API for as long as it lives: the phone messages and the carrier reader. Each
catches whatever goes wrong in a pass, writes a line to the API's log and goes
round again a minute later, so either could fail for weeks while the site looked
well. The API counts how often in a row each has failed and says so at
`/api/metrics`; the check reads that on the machine itself and fails at three in
a row, with the loop's name and the kind of error, file and line of the latest.
What counts as one:

- a pass that raised, for either loop (the database away, say);
- for the carrier reader, a read that broke. A commander whose read broke is not
  due again for a quarter of an hour, and the passes in between find nobody due,
  so reads are counted in a row of their own: three broken reads, 30 to 45
  minutes, with no read in between that reached one of its own endings. Frontier
  being away or refusing is such an ending and no failure;
- for the phone messages, a pass in which no member's rows could be read. That
  includes a database so slow that every member's look-up passes its 20 seconds.

One member's trouble among others who went through, and a phone that could not
be told (a push company that is slow ends there), are counted and logged with
their line, and fail nothing. It is well again when a pass, or a read, has gone
through. The API's log lines about an error it caught name that file and line too
(`edfinder_api/failures.py`), and never the error's own words, which can hold a
member's data.

The same half-hourly run asks systemd whether any of ED-Finder's timers has
stopped. A timer that cannot start its job is marked failed and never goes
off again until it is restarted; its job simply does not run, so nothing
else reports it (the weekly full backup's timer sat like that on the Pi from
22 to 25 November 2026). A stopped timer fails the run, which names the
timer and says how to restart it. Nothing is restarted from there.

## Backups

`deploy/backup.py` (Python standard library only) backs the database up on
the machine that runs the site. Two kinds, because the database is two kinds
of thing:

| Command | What it does |
|---|---|
| `check` | Says what a backup would do and whether there is room. Changes nothing. |
| `small` | Backs up what cannot be made again: everything users have written (`v3_identity`, `v3_private`), what the EDDN listener has gathered (`v3_observe`, in a file of its own), the history of the factions and the population in members' systems (`v3_state.faction_reading` and `v3_state.population_reading`, in another) and the machine's settings files that hold no password or key. It began as a few megabytes and a minute, and grows with what the listener gathers. |
| `full` | Backs up the whole database in one file. The galaxy could be built again from Spansh's files, but that takes days; this brings it back in hours. Tens of gigabytes and a few hours. |
| `status` | Lists the backups that are there, and says if the newest is older than it should be. |
| `again` | Starts the full backup if none has come to its end since Sunday, 07:00 UTC. A timer runs it on the other mornings. |

- **Where.** `EDFINDER_BACKUP_DIR` (default `/var/backups/edfinder`), which
  must be on a different drive from the database: a backup on the database's
  own drive is lost with it, so the tool refuses that. On the Pi the database
  is on the 2 TB drive and the backups are on the 12 TB USB drive, attached at
  `/mnt/backup`.
- **Only with the backup drive attached.** Where `/etc/fstab` says a drive
  belongs at the backup folder or above it, every command refuses to run
  unless a drive is attached there, and says so; the failed job then reports
  in like any other (next section). Without this the folder is still there
  with the drive switched off, on the drive the machine starts from, and the
  backups quietly go to it: that happened on the Pi from 14 to 24 November
  2026, after the drive's power button was pressed by accident.
- **When.** `edfinder-backup-small.timer` every night at 02:30 UTC;
  `edfinder-backup-full.timer` on Sundays at 07:00 UTC. A full backup that is
  cut off (a power cut, say) is started again the next morning at 07:00 UTC by
  `edfinder-backup-again.timer`, and every morning until one has come to its end.
- **How many.** The newest 14 small ones and the newest 2 full ones unless
  set otherwise (`EDFINDER_BACKUP_KEEP_SMALL`, `EDFINDER_BACKUP_KEEP_FULL`);
  the Pi, with its 12 TB drive, keeps 90 small and 8 full. An older
  one is removed only once a new one is safely there. If the drive is too full
  for a new full backup the oldest full ones go first, but never the last one.
  Only files the tool made, by their names, are ever removed.
- **The small backup looks at the room first.** It writes everything out whole
  each night and grows with what the listener gathers. With less than twice the
  last one's size free on the drive it does not begin: it says how much is free
  and how much it wants, writes nothing and removes nothing (how many nights are
  kept is yours to change), and the failed job reports in. `status` says the same
  beforehand, as a `PROBLEM`.
- **A backup that is there is a whole one.** Each is written under a name
  ending in `.partial`, read back, and only then given its real name. Read back
  means every byte: it is pushed out to the drive, read from the drive again,
  must have the fingerprint (SHA-256) it was written with, and PostgreSQL's
  `pg_restore` must be able to read it to its end. The fingerprint is noted beside
  the backup. For the weekly full backup of about 137 GB this should take between
  half an hour and an hour and a half (worked out from the drive's speed, not
  measured): `status` says how long it took. The database is let go before it
  starts, so no job waits for it.
- **The small backup comes back on its own.** Members' journals point at records
  of where they came from, in `v3_source`. The ones pointed at are in the backup
  too (`records.gz`), and `about.json` notes the number of rows of every table, so
  that bringing it back can be checked against them.
- **Settings files are copied unread, but passwords and keys are not copied at
  all.** The backup drive is not locked, so anyone who held it would hold
  whatever is on it. `EDFINDER_BACKUP_SETTINGS` (default
  `/opt/edfinder/deploy.conf`) names only files that hold no password or
  key. The folder where they are kept, `EDFINDER_BACKUP_SECRETS_DIR` (default
  `/etc/edfinder`), and `/etc/edfinder-keys` are never copied, and the tool
  refuses to run if `EDFINDER_BACKUP_SETTINGS` names either one or anything
  inside it. The tool never shows the contents of what it copies, and the
  files it writes can be read by root only.
- **What a machine built again needs to make again.** Instead of the secrets,
  each small backup's `about.json` lists, under `not_copied`, the names of the
  files in the secrets folder and, for each `.env` file, the names of the
  settings in it. Never a value. The values themselves are kept by the owner
  (Frontier's client secret can be made again in Frontier's Developer Zone,
  and the tunnel token in Cloudflare's dashboard).

A full backup reads every table for hours, and while it does no job can have
a table to itself. The nightly state refresh needs that for a moment, and
would wait behind the backup with every reader of that table waiting behind
it. So a full backup waits for a nightly job that is running to finish
(8 hours at most), the nightly jobs wait for one that is running, and its
timer is set for when no job starts for nine hours. The first wait is in
`backup.py`, not systemd: two jobs that each wait for the other are a loop,
and systemd refuses to start the second (seen on 22 November 2026). systemd
counts that wait as part of the backup's time, so its time limit is 20 hours:
up to 8 for the wait and 12 for the backup. Start one by hand through
systemd, never with `python3 backup.py full`, so that they queue:

```bash
sudo systemctl start edfinder-backup-full.service
```

Both backups report in like the other nightly jobs ("Hearing when a nightly job
fails"), as `backup-small` and `backup-full`.

### Bringing a backup back

`deploy/restore.py` (beside `backup.py`, in `/opt/edfinder`) does it. The names of
the backups there are, for the `<date>` in the commands below:

```bash
sudo python3 /opt/edfinder/backup.py status
```

#### After losing the database: the full backup, then the newest small one

The database's container must be running with the empty database its first start
makes (`docs/pi-move.md`, section 4). Look first. This prints `0` for an empty
one; for any other number, stop here:

```bash
docker exec edfinder-v3-phase4c-full-20260827_r5-postgres psql -X -U edfinder_v3 -d edfinder_v3_phase4c_full_20260827_r5 -At -c "SELECT count(*) FROM pg_tables WHERE schemaname LIKE 'v3_%'"
```

Stop the nightly work until members' data is back. It would meet a half filled
database, and a backup made of that would be the newest one. This prints nothing,
and `restore.py full` refuses to start without it:

```bash
sudo systemctl stop edfinder-galaxy-update.timer edfinder-state-refresh.timer edfinder-backup-small.timer edfinder-backup-full.timer edfinder-backup-again.timer
```

Bring the newest full backup back. It runs in the background, for about a day at
the full size. It makes the two roles the database's rules name
(`v3_derived_purge_executor` and `v3_station_observer`; neither can sign in, so
neither has a password), which belong to the server and are in no backup:

```bash
sudo systemd-run --unit=edfinder-restore-full /usr/bin/env python3 /opt/edfinder/restore.py full edfinder-full-<date>.dump
```

See how far it is. The last line says `DONE` when it is finished, and names the
small backup to go on with:

```bash
sudo journalctl -u edfinder-restore-full.service -n 5 --no-pager
```

Then bring the newest small backup back over it: everything members wrote since
that Sunday, and what the listener gathered. A few minutes. The site must not run
meanwhile; it says so if it does.

```bash
sudo python3 /opt/edfinder/restore.py members edfinder-small-<date> --replace
```

Start the nightly work again. This prints nothing; a job whose time was missed
starts at once:

```bash
sudo systemctl start edfinder-galaxy-update.timer edfinder-state-refresh.timer edfinder-backup-small.timer edfinder-backup-full.timer edfinder-backup-again.timer
```

#### When it says "Apply the newest migrations first"

The full backup is from before a migration and the small one from after it, so the
database lacks a table that the small one has. The line names the table. Nothing was
changed, and nothing is lost: put the table in, then bring the small backup back again.

If it names `v3_state.population_reading` and no other, that is migration `065`. A
command to run on the Raspberry Pi. It fetches the file, checks its fingerprint and
applies it. It prints `/tmp/065.sql: OK` first and `COMMIT` last; if it says `FAILED`
or `ERROR`, nothing was changed:

```bash
curl -fsSL -o /tmp/065.sql https://raw.githubusercontent.com/brianstewart377-rgb/ed-finder-reborn/fe4e94975f7bc44845342184d29aea2037fe4f57/sql/v3/migrations/065_v3_population_history.sql && echo "7d63599850446ff3982db64c962e4cf631f62648ccf8aff505480bc19f19aa9b  /tmp/065.sql" | sha256sum -c - && docker exec -i edfinder-v3-phase4c-full-20260827_r5-postgres psql -X -v ON_ERROR_STOP=1 -U edfinder_v3 -d edfinder_v3_phase4c_full_20260827_r5 < /tmp/065.sql
```

If it names any other table, run nothing. Send the line to the agent, who gives a
command like this one for each migration that is missing, the lowest number first.

Then a command to run on the Raspberry Pi, with the date of the same small backup as
before in place of `<date>`. It takes a few minutes and says at its end how many rows
came back:

```bash
sudo python3 /opt/edfinder/restore.py members edfinder-small-<date> --replace
```

Then go on above, with the command that comes after it there.

#### Only what members have written

Into a database that has every table: a galaxy built again from all the migrations
and Spansh's files, say. (Without `052` the first port with an economy over 100% is
refused, and without `055`, `061` (and the columns `070` adds to its table), `062` and `065` the tables of when each was last seen, what it had in stock, who runs members' systems and how many people live in them; nothing is changed then.) Look first. This prints every table with its rows in the
backup and in the database, and changes nothing:

```bash
sudo python3 /opt/edfinder/restore.py look edfinder-small-<date>
```

Stop the site and the listener, bring the backup back, and start them again. What
the members' tables hold is replaced by what is in the backup, in one step: if
anything is wrong with it, nothing changes, and it says what:

```bash
docker stop edfinder-api edfinder-eddn
```

```bash
sudo python3 /opt/edfinder/restore.py members edfinder-small-<date> --replace
```

```bash
docker start edfinder-api edfinder-eddn
```

**Everybody signs in once more after a backup was brought back**, the full one or
the small one. A sign-in lasts for weeks, and the backup has the ones of its night:
one of them could be on a phone that was lost since. So `restore.py` ends them all.

Three things more do not come back, because a member can take them back at any moment
and nobody can tell from a backup who has done so since. The script says so at its end,
where the backup had any:

- Messages on phones are off. Whoever wants them switches them on again on their phone.
- The carrier links with Frontier are gone. Whoever wants theirs links their carrier
  again, in Haul.
- Where each commander was last is not known, until their plugin says it again.

What was taken away since that night is back too, and has to be done once more. For
example a member you stopped or an invite you took back (both on Account, "Members
and invites"), or a plugin key that was cancelled (each member, on Account). Tell the
members too, as only they can see it: a build that somebody stopped sharing since is
shared again. Whoever did that does it once more, in Haul.

#### Backups made before 23 December 2026

They can all be brought back, with the same commands.

- **Full ones** are complete. All they ever lacked are the two roles, which
  `restore.py full` makes.
- **Small ones** lack the records that members' journals point at. Where the
  database already has them, from a full backup made after the journal was sent,
  those are used: so bring the newest full backup back first, as above. For any
  that are in neither, a stand-in is made that says so. No journal, plan or note is
  lost by it; the site may ask the member to send that journal once more.
- Of both kinds only the list of contents was read when they were made.
  `restore.py test` reads the newest full one to its end.

#### Trying it without a loss

This reads the newest full backup from its first byte to its last, then brings
members' data back, from it and from the newest small one, in a database of its
own: another container, with no network, its own folder on the backup drive, and
little memory. It never touches the site's database, and removes its own at the
end. It returns at once and goes on in the background, for one to three hours
(worked out, not measured), and starts only between 07:00 and 21:00 UTC, not on a
Sunday:

```bash
sudo python3 /opt/edfinder/restore.py test
```

How it went, or how far it is. The last line begins with `PASSED` or `FAILED`:

```bash
sudo python3 /opt/edfinder/restore.py result
```

CI runs the commands for bringing a backup back word for word, against a new
database server with nothing on it, and compares the contents of every one of
members' tables; the owner's test runs there too. Bringing the real galaxy back
at its full size has not been tried on the Pi: it needs as much room again as the
database.

Not built yet: an encrypted copy off-site, and a restore test that runs by
itself. So the backups cover the loss of the database's drive, and not the
loss of everything in the house.

## Pictures for My codex

Players' own pictures of what the game's codex can log, from the Canonn Research
Group, which said they may be used with credit. None of them is in this repository:
each installation fetches its own. `deploy/edfinder-codex-pictures.service` runs
`deploy/codex_pictures.py run` whenever the galaxy update has ended, well or badly, and
fetches up to 150 a night until all are there, about a week. After that it looks at
Canonn's list once a week and fetches only what is new.

They are strangers' files, so the work is done in three containers, one after the
other: one that fetches and never opens a picture; one that opens them, and has no
network, no database, no settings and no rights; and one that looks at the small copies
that were drawn, and keeps them (`v3_state.codex_picture`, migration `064`). The site
serves the copies to signed-in members, and the page never loads anything from Canonn.
The credit stands beside each picture.

Members' finds are fetched first. The job asks the database for the names of
the entries alone, all members together, and its log does not say which they are.

It is a job of its own, so it cannot hold up the galaxy update or make it fail. When it goes wrong it says so
in one line and carries on the next night. Every run ends with a line that says how many
are here and when Canonn's list was last read. Only when the list has not been read for two
weeks, though it is read every week, does a run end as failed: the pictures have then stopped
coming. It reports its end like the other nightly jobs (the next section), once its own
address has been saved on the machine; until then nothing is sent. The table is about 20 MB and in no
small backup, because all of it can be fetched again. On the Pi, this says how many there are:

```bash
sudo python3 /opt/edfinder/codex_pictures.py status
```

## Hearing when a nightly job fails

A nightly job that fails, or does not run at all, would otherwise tell nobody.
`deploy/report_in.py` (Python standard library only) tells
[healthchecks.io](https://healthchecks.io) how each run ended, and
healthchecks.io emails the owner:

- when a job says it failed. The last lines the job printed are sent with
  that, so the reason is kept with the failure on healthchecks.io;
- when a job has said nothing for longer than its check allows: the machine
  is off, has no internet, or the job is stuck.

A job also says it failed when it ran well and still brought nothing: Spansh has
made no new file for three and a half days, Spansh's galaxy file cannot be read
(it is empty, or more than 2% of its systems are not understood), or Haul's
markets were cut off three nights in a row, or the Find-row update has been
switched off for three nights. A single night with nothing new, or
one that was cut off, is no failure.

systemd runs it when a job ends, whichever way the job ended (the
`ExecStopPost=` line in each job's `.service` file). It cannot make the job itself fail. It
belongs beside the other scripts, as `/opt/edfinder/report_in.py`; if it is
not there, the jobs run as before and nothing is reported.

Each job has its own check on healthchecks.io, and each check has its own web
address. The address is a secret, because anyone who has it can report "all is
well". It is kept in a file that only root can read, and is never printed:

| Job | The file with its address | The check's period and grace time |
|---|---|---|
| Galaxy update (04:30 and 16:30 UTC) | `/etc/edfinder/report/galaxy-update.url` | 12 hours, then 6 hours |
| System state refresh (03:30 UTC) | `/etc/edfinder/report/state-refresh.url` | 1 day, then 3 hours |
| Small backup (02:30 UTC) | `/etc/edfinder/report/backup-small.url` | 1 day, then 2 hours |
| Full backup (Sundays, 07:00 UTC) | `/etc/edfinder/report/backup-full.url` | 1 week, then 12 hours |
| Find warm-up (after each galaxy update and full backup) | `/etc/edfinder/report/find-warmup.url` | 12 hours, then 14 hours (so one galaxy update that never ran, which it follows, does not raise this one too) |
| EDDN listener check (every half hour) | `/etc/edfinder/report/eddn-check.url` | 30 minutes, then 1 hour |
| Pictures for My codex (after each galaxy update) | `/etc/edfinder/report/codex-pictures.url` | 12 hours, then 14 hours (as for the warm-up) |

A job reports when it ends, not when it starts, so the grace time has to
cover the longest a run normally takes. Until a job's file exists, nothing is
reported and the job's log says so.

To set one up:

1. On healthchecks.io, add a check for the job with the period and grace time
   above, and copy its address (it starts `https://hc-ping.com/`).
2. On the machine, make the folder, then save the address in the job's file.
   The second command waits, showing nothing, for you to paste the address;
   press Enter and it is saved. Done this way the address is not left in the
   shell's history. (It finishes on Enter on purpose: from PowerShell on
   Windows, Ctrl+D does not reach the Pi, so a command that waits for Ctrl+D
   never ends.)

   ```bash
   sudo install -d -m 700 /etc/edfinder/report
   sudo sh -c 'umask 077; read -r line; printf "%s\n" "$line" > /etc/edfinder/report/galaxy-update.url'
   ```

3. Try it. This sends one "it worked" and says whether healthchecks.io took it:

   ```bash
   sudo python3 /opt/edfinder/report_in.py galaxy-update --test
   ```

Two things to know:

- Only runs started by systemd report (the timers, or
  `sudo systemctl start edfinder-galaxy-update.service`). A run started by
  hand with `python3 galaxy_update.py run` does not.
- A timed run that finds a run by hand still going stops with "another galaxy
  update is already running", and that is reported as a failure. Switch the
  timers off for the length of a long run by hand, such as the catch-up.

## How the machine is doing

`deploy/pi_report.py` writes one page of facts about the machine that runs
the site: memory, heat, whether the Pi has slowed itself down, the drives and
the speed of the link to each, whether the containers' memory limits are
being kept, what each container is using, the database's settings and how it
is doing, and how long the health check and a Find search take. At the end it
lists what stands out.

It only reads. It changes no setting, writes no file and restarts nothing.
It shows no password and no contents of a settings file, and it counts and
times the database's slow statements without showing them.

On the Pi:

```bash
sudo python3 /opt/edfinder/pi_report.py
```

It is the first thing to run before changing any setting for speed, and
again after, to see what the change did.

Three things about the Pi itself that are worth knowing when something goes
wrong:

- **It restarts itself if it freezes.** systemd feeds the Pi's hardware
  watchdog; after one minute without it the Pi is reset. So a Pi that was
  unreachable for a few minutes and is back may have frozen: `uptime` says how
  long it has been up.
- **Its log is kept on disk** (since 27 November 2026;
  `/etc/systemd/journald.conf.d/zz-edfinder-persistent.conf`, 500 MB at most).
  Before that it was in memory and a restart wiped it. The log of the start-up
  before this one:

  ```bash
  sudo journalctl -b -1 -n 100 --no-pager
  ```

- **Its power supply has to offer 5 A.** With less, the Pi runs, but dips in
  voltage under load; it froze on 25 November 2026 on a 3 A supply. Two
  read-only checks: the first should print `00 00 13 88` (5,000 mA), the
  second `throttled=0x0` (no low voltage since start-up).

  ```bash
  od -An -tx1 /proc/device-tree/chosen/power/max_current
  ```

  ```bash
  vcgencmd get_throttled
  ```

## Running the Python tests

With Python 3.14, from the repo's own folder:

```bash
export UV_PROJECT_ENVIRONMENT="$HOME/edfinder-python"
python -m pip install uv==0.13.17
python -m uv sync --project apps/api --frozen --group test --no-install-project
"$UV_PROJECT_ENVIRONMENT/bin/python" -m ruff check .
"$UV_PROJECT_ENVIRONMENT/bin/python" -m ty check
"$UV_PROJECT_ENVIRONMENT/bin/python" -m pytest -q tests
```

It installs the very versions the API image holds (`apps/api/uv.lock`).

The fourth line is the linter. Among other things it refuses an error that is
caught and then dropped without a word (`except: pass`): one that is meant has
to say why, beside it. The fifth finds names, imports and arguments that are
not there. CI runs both before the tests; their settings are in `pyproject.toml`.

The database tests need `SYSTEM_STATE_TEST_DSN` pointing at a throwaway
PostgreSQL database whose name ends in `_test`. CI runs them on PostgreSQL 18.

## Checking the web app

Run these in `apps/web`:

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm lint
pnpm test
pnpm build
```

Every pull request runs them too, with the formatting check and the
shared packages' own checks (the `web` job in `.github/workflows/tests.yml`).

The browser journeys (`apps/web/cypress/journeys`) are what a
visitor or a member does, start to finish, in a real browser: finding a system
and reading its page, planning, hauling, mining, exobiology, the map, a phone's menu,
signing in and out. Every pull request runs them in Chrome and in Firefox (the
`journeys` job) and keeps a video. The API's answers are played back from
files of real answers the live site gave (`apps/web/cypress/fixtures/journeys`),
so they need no API and no database. A question the page asks that has no
recorded answer fails the journey. To run them, in `apps/web`, in two
terminals:

```bash
pnpm build && pnpm preview --port 4174
```

```bash
pnpm test:e2e
```

None of that can say how the map looks or how smoothly it moves: CI has no
graphics card. `scripts/map-recorder` records a fixed tour of the map in a
real browser on a real graphics card (the owner's gaming PC) and saves a
video, pictures and frame timings. Its own README has the commands.

The galaxy map on the Map tab is Almanac's Galaxy-Map, unchanged. Almanac refuses
a browser that draws on the processor, so tests use a stand-in that keeps
what the page gives the map (`apps/web/src/lib/galaxy-map/fake-almanac.ts`).
The trial page that came first (`scripts/almanac-trial`) was removed once the
map and the System Map were in the site; `git log -- scripts/almanac-trial`
finds it, with its first cut of "All my systems".
