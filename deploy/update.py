#!/usr/bin/env python3
# New for the Pi: 23 December 2026.
"""Bring the Raspberry Pi up to one build of ED-Finder, with one command.

    sudo python3 update.py look COMMIT FINGERPRINT   what is new in that build for
                                                     this machine. Changes nothing.
    sudo python3 update.py go COMMIT FINGERPRINT     do all of it, in the right order
    sudo python3 update.py result                    how the last one went, or how far
                                                     it is
    sudo python3 update.py check                     is this machine ready for one?
                                                     Changes nothing.

COMMIT and FINGERPRINT come together, as one line to copy: GitHub works them out
for every finished build ("images", at the end), and so does

    python3 update.py commands COMMIT                on any machine

One fingerprint holds everything that is fetched: every file under deploy/ and
every migration in that commit, and the three images built from it. This script
fetches them, works the fingerprint out again, and stops before it touches
anything if a single byte is different. If this script itself is another one in that
build, that one does the work: it is under the same fingerprint.

WHAT "go" DOES, in this order. Each step is left out where there is nothing to do.

  1. Fetches the images, so that a build that cannot be fetched changes nothing.
  2. A fresh small backup, if a migration is to come.
  3. The migrations that are missing, by number.
  4. The clean-up settings of the big tables, if they have changed.
  5. The listener, if its program or its start-up file has changed. If the new one
     does not stay well, the old one is put back.
  6. The site, by edfinder_deploy.py: tried beside the live site first, and the old
     build put back if the new one fails.
  7. The other scripts and systemd units.
  8. New timers are switched on; the network check starts afresh if it changed.

The scripts come after the site, because the nightly ones run programs that are
inside the site's image: if an update stops at the site, last night's scripts and
last night's site still belong together.

WHEN IT STOPS HALF WAY (an error, a power cut, no internet): give the same
command again. Nothing is written down about how far it came, because that could be
wrong. Every step is known by a look at the thing itself: a migration by what it
makes in the database, a script by its contents, the site and the listener by the
build they run. So what is there is left alone and the rest is done. The one thing
a look cannot tell (a timer that was put in place and not switched on yet, a
listener that was being replaced) is written down before it begins, in pending.json.
A migration is one transaction: it is there or it is not.

WHAT IT NEVER DOES. It starts nothing heavy and nothing beside a nightly job. It
never touches the containers of the database, the cache and the tunnel, and never
restarts the Pi: when a build needs one of those, it says so at the end, as a step
of its own. It does not change deploy.conf, or anything with a password in it. A
file that is not on this machine is only put there if the file itself says it is
new for the Pi ("# New for the Pi: ...").

"go" runs in the background (systemd), and shows what it does as it does it. If the
window closes, it goes on; "result" shows the same.

Settings come from the environment, then from deploy.conf in the tools' folder, then
from the defaults below. Standard library only; needs Python 3.9 or newer, and root.
"""
from __future__ import annotations

import argparse
import fcntl
import gzip
import hashlib
import http.client
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Dict, List, NamedTuple, Optional, Sequence, Set, Tuple

DEFAULTS: Dict[str, str] = {
    # Where the scripts, compose files and deploy.conf are, and systemd's units.
    "EDFINDER_TOOLS_DIR": "/opt/edfinder",
    "EDFINDER_UNITS_DIR": "/etc/systemd/system",
    # This script's own folder: what it fetched, what it replaced, and how it went.
    "EDFINDER_UPDATE_DIR": "/var/lib/edfinder-update",
    # A commit's files in one archive.
    "EDFINDER_UPDATE_ARCHIVE": "https://codeload.github.com/brianstewart377-rgb/ed-finder-reborn/tar.gz/%s",
    "EDFINDER_API_REPOSITORY": "ghcr.io/brianstewart377-rgb/ed-finder-reborn/api",
    "EDFINDER_WEB_REPOSITORY": "ghcr.io/brianstewart377-rgb/ed-finder-reborn/web",
    "EDFINDER_EDDN_REPOSITORY": "ghcr.io/brianstewart377-rgb/ed-finder-reborn/eddn",
    "EDFINDER_LISTENER": "edfinder-eddn",
    # The listener says it is well as soon as it listens, before it has written
    # anything. So it has to go on saying so for this many seconds, without having
    # been started again by Docker meanwhile (it stops itself when it cannot write).
    # It has four times as long to get there.
    "EDFINDER_LISTENER_STEADY_SECONDS": "45",
    # The deploy tool's: the site's address on this machine, and its records.
    "EDFINDER_LIVE_BIND": "127.0.0.1:58080",
    "EDFINDER_STATE_DIR": "/var/lib/edfinder-deploy",
    "EDFINDER_BACKUP_DIR": "/var/backups/edfinder",
    # No migration without a full backup at least this young. They are weekly.
    "EDFINDER_UPDATE_BACKUP_DAYS": "8",
    "EDFINDER_DB_CONTAINER": "edfinder-v3-phase4c-full-20260827_r5-postgres",
    "EDFINDER_DB_USER": "edfinder_v3",
    "EDFINDER_DB_NAME": "edfinder_v3_phase4c_full_20260827_r5",
}

COMMIT = re.compile(r"^[0-9a-f]{40}$")
FINGERPRINT = re.compile(r"^[0-9a-f]{64}$")
NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
REVISION = '{{index .Config.Labels "org.opencontainers.image.revision"}}'

# -- which file goes where ------------------------------------------------------------
UNIT = re.compile(r"^deploy/(edfinder-[a-z-]+\.(?:service|timer))$")
SCRIPT = re.compile(r"^deploy/([a-z_]+\.py)$")
MIGRATION = re.compile(r"^sql/v3/migrations/([0-9]{3})_[a-z0-9_]+\.sql$")
MYSELF = "deploy/update.py"
LISTENER_FILE = "deploy/pi/eddn.yml"
CLEANUP = "deploy/pi/cleanup-settings.sql"
# What the site is started by goes in just before the site; the rest just after.
SITE_FILES = ("deploy/edfinder_deploy.py", "deploy/compose.yml")
# Containers that this never touches, and what each is called.
OWN_STEP = {"deploy/pi/postgres.yml": "the database", "deploy/pi/redis.yml": "the cache",
            "deploy/pi/tunnel.yml": "the tunnel"}
# This machine's own settings: never compared, never replaced.
NOT_LOOKED_AT = ("deploy/pi/deploy.conf", "deploy/pi/by-hand.md")
BY_HAND = "deploy/pi/by-hand.md"
# A file that is not on this machine is left out, unless it says that it is new. The
# ones from before that line are named, for the same reason as EARLIER below.
NEW_FOR_THE_PI = re.compile(rb"^# New for the Pi: ", re.MULTILINE)
ALSO_NEW = ("restore.py", "edfinder-backup-again.service", "edfinder-backup-again.timer", "edfinder-find-warmup.timer")

# -- the migrations -------------------------------------------------------------------
# A migration says in its heading how to see that it is in the database: a line
# "-- Seen by:", and under it a question that the database answers with yes or no.
# The ones written before that are here, because the owner holds commands with those
# files' own fingerprints. Everything before the first of them is taken to be there,
# and the last of that is looked for.
SEEN_BY = re.compile(r"^-- Seen by:\n((?:--   .*\n)+)", re.MULTILINE)
TABLE = "to_regclass('%s') IS NOT NULL"
COLUMN = ("EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('%s') AND attname = '%s' "
          "AND NOT attisdropped)")
