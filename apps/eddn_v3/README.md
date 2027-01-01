# V3 EDDN station-sighting worker (`apps/eddn_v3`)

**Running on the Raspberry Pi since 14 November 2026.** Its image is built with
the others, its database changes are migrations `030`, `042`, `052`, `055`, `061`, `062` and `070`, and its
start-up file is `deploy/pi/eddn.yml`. The steps are in the main README, "The
EDDN listener".

## What it does

A small long-running worker that listens to the public EDDN relay
(`tcp://eddn.edcd.io:9500`, zlib-compressed JSON) and keeps a change history of
station state:

1. Accepts only `$schemaRef == https://eddn.edcd.io/schemas/journal/1`
   (this rejects `/test`) with `event == "Docked"`.
2. Drops fleet carriers (`StationType` FleetCarrier / Drake-Class Carrier),
   Legacy-galaxy game versions, and the ships the game puts up for a mission or
   a rescue (`$Operations_...`, `Rescue Ship`): those share three market numbers
   over some hundreds of systems, so each docking read as a station that moved.
3. Validates and bounds everything: decompressed size, positive `MarketID` and
   `SystemAddress`, at most 16 economies with proportions in 0..100 (1.55 is
   155%: a proportion is a strength, not a part of 1), at most 128 services,
   UTF-8-encodable text at most 128 characters, landing pads 0..255, and
   event/gateway timestamps inside a window around receipt time (never more
   than an hour ahead; also enforced by CHECK constraints).
4. Loses one field at most to one odd or missing value. `StationEconomies`,
   `StationServices` or `LandingPads` that is not there, or cannot be read, is
   unknown, not empty: the last one known of that station stands. (Not known
   either: no economies are written and the pads are NULL; with the services
   unknown the docking is left out.) Economies the table refuses, as it does
   any over 1 before migration `052`, are written as none. An odd distance,
   system name or header value is left empty. A frame is refused whole only
   when it does not say which station, what type, or when, or all three of
   those fields are gone.
   **How many pads there are of each size is not news either, only which sizes
   there are.** Of most starports the game gives other numbers at each docking,
   as if it counted the free ones. The first count stands, until the station's
   name, its type or the sizes change.
   Hashes the research state (system, station name, type, economies, services,
   landing pads; the system is included because megaships move) and writes
   a row to `v3_observe.station_sighting` **only when that hash differs
   from the current state for the same `(source, market_id)`**.
   The same state seen twice gives one row. Rows are kept indefinitely.
   A record older than the latest known source time for that station is
   counted as stale and skipped. Unchanged sightings still advance that time
   (an in-process, bounded high-water mark), so a delayed frame cannot
   overwrite a state that was re-observed later. After a restart the mark
   starts empty and protection rests on the stored rows and the event-age
   window.
