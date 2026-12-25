#!/usr/bin/env python3
# New for the Pi: 25 December 2026.
"""Fetch pictures for My codex, a few each night, until they are all there.

    sudo python3 codex_pictures.py run      fetch and keep the next ones: up to 150 in a night.
                                            Started after each galaxy update
                                            (edfinder-codex-pictures.service)
    sudo python3 codex_pictures.py status   how many are there. Changes nothing.
    python3 codex_pictures.py try IMAGE     have an image draw a made-up picture,
                                            the way "run" does it. Needs no database
                                            and no internet. For the build's own test.

They are players' own pictures, from the Canonn Research Group. Strangers' files are
opened here, so the work is done in three containers, one after the other, all from the
image that the site runs:

  1. fetch: has the internet and the database, and never opens a picture;
  2. draw:  opens them, and has nothing: no network, no database, no setting, no
            rights, no user that owns anything, and one folder to write to;
  3. keep:  has the database, looks at what 2 left, and keeps it.

It is a job of its own, so it can neither hold up the galaxy update nor make it fail.
It ends after half an hour at the latest and carries on after the next update. When
something goes wrong it says so in one line and ends well: there is only a picture
missing.

Settings are those of galaxy_update.py, beside this script. Standard library only.
"""
from __future__ import annotations

import argparse
import fcntl
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import zlib
from pathlib import Path
from typing import List, Optional

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import galaxy_update as galaxy  # noqa: E402  (its settings, and its way to the database)

JOB_NAME = "edfinder-codex-pictures"
# Started as a file of its own, so that nothing else of the site is loaded with it.
MAKER = "/app/spansh_delta/codex_picture_maker.py"
# Each round is 25 pictures; six are a night's.
ROUNDS = 6
MOST_SECONDS = 30 * 60
STATUS_SQL = ("SELECT count(*), count(digest), coalesce(to_char(max(listed_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD'), ''), "
              "coalesce(sum(octet_length(picture) + octet_length(thumb)), 0) FROM v3_state.codex_picture")

say = galaxy.say


class LeftOut(Exception):
    """This time without; the message says why."""


def run(command: List[str], seconds: float) -> int:
    try:
        return subprocess.run(command, stdin=subprocess.DEVNULL, timeout=seconds).returncode
    except subprocess.TimeoutExpired:
        # The container goes on without its command, so it is ended by name.
        galaxy.docker("rm", "--force", JOB_NAME)
        raise LeftOut("it took too long") from None
    except OSError as error:
        raise LeftOut("docker could not be run (%s)" % type(error).__name__) from None


def begin(*more: str) -> List[str]:
    return ["docker", "run", "--rm", "--init", "--name", JOB_NAME, "--security-opt", "no-new-privileges:true",
            "--env", "PYTHONDONTWRITEBYTECODE=1", "--env", "PYTHONUNBUFFERED=1", *more]


def with_the_database(settings: galaxy.Settings, image: str, step: str, folder: Path, seconds: float) -> None:
    """Step 1 or 3."""
    routes = ["local", "app"] if settings.connect == "auto" else [settings.connect]
    code = 1
    for route in routes:
        code = run(begin(*galaxy.to_the_database(settings, route), "--pids-limit", "64", "--memory", "512m",
                         "--volume", "%s:/data%s" % (folder, "" if step == "fetch" else ":ro"),
                         image, "python", "-m", "spansh_delta.codex_pictures", step, "/data"), seconds)
        if code != galaxy.EXIT_NO_CONNECTION:
            break
    if code != 0:
        raise LeftOut("the step \"%s\" ended with code %d" % (step, code))


def draw(image: str, folder: Path, seconds: float) -> None:
    """Step 2: strangers' files are opened, by a container that has nothing."""
    code = run(begin("--network", "none", "--user", "65534:65534", "--cap-drop", "ALL", "--read-only",
                     "--pids-limit", "32", "--memory", "1g", "--cpus", "1",
                     "--volume", "%s:/data/in:ro" % (folder / "in"), "--volume", "%s:/data/out" % (folder / "out"),
                     image, "python", "-I", MAKER, "all", "/data"), seconds)
    if code != 0:
        raise LeftOut("the small copies could not be drawn (code %d)" % code)


