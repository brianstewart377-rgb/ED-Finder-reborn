#!/usr/bin/env python3
"""Keep the galaxy tables fresh: fetch Spansh's latest changes and apply them.

Spansh publishes, once a night, every system that changed in the last day
(galaxy_1day.json.gz, about 1 GB), the last 7 days (galaxy_7days.json.gz,
3 to 8 GB) and the last 32 days (galaxy_1month.json.gz). This fetches one of
them and brings our systems, bodies, rings and stations up to date from it
(edfinder-galaxy-update.timer). What we already have is left alone, so each
night only what really changed is written.

Most nights the 1-day file is enough. The one of 22 November 2026 held 96,296
systems, every one changed in the same 24 hours (22:00 to 22:00 UTC), against
about 5.5 million in that night's 7-day file, which the Pi was still reading
after nearly 5 hours. Spansh finishes its files at a different time each night
(02:10 UTC on 10 November, 03:20 UTC on 11 November). If every 1-day file
covers 22:00 to 22:00 UTC, as that one did, each follows on from the one
before without a gap, but that has been seen on one night only. So the 7-day
file is taken instead after a night that was missed, and every sixth night
whatever happens: it reaches back over the six nights before as well, so it
fills any gap the 1-day files left. Nothing is lost for good; at worst a
change arrives a few days late.

The file is chosen by when the last update's file was made, or before the
first update, the whole-galaxy file the database was imported from (the
database records both, so the choice still works after a copy to another
machine):

  * The night after (tonight's files made a day and a half or less after it):
    the 1-day file. But the 7-day file on the sixth night after the last
    7-day, 32-day or whole-galaxy file applied.
  * 6 days or less: the 7-day file.
  * 7 to 31 days: Spansh's 32-day file (galaxy_1month.json.gz, about 6 GB).
  * More: the update stops and says so. Only Spansh's whole-galaxy file
    reaches back that far: run catch-up (below).

Files made less than 12 hours after the last update's are that same night's,
so there is nothing new in them. A day is kept spare in the 7-day and 32-day
files, because when exactly a file's days begin is Spansh's to say. For the
same reason `run` refuses a file given by hand with EDFINDER_GALAXY_URL that
does not reach back that far: the one-day file (leave EDFINDER_GALAXY_URL
empty and the update takes that itself when it follows on from the last
update), a 7-day file more than 6 days on, the 32-day file more than 31 days
on. Applying it would leave out what Spansh changed in between, for
good. (That is how 24 August to 6 November 2026 went missing on the Pi: the
first update was given the one-day file by hand. catch-up brings it back.)

    python3 galaxy_update.py check    fetch the file, then say what would change.
                                      Read only: the database is not touched.
    python3 galaxy_update.py run      fetch the file, then apply it
    python3 galaxy_update.py status   show the last update and the file on disk
    python3 galaxy_update.py markets  keep Haul's station markets from the stations
                                      file the state refresh downloaded
                                      (spansh_delta.haul_markets), until
                                      EDFINDER_MARKETS_STOP_AT (04:15 UTC), so
                                      it is clear of the 04:30 update. Run
                                      straight after the state refresh
                                      (edfinder-state-refresh.service). Only
                                      the stations whose market changed are
                                      written; a run cut short carries on the
                                      next night. A night with no time for it
                                      says so; the second in a row is a failure,
                                      and so is the third in a row cut short.
                                      It also says, as a failure, when Spansh
                                      has made no new state files for three and
                                      a half days.
    python3 galaxy_update.py score    the Find-row update: write the Find row
                                      of each system on the waiting list again,
                                      from the galaxy tables (python -m
                                      spansh_delta.find_rows apply). Needs no
                                      file: everything it uses is in the
                                      database. Where migration 031 is applied
                                      it keeps Find's facts for each system up
                                      to date too, and carries their first
                                      fill on for up to 2 hours
                                      (spansh_delta.economy_facts).
                                      Once that fill has finished it writes
                                      Find's ranked lists across the band
                                      afresh (spansh_delta.economy_top;
                                      migration 033).
    python3 galaxy_update.py reach    work out afresh which systems are within
                                      500 ly and 250 ly of an inhabited system
                                      (the Pi; migration 028). Needed once
                                      before the Find-row update can run
                                      there; after that it does this itself
                                      each week.
    python3 galaxy_update.py speed-trial
                                      time the planner's economy rules on
                                      20,000 systems within 500 ly taken at
                                      random (--limit N: another number),
                                      and say how long a night's run and a
                                      run over every one of them would take
                                      (python -m spansh_delta.speed_trial).
                                      Read only; minutes, not hours.
    python3 galaxy_update.py check-find-rows
                                      build the Find row of 100,000 systems
                                      within 500 ly taken at random from the
                                      galaxy tables alone, with no Ratings V4
                                      table, and compare each with the row
                                      stored (--limit N: another number).
                                      Systems on the waiting list are left
                                      out (python -m spansh_delta.find_rows).
                                      Read only; minutes, not hours.
    python3 galaxy_update.py check-parents
                                      say how many bodies imported before
                                      16 November 2026 the whole-galaxy file
                                      gives a parent we hold as unknown. Read
                                      only.
    python3 galaxy_update.py fill-parents
                                      fill them in (python -m
                                      spansh_delta.parents). Once, on a
                                      database imported before then.
    python3 galaxy_update.py catch-up
                                      bring the galaxy up to date with
                                      Spansh's whole-galaxy file, when updates
                                      have missed some of Spansh's changes.
                                      First saves every system Spansh has
                                      changed since the galaxy was imported
                                      (less two days; --since YYYY-MM-DD gives
                                      another day) to a file here (python -m
                                      spansh_delta.recent), then applies that
                                      file the way `run` applies Spansh's,
                                      Find rows included. Run again after a
                                      stop, it carries on from the saved
                                      file. With --limit N it only tries the
                                      first N systems, and applies nothing.

These three read Spansh's whole-galaxy file (galaxy.json.gz, about 120 GB) as
it downloads, so it is never kept on disk (catch-up keeps the systems it saves,
about a tenth of it, until they are applied); EDFINDER_GALAXY_URL gives another
file. They take many hours (with --limit 1000000, minutes). fill-parents
changes only what each body orbits, where we hold that as unknown, and puts
no system on the waiting list. Neither it nor catch-up runs at the same time
as the update: a nightly run that starts meanwhile stops and says so. So stop the
timer first (sudo systemctl stop edfinder-galaxy-update.timer) and start it
again after.

Every system the update changes goes on a waiting list. When
EDFINDER_GALAXY_SCORES is "on", `run` also works through that list each time
(the Find-row update, `score`), whether or not Spansh had anything new. So a
night when that fails is made up by the next run. (The setting keeps the name
it had when the step gave each system new scores, until step 8 of the ratings
rebuild retired them.) It is "on" unless deploy.conf or the environment says
"off". With it off the galaxy is brought up to date and Find is not: its rows,
facts and lists stay as they were, and the run would still end well. So a
`run` with it off says so every time, and from the third night of it the run
counts as failed, so that an email says so.

    --limit N    stop after N systems (for timing a very big file)
    --since D    catch-up: save the systems changed on or after this day

What `run` does:

  1. Asks Spansh how big and how new the file is.
  2. Stops, successfully, if that file has already been applied. Three and a
     half days after Spansh's last new file that is a failure, so that an email
     says so: until then nobody was told, however long it went on.
  3. Downloads it next to the old copy, checks its size, and only then replaces
     the old copy. A failed download leaves the old copy alone.
  4. Starts a short-lived container from the image the live API is running, and
     runs the update in it (python -m spansh_delta.apply). So the update is
     always the same version as the app. The container shares the database
     container's network and connects to it as a local client: no password is
     needed, and none is stored or passed anywhere.
     If the database does not accept local clients that way, the container is
     started on the app's network with the API's own settings file instead
     (the same connection the API uses). This script only hands docker the
     file's path; it never opens the file.
     Putting a new build live while this runs is safe: the update's container
     is its own (not part of the app's compose project, so the deploy tool never
     touches it); every step of one run uses the image the first step used; and
     a step that starts while the deploy is swapping the API container waits up
     to five minutes for the new one instead of ending the run.

The update itself is safe to interrupt and to run twice: systems are applied in
small transactions, and a second run finds the finished ones already up to date.

Settings come from the environment, then from a "deploy.conf" file beside this
script (KEY=VALUE lines, shared with edfinder_deploy.py), then from the
defaults below. Standard library only; needs Python 3.8 or newer, and
state_refresh.py beside this script (the download code is shared).
"""
from __future__ import annotations