5. Writes in bounded batches (default every 15 s or 500 rows), one transaction
   per batch, with parameterised SQL, as the restricted `v3_station_observer`
   role (`SET ROLE` on the existing application credential).

   After each batch it moves on `station_seen` (migration `055`): one row for
   each station with when it was last docked at, the planet it stands on, who
   runs it, and the game's word for one that is damaged or being built. Written
   when one of those changes, else at most every six hours. It is no history,
   and it can fail or be missing without costing a sighting.
   The planet is the game's own word: `approachsettlement/1`, sent when a ship
   comes near a settlement, a port or a building site on the ground. Of it the
   listener keeps the market number, the system and the planet, and nothing
   else. The same place is approached thousands of times; once its planet is in
   the table nothing is asked or written for it again (`approaches_total`
   counts them by what became of them). The planet a docking names, which only
   EDMC adds and now and then has wrong, only fills an empty place.

   Then what stations have in stock, `market_seen` (migration `061`), from
   `commodity/3`: one row for each station, written over, with the goods
   building sites ask for and tritium, their price and stock, and when a player
   looked. The site takes the newer of this and Spansh's nightly file.
   **A market is taken whole or not at all:** a good that is not in it is not on
   the shelf, so one odd figure leaves the whole message out rather than read as
   "sold out", and an empty shelf is a row that says so.
   **Only of a station somebody has docked at**, whose type the game gave:
   a market does not say what it is of, and a carrier can go by any name. So no
   carrier, megaship or building site gets a row.
   Written at once when a good sold out, came in or moved by over a quarter, else
   at most every quarter of an hour; the same shelf from a second tool, never.
   On 20 to 22 December 2026 that was 18,000 to 23,000 rows a day, of 53,000 to
   65,000 markets heard. The nightly work takes a row out once Spansh's file
   knows as much (`spansh_delta/haul_markets.py`), so the table stays at
   about a day's stations. `markets_total` counts them by what became of them,
   `markets_unknown_total` those of no station known.

   Since migration `070` the same row also has what the station pays for the 20
   mined goods of `shared_contracts/mined_goods.py` and how many tonnes of each it
   wants, from the same message and in the same write. There are no more rows for it.
   A demand of 1 is left out: the game lists that for goods the station itself sells.
   A mined good with an odd figure leaves only these three lists empty, and the shelf
   is kept. Until `070` is applied the rows are as before; the columns are looked for
   once a minute, and the health line says that they are missing.

   And who runs members' systems, `system_seen` (migration `062`): with every
   jump into a system people live in, with a carrier's jump and with starting the
   game there, the game says who runs it, every faction's influence and states,
   and the population. One row for each system that is on some member's own list
   (`v3_private.faction_watch`, which the nightly work keeps), written over at
   once for news and else at most every ten minutes. Any other arrival is let go unread:
   about a hundred thousand a day.
   **The listener is told the systems and never whose they are:** its role
   cannot read the list, only ask `v3_observe.systems_wanted()` for the numbers.
   They stay in memory and are in no log line and no counter.
   **A message is taken whole or not at all:** it names all of a system's
   factions, so a picture is always of one moment. Shares that do not come to the
   whole leave it out. `arrivals_total` counts them by what became of them.

6. Keeps what the feed says about planets as well ("Planets", below).

It writes `v3_observe` only, and reads beside it the site's list of goods
(`v3_vocab.commodity`) and the numbers of the systems to keep. It never touches canonical (`v3_gen_*`), derived
(`v3_derived`, `v3_spatial`), application (`v3_app`) or V2 relations. It is
**not** the V2 listener (`apps/eddn`), **not** the API-lifespan simulation
ingest (`apps/api/src/ingest/eddn_client.py`), and **not** journal-import
automation or journal-import canonical promotion.

EDDN carries no colonisation events. Colonisation shows up indirectly, and
plainly: the ship a system is claimed with is a station
(`$EXT_PANEL_ColonisationShip`), and so is each building site. A site on the
ground, and a system's first port, keep their market number when they are
finished.

**What it hears and does not read** is counted by kind, with its size:
`messages_heard_total` and `messages_heard_bytes_total` on `/metrics`, for
example `{kind="journal/1 FSDJump"}`. `Location at a station` is a player
starting the game docked, which says as much of the station as a docking does.

## Planets

Migration `042` adds three tables and a view. Messages that are not dockings
are offered to `body_recorder`, which reads five kinds and ignores the rest:

| Message | Kept in | Kept when |
|---|---|---|
| `journal/1` `Scan` | `body_flag_sighting` | the planet can be landed on and has an atmosphere |
| `journal/1` `SAASignalsFound` | `body_signal_sighting` | it has biological signals |
| `fssbodysignals/1` `FSSBodySignals` | `body_signal_sighting` | it has biological signals |
| `codexentry/1` `CodexEntry` | `codex_sighting` | the entry is something alive |
| `scanorganic/1` `ScanOrganic` | `codex_sighting` | `Log` or `Sample` (EDDN itself refuses `Analyse`, which can name the wrong planet) |

- **A missing `WasFootfalled` is "not known", never "not walked".** About four
  scans in ten come from apps that never send it.
- **Walked is final.** A "not walked" for a planet known to be walked on is
  counted (`body_walked_contradicted_total`) and not written. A sample taken
  on foot counts as walked.
- Old game versions, messages from too long ago and malformed ones are treated
  as for the stations.
- `body_flags_current` is each planet now: walked or not, when first seen
  walked, when last seen free (right to within a week), mapped, discovered.