FIRST_MIGRATION = 40
BEFORE_IT = ("039", COLUMN % ("v3_private.haul_carrier", "cargo_capacity_t"))
EARLIER = {
    "040": TABLE % "v3_private.haul_commander_ship",
    "041": TABLE % "v3_private.haul_build_removed",
    "042": TABLE % "v3_observe.body_flags_current",
    "043": TABLE % "v3_private.commander_position",
    "044": "%s AND %s" % (COLUMN % ("v3_private.haul_system_claim", "journal_fid"),
                          COLUMN % ("v3_private.haul_site_reading", "journal_fid")),
    "045": TABLE % "v3_private.system_note",
    "046": "%s AND %s" % (TABLE % "v3_private.trip", COLUMN % ("v3_private.haul_carrier", "jump_told_at")),
    "047": TABLE % "v3_private.colony_plan",
    "048": "%s AND %s" % (TABLE % "v3_state.faction_reading", TABLE % "v3_private.faction_watch"),
    "049": "%s AND %s" % (TABLE % "v3_identity.invite", COLUMN % ("v3_identity.oauth_login_state", "bring_account")),
    "050": TABLE % "v3_private.haul_build_share",
    # It makes nothing new: it puts a wider rule in the place of the one that was
    # there. So the rule itself is read.
    "052": "EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('v3_observe.economies_bounded(jsonb)') "
           "AND prosrc LIKE '%jsonb_array_length(economies) <= 16%')",
    "053": "%s AND EXISTS (SELECT 1 FROM v3_vocab.station_service WHERE public_code = 'record_cleaner')" % (
        COLUMN % ("v3_private.haul_system_claim", "released_at")),
    "054": "%s AND %s" % (TABLE % "v3_state.claim_seller", COLUMN % ("v3_state.economy_top_build", "claimable_at")),
    "055": TABLE % "v3_observe.station_seen",
}

FULL_BACKUP = re.compile(r"^edfinder-full-([0-9]{8}T[0-9]{6}Z)\.dump$")
SMALL_BACKUP = re.compile(r"^edfinder-small-([0-9]{8}T[0-9]{6}Z)$")
STAMP = "%Y%m%dT%H%M%SZ"
# A small backup this young will do when an update is carried on.
SMALL_WILL_DO_MINUTES = 60

# Jobs an update does not run beside, and timers it does not start shortly before.
JOBS = ("edfinder-galaxy-update.service", "edfinder-state-refresh.service", "edfinder-backup-full.service",
        "edfinder-backup-small.service", "edfinder-backup-test.service", "edfinder-restore-full.service")
TIMERS = ("edfinder-galaxy-update.timer", "edfinder-state-refresh.timer", "edfinder-backup-full.timer",
          "edfinder-backup-small.timer", "edfinder-backup-again.timer")
CLEAR_MINUTES = 40
# The half-hourly look at the listener starts it afresh when it is not well. The
# listener is not replaced within this long of it.
LISTENER_CHECK = "edfinder-eddn-check"
LISTENER_CLEAR_SECONDS = 90
# Long-running services, and the script each runs.
LONG_RUNNING = {"edfinder-network-check.service": "deploy/network_check.py"}

OWN_UNIT = "edfinder-update.service"
LOG = "last.log"
ROOM = {"/": 3e9}
IMAGES_ROOM = 4e9
ARCHIVE_MOST = 200 * 1024 * 1024
FILE_MOST = 5 * 1024 * 1024
FETCH_TRIES, FETCH_PAUSE_SECONDS = 3, 5.0
LOCK_TRIES, LOCK_PAUSE_SECONDS = 4, 20.0
DONE, STOPPED = "DONE", "STOPPED"


class UpdateError(Exception):
    """Something went wrong; the message says what, in plain words."""


class Refused(UpdateError):
    """Not now, or not this: nothing was changed."""


def say(line: str = "") -> None:
    print(line, flush=True)


def now() -> datetime:
    return datetime.now(timezone.utc)


# -- settings ---------------------------------------------------------------------------


def read_conf(path: Path) -> Dict[str, str]:
    values: Dict[str, str] = {}
    if path.is_file():
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if line and not line.startswith("#") and "=" in line:
                key, _, value = line.partition("=")
                values[key.strip()] = value.strip().strip('"').strip("'")
    return values


class Settings:
    def __init__(self) -> None:
        tools = Path(os.environ.get("EDFINDER_TOOLS_DIR") or DEFAULTS["EDFINDER_TOOLS_DIR"])
        conf = read_conf(tools / "deploy.conf")
        value = {key: os.environ.get(key) or conf.get(key) or default for key, default in DEFAULTS.items()}
        self.tools = tools
        self.units = Path(value["EDFINDER_UNITS_DIR"])
        self.folder = Path(value["EDFINDER_UPDATE_DIR"])
        self.archive = value["EDFINDER_UPDATE_ARCHIVE"]
        self.images = {name: value["EDFINDER_%s_REPOSITORY" % name.upper()] for name in ("api", "eddn", "web")}
        self.listener = value["EDFINDER_LISTENER"]
        self.steady_seconds = float(value["EDFINDER_LISTENER_STEADY_SECONDS"])
        self.live = "http://" + value["EDFINDER_LIVE_BIND"]
        self.deploys = Path(value["EDFINDER_STATE_DIR"])
        self.backups = Path(value["EDFINDER_BACKUP_DIR"])
        self.backup_days = float(value["EDFINDER_UPDATE_BACKUP_DAYS"])
        self.db_container = value["EDFINDER_DB_CONTAINER"]
        self.db_user = value["EDFINDER_DB_USER"]
        self.db_name = value["EDFINDER_DB_NAME"]
        for name in (self.db_container, self.db_user, self.db_name, self.listener):
            if not NAME.match(name):
                raise UpdateError("%r in the settings is not a plain name" % name)

    @property
    def log(self) -> Path:
        return self.folder / LOG


# -- other programs ---------------------------------------------------------------------