import argparse
import email.utils
from datetime import date, datetime, timedelta, timezone
import fcntl
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import state_refresh as fetch  # noqa: E402  (shared download code)

DEFAULTS: Dict[str, str] = {
    # Where the downloaded file is kept between runs.
    "EDFINDER_GALAXY_DIR": "/var/lib/edfinder-galaxy",
    # Where Spansh keeps its files.
    "EDFINDER_GALAXY_SOURCE": "https://downloads.spansh.co.uk/",
    # One fixed file to apply, instead of the choice above: for the full galaxy
    # file, or for trying something out. Empty means choose.
    "EDFINDER_GALAXY_URL": "",
    # The database: its container, and the user and database name inside it.
    # No password belongs here.
    "EDFINDER_DB_CONTAINER": "edfinder-v3-phase4c-full-20260827_r5-postgres",
    "EDFINDER_DB_USER": "edfinder_v3",
    "EDFINDER_DB_NAME": "edfinder_v3_phase4c_full_20260827_r5",
    # The compose project of the live app (as in edfinder_deploy.py). The update
    # runs from the image of its API container.
    "EDFINDER_PROJECT": "edfinder",
    # How the update reaches the database:
    #   local  as a local client inside the database container's network
    #   app    on the app's network, with the API's own settings file
    #   auto   local first; app if the database refuses the local connection
    "EDFINDER_GALAXY_CONNECT": "auto",
    # For "app": the app's Docker network and the API's settings file (as in
    # edfinder_deploy.py). The file is passed to docker, never read here.
    "EDFINDER_NETWORK": "edfinder-v3-production",
    "EDFINDER_API_ENV_FILE": "/etc/ed-finder/v3-production/api.env",
    # "on": `run` also writes the Find rows of the systems on the waiting list.
    # On unless a machine's own deploy.conf says off: a machine set up afresh
    # must not bring the galaxy up to date every night and never Find. Where it
    # is off, every `run` says so, and the third night of it is a failed run.
    "EDFINDER_GALAXY_SCORES": "on",
    # Where the state refresh keeps Spansh's stations file (as in
    # state_refresh.py), for `markets`.
    "EDFINDER_REFRESH_DIR": fetch.DEFAULTS["EDFINDER_REFRESH_DIR"],
    # When `markets` stops each night, at the end of a batch (HH:MM, UTC). A
    # run that starts after it does nothing that night.
    "EDFINDER_MARKETS_STOP_AT": "04:15",
}

JOB_NAME = "edfinder-galaxy-update"
# The markets job has a container name of its own, so it never stands in the
# galaxy update's way.
MARKETS_JOB_NAME = "edfinder-haul-markets"
# The state refresh's stations file, which `markets` reads.
STATIONS_FILE = "galaxy_stations.json.gz"

# Spansh's files of recent changes, and how far back each is trusted to reach
# (its own span, less a day).
DAY_FILE = "galaxy_1day.json.gz"
WEEK_FILE = "galaxy_7days.json.gz"
MONTH_FILE = "galaxy_1month.json.gz"
FULL_FILE = "galaxy.json.gz"
WEEK_REACH = timedelta(days=6)
MONTH_REACH = timedelta(days=31)
# Spansh makes its files once a night, a day apart give or take an hour or
# two (top of this file). Files made less than SAME_NIGHT after the last
# update's are that night's. The 1-day file follows on from the last update
# when it was made no more than NEXT_NIGHT after it; later, a night was missed.
# The 7-day file is taken on the sixth night after the last 7-day or bigger
# file: SWEEP_AFTER or more after it.
SAME_NIGHT = timedelta(hours=12)
NEXT_NIGHT = timedelta(hours=36)
SWEEP_AFTER = timedelta(days=5, hours=12)
# How far back a file given by hand may be from the last update: a day less
# than it spans. Other files (the whole galaxy, or another name) are not held
# to it.
REACH = {DAY_FILE: timedelta(0), WEEK_FILE: WEEK_REACH, MONTH_FILE: MONTH_REACH}
# catch-up starts, unless told otherwise, two days before the file the galaxy
# was imported from was made. Its saved file is named for that day.
CATCH_UP_SPARE = timedelta(days=2)
CATCH_UP_PREFIX = "galaxy_since_"
NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")

# The update's own exit code for "could not connect to the database".
EXIT_NO_CONNECTION = 3