**What keeps it small.** The same news twice adds no row. A planet gets one
row for its first scan, at most one more each time a flag is first seen true,
and "still not walked" at most once a week. (A walked report from before the
earliest one stored is also written; those can be no more than a day old.)
Life signals are one row for each different answer about a planet, and
species one row for each species on each planet, for ever. So the tables grow
with the number of planets players visit, not with the number of messages.
There is no fixed ceiling and nothing is deleted.

A row of flags takes about 200 bytes with its index, one of life signals
about 350, one of a species about 235 (measured on PostgreSQL 16 with made-up
rows of realistic lengths). The plan's estimate of 2 to 5 GB a year rests on
one capture of the live feed, 7.5 minutes long on 20 December 2026: about
330,000 planet scans a day, a fifth of them repeats. How many of those planets
can be landed on and have an atmosphere was not measured; 2 to 5 GB of flags
means between a tenth and a quarter of them. The listener's counters say what
the real share is.

**It cannot hurt the station sightings.** It has its own buffer, thread and
database connection. A failed write is tried again, less and less often (5
minutes at most), and changes neither `/healthz`'s verdict nor the restart
rule. What cannot be saved is counted by reason in `body_lost_total`. Before
migration `042` that reason is `no_tables`.

## Privacy

- The EDDN header is reduced to an allowlist the moment a frame is decoded:
  `softwareName`, `softwareVersion`, `gatewayTimestamp`, `gameversion`,
  `gamebuild`. **`uploaderID` is never read, stored or logged.** There is no
  column that could hold it, and the tests enforce that the field is never
  accessed.
- Only allowlisted message fields are stored. The raw message is never kept.
- Logs carry counts, exception type names and SQLSTATEs only, never message
  content.
- The data is public-source evidence recorded as `INTERNAL_USE` (not
  redistributed) in the `v3_source` rights ledger. Journal uploads from users
  are personal data and must never be written here.

## Shared writer (for the Spansh loader)

`edfinder_observe.sightings` is source-agnostic: `build_sighting(...)`
validates one station, `record_sightings(conn, batch)` / `record_sighting(conn,
row)` apply the change-only rule, and `configure_observer_session(conn)` drops
to the restricted role. The Spansh one-shot loader is meant to reuse them with
`source='spansh'` (it may also fill `body_id` / `body_name`. The planet of
a station on the ground is in `station_seen`).

## Configuration (environment)

| Variable | Default | Bounds |
|---|---|---|
| `EDDN_V3_DATABASE_URL` | required | `postgresql://…`; never printed |
| `EDDN_V3_RELAY_URL` | `tcp://eddn.edcd.io:9500` | `tcp://host:port` |
| `EDDN_V3_FLUSH_INTERVAL_SECONDS` | 15 | 1–300 |
| `EDDN_V3_FLUSH_MAX_ROWS` | 500 | 1–5000 |
| `EDDN_V3_BUFFER_MAX_ROWS` | 5000 | 100–50000, ≥ flush rows; oldest dropped and counted when full |
| `EDDN_V3_MAX_CONSECUTIVE_FLUSH_FAILURES` | 5 | 1–1000; then exit 3 |
| `EDDN_V3_MAX_MESSAGE_BYTES` | 262144 | 1024–1048576; also ZeroMQ `MAXMSGSIZE` (an oversized frame drops the connection; the idle reconnect restores it) |
| `EDDN_V3_RECV_IDLE_RECONNECT_SECONDS` | 120 | 10–3600 |
| `EDDN_V3_RECONNECT_BACKOFF_MAX_SECONDS` | 60 | 1–600 (exponential from 1 s) |
| `EDDN_V3_MAX_EVENT_AGE_SECONDS` | 86400 | 60–604800 |
| `EDDN_V3_MAX_CLOCK_SKEW_SECONDS` | 300 | 0–3600 |
| `EDDN_V3_METRICS_HOST` / `_PORT` | `127.0.0.1` / 9465 | IPv4 literal / 1024–65535 |
| `EDDN_V3_WATERMARK_MAX_STATIONS` | 200000 | 1000–2000000 (LRU high-water marks) |
| `EDDN_V3_HEALTH_STALE_SECONDS` | 300 | 30–86400 |
| `EDDN_V3_LOG_LEVEL` | `INFO` | DEBUG, INFO, WARNING, ERROR |

The planets use the same settings, each for its own buffer and writes.