def run(command: Sequence[str], data: Optional[bytes] = None, timeout: float = 900) -> Tuple[int, str, str]:
    """A program's exit code, and what it printed on its two streams."""
    try:
        done = subprocess.run(list(command), input=data, capture_output=True, timeout=timeout,
                              **({} if data is not None else {"stdin": subprocess.DEVNULL}))
    except FileNotFoundError:
        raise UpdateError("%s is not installed" % command[0]) from None
    except subprocess.TimeoutExpired:
        raise UpdateError("no answer within %d minutes: %s" % (timeout // 60, " ".join(command[:4]))) from None
    return done.returncode, done.stdout.decode("utf-8", "replace").strip(), done.stderr.decode("utf-8", "replace").strip()


def must(command: Sequence[str], what: str, timeout: float = 900) -> str:
    code, printed, error = run(command, timeout=timeout)
    if code != 0:
        raise UpdateError("%s: %s" % (what, (error or printed or "no reason given")[-600:]))
    return printed


def sql(settings: Settings, *commands: str) -> str:
    """Ask the database. An error never shows a member's row (terse)."""
    code, printed, error = run(["docker", "exec", settings.db_container, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1",
                                "-v", "VERBOSITY=terse", "-U", settings.db_user, "-d", settings.db_name,
                                *(part for command in commands for part in ("-c", command))], timeout=120)
    if code != 0:
        raise UpdateError("the database did not answer: %s" % error[-300:])
    return printed


def are_so(settings: Settings, questions: Sequence[str]) -> List[bool]:
    """Yes-or-no questions to the database, which can change nothing. All in one call:
    each call starts a program in the database's container."""
    if not questions:
        return []
    answers = sql(settings, "BEGIN READ ONLY", *("SELECT (%s)" % question for question in questions), "ROLLBACK").split("\n")
    if len(answers) != len(questions):
        raise UpdateError("the database gave %d answers to %d questions" % (len(answers), len(questions)))
    for number, answer in enumerate(answers):
        if answer not in ("t", "f"):
            raise UpdateError("the database gave no yes or no to: %s" % questions[number][:200])
    return [answer == "t" for answer in answers]


def is_so(settings: Settings, question: str) -> bool:
    return are_so(settings, [question])[0]


def running(unit: str) -> bool:
    return run(["systemctl", "is-active", unit], timeout=30)[1].split("\n")[0] in ("active", "activating", "deactivating")


def next_time(timer: str) -> Optional[float]:
    """When a timer goes off next, in seconds since 1970; None where it does not."""
    code, printed, _ = run(["systemctl", "show", timer, "--property=NextElapseUSecRealtime", "--value",
                            "--timestamp=unix"], timeout=30)
    match = re.match(r"^@([0-9]+)", printed)
    return float(match.group(1)) if code == 0 and match else None


# -- fetching -----------------------------------------------------------------------------


def fetch(url: str, headers: Optional[Dict[str, str]] = None) -> bytes:
    """What is at an address, whole. Tried three times, but not when the answer is no."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" and parts.hostname not in ("127.0.0.1", "localhost"):
        raise UpdateError("%s is not a safe address" % url)
    for last in range(1, FETCH_TRIES + 1):
        try:
            with urllib.request.urlopen(urllib.request.Request(  # noqa: S310  (https, checked above)
                    url, headers={"User-Agent": "edfinder-update/1", **(headers or {})}), timeout=60) as answer:
                body = answer.read(ARCHIVE_MOST + 1)
                if len(body) > ARCHIVE_MOST:
                    raise UpdateError("%s is far larger than it should be" % url)
                return body
        except urllib.error.HTTPError as error:
            if error.code < 500 and error.code != 429 or last == FETCH_TRIES:
                raise
            why = str(error)
        except (OSError, EOFError, http.client.HTTPException) as error:
            if last == FETCH_TRIES:
                raise UpdateError("%s could not be fetched (%s). Is there internet?" % (parts.hostname, error)) from error
            why = str(error)
        time.sleep(FETCH_PAUSE_SECONDS)
    raise UpdateError("%s could not be fetched (%s)" % (parts.hostname, why))


KINDS = ("application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, "
         "application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json")


def image_digest(repository: str, tag: str) -> Optional[str]:
    """What the image store has under that name, as Docker calls it (sha256:...).
    None where it has nothing."""
    host, _, name = repository.partition("/")
    base = "%s://%s/v2/%s" % ("http" if host.split(":")[0] in ("127.0.0.1", "localhost") else "https", host, name)
    headers = {"Accept": KINDS}
    for second in (False, True):
        try:
            return "sha256:" + hashlib.sha256(fetch("%s/manifests/%s" % (base, tag), headers)).hexdigest()
        except urllib.error.HTTPError as error:
            with error:
                if error.code == 404:
                    return None
                asked = dict(re.findall(r'(\w+)="([^"]*)"', error.headers.get("WWW-Authenticate") or ""))
            if second or error.code != 401 or "realm" not in asked:
                raise UpdateError("the image store said %d for %s:%s" % (error.code, repository, tag)) from error
            # Anybody may read these images, but the store wants a pass that it
            # hands out to anybody who asks.
            question = urllib.parse.urlencode({"service": asked.get("service", ""), "scope": "repository:%s:pull" % name})
            headers["Authorization"] = "Bearer " + str(json.loads(fetch("%s?%s" % (asked["realm"], question)))["token"])
    return None


class Release(NamedTuple):
    commit: str
    fingerprint: str
    files: Dict[str, bytes]
    digests: Dict[str, str]
    made: float

    @property
    def short(self) -> str:
        return self.commit[:8]

    def by_hand(self) -> List[Tuple[str, str, Optional[str], str]]:
        """What only the owner can do: (id, title, question that says it is done, words)."""
        found = []
        text = self.files.get(BY_HAND, b"").decode("utf-8")
        for part in re.split(r"^## ", text, flags=re.MULTILINE)[1:]:
            head, _, body = part.partition("\n")
            name, _, title = head.partition(": ")
            done = re.search(r"^Done when: (.+)$", body, re.MULTILINE)
            found.append((name.strip(), title.strip(), done.group(1).strip() if done else None,
                          re.sub(r"^Done when: .+\n", "", body, flags=re.MULTILINE).strip()))
        return found


def is_ours(path: str) -> bool:
    return path.startswith("deploy/") or bool(MIGRATION.match(path))


def describe(commit: str, files: Dict[str, bytes], digests: Dict[str, str]) -> str:
    """The list the fingerprint is taken of. Its first line says how it is made: a
    script that makes it another way must say so there."""
    return "".join(["ed-finder release 1\n", "commit %s\n" % commit,
                    *("image %s %s\n" % (name, digests[name]) for name in sorted(digests)),
                    *("file %s %s\n" % (hashlib.sha256(files[path]).hexdigest(), path) for path in sorted(files))])


def unpack(packed: bytes, commit: str) -> Tuple[Dict[str, bytes], float]:
    """The files of a commit's archive that are for this machine, and when the
    commit was made. Nothing is written to a drive by the names in the archive."""
    files: Dict[str, bytes] = {}
    made = 0.0
    try:
        with tarfile.open(fileobj=io.BytesIO(packed), mode="r:gz") as archive:
            said = archive.pax_headers.get("comment", commit)
            if said != commit:
                raise UpdateError("GitHub sent another commit (%s)" % said[:12])
            for item in archive:
                path = item.name.partition("/")[2]
                if not is_ours(path) or item.isdir():
                    continue
                if not item.isreg() or item.size > FILE_MOST or ".." in path.split("/"):
                    raise UpdateError("the archive holds something that does not belong in it: %s" % path)
                files[path] = archive.extractfile(item).read()  # type: ignore[union-attr]
                made = max(made, float(item.mtime))
    except (tarfile.TarError, OSError, EOFError) as error:
        raise UpdateError("what GitHub sent is not a whole archive (%s)" % error) from error
    if MYSELF not in files:
        raise UpdateError("that commit is from before this script, so it cannot be put on the Pi with it")
    return files, made


def fetch_release(settings: Settings, commit: str) -> Tuple[Dict[str, bytes], Dict[str, str], float]:
    try:
        files, made = unpack(fetch(settings.archive % commit), commit)
    except urllib.error.HTTPError as error:
        raise UpdateError("GitHub has no commit %s. Was the whole line copied?" % commit if error.code == 404 else
                          "GitHub did not give the files (it said %d). Try again in a few minutes" % error.code) from error
    digests: Dict[str, str] = {}
    for name, repository in settings.images.items():
        digest = image_digest(repository, "git-" + commit)
        if digest is None:
            raise UpdateError("there is no finished build of %s yet (its %s image is missing). A build takes about ten "
                              "minutes after a merge; if it is older than that, send me this" % (commit[:8], name))
        digests[name] = digest
    return files, digests, made


def write(path: Path, data: bytes, mode: int = 0o600) -> None:
    """Put a file in place in one move: whoever reads it finds the old one or the
    new one, whole, also after a power cut."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    beside = path.with_name(".%s.new" % path.name)
    descriptor = os.open(beside, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "wb") as out:
        out.write(data)
        os.fchmod(out.fileno(), mode)
        out.flush()
        os.fsync(out.fileno())
    os.replace(beside, path)
    folder = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(folder)
    finally:
        os.close(folder)


def get_release(settings: Settings, commit: str, fingerprint: str) -> Release:
    """The release, held to its fingerprint: from this machine if it was fetched
    before, so that carrying on needs no second fetch, or else from GitHub."""
    if not COMMIT.match(commit) or not FINGERPRINT.match(fingerprint):
        raise Refused("the command is not whole: after \"look\" or \"go\" come 40 letters and digits, a space, and 64 "
                      "letters and digits. Copy the whole line again")
    kept = settings.folder / "releases" / (commit + ".json.gz")
    if kept.is_file():
        try:
            held = json.loads(gzip.decompress(kept.read_bytes()))
            files = {path: bytes.fromhex(data) for path, data in held["files"].items()}
            if hashlib.sha256(describe(commit, files, held["images"]).encode()).hexdigest() == fingerprint:
                return Release(commit, fingerprint, files, held["images"], float(held["made"]))
        except (OSError, EOFError, ValueError, KeyError, TypeError):
            say("The copy fetched before is damaged. Fetching it again ...")
    files, digests, made = fetch_release(settings, commit)
    found = hashlib.sha256(describe(commit, files, digests).encode()).hexdigest()
    if found != fingerprint:
        raise Refused("the fingerprint is not that of this build. In the command: %s... Found: %s... "
                      "Copy the whole line again; if it says this once more, send me this" % (fingerprint[:12], found[:12]))
    write(kept, gzip.compress(json.dumps({"files": {path: data.hex() for path, data in files.items()}, "images": digests,
                                          "made": made}).encode()))
    for older in sorted(kept.parent.glob("*.json.gz"), key=lambda one: one.stat().st_mtime)[:-3]:
        older.unlink()
    return Release(commit, fingerprint, files, digests, made)


# -- what is on this machine ----------------------------------------------------------------


class Migration(NamedTuple):
    number: str
    title: str
    path: str
    seen_by: str


class File(NamedTuple):
    source: str
    target: Path
    is_there: bool
    mode: int


class Plan:
    """What is new in a release, against what this machine has."""

    def __init__(self) -> None:
        self.migrations: List[Migration] = []
        self.there: List[str] = []          # numbers of the migrations that are in
        self.cleanup = False
        self.site_files: List[File] = []
        self.files: List[File] = []
        self.same_files = 0
        self.not_wanted: List[str] = []     # not on this machine, and not marked as new
        self.listener: Optional[str] = None  # why it is to be replaced
        self.listener_note = ""
        self.site: Optional[str] = None
        self.runs: Optional[str] = None     # the build the site runs
        self.switch_on: List[str] = []
        self.restart: List[str] = []
        self.reload = False
        self.own_steps: List[str] = []
        self.by_hand: List[Tuple[str, str, str]] = []

    @property
    def anything(self) -> bool:
        return bool(self.migrations or self.cleanup or self.site_files or self.files or self.listener or self.site
                    or self.switch_on or self.restart or self.reload)


def migrations_of(release: Release) -> List[Migration]:
    """The migrations that say how they are seen, by number."""
    found = []
    for path in sorted(release.files):
        match = MIGRATION.match(path)
        if not match or int(match.group(1)) < FIRST_MIGRATION:
            continue
        text = release.files[path].decode("utf-8")
        look = SEEN_BY.search(text)
        seen_by = (" ".join(line[5:].strip() for line in look.group(1).splitlines()) if look
                   else EARLIER.get(match.group(1)))
        if not seen_by:
            raise UpdateError("%s does not say how it is seen in the database, so it cannot be told whether it is there"
                              % path)
        heading = re.match(r"-- [0-9]{3}: ((?:.*\n-- )*?.*?)(?:\.|\n--\n)", text)
        title = re.sub(r"\n-- ", " ", heading.group(1)) if heading else path
        found.append(Migration(match.group(1), title, path, seen_by))
    return found


def bare(text: bytes) -> List[str]:
    """A settings file without its comments and empty lines."""
    return [line.split(" #")[0].rstrip() for line in text.decode("utf-8", "replace").splitlines()
            if line.strip() and not line.strip().startswith("#")]


def target_of(settings: Settings, source: str) -> Optional[Tuple[Path, int]]:
    """Where a file of the release belongs on this machine, and its mode."""
    unit, script = UNIT.match(source), SCRIPT.match(source)
    if unit:
        return settings.units / unit.group(1), 0o644
    if script:
        return settings.tools / script.group(1), 0o755
    if source in ("deploy/compose.yml", LISTENER_FILE, CLEANUP):
        return settings.tools / Path(source).name, 0o644
    return None


def pending(settings: Settings) -> Dict[str, List[str]]:
    """What an update that was cut off had begun and a look cannot tell."""
    try:
        held = json.loads((settings.folder / "pending.json").read_text(encoding="utf-8"))
        return {key: [str(item) for item in held.get(key, [])] for key in ("switch_on", "restart", "reload", "listener")}
    except (OSError, ValueError, AttributeError):
        return {"switch_on": [], "restart": [], "reload": [], "listener": []}


def note_pending(settings: Settings, **changes: List[str]) -> None:
    write(settings.folder / "pending.json", (json.dumps({**pending(settings), **changes}, indent=1) + "\n").encode())


def inspect(kind: str, name: str, form: str) -> Optional[str]:
    code, printed, _ = run(["docker", kind, "inspect", "--format", form, name], timeout=60)
    return printed if code == 0 else None


def look_at_listener(settings: Settings, release: Release, plan: Plan, begun: bool, yml_changed: bool) -> None:
    state = inspect("container", settings.listener, "{{.State.Status}} {{.Image}}")
    if begun:
        plan.listener = "an earlier update was cut off while it replaced it"
        return
    if state is None or not state.startswith("running "):
        plan.listener_note = ("The listener is not running here%s, so it is left alone."
                              % ("" if state is None else " (it is %s)" % state.split(" ")[0]))
        return
    image = state.split(" ")[1]
    revision = inspect("image", image, REVISION) or "?"
    if yml_changed:
        plan.listener = "its start-up file has changed"
    elif revision != release.commit:
        new = inspect("image", "%s:git-%s" % (settings.images["eddn"], release.commit), "{{json .RootFS.Layers}}")
        if new is None or new != inspect("image", image, "{{json .RootFS.Layers}}"):
            plan.listener = "it runs build %s" % revision[:8]


def site_runs(settings: Settings) -> Optional[str]:
    """The build the site answers with; None where it does not answer."""
    try:
        request = urllib.request.Request(settings.live + "/api/health", headers={"User-Agent": "edfinder-update/1"})
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=15) as answer:
            return str(json.loads(answer.read(1 << 20)).get("build_sha"))
    except (OSError, ValueError, AttributeError):
        return None


def site_recorded(settings: Settings) -> Optional[str]:
    """The build the deploy tool wrote down as live, once all its checks had passed."""
    try:
        return str(json.loads((settings.deploys / "state.json").read_text(encoding="utf-8"))["current"]["sha"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


# The lines of the database's start-up file that hold a setting or the image.
SETTING_LINES = re.compile(r"^\s*(?:- -c|- [a-z_]+=.*|image: .*)\n?", re.MULTILINE)
UNITS_OF_SIZE = {"B": 1, "kB": 1024, "MB": 1024 ** 2, "GB": 1024 ** 3, "TB": 1024 ** 4}
UNITS_OF_TIME = {"us": 0.001, "ms": 1, "s": 1000, "min": 60000, "h": 3600000, "d": 86400000}


def amount(value: str, unit: str) -> object:
    """A database setting as a number where it is one, so that 1GB is 1024MB. A
    bare number is counted in the setting's own unit."""
    match = re.match(r"^(-?[0-9.]+)\s*([A-Za-z]*)$", value.strip().strip("'\""))
    if not match:
        return value.strip().strip("'\"")
    number, own = float(match.group(1)), re.match(r"^([0-9]*)([A-Za-z]*)$", unit)
    said = match.group(2) or (own.group(2) if own else "")
    if not match.group(2) and own and own.group(1):
        number *= int(own.group(1))
    return number * {**UNITS_OF_SIZE, **UNITS_OF_TIME}.get(said, 1) if number >= 0 else number


def look_at_database_file(settings: Settings, new: bytes) -> List[str]:
    """What in the database's start-up file is not in force. The file on this
    machine is not what counts: a setting can be made without it."""
    lines = "\n".join(bare(new))
    wanted = dict(re.findall(r"^\s*- ([a-z_]+)=(.*)$", lines, re.MULTILINE))
    steps = []
    listed = ", ".join("'%s'" % name for name in wanted)
    rows = sql(settings, "SELECT name, setting, coalesce(unit, ''), context, source FROM pg_settings WHERE name IN (%s) "
               "ORDER BY 1" % listed).splitlines() if wanted else []
    for name, held, unit, context, source in (row.split("|") for row in rows):
        if amount(wanted[name], unit) == amount(held, unit):
            continue
        words = "The database's setting %s should be %s and is %s%s." % (name, wanted[name], held, unit and " (in %s)" % unit)
        if context != "postmaster" and source != "command line":
            words += (" This one needs no restart. A command to run on the Raspberry Pi; it should print \"ALTER SYSTEM\" and "
                      "\"t\":\ndocker exec %s psql -X -U %s -d %s -At -c \"ALTER SYSTEM SET %s = '%s'\" -c \"SELECT "
                      "pg_reload_conf()\"" % (settings.db_container, settings.db_user, settings.db_name, name, wanted[name]))
        else:
            words += " That needs a restart of the database: ask me for the steps."
        steps.append(words)
    there = settings.tools / "postgres.yml"
    if there.is_file() and SETTING_LINES.sub("", "\n".join(bare(there.read_bytes()))) != SETTING_LINES.sub("", lines):
        steps.append("The database's start-up file has changed in something else than a setting. That needs its container "
                     "made anew: ask me for the steps.")
    image = re.search(r"^\s*image: (\S+)", lines, re.MULTILINE)
    runs = inspect("container", settings.db_container, "{{.Config.Image}}")
    if image and runs != image.group(1):
        steps.append("The database should run %s and runs %s. That needs a restart of the database: ask me for the steps."
                     % (image.group(1), runs))
    return steps


def survey(settings: Settings, release: Release) -> Plan:
    """Compare a release with this machine. Changes nothing."""
    plan, begun = Plan(), pending(settings)
    if not is_so(settings, BEFORE_IT[1]):
        raise UpdateError("migration %s is not in this database. This script starts at %03d and does not know what is "
                          "missing before it" % (BEFORE_IT[0], FIRST_MIGRATION))
    migrations = migrations_of(release)
    seen = are_so(settings, [migration.seen_by for migration in migrations])
    for number, migration in enumerate(migrations):
        if seen[number]:
            plan.there.append(migration.number)
        else:
            plan.migrations.append(migration)
    yml_changed = False
    for source, data in sorted(release.files.items()):
        if source in NOT_LOOKED_AT or MIGRATION.match(source):
            continue
        if source in OWN_STEP:
            there = settings.tools / Path(source).name
            if there.is_file() and bare(there.read_bytes()) != bare(data):
                if source == "deploy/pi/postgres.yml":
                    plan.own_steps += look_at_database_file(settings, data)
                else:
                    plan.own_steps.append("The start-up file of %s has changed (%s). Its container is not touched by an "
                                          "update: ask me for the steps." % (OWN_STEP[source], Path(source).name))
            continue
        where = target_of(settings, source)
        if where is None:
            plan.not_wanted.append(Path(source).name)
            continue
        target, mode = where
        held = target.read_bytes() if target.is_file() else None
        if held == data:
            plan.same_files += 1
            continue
        if source == CLEANUP:
            plan.cleanup = True
            continue
        if held is None and target.name not in ALSO_NEW and not NEW_FOR_THE_PI.search(data):
            plan.not_wanted.append(Path(source).name)
            continue
        file = File(source, target, held is not None, mode)
        if source == LISTENER_FILE and bare(held or b"") != bare(data):
            yml_changed = True
        (plan.site_files if source in SITE_FILES else plan.files).append(file)
        if held is None and UNIT.match(source) and b"\n[Install]" in data:
            plan.switch_on.append(target.name)
        for unit, script in LONG_RUNNING.items():
            if held is not None and source in (script, "deploy/" + unit):
                plan.restart.append(unit)
        if UNIT.match(source) and source.endswith(".timer") and held is not None:
            plan.restart.append(target.name)
    plan.switch_on = sorted({*plan.switch_on, *begun["switch_on"]})
    plan.restart = sorted({*plan.restart, *begun["restart"]} - set(plan.switch_on))
    plan.reload = bool(begun["reload"])
    look_at_listener(settings, release, plan, bool(begun["listener"]), yml_changed)
    plan.runs = site_runs(settings)
    compose = settings.tools / "compose.yml"
    if plan.runs != release.commit or site_recorded(settings) != release.commit:
        plan.site = "it runs build %s" % plan.runs[:8] if plan.runs else "it does not answer now"
    elif not compose.is_file() or bare(compose.read_bytes()) != bare(release.files["deploy/compose.yml"]):
        plan.site = "its start-up file has changed"
    else:
        plan.files, plan.site_files = [*plan.site_files, *plan.files], []
    told = told_before(settings)
    for name, title, done, words in release.by_hand():
        try:
            left = name not in told if done is None else not is_so(settings, done)
        except UpdateError:
            left = True  # it asks after a table that a migration is still to make
        if left:
            plan.by_hand.append((name, title, words))
    return plan


def told_before(settings: Settings) -> Set[str]:
    try:
        return {str(name) for name in json.loads((settings.folder / "told.json").read_text(encoding="utf-8"))}
    except (OSError, ValueError, TypeError):
        return set()


# -- may it start now? ------------------------------------------------------------------------


def newest(folder: Path, pattern: "re.Pattern[str]") -> Optional[datetime]:
    try:
        stamps = [match.group(1) for match in map(pattern.match, os.listdir(folder)) if match]
    except OSError:
        return None
    return max((datetime.strptime(stamp, STAMP).replace(tzinfo=timezone.utc) for stamp in stamps), default=None)


def age(moment: datetime) -> str:
    hours = (now() - moment).total_seconds() / 3600
    return "%d days" % (hours // 24) if hours >= 48 else "%d hours" % hours if hours >= 2 else "%d minutes" % (hours * 60)


def problems(settings: Settings, with_migrations: bool) -> List[str]:
    """Why an update may not start now. Empty when it may."""
    found = []
    if os.geteuid() != 0:
        found.append("this needs sudo in front of it")
    busy = [unit for unit in JOBS if running(unit)]
    if busy:
        found.append("%s is running now. Wait until it has finished" % " and ".join(busy))
    else:
        soon = [(when, timer) for timer in TIMERS for when in [next_time(timer)]
                if when is not None and when - time.time() < CLEAR_MINUTES * 60]
        if soon:
            when, timer = min(soon)
            found.append("%s starts its job at %s UTC, and an update should be over by then. Start after that job has "
                         "finished" % (timer, datetime.fromtimestamp(when, timezone.utc).strftime("%H:%M")))
    if with_migrations:
        full = newest(settings.backups / "full", FULL_BACKUP)
        if full is None or (now() - full).total_seconds() > settings.backup_days * 86400:
            found.append("the database is to be changed, and %s. Make a full backup first; it takes four to five hours in the "
                         "background. A command to run on the Raspberry Pi, which prints nothing:\n"
                         "sudo systemctl start --no-block edfinder-backup-full.service\nThen start the update"
                         % ("there is no full backup in %s" % (settings.backups / "full") if full is None
                            else "the newest full backup is %s old" % age(full)))
    for folder, room in {**ROOM, inspect_docker_folder(): IMAGES_ROOM}.items():
        if folder and shutil.disk_usage(folder).free < room:
            found.append("the drive at %s has only %.1f GB free" % (folder, shutil.disk_usage(folder).free / 1e9))
    return found


def inspect_docker_folder() -> str:
    folder = run(["docker", "info", "--format", "{{.DockerRootDir}}"], timeout=60)[1]
    # Root alone may look into it; what holds it is on the same drive.
    while folder and folder != "/" and not os.path.isdir(folder):
        folder = os.path.dirname(folder)
    return folder


def too_old(settings: Settings, release: Release) -> Optional[str]:
    """Whether a newer build than this one was put here before."""
    try:
        last = json.loads((settings.folder / "last.json").read_text(encoding="utf-8"))
        if last["commit"] != release.commit and float(last["made"]) > release.made:
            return ("this build is older than the one that is here (%s). If that is what you want, give the command again "
                    "with --older at its end" % str(last["commit"])[:8])
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return None


# -- the steps ----------------------------------------------------------------------------------

Tell = Callable[[str], None]


def fetch_images(settings: Settings, release: Release, tell: Tell) -> None:
    for name in sorted(release.digests):
        repository, digest = settings.images[name], release.digests[name]
        exact, tag = "%s@%s" % (repository, digest), "%s:git-%s" % (repository, release.commit)
        held = inspect("image", tag, "{{json .RepoDigests}}")
        if held is None or exact not in held:
            tell("   Fetching the %s image ..." % {"api": "API", "eddn": "listener's", "web": "web"}[name])
            must(["docker", "pull", "--quiet", exact], "the %s image could not be fetched" % name, timeout=3600)
            must(["docker", "tag", exact, tag], "the %s image could not be named" % name)
        if inspect("image", tag, REVISION) != release.commit:
            raise UpdateError("the %s image says it is another build" % name)


def small_backup(settings: Settings, tell: Tell) -> None:
    held = newest(settings.backups / "small", SMALL_BACKUP)
    if held is not None and (now() - held).total_seconds() < SMALL_WILL_DO_MINUTES * 60:
        tell("   There is one from %s ago. It will do." % age(held))
        return
    code, _, error = run(["systemctl", "start", "edfinder-backup-small.service"], timeout=2400)
    after = newest(settings.backups / "small", SMALL_BACKUP)
    if code != 0 or after is None or after == held:
        said = run(["journalctl", "-u", "edfinder-backup-small.service", "-n", "5", "--no-pager", "-o", "cat"], timeout=60)[1]
        raise UpdateError("the small backup did not come to its end, so the database is not changed: %s" % (said or error)[-600:])


def migrate(settings: Settings, release: Release, migration: Migration, tell: Tell) -> None:
    command = ["docker", "exec", "-i", settings.db_container, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-v",
               "VERBOSITY=terse", "-U", settings.db_user, "-d", settings.db_name]
    apply(command, release.files[migration.path], tell)
    if not is_so(settings, migration.seen_by):
        raise UpdateError("it ran without an error, and what it makes is not to be seen in the database")


def apply(command: Sequence[str], text: bytes, tell: Tell) -> None:
    """Run one file in the database. Each is one transaction: on an error nothing
    of it is there. One that finds a table in use gives up by itself, and is tried
    again a little later."""
    for last in range(1, LOCK_TRIES + 1):
        code, _, error = run(command, data=text, timeout=600)
        if code == 0:
            return
        if "lock timeout" not in error or last == LOCK_TRIES:
            raise UpdateError("the database refused it, and nothing of it is there: %s" % error[-600:])
        tell("   A table it needs is in use. Trying again in %d seconds ..." % LOCK_PAUSE_SECONDS)
        time.sleep(LOCK_PAUSE_SECONDS)


def clean_up(settings: Settings, release: Release, tell: Tell) -> None:
    apply(["docker", "exec", "-i", settings.db_container, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-U", settings.db_user,
           "-d", settings.db_name], release.files[CLEANUP], tell)
    # Its copy here says that it has been done, so it comes last.
    target, mode = target_of(settings, CLEANUP) or (settings.tools, 0)
    write(target, release.files[CLEANUP], mode)


def put(settings: Settings, release: Release, files: Sequence[File]) -> None:
    """Put scripts and units in place, keeping what each replaces."""
    kept = settings.folder / "before" / release.short
    for file in files:
        if file.is_there and not (kept / file.target.name).exists():
            write(kept / file.target.name, file.target.read_bytes())
        write(file.target, release.files[file.source], file.mode)
    for older in sorted((settings.folder / "before").glob("*"), key=lambda one: one.stat().st_mtime)[:-5]:
        shutil.rmtree(older)


def put_files(settings: Settings, release: Release, plan: Plan) -> None:
    units = any(UNIT.match(file.source) for file in plan.files)
    # Written down first: once the files are there, a look cannot tell that
    # systemd has not read them, or that a timer waits to be switched on.
    note_pending(settings, switch_on=plan.switch_on, restart=plan.restart, reload=["units"] if units or plan.reload else [])
    put(settings, release, plan.files)
    if units or plan.reload:
        must(["systemctl", "daemon-reload"], "systemd could not read its units again")
        note_pending(settings, reload=[])


def switch_on(settings: Settings, plan: Plan, tell: Tell) -> None:
    for unit in plan.switch_on:
        must(["systemctl", "enable", "--now", unit], "%s could not be switched on" % unit)
        tell("   %s is on." % unit)
    for unit in plan.restart:
        # Only what is running: one that was switched off on purpose stays off.
        must(["systemctl", "try-restart", unit], "%s could not be started afresh" % unit)
    note_pending(settings, switch_on=[], restart=[])


def listener_says(settings: Settings) -> Tuple[bool, str]:
    code, printed, error = run(["docker", "exec", settings.listener, "python", "-m", "edfinder_observe.healthcheck"], timeout=60)
    return code == 0, (printed or error).replace("\n", "; ")[-300:]


def start_listener(settings: Settings) -> str:
    """Start the listener on the image that is now called "main", and wait until it
    says it is well."""
    compose = ["docker", "compose", "-f", str(settings.tools / Path(LISTENER_FILE).name)]
    # Taken away first, and not replaced in one move: when Compose is cut off in the
    # middle of that, it leaves the old container under another name, and takes that
    # one for the new one the next time.
    must([*compose, "down"], "the listener could not be stopped")
    must([*compose, "up", "-d", "--pull", "never"], "the listener could not be started")
    form = "{{.State.Status}} {{.State.StartedAt}} {{.RestartCount}}"
    began, words, since, before = time.monotonic(), "", None, None
    while time.monotonic() - began < 4 * settings.steady_seconds:
        well, words = listener_says(settings)
        state = inspect("container", settings.listener, form)
        if not well:
            since = None
        elif since is None or state != before:
            # Well for the first time, or started afresh since the last look. It is
            # never well at the first look on the Pi: it takes some seconds to start.
            since = time.monotonic()
        elif time.monotonic() - since >= settings.steady_seconds:
            return words
        before = state
        time.sleep(3)
    raise UpdateError("the listener was not well for %d seconds in a row: %s" % (settings.steady_seconds, words))


def replace_listener(settings: Settings, release: Release, plan: Plan, tell: Tell) -> None:
    repository = settings.images["eddn"]
    new, main = "%s:git-%s" % (repository, release.commit), "%s:main" % repository
    # The image to go back to: the one an update that was cut off began with, or
    # the one that runs now.
    held = next(iter(pending(settings)["listener"]), None) or inspect("container", settings.listener, "{{.Image}}")
    file = next((file for file in plan.files if file.source == LISTENER_FILE), None)
    if file is None and held is not None and plan.listener and plan.listener.startswith("it runs") and (
            inspect("image", new, "{{json .RootFS.Layers}}") == inspect("image", held, "{{json .RootFS.Layers}}")):
        tell("   It is the same program under another number. Left running.")
        return
    # Not while the half-hourly check looks: it would start it afresh by itself.
    for _ in range(12):
        next_look = next_time(LISTENER_CHECK + ".timer")
        if not running(LISTENER_CHECK + ".service") and not (
                next_look and 0 <= next_look - time.time() < LISTENER_CLEAR_SECONDS):
            break
        time.sleep(15)
    old_file = file.target.read_bytes() if file and file.is_there else None
    note_pending(settings, listener=[held or ""])
    if file:
        put(settings, release, [file])
    must(["docker", "tag", new, main], "the listener's image could not be named")
    try:
        words = start_listener(settings)
    except UpdateError as error:
        if not held:
            raise UpdateError("%s. There was none before it to put back" % error) from error
        tell("   %s" % error)
        tell("   Putting the old one back ...")
        if file and old_file is not None:
            write(file.target, old_file, file.mode)
        must(["docker", "tag", held, main], "the old listener's image could not be named")
        try:
            start_listener(settings)
        except UpdateError as again:
            raise UpdateError("the new listener was not well, and with the old one back it is not well either (%s). The "
                              "public feed may be away: it is tried again when you give the command again" % again) from error
        note_pending(settings, listener=[])
        raise UpdateError("the new listener was not well. The old one is back and well") from error
    note_pending(settings, listener=[])
    tell("   It is well: %s" % words)
    listed = run(["docker", "image", "ls", "--format", "{{.Tag}}", repository], timeout=60)[1].split()
    for tag in listed:  # earlier builds of it, which nothing uses
        if tag.startswith("git-") and tag != "git-" + release.commit:
            run(["docker", "image", "rm", "%s:%s" % (repository, tag)], timeout=120)


def go_live(settings: Settings, release: Release, plan: Plan, tell: Tell) -> None:
    put(settings, release, plan.site_files)
    process = subprocess.Popen([sys.executable, str(settings.tools / "edfinder_deploy.py"), "--no-pull", "live",
                                "git-" + release.commit], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace", umask=0o022)
    for line in process.stdout or ():
        tell("   " + line.rstrip())
    if process.wait() != 0:
        raise UpdateError("the deploy tool stopped (its words are above)")


class Step(NamedTuple):
    title: str
    do: Callable[[], None]


def steps_of(settings: Settings, release: Release, plan: Plan, tell: Tell) -> List[Step]:
    """Everything there is to do, in the one right order."""
    steps = []
    if plan.listener or plan.site:
        steps.append(Step("Fetch the images", lambda: fetch_images(settings, release, tell)))
    if plan.migrations:
        steps.append(Step("A fresh small backup", lambda: small_backup(settings, tell)))
    for migration in plan.migrations:
        steps.append(Step("Migration %s: %s" % (migration.number, migration.title),
                          lambda migration=migration: migrate(settings, release, migration, tell)))
    if plan.cleanup:
        steps.append(Step("The clean-up settings of the big tables", lambda: clean_up(settings, release, tell)))
    if plan.listener:
        steps.append(Step("The listener (%s)" % plan.listener, lambda: replace_listener(settings, release, plan, tell)))
        rest = [file for file in plan.files if file.source != LISTENER_FILE]
    else:
        rest = plan.files
    if plan.site:
        with_files = " and ".join(file.target.name for file in plan.site_files)
        steps.append(Step("The site (%s)%s" % (plan.site, ", with a new " + with_files if with_files else ""),
                          lambda: go_live(settings, release, plan, tell)))
    if rest or plan.reload:
        names = ["%s%s" % (file.target.name, "" if file.is_there else " (new)") for file in rest]
        after = Plan()
        after.files, after.switch_on, after.restart, after.reload = rest, plan.switch_on, plan.restart, plan.reload
        steps.append(Step("Scripts and units: %s" % (", ".join(names) or "systemd reads its units again"),
                          lambda: put_files(settings, release, after)))
    if plan.switch_on or plan.restart:
        steps.append(Step("Switch on, or start afresh: %s" % ", ".join(plan.switch_on + plan.restart),
                          lambda: switch_on(settings, plan, tell)))
    return steps


# -- the commands ---------------------------------------------------------------------------------


def the_command(what: str, release_or: Sequence[str]) -> str:
    return "sudo python3 /opt/edfinder/update.py %s %s" % (what, " ".join(release_or))


def made_text(release: Release) -> str:
    return datetime.fromtimestamp(release.made, timezone.utc).strftime("%d %B %Y, %H:%M UTC")


def tell_what_is_left(plan: Plan, tell: Tell) -> None:
    if plan.own_steps:
        tell("Not part of an update, each a step of its own:")
        for words in plan.own_steps:
            tell(" - " + words)
    if plan.by_hand:
        tell("Only you can do these:")
        for _, title, words in plan.by_hand:
            tell(" - %s" % title)
            for line in words.splitlines():
                tell("   " + line)


def use_its_own(settings: Settings, release: Release, arguments: Sequence[str], tell: Tell) -> None:
    """Go on with the release's own copy of this script, where that is another one:
    it knows the release best, and it is under the same fingerprint. It runs from
    this script's own folder; the one beside the other scripts is replaced with
    them, near the end, so that a bad one never takes the place of a good one."""
    if Path(__file__).read_bytes() == release.files[MYSELF]:
        return
    own = settings.folder / "running" / "update.py"
    write(own, release.files[MYSELF], 0o700)
    tell("This script is another one in this build. That one goes on.")
    sys.stdout.flush()
    os.execv(sys.executable, [sys.executable, str(own), *arguments])


def look(settings: Settings, commit: str, fingerprint: str) -> int:
    if os.geteuid() != 0:
        raise Refused("this needs sudo in front of it")
    say("Looking at build %s ..." % commit[:8])
    release = get_release(settings, commit, fingerprint)
    check_the_scripts(release)
    use_its_own(settings, release, ["look", commit, fingerprint], say)
    plan = survey(settings, release)
    say("Build %s, made on %s. Everything fetched is as it should be." % (release.short, made_text(release)))
    say()
    steps = steps_of(settings, release, plan, say)
    if steps:
        say("New for this machine, in the order it would be done:")
        for number, step in enumerate(steps, 1):
            say("%3d. %s" % (number, step.title))
    else:
        say("Nothing is new. This machine has all of this build.")
    say()
    if plan.there:
        say("Migrations that are there already: %s." % ", ".join(plan.there))
    say("Scripts and units that are the same already: %d." % plan.same_files)
    if plan.not_wanted:
        say("Not on this machine and not marked as new, so left alone: %s." % ", ".join(plan.not_wanted))
    if plan.listener_note:
        say(plan.listener_note)
    tell_what_is_left(plan, say)
    say("Nothing was changed.")
    if not steps:
        return 0
    say()
    wrong = [*problems(settings, bool(plan.migrations)), *filter(None, [too_old(settings, release)])]
    if wrong:
        say("It cannot start now:")
        for words in wrong:
            say(" - %s." % words)
        say("When that is put right, this does all of it:")
    else:
        say("Ready. This does all of it, in about ten minutes. The site is away for some seconds at one moment:")
    say(the_command("go", [commit, fingerprint]))
    return 0


def lock(settings: Settings):
    settings.folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    handle = open(settings.folder / ".lock", "w", encoding="utf-8")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        raise Refused("an update is running already. This shows how far it is:\n%s"
                      % the_command("result", [])) from None
    return handle


def go_here(settings: Settings, commit: str, fingerprint: str, older: bool, carried_on: bool) -> int:
    """The update itself. What it says is kept, for "result"."""
    held = lock(settings)
    settings.log.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with held, open(settings.log, "a" if carried_on else "w", encoding="utf-8") as log:
        os.chmod(settings.log, 0o600)

        def tell(line: str = "") -> None:
            say(line)
            log.write(line + "\n")
            log.flush()

        done: List[str] = []
        steps: List[Step] = []
        begun = False
        arguments = [commit, fingerprint, *(["--older"] if older else [])]
        try:
            if not carried_on:
                write(settings.folder / "command.json", json.dumps(arguments).encode())
                tell("Update to build %s, begun on %s." % (commit[:8], now().strftime("%d %B %Y at %H:%M UTC")))
            release = get_release(settings, commit, fingerprint)
            if os.geteuid() != 0:
                raise Refused("this needs sudo in front of it")
            age_problem = None if older else too_old(settings, release)
            if age_problem:
                raise Refused(age_problem)
            check_the_scripts(release)
            use_its_own(settings, release, ["go", *arguments, "--here", "--carried-on"], tell)
            plan = survey(settings, release)
            steps = steps_of(settings, release, plan, tell)
            if not steps:
                tell("Nothing is new. This machine has all of this build.")
            else:
                wrong = problems(settings, bool(plan.migrations))
                if wrong:
                    raise Refused(".\n - ".join(["it cannot start now:\n - " + wrong[0], *wrong[1:]]))
                for number, step in enumerate(steps, 1):
                    tell("%d of %d. %s ..." % (number, len(steps), step.title))
                    begun, since = True, time.monotonic()
                    step.do()
                    done.append(step.title)
                    tell("   Done, in %d s." % (time.monotonic() - since))
                plan = survey(settings, release)
                left = steps_of(settings, release, plan, tell)
                if left:
                    raise UpdateError("all steps were done, and a second look still finds something new: %s"
                                      % "; ".join(step.title for step in left))
            tell_what_is_left(plan, tell)
            write(settings.folder / "told.json", json.dumps(sorted(
                told_before(settings) | {name for name, _, _ in plan.by_hand})).encode())
            write(settings.folder / "last.json", json.dumps({"commit": release.commit, "made": release.made}).encode())
            tell("%s. Everything of build %s is on this machine, and the site runs it." % (DONE, release.short))
            return 0
        except Refused as error:
            tell("%s before anything was changed: %s." % (STOPPED, error))
            return 2
        except Exception as error:  # noqa: BLE001  (whatever it is, he has to be told where it stands)
            words = str(error) if isinstance(error, UpdateError) else "something this script did not expect, %s: %s" % (
                type(error).__name__, error)
            tell_where_it_stands(settings, words, steps, done, begun, arguments, tell)
            return 1


def tell_where_it_stands(settings: Settings, words: str, steps: List[Step], done: List[str], begun: bool,
                         arguments: Sequence[str], tell: Tell) -> None:
    tell("")
    if begun and len(done) == len(steps):
        tell("%s after the last step." % STOPPED)
    elif begun:
        tell("%s at step %d of %d: %s" % (STOPPED, len(done) + 1, len(steps), steps[len(done)].title))
    else:
        tell("%s before anything was changed." % STOPPED)
    tell("Why: %s." % words.rstrip("."))
    if begun:
        tell("Done before that: %s." % ("; ".join(done) or "nothing"))
        tell("Not done: %s." % ("; ".join(step.title for step in steps[len(done):]) or "nothing"))
        runs = site_runs(settings)
        tell("The site answers, and runs build %s." % runs[:8] if runs else
             "THE SITE DOES NOT ANSWER. Send me this at once.")
    tell("Send me everything from the line that begins \"Update to build\". There is no password in it.")
    tell("When it has been put right, or if it was only the internet, give the same command again. It carries on from here:")
    tell(the_command("go", arguments))


def check_the_scripts(release: Release) -> None:
    """Every script can be read by this machine's Python. Before anything is changed."""
    for source, data in sorted(release.files.items()):
        if SCRIPT.match(source):
            try:
                compile(data, source, "exec")
            except SyntaxError as error:
                raise UpdateError("%s cannot be read by this machine's Python (%s, line %s)"
                                  % (source, error.msg, error.lineno)) from error


def follow(settings: Settings) -> int:
    """Show what the update says while it says it, until it ends. It does not
    depend on this: it goes on when this window closes."""
    shown, ended = 0, False
    lines: List[str] = []
    while True:
        ended = not running(OWN_UNIT)  # asked first, so that its last words are read after it
        if settings.log.is_file():
            with open(settings.log, encoding="utf-8", errors="replace") as log:
                log.seek(shown)
                more = log.read()
                shown = log.tell()
            sys.stdout.write(more)
            sys.stdout.flush()
            lines += more.splitlines()
        if ended:
            return verdict(settings, lines)
        time.sleep(1)


def verdict(settings: Settings, lines: Sequence[str]) -> int:
    if any(line.startswith(DONE) for line in lines):
        return 0
    if not any(line.startswith(STOPPED) for line in lines):
        say("It was cut off before its end (a power cut, say). Give the same command again; it carries on from there:")
        try:
            say(the_command("go", json.loads((settings.folder / "command.json").read_text(encoding="utf-8"))))
        except (OSError, ValueError, TypeError):
            say("(the command I gave you last)")
    return 1


def go(settings: Settings, commit: str, fingerprint: str, older: bool) -> int:
    """Start the update in the background, and show it."""
    if os.geteuid() != 0:
        raise Refused("this needs sudo in front of it")
    if not COMMIT.match(commit) or not FINGERPRINT.match(fingerprint):
        get_release(settings, commit, fingerprint)  # which says what is wrong with it
    if running(OWN_UNIT):
        say("An update is running already. This is what it says:")
        return follow(settings)
    if settings.log.exists():
        os.replace(settings.log, settings.log.with_name("last-but-one.log"))
    must(["systemd-run", "--unit=" + OWN_UNIT, "--description=ED-Finder: update to build " + commit[:8], "--collect",
          "--property=RuntimeMaxSec=3h", sys.executable, str(settings.tools / "update.py"), "go", commit, fingerprint,
          *(["--older"] if older else []), "--here"], "systemd would not start the update")
    say("Started in the background. If this window closes, it goes on, and this shows it again:")
    say(the_command("result", []).rstrip())
    say()
    return follow(settings)


def result(settings: Settings) -> int:
    if not settings.log.is_file():
        say("No update has been run yet.")
        return 0
    lines = settings.log.read_text(encoding="utf-8", errors="replace").splitlines()
    for line in lines:
        say(line)
    if running(OWN_UNIT):
        say("Still going. Look again in a few minutes.")
        return 0
    return verdict(settings, lines)


def check(settings: Settings) -> int:
    say("Docker: %s" % must(["docker", "version", "--format", "{{.Server.Version}}"], "Docker does not answer"))
    say("The database answers: PostgreSQL %s." % sql(settings, "SHOW server_version"))
    runs = site_runs(settings)
    say("The site answers, and runs build %s." % runs[:8] if runs else "The site does not answer.")
    well = inspect("container", settings.listener, "{{.State.Status}}")
    say("The listener: %s." % (well or "not on this machine"))
    for kind, pattern in (("full", FULL_BACKUP), ("small", SMALL_BACKUP)):
        held = newest(settings.backups / kind, pattern)
        say("The newest %s backup: %s." % (kind, "%s old" % age(held) if held else "none in %s" % (settings.backups / kind)))
    begun = pending(settings)
    if any(begun.values()):
        say("An update was cut off here. The next \"go\" finishes it.")
    wrong = problems(settings, True)
    for words in wrong:
        say("NOT NOW: %s." % words)
    if not wrong:
        say("READY. Nothing was changed.")
    return 1 if wrong else 0


def commands(settings: Settings, commit: str) -> int:
    """For whoever gives the owner his two lines. Fetches what the Pi would fetch."""
    if not COMMIT.match(commit):
        raise Refused("a commit is 40 letters and digits")
    files, digests, _ = fetch_release(settings, commit)
    fingerprint = hashlib.sha256(describe(commit, files, digests).encode()).hexdigest()
    say("Look first. It changes nothing:")
    say(the_command("look", [commit, fingerprint]))
    say("Do it:")
    say(the_command("go", [commit, fingerprint]))
    return 0


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Bring this machine up to one build of ED-Finder.")
    parts = parser.add_subparsers(dest="command", required=True)
    for name, words in (("look", "what is new in a build; changes nothing"), ("go", "do all of it")):
        part = parts.add_parser(name, help=words)
        part.add_argument("commit")
        part.add_argument("fingerprint")
        if name == "go":
            part.add_argument("--older", action="store_true", help="also if a newer build is here already")
            part.add_argument("--here", action="store_true", help=argparse.SUPPRESS)
            part.add_argument("--carried-on", action="store_true", help=argparse.SUPPRESS)
    parts.add_parser("result", help="how the last update went, or how far it is")
    parts.add_parser("check", help="whether this machine is ready for an update; changes nothing")
    parts.add_parser("commands", help="the two lines for a commit").add_argument("commit")
    asked = parser.parse_args(argv)
    try:
        settings = Settings()
        if asked.command == "look":
            return look(settings, asked.commit, asked.fingerprint)
        if asked.command == "go":
            if asked.here:
                return go_here(settings, asked.commit, asked.fingerprint, asked.older, asked.carried_on)
            return go(settings, asked.commit, asked.fingerprint, asked.older)
        if asked.command == "commands":
            return commands(settings, asked.commit)
        return {"result": result, "check": check}[asked.command](settings)
    except UpdateError as error:
        say("%s, nothing was changed: %s." % (STOPPED, str(error).rstrip(".")))
        return 2
    except KeyboardInterrupt:
        say("\nThis window has stopped looking. An update that was running goes on. To see it:")
        say(the_command("result", []).rstrip())
        return 130


if __name__ == "__main__":
    # Nobody but root reads what this keeps.
    os.umask(0o077)
    sys.exit(main())