LAST_RUN_SQL = (
    "SELECT r.run_state, "
    "to_char(coalesce(r.completed_at, r.started_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'), "
    "coalesce(r.scope_contract->>'file', ''), coalesce(r.scope_contract->>'systems_read', ''), "
    "coalesce(r.scope_contract->>'changed', ''), coalesce(r.scope_contract->>'new', '') "
    "FROM v3_source.source_run r WHERE r.acquisition_kind = 'DELTA' "
    "ORDER BY r.started_at DESC LIMIT 1"
)
# When the file of the last finished update was made, or before the first
# update, the file the galaxy was imported from: everything Spansh had changed
# up to then is in the database.
COVERED_SQL = (
    "SELECT coalesce(to_char(max(r.effective_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'), '') "
    "FROM v3_source.source_run r WHERE r.acquisition_kind IN ('DELTA', 'BULK_SNAPSHOT') "
    "AND r.run_state = 'SUCCEEDED'"
)
# The same, leaving out updates that took a 1-day file: when the last file
# that reaches back a week or more was made (a 7-day or 32-day file, a
# catch-up, or the import).
SWEPT_SQL = (
    "SELECT coalesce(to_char(max(r.effective_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'), '') "
    "FROM v3_source.source_run r WHERE r.acquisition_kind IN ('DELTA', 'BULK_SNAPSHOT') "
    "AND r.run_state = 'SUCCEEDED' AND coalesce(r.scope_contract->>'file', '') <> '%s'" % DAY_FILE
)
# When the whole-galaxy file the galaxy was imported from was made.
IMPORTED_SQL = (
    "SELECT coalesce(to_char(max(r.effective_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD'), '') "
    "FROM v3_source.source_run r WHERE r.acquisition_kind = 'BULK_SNAPSHOT' AND r.run_state = 'SUCCEEDED'"
)
WAITING_SQL = "SELECT count(*) FROM v3_state.rescore_queue"
# When reach was last worked out afresh (migration 028; the Pi).
REACH_SQL = (
    "SELECT to_char(worked_out_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'), anchors, systems, within_250 "
    "FROM v3_state.reach_log ORDER BY reach_id DESC LIMIT 1"
)
# How far Find's facts for each system have got (migration 031): the last fill.
FACTS_SQL = (
    "SELECT f.version, to_char(f.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'), "
    "coalesce(to_char(f.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'), ''), f.systems, "
    "(SELECT count(*) FROM v3_state.system_reach) "
    "FROM v3_state.economy_facts_fill f ORDER BY f.fill_id DESC LIMIT 1"
)
# Find's ranked lists across the band (migration 033): the set searches read.
LISTS_SQL = (
    "SELECT b.version, to_char(b.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'), b.depth, "
    "(SELECT count(*) FROM v3_state.economy_top t WHERE t.build_id = b.build_id) "
    "FROM v3_state.economy_top_build b WHERE b.is_current"
)
# Haul's markets (migration 034): the last run, and whether any run has read
# the whole stations file.
MARKETS_SQL = (
    "SELECT to_char(f.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'), f.stations_read, "
    "f.stations_written, coalesce(to_char(f.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'), ''), "
    "(SELECT count(*) FROM v3_state.haul_market_station), "
    "(SELECT count(*) FROM v3_state.haul_market_fill WHERE finished_at IS NOT NULL) "
    "FROM v3_state.haul_market_fill f ORDER BY f.fill_id DESC LIMIT 1"
)
# On how many nights Haul's markets were cut off since a run last read the
# whole stations file, and when that run was.
MARKETS_CUT_SQL = (
    "SELECT count(DISTINCT (f.started_at AT TIME ZONE 'UTC')::date), "
    "coalesce(to_char(max(w.started_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD'), '') "
    "FROM (SELECT max(started_at) AS started_at FROM v3_state.haul_market_fill WHERE finished_at IS NOT NULL) w "
    "LEFT JOIN v3_state.haul_market_fill f ON f.started_at > coalesce(w.started_at, '-infinity')"
)
# What the database accepts from a local client. Names and methods only.
RULES_SQL = (
    "SELECT type, array_to_string(database, ','), array_to_string(user_name, ','), "
    "coalesce(address, ''), auth_method FROM pg_hba_file_rules WHERE error IS NULL ORDER BY rule_number"
)


# Spansh makes its files once a night, each night at another time, and may leave
# out a night. Two nights left out and the third one late is still under this.
STANDS_STILL_AFTER = timedelta(days=3, hours=12)
# One night that is cut off is made good by the next. This many in a row are not.
MARKETS_CUT_NIGHTS = 3
# The Find-row update switched off: the night from which a `run` counts as failed.
SCORES_OFF_NIGHTS = 3


class UpdateError(Exception):
    """Something went wrong; the message says what, in plain words."""


say = fetch.say


def right_now() -> datetime:
    return datetime.now(timezone.utc)


class Settings:
    def __init__(self, environ: Optional[Dict[str, str]] = None,
                 conf: Optional[Dict[str, str]] = None) -> None:
        environ = dict(os.environ if environ is None else environ)
        conf = fetch.read_conf(HERE / "deploy.conf") if conf is None else conf
        values = {key: environ.get(key, conf.get(key, default))
                  for key, default in DEFAULTS.items()}
        self.directory = Path(values["EDFINDER_GALAXY_DIR"])
        self.source = values["EDFINDER_GALAXY_SOURCE"].strip()
        if not self.source.startswith(("https://", "http://")) or not self.source.endswith("/"):
            raise UpdateError("EDFINDER_GALAXY_SOURCE: %r is not a folder address ending in /"
                              % self.source)
        # A fixed file, or None to choose (see the top of this file).
        self.url: Optional[str] = values["EDFINDER_GALAXY_URL"].strip() or None
        if self.url is not None and (not self.url.startswith(("https://", "http://"))
                                     or not fetch.file_name(self.url)):
            raise UpdateError("EDFINDER_GALAXY_URL: %r is not a file address" % self.url)
        self.db_container = values["EDFINDER_DB_CONTAINER"]
        self.db_user = values["EDFINDER_DB_USER"]
        self.db_name = values["EDFINDER_DB_NAME"]
        self.project = values["EDFINDER_PROJECT"]
        self.network = values["EDFINDER_NETWORK"]
        for key, value in (("EDFINDER_DB_CONTAINER", self.db_container),
                           ("EDFINDER_DB_USER", self.db_user),
                           ("EDFINDER_DB_NAME", self.db_name),
                           ("EDFINDER_PROJECT", self.project),
                           ("EDFINDER_NETWORK", self.network)):
            if not NAME.match(value):
                raise UpdateError("%s: %r is not a plain name" % (key, value))
        # The image the run's steps use, fixed at the first step (see pinned_image).
        self.pinned_image: Optional[str] = None
        self.connect = values["EDFINDER_GALAXY_CONNECT"]
        if self.connect not in ("auto", "local", "app"):
            raise UpdateError("EDFINDER_GALAXY_CONNECT must be auto, local or app")
        self.api_env_file = values["EDFINDER_API_ENV_FILE"]
        if values["EDFINDER_GALAXY_SCORES"] not in ("on", "off"):
            raise UpdateError("EDFINDER_GALAXY_SCORES must be on or off")
        self.scores = values["EDFINDER_GALAXY_SCORES"] == "on"
        self.state_directory = Path(values["EDFINDER_REFRESH_DIR"])
        stop = values["EDFINDER_MARKETS_STOP_AT"].strip()
        if not re.match(r"^([01][0-9]|2[0-3]):[0-5][0-9]$", stop):
            raise UpdateError("EDFINDER_MARKETS_STOP_AT: %r is not a time like 04:15" % stop)
        self.markets_stop_at = stop

    def path(self, name: str) -> Path:
        return self.directory / name

    @property
    def usual_file(self) -> str:
        """The file to look for on disk when the file the last update applied is
        not here."""
        return fetch.file_name(self.url) if self.url else WEEK_FILE

    @property
    def record(self) -> Path:
        return self.directory / "last-applied.json"

    @property
    def scores_off_record(self) -> Path:
        """The nights on which `run` found the Find-row update switched off, since it was last on."""
        return self.directory / "find-rows-off.json"

    @property
    def markets_record(self) -> Path:
        """The last night that kept Haul's markets, and the nights since with no time for it."""
        return self.state_directory / "markets-nights.json"

    @property
    def api_container(self) -> str:
        return self.project + "-api"

    @property
    def psql(self) -> List[str]:
        return ["docker", "exec", "-i", self.db_container, "psql", "-X",
                "-U", self.db_user, "-d", self.db_name]