## Liveness and metrics

`/healthz` has a second line on how the planet sightings are, in counts since
the start; the health check prints it, and `deploy/eddn_check.py` reads it.
The counters behind it are the `body_*` ones on `/metrics`: messages by event,
those skipped and rejected by reason, whether kept scans said walked, not
walked or nothing (`body_scans_kept_total`), rows added by table, repeats,
contradictions, and what was lost.

`GET /metrics` (Prometheus text) and `GET /healthz` on the metrics port. The
container HEALTHCHECK runs `python -m edfinder_observe.healthcheck`, which
probes the configured bind address (`0.0.0.0` is probed on loopback).
Following the #864 pattern, the last-successful-flush timestamp moves only on a
successful flush; failures increment `flush_failures_total` and
`consecutive_flush_failures`; `/healthz` returns 503 while a failure is
outstanding or the relay has been silent past the stale window. After N
consecutive failed flushes the process exits with code 3 so the supervisor
restarts it. A failed batch is put back at the front of the buffer and retried
on the next flush (also while the relay is quiet), so a broken write path
reaches the breaker; if the requeue overflows the buffer the oldest rows are
dropped and counted. Also exported: last message received, last flush attempt,
messages filtered/rejected by reason, buffer drops, reconnects, rows
inserted/unchanged/stale.

Exit codes: 0 after SIGTERM/SIGINT with a successful final flush, 2 bad
configuration, 3 flush breaker, 4 the final flush on shutdown failed (buffered
sightings lost).

## Known limitations

- **The "seen" high-water mark is in memory only.** Unchanged sightings write
  no row, so the mark that stops a delayed older frame overwriting a newer,
  re-observed state lives in the worker process and starts empty after a
  restart. A wrong current state therefore needs all of: a restart, then a
  late frame with a *different* state that is older than an unrecorded
  re-observation but still inside the event-age window
  (`EDDN_V3_MAX_EVENT_AGE_SECONDS`, default one day). It is accepted and
  bounded for the first version, and it self-heals at the station's next
  docking, which records the true state again. A durable per-station
  high-water mark will be designed with the post-go-live wiring; it trades
  against the change-only, no-update-churn storage rule, so it needs its own
  decision.
- **`build_sighting` does not exclude fleet carriers itself.** The EDDN
  normaliser drops them before building a sighting; the future Spansh loader
  must do the same (for example with `eddn_docked.is_fleet_carrier`) before
  calling the shared writer. To be enforced when that loader is written.
- **The container health probe honours proxy variables.** If the container is
  given `HTTP_PROXY`/`http_proxy`, the deploy wiring must also set `NO_PROXY`
  to cover the metrics address (or not pass a proxy at all); the worker itself
  needs no HTTP proxy, since EDDN is ZeroMQ over TCP.

## Switching it on

The steps for the Pi are in the main README, "The EDDN listener". What was
written here in October for the old server, and what became of it:

1. *Register the database change.* It is migration `030` now
   (`sql/v3/migrations/030_v3_observe_station_sightings.sql`, SQL unchanged),
   applied by hand like `024` to `029`. One caution from October still holds:
   it adds two rows to the list of sources and moves that list's counter on,
   which is not safe beside another writer of the same list (a journal import
   being read in). So it is applied at a quiet moment: no nightly job running
   and nobody importing a journal. Today nobody uses the site.
2. *Add it to the deploy.* On the Pi it is its own small start-up file,
   `deploy/pi/eddn.yml`, with its own settings file, so it never sees the
   API's settings.
3. *Keep it stopped during the governed purge.* That purge was the old
   server's and is finished; there is none on the Pi.
4. *First run, then a review* of rows per day, size, drops and failures.
   Still to do, on the Pi.

## Development

```bash
# from the repository root, with the CPython 3.14 test venv
python -m pytest tests/test_eddn_v3_worker.py tests/test_eddn_v3_bodies.py tests/test_eddn_v3_station_sightings_pg18.py tests/test_eddn_v3_bodies_pg18.py -q
```

The PostgreSQL tests apply `sql/v3/migrations/001_v3_baseline.sql` and the
017 proposal into a fresh random database on the local disposable server named
by `RATINGS_V4_VALIDATION_DATABASE_URL`, and drop it afterwards.