def fresh(folder: Path) -> None:
    """Empty folders for a round, in one that nobody else on this machine can look into."""
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    for name, mode in (("in", 0o755), ("out", 0o777)):
        shutil.rmtree(folder / name, ignore_errors=True)
        (folder / name).mkdir()
        # Whoever step 2 runs as has to read the one and write to the other.
        (folder / name).chmod(mode)


def rounds(settings: galaxy.Settings, folder: Path) -> None:
    ends = time.monotonic() + MOST_SECONDS
    image = galaxy.pinned_image(settings)
    shutil.rmtree(folder, ignore_errors=True)
    for _ in range(ROUNDS):
        left = ends - time.monotonic()
        if left < 60:
            return
        fresh(folder)
        with_the_database(settings, image, "fetch", folder, left)
        if not any((folder / "in").iterdir()):
            return
        draw(image, folder, max(60.0, ends - time.monotonic()))
        with_the_database(settings, image, "keep", folder, 120)


def cmd_run(settings: galaxy.Settings) -> int:
    folder = settings.directory / "codex-pictures"
    try:
        settings.directory.mkdir(parents=True, exist_ok=True)
        with open(settings.directory / "codex-pictures.lock", "w") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                raise LeftOut("another run is still going") from None
            # One that was cut off, by a power cut say, may have left its container behind.
            galaxy.docker("rm", "--force", JOB_NAME)
            try:
                rounds(settings, folder)
            finally:
                shutil.rmtree(folder, ignore_errors=True)
    except (LeftOut, galaxy.UpdateError, OSError) as why:
        say("Pictures for the codex: left out this time: %s. The next night carries on." % why)
    return 0


def cmd_status(settings: galaxy.Settings) -> int:
    try:
        rows = galaxy.query(settings, STATUS_SQL)
    except galaxy.UpdateError:
        rows = []
    if not rows or len(rows[0]) != 4:
        say("There is no place for the codex's pictures in this database yet (migration 064).")
        return 0
    listed, there, read, size = rows[0]
    if listed == "0":
        say("Pictures for the codex: none yet. The first are fetched after the next galaxy update.")
        return 0
    say("Pictures for the codex: %s of %s are here, %.1f MB. Canonn's list was last read on %s." % (
        galaxy.thousands(there), galaxy.thousands(listed), int(size) / 1e6, read))
    return 0


def made_up_picture(width: int = 1920, height: int = 1080) -> bytes:
    """A PNG file with a slope of colour in it."""
    def part(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    line = b"\0" + b"".join(bytes((x * 255 // width, 90, 255 - x * 255 // width)) for x in range(width))
    return (b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + part(b"tEXt", b"Comment\0not to be kept") + part(b"IDAT", zlib.compress(line * height)) + part(b"IEND", b""))


def cmd_try(image: str) -> int:
    with tempfile.TemporaryDirectory(prefix="codex-pictures-") as held:
        folder = Path(held) / "try"
        fresh(folder)
        (folder / "in" / "made_up").write_bytes(made_up_picture())
        (folder / "in" / "no_picture").write_bytes(b"\x89PNG\r\n\x1a\n" + b"no picture" * 100)
        draw(image, folder, 300)
        found = {path.name: path.read_bytes() for path in (folder / "out").iterdir()}
        if sorted(found) != ["made_up-small.webp", "made_up.webp"]:
            say("FAILED: it left %s" % (", ".join(sorted(found)) or "nothing"))
            return 1
        if any(data[8:16] != b"WEBPVP8 " or b"not to be kept" in data for data in found.values()):
            say("FAILED: the copies are not what they should be")
            return 1
    say("DONE: this image draws the small copies on this machine")
    return 0


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Fetch pictures for My codex, a few each night.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("run")
    commands.add_parser("status")
    commands.add_parser("try").add_argument("image")
    args = parser.parse_args(argv)
    try:
        if args.command == "try":
            return cmd_try(args.image)
        settings = galaxy.Settings()
        return cmd_status(settings) if args.command == "status" else cmd_run(settings)
    except (LeftOut, galaxy.UpdateError) as error:
        say("FAILED: %s" % error)
        return 1


if __name__ == "__main__":
    sys.exit(main())