def docker(*args: str, timeout: float = 60) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(["docker", *args], stdin=subprocess.DEVNULL,
                              capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise UpdateError("docker could not be run: %s" % error) from error


# A deploy replaces the API container: the old one is removed and the new one
# made, so for a few seconds there is no container by that name. A step of the
# update that asks then must not give up (it used to, and ended the whole run).
IMAGE_WAIT_SECONDS = 300
IMAGE_PAUSE_SECONDS = 5


def live_image(settings: Settings) -> str:
    """The image the live API container is running. When there is no such
    container, waits for it (a deploy may be replacing it) for up to
    IMAGE_WAIT_SECONDS before giving up."""
    deadline = time.monotonic() + IMAGE_WAIT_SECONDS
    told = False
    while True:
        done = docker("inspect", "--format", "{{.Config.Image}}", settings.api_container)
        image = done.stdout.strip()
        if done.returncode == 0 and image:
            return image
        if time.monotonic() >= deadline:
            raise UpdateError(
                "the live API container (%s) was not found, so there is no image to run the "
                "update from. Is the app deployed on this machine?" % settings.api_container)
        if not told:
            say("The live API container (%s) is not there; a deploy may be replacing it. "
                "Waiting up to %d s for it ..." % (settings.api_container, IMAGE_WAIT_SECONDS))
            told = True
        time.sleep(IMAGE_PAUSE_SECONDS)


def pinned_image(settings: Settings) -> str:
    """The image for every step of this run: the live one when the first step
    starts. A deploy between two steps then changes nothing for the steps
    that follow, so one run is never made of two versions."""
    if settings.pinned_image is None:
        settings.pinned_image = live_image(settings)
    return settings.pinned_image


def published(version: Dict[str, Any]) -> Optional[datetime]:
    """When Spansh made the file (its Last-Modified time), or None."""
    try:
        when = email.utils.parsedate_to_datetime(version.get("modified") or "")
    except (TypeError, ValueError):
        return None
    if when is None or when.tzinfo is None:
        return None
    return when


def made_at(version: Dict[str, Any]) -> Optional[str]:
    """Spansh's Last-Modified time for the file, as an ISO time with a zone."""
    when = published(version)
    return when.isoformat() if when else None


def when_text(when: datetime) -> str:
    return when.astimezone(timezone.utc).strftime("%d %b %Y %H:%M UTC")


def query(settings: Settings, statement: str) -> List[List[str]]:
    try:
        done = subprocess.run([*settings.psql, "-At", "-F", "|", "-c", statement],
                              stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise UpdateError("psql could not be run: %s" % error) from error
    if done.returncode != 0:
        raise UpdateError("psql reported an error: %s" % done.stderr.strip()[-300:])
    return [line.split("|") for line in done.stdout.strip().splitlines() if line]


def thousands(text: str) -> str:
    return "{:,}".format(int(text)) if text.isdigit() else text


def describe(rows: List[List[str]]) -> str:
    if not rows or len(rows[0]) != 6:
        return "No galaxy update has been recorded yet."
    state, when, name, read, changed, new = rows[0]
    outcome = {"SUCCEEDED": "finished", "PARTIAL": "stopped at its limit", "RUNNING": "is running",
               "FAILED": "FAILED"}.get(state, state)
    return "Last update: %s UTC, %s (%s). %s systems read, %s changed, %s new." % (
        when, outcome, name or "file unknown", read or "?", changed or "?", new or "?")


def covered_until(settings: Settings) -> Optional[datetime]:
    """When the file of the last finished update (or the import) was made, or None."""
    return _made(settings, COVERED_SQL)


def swept_until(settings: Settings) -> Optional[datetime]:
    """When the last file reaching back a week or more that was applied was made, or None."""
    return _made(settings, SWEPT_SQL)


def _made(settings: Settings, statement: str) -> Optional[datetime]:
    rows = query(settings, statement)
    text = rows[0][0] if rows and rows[0] else ""
    if not text:
        return None
    try:
        return datetime.strptime(text, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
    except ValueError:
        raise UpdateError("the database gave an unexpected time for the last update: %r" % text) from None


def applied_here(settings: Settings, version: Dict[str, Any]) -> bool:
    """True when the last update on this machine applied exactly this file."""
    return (fetch.read_record(settings.record).get("applied") == version
            and fetch.have_version(settings.path(fetch.file_name(version["url"])), version))


def choose(settings: Settings) -> Tuple[str, Dict[str, Any], bool]:
    """Which Spansh file to take: its address, its version, and whether it has
    already been applied (so there is nothing new). See the top of this file."""
    if settings.url:
        version = fetch.remote_version(settings.url)
        return settings.url, version, applied_here(settings, version)
    week_url, day_url = settings.source + WEEK_FILE, settings.source + DAY_FILE
    week = fetch.remote_version(week_url)
    day = one_day_file(settings, day_url)
    # A file this machine has applied brings nothing new, however the database
    # dates it: the database dates a run by the first time its content was applied.
    week_applied = applied_here(settings, week)
    if week_applied and day is None:
        return week_url, week, True
    made = published(week)
    if made is None:
        raise UpdateError("Spansh did not say when its 7-day file was made, so there is no "
                          "telling whether it reaches back far enough. Nothing was changed.")
    last = covered_until(settings)
    if last is None:
        raise UpdateError(
            "this database records neither an import of the whole galaxy nor a finished "
            "galaxy update, so there is no telling how far back the first update has to reach. "
            "Apply a first file by hand with EDFINDER_GALAXY_URL (see the top of "
            "galaxy_update.py). Nothing was changed.")
    week_new = not week_applied and made - last > SAME_NIGHT
    made_day = published(day) if day is not None else None
    why = ""
    if made_day is not None and SAME_NIGHT < made_day - last <= NEXT_NIGHT:
        # Tonight's 1-day file follows on from the last update.
        if not week_new:
            return day_url, day, False
        swept = swept_until(settings)
        if swept is not None and made - swept < SWEEP_AFTER:
            return day_url, day, False
        if swept is None:
            why = "No 7-day or bigger file has been applied yet."
        else:
            why = ("The last 7-day or bigger file applied was Spansh's of %s, six or more "
                   "nights ago." % when_text(swept))
        why += (" Taking the 7-day file tonight instead of the 1-day one, to fill any gap "
                "between the 1-day files.")
    elif made_day is not None and made_day - last > NEXT_NIGHT:
        # A night was missed: the 1-day file would leave it out.
        if not week_new:
            raise UpdateError(
                "Spansh's new 1-day file does not follow on from the last update (its files of "
                "%s): a night was missed in between. Its 7-day file, which would cover that "
                "night, is not new yet. Nothing was changed; a run after Spansh publishes its "
                "next 7-day file takes that." % when_text(last))
        why = ("The last update applied Spansh's files of %s, more than a day and a half before "
               "tonight's, so a night was missed. Taking the 7-day file instead of the 1-day "
               "one." % when_text(last))
    if not week_new:
        return week_url, week, True
    if made - last <= WEEK_REACH:
        if why:
            say(why)
        return week_url, week, False
    month_url = settings.source + MONTH_FILE
    month = fetch.remote_version(month_url)
    made = published(month)
    if made is not None and made - last <= MONTH_REACH:
        say("The last update applied Spansh's files of %s, more than 6 days ago. "
            "Taking the 32-day file instead of the 7-day one." % when_text(last))
        return month_url, month, False
    raise UpdateError(
        "the galaxy was last brought up to date with Spansh's files of %s, more than 31 days "
        "ago. Spansh's 32-day file no longer reaches back that far; only its whole-galaxy file "
        "does. Run: python3 galaxy_update.py catch-up. Nothing was changed." % when_text(last))


def one_day_file(settings: Settings, url: str) -> Optional[Dict[str, Any]]:
    """Spansh's 1-day file, or None when this machine has applied it already or
    Spansh could not be asked about it (the 7-day file is enough on its own)."""
    try:
        version = fetch.remote_version(url)
    except fetch.RefreshError as error:
        say("Going by Spansh's 7-day file alone: asking about its 1-day file failed (%s)." % error)
        return None
    return None if applied_here(settings, version) else version


def check_reach(settings: Settings, url: str, version: Dict[str, Any]) -> None:
    """Refuse a file given by hand that does not reach back to the last update
    (or the import): applying it would leave out, for good, what Spansh changed
    in between."""
    name = fetch.file_name(url)
    if name not in REACH:
        return
    made, last = published(version), covered_until(settings)
    if last is None:
        return
    if made is None:
        raise UpdateError("Spansh did not say when %s was made, so there is no telling whether "
                          "it reaches back far enough. Nothing was changed." % name)
    if made - last > REACH[name]:
        raise UpdateError(
            "%s was made %s, but the galaxy was last brought up to date with Spansh's files of "
            "%s: it does not reach back that far, so what Spansh changed in between would be "
            "left out for good. Leave EDFINDER_GALAXY_URL empty to let the update choose, or "
            "run: python3 galaxy_update.py catch-up. Nothing was changed."
            % (name, when_text(made), when_text(last)))


def file_on_disk(settings: Settings) -> Optional[str]:
    """The Spansh file here that the last update applied, else the usual one, if present."""
    names = []
    applied = fetch.read_record(settings.record).get("applied")
    if isinstance(applied, dict) and isinstance(applied.get("url"), str):
        names.append(fetch.file_name(applied["url"]))
    names.append(settings.usual_file)
    for name in names:
        if name and NAME.match(name) and settings.path(name).is_file():
            return name
    return None


def tidy(settings: Settings, keep: str) -> None:
    """Remove the other files of recent changes: only the one just applied is kept."""
    for name in (DAY_FILE, WEEK_FILE, MONTH_FILE):
        if name == keep:
            continue
        for path in (settings.path(name), settings.path(name + ".version"),
                     settings.path(name + ".part")):
            try:
                path.unlink()
            except FileNotFoundError:
                pass


def connection_rules(settings: Settings) -> List[str]:
    """How the database lets local clients in, for a failed connection."""
    try:
        rows = query(settings, RULES_SQL)
    except UpdateError:
        return []
    return ["    %-6s database=%s user=%s address=%s method=%s" % tuple(row)
            for row in rows if len(row) == 5]


# What each command runs inside the container: the module, its mode, and
# whether it reads the Spansh file. The Find-row update works from the database.
JOBS = {
    "check": ("spansh_delta.apply", "check", True),
    "run": ("spansh_delta.apply", "apply", True),
    "score": ("spansh_delta.find_rows", "apply", False),
    "reach": ("spansh_delta.reach", "rebuild", False),
    # Read only: times the planner's rules on a sample of the database.
    "speed-trial": ("spansh_delta.speed_trial", "run", False),
    # Read only: Find rows built from the galaxy tables alone, compared with
    # the stored ones, for a sample of the database.
    "check-find-rows": ("spansh_delta.find_rows", "check", False),
    # These read the file as it downloads: they are given its address.
    "check-parents": ("spansh_delta.parents", "check", True),
    "fill-parents": ("spansh_delta.parents", "apply", True),
    # The first half of catch-up: saves the changed systems into this folder.
    "catch-up-save": ("spansh_delta.recent", "save", True),
    # Haul's markets, from the state refresh's stations file.
    "markets": ("spansh_delta.haul_markets", "apply", True),
}
# Jobs that read the file as it downloads, and the ones that write here: the
# Find-row update and the work on reach keep a small note from one night to
# the next, of a count they do not trust yet (spansh_delta/far_fewer.py).
FROM_ADDRESS = ("spansh_delta.parents", "spansh_delta.recent")
KEEPS_NOTES = ("score", "reach")
WRITES_HERE = ("catch-up-save",) + KEEPS_NOTES
# Jobs that read the state refresh's folder rather than this update's.
FROM_STATE_FOLDER = ("markets",)


def job_name(command_name: str) -> str:
    return MARKETS_JOB_NAME if command_name == "markets" else JOB_NAME


def to_the_database(settings: Settings, route: str) -> List[str]:
    """How a job's container gets to the database."""
    if route == "local":
        # Share the database container's network and connect as a local client.
        return ["--network", "container:" + settings.db_container,
                "--env", "PGHOST=127.0.0.1", "--env", "PGPORT=5432",
                "--env", "PGUSER=" + settings.db_user, "--env", "PGDATABASE=" + settings.db_name]
    # Join the app's network and use the API's own connection settings.
    return ["--network", settings.network, "--env-file", settings.api_env_file,
            "--env", "EDFINDER_GALAXY_USE_DATABASE_URL=1"]


def job_command(settings: Settings, route: str, image: str, command_name: str,
                version: Dict[str, Any], limit: Optional[int], name: Optional[str],
                extra: Tuple[str, ...] = ()) -> List[str]:
    module, mode, reads_file = JOBS[command_name]
    # --init: a small first process in the container passes signals on.
    # Python as the container's first process ignores the polite stop signal,
    # so when systemd stopped this job (its time limit, or by hand) the job's
    # container went on working on its own, holding the name and the lock.
    command = ["docker", "run", "--rm", "--init", "--name", job_name(command_name), *to_the_database(settings, route)]
    if command_name in KEEPS_NOTES:
        command += ["--env", "EDFINDER_GALAXY_NOTES=/data"]
    command += [
        "--env", "PYTHONDONTWRITEBYTECODE=1", "--env", "PYTHONUNBUFFERED=1",
        "--volume", "%s:/data%s" % (
            settings.state_directory if command_name in FROM_STATE_FOLDER else settings.directory,
            "" if command_name in WRITES_HERE else ":ro"),
        "--security-opt", "no-new-privileges:true", "--pids-limit", "256",
        image, "python", "-m", module, mode,
    ]
    if reads_file:
        if not name:
            raise UpdateError("no Spansh file was given for the %s" % command_name)
        command.append(name if module in FROM_ADDRESS else "/data/" + name)
    command += list(extra)
    when = made_at(version) if module == "spansh_delta.apply" else None
    if when:
        command += ["--made-at", when]
    if limit is not None:
        command += ["--limit", str(limit)]
    return command


def run_job(settings: Settings, command_name: str, version: Dict[str, Any],
            limit: Optional[int], name: Optional[str] = None, extra: Tuple[str, ...] = ()) -> int:
    image = pinned_image(settings)
    routes = ["local", "app"] if settings.connect == "auto" else [settings.connect]
    code = 1
    for position, route in enumerate(routes):
        name_in_use = job_name(command_name)
        if docker("inspect", "--format", "{{.State.Status}}", name_in_use).returncode == 0:
            raise UpdateError(
                "a container named %s already exists: another run is going on, or one was "
                "left behind. Look with: docker ps -a --filter name=%s" % (name_in_use, name_in_use))
        if route == "app" and not os.path.isfile(settings.api_env_file):
            raise UpdateError("the API's settings file %s was not found" % settings.api_env_file)
        say("Running the %s from %s ..." % (
            {"run": "update", "score": "Find-row update", "reach": "work on reach",
             "speed-trial": "speed trial",
             "check-find-rows": "check of Find rows",
             "fill-parents": "fill-in of parents",
             "catch-up-save": "first half of the catch-up",
             "markets": "markets"}.get(command_name, "check"), image)
            if position == 0 else
            "The database did not accept a local client. Trying the app's own connection "
            "settings instead ...")
        try:
            code = subprocess.run(
                job_command(settings, route, image, command_name, version, limit, name, extra),
                stdin=subprocess.DEVNULL).returncode
        except OSError as error:
            raise UpdateError("docker could not be run: %s" % error) from error
        if code != EXIT_NO_CONNECTION:
            return code
    rules = connection_rules(settings)
    if rules:
        say("For reference, the database's rules for who may connect (no secrets):")
        for line in rules:
            say(line)
    return code


def minutes_until(stop_at: str, now: datetime) -> float:
    """Minutes from ``now`` until today's ``stop_at`` (HH:MM, UTC); 0 once it
    has passed."""
    hour, minute = (int(part) for part in stop_at.split(":"))
    now = now.astimezone(timezone.utc)
    stop = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    return max(0.0, (stop - now).total_seconds() / 60)


def no_time_for_markets(settings: Settings, today: date) -> int:
    """The state refresh ended too late for them. Once is said and no more:
    the next night makes up for it. But nothing has been kept since, also not
    how the factions change, so a second night in a row is a failed run."""
    say("Haul's markets: it is past %s UTC, so there is no time before the galaxy update. "
        "Nothing done tonight; the next night carries on." % settings.markets_stop_at)
    record = fetch.read_record(settings.markets_record)
    day = today.isoformat()
    if record.get("ran") == day:
        return 0  # they were kept last night, and this is a run by hand
    kept = record.get("no_time")
    nights = [str(one) for one in kept] if isinstance(kept, list) else []
    if day not in nights:
        nights.append(day)
        fetch.write_record(settings.markets_record, {**record, "no_time": nights})
    if len(nights) < 2:
        return 0
    say("FAILED: Haul's markets and the factions' history have been left out for %d nights in a row, "
        "because the state refresh ended too late. The page shows them as they were on the last night "
        "that kept them." % len(nights))
    return 1


def markets_cut_off(settings: Settings) -> int:
    """Whether the runs are cut off night after night. Each starts at the top of
    the file, so what stands near its end is then never read."""
    try:
        rows = query(settings, MARKETS_CUT_SQL)
    except UpdateError as error:
        say("Whether the markets reach the end of the file could not be asked: %s" % error)
        return 0
    if not rows or len(rows[0]) != 2 or not rows[0][0].isdigit() or int(rows[0][0]) < MARKETS_CUT_NIGHTS:
        return 0
    nights, whole = rows[0]
    say("FAILED: Haul's markets have not reached the end of Spansh's file on any of the last %s nights%s. They "
        "stop at %s UTC. Stations near the end keep old prices, and ones that are gone are still listed. To give "
        "the markets more time, put a later time in %s, for example EDFINDER_MARKETS_STOP_AT=05:00. The galaxy "
        "update waits for them." % (
            nights, " (the last time was the night of %s)" % whole if whole else "", settings.markets_stop_at,
            HERE / "deploy.conf"))
    return 1


def stands_still(what: str, made: Optional[datetime], now: datetime) -> int:
    """Say so when Spansh has made no new file for days: 1, and an email follows.
    Until then a night with nothing new is a good one."""
    if made is None or now - made <= STANDS_STILL_AFTER:
        return 0
    say("FAILED: Spansh has made no new %s since %s, %d days ago. ED-Finder goes by what it said then. "
        "There is nothing to do on this machine: the first run after Spansh's next file puts it right."
        % (what, when_text(made), (now - made).days))
    return 1


def state_files_stand_still(settings: Settings, now: datetime) -> int:
    """The same for the files that the state refresh loaded last. Said here and not
    by the refresh itself: the markets are not kept after a refresh that failed."""
    loaded = fetch.read_record(settings.state_directory / "last-load.json").get("loaded")
    files = [one for one in loaded if isinstance(one, dict) and one.get("url")] if isinstance(loaded, list) else []
    return max([stands_still(fetch.file_name(one["url"]), published(one), now) for one in files], default=0)


def cmd_markets(settings: Settings, now: Optional[datetime] = None) -> int:
    """Keep Haul's markets, and say what has stood still for days."""
    now = (now or right_now()).astimezone(timezone.utc)
    code = keep_markets(settings, now)
    still = state_files_stand_still(settings, now)
    return code or still


def keep_markets(settings: Settings, now: datetime) -> int:
    """Keep Haul's markets from the state refresh's stations file, until the
    stop time."""
    folder = settings.state_directory
    stations = folder / STATIONS_FILE
    if not stations.is_file():
        say("Haul's markets: there is no %s in %s yet; the state refresh downloads it. "
            "Nothing done." % (STATIONS_FILE, folder))
        return 0
    minutes = minutes_until(settings.markets_stop_at, now)
    if minutes < 1:
        return no_time_for_markets(settings, now.date())
    with open(folder / "markets.lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise UpdateError("Haul's markets are already being kept by another run") from None
        os.chmod(folder, 0o755)
        os.chmod(stations, 0o644)
        version = fetch.read_record(folder / (STATIONS_FILE + ".version"))
        extra: Tuple[str, ...] = ("--minutes", "%.0f" % minutes)
        when = made_at(version)
        if when:
            extra += ("--file-modified-at", when)
        code = run_job(settings, "markets", version, None, STATIONS_FILE, extra)
        if code == 0:
            fetch.write_record(settings.markets_record, {"ran": now.date().isoformat()})
            return markets_cut_off(settings)
        return finished(code, "markets")


def make_readable(settings: Settings, name: str) -> None:
    # The update's container must be able to read the file whoever it runs as.
    os.chmod(settings.directory, 0o755)
    os.chmod(settings.path(name), 0o644)


def imported_on(settings: Settings) -> Optional[date]:
    """The day the whole-galaxy file the galaxy was imported from was made."""
    rows = query(settings, IMPORTED_SQL)
    text = rows[0][0] if rows and rows[0] else ""
    if not text:
        return None
    try:
        return datetime.strptime(text, "%Y-%m-%d").date()
    except ValueError:
        raise UpdateError("the database gave an unexpected day for the import: %r" % text) from None


def tidy_catch_up(settings: Settings) -> None:
    """Remove what an earlier catch-up saved here."""
    for path in settings.directory.glob(CATCH_UP_PREFIX + "*"):
        try:
            path.unlink()
        except FileNotFoundError:
            pass


def catch_up(settings: Settings, since: Optional[date], limit: Optional[int]) -> int:
    """Save every system Spansh has changed since a day, then apply them (see the
    top of this file). Run again after a stop, it carries on from the saved file."""
    url = settings.url or settings.source + FULL_FILE
    if since is None:
        imported = imported_on(settings)
        if imported is None:
            raise UpdateError("this database records no import of the whole galaxy, so there is "
                              "no telling which day to start from. Give one with --since YYYY-MM-DD.")
        since = imported - CATCH_UP_SPARE
        say("The galaxy was imported from Spansh's file of %s. Taking every system Spansh has "
            "changed since %s." % (imported.strftime("%d %b %Y"), since.strftime("%d %b %Y")))
    if limit is not None:
        # A trial: save from the first systems only, say what was found, keep nothing.
        trial = "%s%s.trial.json.gz" % (CATCH_UP_PREFIX, since.isoformat())
        say("Trying the first %s systems of %s. Nothing will be applied." % (format(limit, ","), url))
        try:
            return finished(run_job(settings, "catch-up-save", {}, limit, url,
                                    ("/data/" + trial, "--since", since.isoformat())), "trial")
        finally:
            for path in (settings.path(trial), settings.path(trial + ".json")):
                try:
                    path.unlink()
                except FileNotFoundError:
                    pass

    name = "%s%s.json.gz" % (CATCH_UP_PREFIX, since.isoformat())
    saved_path, about_path, from_path = (settings.path(name), settings.path(name + ".json"),
                                         settings.path(name + ".from"))
    saved = fetch.read_record(about_path) if saved_path.is_file() else {}
    version = fetch.read_record(from_path)
    made = published(version)
    if saved.get("since") == since.isoformat() and not saved.get("stopped_early") and made:
        say("Carrying on from the systems saved before: %s changed since %s, from Spansh's "
            "file of %s." % (format(saved.get("systems_saved", 0), ","),
                             since.strftime("%d %b %Y"), when_text(made)))
    else:
        tidy_catch_up(settings)
        version = fetch.remote_version(url)
        made = published(version)
        if made is None:
            raise UpdateError("Spansh did not say when %s was made, so the galaxy could not be said "
                              "to be up to date as of then. Nothing was changed." % fetch.file_name(url))
        needed = version["size"] // 4 + fetch.SPARE_BYTES
        free = shutil.disk_usage(settings.directory).free
        if free < needed:
            raise UpdateError("not enough free disk space in %s: %.1f GB free, %.1f GB needed" % (
                settings.directory, free / 1e9, needed / 1e9))
        # Which file the saved systems come from, and so when the galaxy is up to date as of.
        fetch.write_record(from_path, version)
        say("Reading %s (%.1f GB, made %s) as it downloads, and saving every system changed since "
            "%s. This takes a few hours." % (url, version["size"] / 1e9, when_text(made),
                                             since.strftime("%d %b %Y")))
        code = run_job(settings, "catch-up-save", {}, None, url,
                       ("/data/" + name, "--since", since.isoformat()))
        if code != 0:
            return finished(code, "first half of the catch-up")
        saved = fetch.read_record(about_path)
        if not saved_path.is_file() or saved.get("since") != since.isoformat():
            raise UpdateError("the first half of the catch-up ended without saving its file")
    make_readable(settings, name)
    say("Applying the %s systems saved. This takes hours." % format(saved.get("systems_saved", 0), ","))
    code = run_job(settings, "run", version, None, name,
                   ("--total", str(int(saved.get("systems_saved") or 0))))
    if code != 0:
        say("What was applied stays. Running catch-up again carries on from the saved file.")
        return finished(code, "update")
    tidy_catch_up(settings)
    say("The galaxy is now up to date with Spansh's file of %s. The saved file is removed."
        % when_text(made))
    if settings.scores:
        return finished(run_job(settings, "score", version, None), "Find-row update")
    return 0


def find_rows_switched_off(settings: Settings, today: date) -> int:
    """`run` has done its work on the galaxy, and the Find-row update is switched
    off. That is said every time, and the third night of it is a failed run: with
    nothing said, Find would stand still for good while every run ended well."""
    record = fetch.read_record(settings.scores_off_record)
    kept = record.get("nights")
    nights = [str(one) for one in kept] if isinstance(kept, list) else []
    if today.isoformat() not in nights:
        nights.append(today.isoformat())
        fetch.write_record(settings.scores_off_record, {"nights": nights})
    say("The Find-row update is switched OFF (EDFINDER_GALAXY_SCORES=off, in %s or in the environment). "
        "The galaxy is brought up to date, but Find is not: its rows, facts and lists stay as they were. "
        "This is night %d of that." % (HERE / "deploy.conf", len(nights)))
    if len(nights) < SCORES_OFF_NIGHTS:
        say("If it is off on purpose, there is nothing to do; from night %d this run counts as failed, "
            "so that it is not forgotten." % SCORES_OFF_NIGHTS)
        return 0
    say("FAILED: the Find-row update has been switched off for %d nights. Find has not been brought up to "
        "date since %s. To switch it on, make the line in %s read EDFINDER_GALAXY_SCORES=on (or take the line "
        "out: on is the usual setting). The next run then works through everything that has waited."
        % (len(nights), nights[0], HERE / "deploy.conf"))
    return 1


def find_rows_after_run(settings: Settings, version: Dict[str, Any]) -> int:
    """What `run` does for Find once the galaxy is up to date: the Find-row
    update, or the word that it is switched off."""
    if not settings.scores:
        return find_rows_switched_off(settings, right_now().astimezone(timezone.utc).date())
    try:
        settings.scores_off_record.unlink()
    except OSError:
        pass  # it was not off before
    return finished(run_job(settings, "score", version, None), "Find-row update")


def cmd_apply(settings: Settings, mode: str, limit: Optional[int],
              since: Optional[date] = None) -> int:
    settings.directory.mkdir(parents=True, exist_ok=True)
    with open(settings.directory / "lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise UpdateError("another galaxy update is already running") from None

        if mode == "score":
            # The waiting list is in the database, and so is everything the
            # Find rows are written from. No file is needed.
            return finished(run_job(settings, "score", {}, limit), "Find-row update")
        if mode == "reach":
            # Everything reach is worked out from is in the database too.
            return finished(run_job(settings, "reach", {}, None), "work on reach")
        if mode == "speed-trial":
            # Read only, from the database. Under the lock, so it never runs
            # beside a nightly update and its times are not thrown off.
            return finished(run_job(settings, "speed-trial", {}, limit), "speed trial")
        if mode == "check-find-rows":
            # Read only, from the database. Under the lock, so the rows it
            # compares are never being written by a nightly update meanwhile.
            return finished(run_job(settings, "check-find-rows", {}, limit), "check of Find rows")
        if mode == "catch-up":
            return catch_up(settings, since, limit)
        if mode in ("check-parents", "fill-parents"):
            # Read as it downloads, inside the job: nothing is kept on disk.
            url = settings.url or settings.source + FULL_FILE
            say("Reading %s as it downloads. This takes hours." % url)
            return finished(run_job(settings, mode, {}, limit, url),
                            "fill-in" if mode == "fill-parents" else "check")
        say("Asking Spansh what is new ...")
        url, version, applied = choose(settings)
        if mode == "run" and settings.url and not applied:
            check_reach(settings, url, version)
        if mode == "run" and limit is None and applied:
            say("Spansh has published nothing new since the last update. "
                + ("Looking at the waiting list ..." if settings.scores else "Nothing to apply."))
            code = find_rows_after_run(settings, version)
            return code or stands_still("galaxy file", covered_until(settings), right_now())

        name = fetch.file_name(url)
        target = settings.path(name)
        if not fetch.have_version(target, version):
            needed = version["size"] + fetch.SPARE_BYTES
            free = shutil.disk_usage(settings.directory).free
            if free < needed:
                raise UpdateError(
                    "not enough free disk space in %s: %.1f GB free, %.1f GB needed" % (
                        settings.directory, free / 1e9, needed / 1e9))
            say("Downloading %s (%.1f GB) ..." % (name, version["size"] / 1e9))
            fetch.download(version, target)
            if not fetch.have_version(target, version):
                raise UpdateError("%s is not the version Spansh offered" % name)
        make_readable(settings, name)

        code = run_job(settings, mode, version, limit, name)
        if code != 0 or mode != "run" or limit is not None:
            return finished(code, "update" if mode == "run" else "check")
        fetch.write_record(settings.record, {"applied": version})
        if not settings.url:
            tidy(settings, name)
        return find_rows_after_run(settings, version)


def finished(code: int, what: str) -> int:
    if code == EXIT_NO_CONNECTION:
        say("FAILED: the %s could not connect to the database. Nothing was changed." % what)
    elif code != 0:
        say("FAILED: the %s ended with code %d; its own messages are above." % (what, code))
    return code


def cmd_status(settings: Settings) -> int:
    say(describe(query(settings, LAST_RUN_SQL)))
    try:
        say("%s systems are on the waiting list." % query(settings, WAITING_SQL)[0][0])
    except (UpdateError, IndexError):
        say("The waiting list does not exist yet (migration 026).")
    say("The Find-row update after each update is switched %s." % ("on" if settings.scores else
        "off (EDFINDER_GALAXY_SCORES in deploy.conf)"))
    try:
        reach = query(settings, REACH_SQL)
    except UpdateError:
        reach = None
    if reach is None:
        say("Reach is not kept in this database (migration 028 has not been applied).")
    elif not reach or len(reach[0]) != 4:
        say("Reach has not been worked out yet. The Find-row update will not run until it has: "
            "python3 galaxy_update.py reach")
    else:
        when, anchors, systems, near = reach[0]
        say("Reach last worked out afresh %s UTC, from %s inhabited systems: %s systems within "
            "500 ly, %s of them within 250 ly." % (when, thousands(anchors), thousands(systems),
                                                     thousands(near)))
    try:
        facts = query(settings, FACTS_SQL)
    except UpdateError:
        facts = None
    if facts is None:
        say("Find's facts for each system are not kept in this database (migration 031 has not "
            "been applied).")
    elif not facts or len(facts[0]) != 5:
        say("Find's facts for each system: no fill has started yet. The next Find-row update starts it.")
    else:
        version, started, ended, done, in_reach = facts[0]
        say("Find's facts for each system: the fill for %s started %s UTC, %s." % (
            version, started, "finished %s UTC" % ended if ended else
            "%s of %s systems within 500 ly done so far; it carries on after each run" % (
                thousands(done), thousands(in_reach))))
    try:
        lists = query(settings, LISTS_SQL)
    except UpdateError:
        lists = None
    if lists is None:
        say("Find's lists across the band are not kept in this database (migration 033 has not "
            "been applied).")
    elif not lists or len(lists[0]) != 4:
        say("Find's lists across the band: not made yet. The Find-row update makes them after each run, "
            "once the first fill of Find's facts has finished.")
    else:
        version, written, depth, places = lists[0]
        say("Find's lists across the band: written %s UTC for %s, %s places in all (up to %s a list)." % (
            written, version, thousands(places), thousands(depth)))
    try:
        markets = query(settings, MARKETS_SQL)
    except UpdateError:
        markets = None
    if markets is None:
        say("Haul's markets are not kept in this database (migration 034 has not been applied).")
    elif not markets or len(markets[0]) != 6:
        say("Haul's markets: no run yet. They are kept straight after each state refresh.")
    else:
        started, read, written, ended, held, whole = markets[0]
        say("Haul's markets: the last run started %s UTC, read %s stations and wrote %s, and %s. "
            "%s stations held.%s" % (
                started, thousands(read), thousands(written),
                "read the whole file (finished %s UTC)" % ended if ended else
                "stopped at its time limit (the next night carries on)",
                thousands(held), "" if whole != "0" else " The first pass has not finished yet."))
    if settings.url:
        say("Each run takes %s (EDFINDER_GALAXY_URL)." % settings.url)
    else:
        say("Each run takes Spansh's 1-day file the night after the last update, its 7-day "
            "file every sixth night or after a missed night, and its 32-day file when the last "
            "update is more than 6 days old.")
    name = file_on_disk(settings)
    if name:
        noted = fetch.read_record(settings.path(name + ".version"))
        say("%s: %.1f GB, published %s" % (
            name, settings.path(name).stat().st_size / 1e9, noted.get("modified") or "unknown"))
    else:
        say("No Spansh file on disk yet.")
    return 0


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Fetch Spansh's file of recent changes to the galaxy and apply it.")
    parser.add_argument("command", choices=("check", "run", "status", "score", "reach",
                                            "speed-trial", "check-find-rows", "check-parents",
                                            "fill-parents", "catch-up", "markets"))
    parser.add_argument("--limit", type=int, default=None,
                        help="stop after this many systems (for timing a very big file); "
                             "speed-trial and check-find-rows: how many systems to take")
    parser.add_argument("--since", default=None,
                        help="catch-up: save the systems changed on or after this day (YYYY-MM-DD)")
    args = parser.parse_args(argv)
    try:
        if args.limit is not None and args.limit < 1:
            raise UpdateError("--limit must be 1 or more")
        since = None
        if args.since is not None:
            if args.command != "catch-up":
                raise UpdateError("--since is for catch-up only")
            try:
                since = date.fromisoformat(args.since)
            except ValueError:
                raise UpdateError("--since: %r is not a day like 2026-08-22" % args.since) from None
        settings = Settings()
        if args.command == "status":
            return cmd_status(settings)
        if args.command == "markets":
            if args.limit is not None:
                raise UpdateError("--limit is not for markets")
            return cmd_markets(settings)
        return cmd_apply(settings, args.command, args.limit, since)
    except (UpdateError, fetch.RefreshError) as error:
        say("FAILED: %s" % error)
        return 1


if __name__ == "__main__":
    sys.exit(main())
