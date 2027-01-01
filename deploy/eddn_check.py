#!/usr/bin/env python3
"""Look at the EDDN listener, and start it afresh if it has stopped working.
Look at the site and the machine too, and say what is wrong.

    python3 eddn_check.py          what the timer runs: look, and restart the
                                   listener if it is unwell
    python3 eddn_check.py --look   only look and say; change nothing

The listener (deploy/pi/eddn.yml) keeps station sightings from the live feed.
They can only be gathered as they happen: whatever it misses is gone for
good. Docker starts the listener again when it stops, and it stops itself
after five failed writes in a row. But Docker does nothing about a container
that is still running and no longer working, and nobody was told about one.
The listener has a health check of its own, which Docker runs every 30
seconds: it is "unhealthy" while a write has failed and not yet been made
good, or when no message has come from the feed for five minutes.

So every half hour (edfinder-eddn-check.timer) this asks Docker how the
listener is:

    running and healthy     all is well
    running and just started   all is well; its first health check is not in yet
    running and unhealthy   it is started afresh, and this run counts as failed
    not running, or absent  this run counts as failed; nothing is started, since
                            it may have been stopped on purpose

A failed run is reported like any nightly job's (deploy/report_in.py), so an
email follows. The feed is silent for a while during the game's weekly
maintenance; a failed run then is expected, and the next run that finds the
listener healthy clears it. If the listener is stopped on purpose, stop the
timer too:

    sudo systemctl disable --now edfinder-eddn-check.timer

The listener also saves what the feed says about planets (walked on, life
signals, species), apart from the station sightings, and says how that is
going on a line of its own in its health check. A healthy listener that cannot
save them makes this run count as failed, so an email follows, but it is not
started afresh: that would interrupt the station sightings, and the listener
tries again by itself. It is the same for what it saves beside the dockings: when a
station was last seen, what it has in stock and who runs members' systems. The
line about stations says so once one of them has gone wrong three times and for a
quarter of an hour, with nothing saved in between.

Being the one look that runs all day, it also asks systemd whether any of
ED-Finder's timers has stopped. A timer that cannot start its job ("Failed to
queue unit startup job") is marked failed, and from then on it never goes off:
the job does not run, so nothing fails, so nobody is told. On the Pi the
weekly full backup's timer sat like that from 22 to 25 November 2026. A
stopped timer fails this run, which names it and says how to restart it;
nothing is restarted from here, since restarting some timers starts a long
job at once. A timer that was switched off on purpose (disabled) is not
"failed" and is left alone.

And it looks at four things that nothing else tells the owner about:

    the site     its first page does not come, on this machine or from outside
                 (through Cloudflare), in three tries over a minute
    the API      its health address does not say "ok", in the same three tries
    the drives   the system's, the database's or the backups' has under a tenth of
                 its room free; well again at 12%
    the heat     80 C or more, where a Pi 5 slows itself down, in each of three
                 looks; well again under 75 C

And at the API's own work. Two loops run inside the API for as long as it lives:
the phone messages and the carrier reader. Each catches whatever goes wrong in a
pass, writes a line to the API's log and goes round again a minute later. Nobody
reads that log, so a loop could fail at every pass for weeks while the site
looked well. The API counts how often in a row each has failed and says so at
/api/metrics, which this reads on this machine:

    a loop       it has failed three times or more in a row (the API's metrics
                 say which line of the code it was); well again when it has
                 gone through once. "In a row" is of its passes, and for the
                 carrier reader also of its reads, which are a quarter of an
                 hour apart when they break, with idle passes in between

A build of the API from before it counted says no such line, and nothing is said.

Each fails the run. healthchecks.io sends an email when a check goes from well
to failed and one when it is well again, and nothing in between. So a trouble
that lasts is told once, and once more when it is over. One that begins or ends
while there is another would go untold: what was wrong at the last look is
therefore kept (in /var/lib/edfinder/eddn-check.json), and when that has changed
the check is first said to be well, so that this run's failure is an email of
its own, which names all there is.

Where the database and the backups are comes from the environment, then from a
"deploy.conf" file beside this script (EDFINDER_BACKUP_DATA_DIR and
EDFINDER_BACKUP_DIR, as for backup.py), then from the usual folders below.

Standard library only; needs Python 3.8 or newer and to run as root (Docker).
"""
from __future__ import annotations

import argparse
import http.client
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence, Set, Tuple

CONTAINER = "edfinder-eddn"
# How long Docker waits for the listener to write what it holds before
# stopping it: the same as stop_grace_period in deploy/pi/eddn.yml.
STOP_SECONDS = 30
COMMAND_SECONDS = 120

# What Docker is asked: whether the container runs, what its health check
# says, and how many times in a row that check has failed.
FORMAT = ("{{.State.Status}} "
          "{{if .State.Health}}{{.State.Health.Status}} {{.State.Health.FailingStreak}}"
          "{{else}}none 0{{end}}")

# What the listener's health check printed, oldest first (Docker keeps the last
# five). What each of its lines is about, how it starts (apps/eddn_v3, metrics.py),
# and what goes on all the same where it says FAILING.
SAID_FORMAT = "{{if .State.Health}}{{range .State.Health.Log}}{{.Output}}\n{{end}}{{end}}"
SAYS = (("planets", "planets: ", "The station sightings are not affected"),
        ("stations", "stations: ", "The dockings themselves are still saved"))

# ED-Finder's own timers, as systemd is asked for them.
TIMERS = "edfinder-*.timer"

# The site: the web server's address on this machine (the deploy tool's live
# address), and the one the world uses.
SITE_HERE = "http://127.0.0.1:58080"
SITE_OUTSIDE = "https://ed-finder.app"
# What every page of the site has in it (apps/web/Dockerfile).
PAGE_MARK = b"edfinder-build-sha"
# A new build going live, or a moment's trouble, is not worth an email.
SITE_TRIES = 3
SITE_PAUSE_SECONDS = 25.0
SITE_TIMEOUT_SECONDS = 10.0

HERE = Path(__file__).resolve().parent
# The folders whose drives matter, beside the system's own: the database's and the
# backups', by the names that the other tools know them by (deploy.conf beside this script).
FOLDERS = (("the database's drive", "EDFINDER_BACKUP_DATA_DIR", "/srv/data"),
           ("the backups' drive", "EDFINDER_BACKUP_DIR", "/var/backups/edfinder"))
ROOM_LOW, ROOM_WELL = 0.10, 0.12

HEAT_FILE = Path("/sys/class/thermal/thermal_zone0/temp")
HEAT_HIGH, HEAT_WELL = 80.0, 75.0
HEAT_LOOKS = 3
HEAT_PAUSE_SECONDS = 5.0

# The API's own loops, as /api/metrics names them (apps/api, failures.py): what
# each is called here, and what does not happen while it fails.
LOOP_FAILING = 3
LOOPS = {
    "phone messages": ("No phone is told anything while this lasts", "Phone messages"),
    "carrier reader": ("No fleet carrier is read from Frontier while this lasts", "Carrier reader"),
}
LOOP_LINE = re.compile(r'^ed_finder_background_failing_in_a_row\{work="([a-z ]{1,40})"\} (\d{1,9})$', re.MULTILINE)
LOOP_WHERE = re.compile(r'^ed_finder_background_last_failure_info\{work="([a-z ]{1,40})",where="([A-Za-z0-9 ./:=_-]{1,200})"\} 1$',
                        re.MULTILINE)

ALL_WELL = "The site and the API answer, the drives have room and the Pi is cool enough."

# What was wrong at the last look, and this job's name on healthchecks.io.
KNOWN_FILE = Path("/var/lib/edfinder/eddn-check.json")
JOB = "eddn-check"

Docker = Callable[[Sequence[str]], Tuple[int, str]]
Systemctl = Callable[[Sequence[str]], Tuple[int, str]]
# What is wrong, by a short name for each thing, and a line that says it.
Wrong = Dict[str, str]


def docker(arguments: Sequence[str]) -> Tuple[int, str]:
    """Run one Docker command. Its exit code, and what it printed (both streams)."""
    try:
        result = subprocess.run(["docker", *arguments], capture_output=True, text=True,
                                timeout=COMMAND_SECONDS)
    except FileNotFoundError:
        return 127, "docker is not installed"
    except subprocess.TimeoutExpired:
        return 124, "docker did not answer within %d seconds" % COMMAND_SECONDS
    except PermissionError:
        return 126, "docker could not be run; this needs sudo"
    return result.returncode, (result.stdout + result.stderr).strip()


def systemctl(arguments: Sequence[str]) -> Tuple[int, str]:
    """Run one systemctl command. Its exit code, and what it printed (both streams)."""
    try:
        result = subprocess.run(["systemctl", *arguments], capture_output=True, text=True,
                                timeout=COMMAND_SECONDS)
    except FileNotFoundError:
        return 127, "systemctl is not installed"
    except subprocess.TimeoutExpired:
        return 124, "systemctl did not answer within %d seconds" % COMMAND_SECONDS
    except PermissionError:
        return 126, "systemctl could not be run"
    return result.returncode, (result.stdout + result.stderr).strip()


def stopped_timers(ask: Systemctl) -> Tuple[bool, List[str]]:
    """Whether none of ED-Finder's timers has stopped, and the lines to print.

    systemd lists the ones it has marked failed, one a line: the timer's name,
    then "loaded failed failed" and its description. Some versions put a mark
    in front of the name.
    """
    code, printed = ask(["list-units", "--type=timer", "--state=failed", "--all",
                         "--plain", "--no-legend", "--no-pager", TIMERS])
    if code != 0:
        return False, ["Could not ask systemd about ED-Finder's timers: %s" % (
            printed.splitlines()[-1] if printed else "systemctl gave no reason")]
    names = []
    for line in printed.splitlines():
        name = next((word for word in line.split() if word.endswith(".timer")), None)
        if name and "failed" in line.split() and name not in names:
            names.append(name)
    lines = []
    for name in names:
        lines += ["The timer %s has stopped: systemd could not start its job and has given up "
                  "on the timer. The job will not run again until the timer is restarted." % name,
                  "To see why: systemctl status %s --no-pager" % name,
                  "To restart it (a job whose time was missed then starts at once): "
                  "sudo systemctl restart %s" % name]
    return not names, lines


def look(ask: Docker) -> Tuple[str, str, int]:
    """How the listener is: (whether it runs, its health, failed checks in a row).

    Whether it runs is Docker's own word: "running", "exited", "restarting"
    and so on, or "absent" when there is no such container, or "unknown" when
    Docker could not be asked.
    """
    code, printed = ask(["inspect", "--type", "container", "--format", FORMAT, CONTAINER])
    if code != 0:
        if "no such" in printed.lower():
            return "absent", "none", 0
        return "unknown", printed.splitlines()[-1] if printed else "docker gave no reason", 0
    parts = printed.split()
    if len(parts) != 3 or not parts[2].isdigit():
        return "unknown", "docker's answer was not understood: %r" % printed[:80], 0
    return parts[0], parts[1], int(parts[2])


def what_it_saves(ask: Docker) -> Tuple[bool, List[str]]:
    """How a healthy listener's planet sightings are, and what it saves beside the
    dockings: whether that is well, and the lines it said. Nothing, and well, from a
    build that says no such line."""
    code, printed = ask(["inspect", "--type", "container", "--format", SAID_FORMAT, CONTAINER])
    well, lines = True, []
    for about, begins, unharmed in SAYS:
        said = [line for line in printed.splitlines() if line.startswith(begins)] if code == 0 else []
        if not said:
            continue
        lines.append("About %s, it says: %s" % (about, said[-1][len(begins):]))
        if said[-1].startswith(begins + "FAILING"):
            well = False
            lines.append("%s, and it was not started afresh. To see why: sudo docker logs --tail 50 %s" % (
                unharmed, CONTAINER))
    return well, lines


def check(ask: Docker, restart: bool) -> Tuple[bool, List[str]]:
    """Look, restart the listener if it is running and unhealthy, and say what was found.

    Returns whether all is well, and the lines to print.
    """
    running, health, failed = look(ask)
    if running == "unknown":
        return False, ["Could not ask Docker about the listener: %s" % health]
    if running == "absent":
        return False, [
            "The listener's container (%s) is not on this machine." % CONTAINER,
            "To start it: sudo docker compose -f /opt/edfinder/eddn.yml up -d"]
    if running != "running":
        return False, [
            "The listener is not running (Docker says: %s)." % running,
            "It was not started from here, in case it was stopped on purpose.",
            "To start it: sudo docker compose -f /opt/edfinder/eddn.yml up -d"]
    if health in ("healthy", "starting"):
        lines = ["The listener is running and %s." % (
            "healthy" if health == "healthy" else "has just started")]
        if health == "starting":
            return True, lines
        well, more = what_it_saves(ask)
        return well, lines + more
    if health == "none":
        return False, ["The listener is running, but its image has no health check, "
                       "so nothing can say whether it is working."]
    lines = ["The listener is running but not working: its own health check has failed "
             "%d time%s in a row." % (failed, "" if failed == 1 else "s"),
             "That means a write to the database failed and has not been made good, or "
             "no message has come from the feed for five minutes."]
    if not restart:
        return False, lines + ["Nothing was changed (--look)."]
    code, printed = ask(["restart", "-t", str(STOP_SECONDS), CONTAINER])
    if code == 0:
        lines.append("It has been started afresh. The next check, in half an hour, "
                     "says whether that helped.")
    else:
        lines.append("Starting it afresh failed: %s" % (
            printed.splitlines()[-1] if printed else "docker gave no reason"))
    return False, lines


def fetch(address: str) -> Tuple[int, bytes]:
    """An address's answer: its code and the start of what it says. Code 0 and
    the reason where there was no answer."""
    request = urllib.request.Request(address, headers={"User-Agent": "edfinder-check", "Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(request, timeout=SITE_TIMEOUT_SECONDS) as answer:
            return answer.status, answer.read(100_000)
    except urllib.error.HTTPError as error:
        with error:
            return error.code, b""
    except (urllib.error.URLError, http.client.HTTPException, OSError, ValueError) as error:
        return 0, str(getattr(error, "reason", "") or error).encode("utf-8", "replace")


def no_answer(code: int, said: bytes) -> str:
    return "it answered with code %d" % code if code else "no answer: %s" % said.decode("utf-8", "replace")[:120]


def look_at_the_api(get: Callable[[str], Tuple[int, bytes]]) -> str:
    code, said = get(SITE_HERE + "/api/health")
    if code == 200:
        try:
            if json.loads(said).get("status") == "ok":
                return ""
        except (ValueError, AttributeError):
            pass
        return "it answered, but not that it is well"
    if code == 503:
        return "it is running but cannot reach the database, or every connection is taken"
    return no_answer(code, said)


def look_at_the_page_here(get: Callable[[str], Tuple[int, bytes]]) -> str:
    code, said = get(SITE_HERE + "/")
    if code == 200:
        return "" if PAGE_MARK in said else "what came is not a page of the site"
    return no_answer(code, said)


def look_from_outside(get: Callable[[str], Tuple[int, bytes]]) -> str:
    code, said = get(SITE_OUTSIDE + "/")
    # 500 and up is Cloudflare without an answer from this machine. Any other
    # code came from a door that is open, though it may not like this visitor.
    return no_answer(code, said) if code == 0 or code >= 500 else ""


SITE_LOOKS = (
    ("site", "The site does not answer, on this machine itself: %s.",
     "To see why: sudo docker logs --tail 30 edfinder-web", look_at_the_page_here),
    ("outside", "The site does not answer from outside (%s): " % SITE_OUTSIDE + "%s.",
     "If the site answers on this machine, it is the tunnel, Cloudflare or the internet line. "
     "To see the tunnel: sudo docker logs --tail 30 edfinder-tunnel", look_from_outside),
    ("api", "The API does not answer: %s.",
     "To see why: sudo docker logs --tail 30 edfinder-api", look_at_the_api),
)


def site_and_api(get: Callable[[str], Tuple[int, bytes]] = fetch,
                 pause: Callable[[float], None] = time.sleep) -> Wrong:
    """What of the site did not answer in any of the tries."""
    left = list(SITE_LOOKS)
    why: Dict[str, str] = {}
    for attempt in range(SITE_TRIES):
        if attempt:
            pause(SITE_PAUSE_SECONDS)
        why = {name: found for name, _, _, ask in left for found in [ask(get)] if found}
        left = [one for one in left if one[0] in why]
        if not left:
            return {}
    return {name: "%s %s" % (words % why[name], then) for name, words, then, _ in left}


def read_conf(path: Path) -> Dict[str, str]:
    values: Dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def folders(conf: Optional[Dict[str, str]] = None) -> List[Tuple[str, str]]:
    """Each drive's name in words, and a folder on it."""
    conf = read_conf(HERE / "deploy.conf") if conf is None else conf
    return [("the system's drive", "/")] + [
        (what, os.environ.get(key) or conf.get(key) or usual) for what, key, usual in FOLDERS]


def drives(known: Set[str], room: Callable[[str], Tuple[int, int, int]] = shutil.disk_usage,
           where: Optional[List[Tuple[str, str]]] = None) -> Wrong:
    """The drives that are nearly full; one that was is well again a little later."""
    wrong: Wrong = {}
    for what, folder in folders() if where is None else where:
        try:
            total, _, free = room(folder)
        except OSError:
            continue  # not on this machine
        name = "drive " + folder
        if total and free / total < (ROOM_WELL if name in known else ROOM_LOW):
            wrong[name] = "%s is nearly full: %d GB free of %d GB (%s)." % (
                what[0].upper() + what[1:], free // 10**9, total // 10**9, folder)
    return wrong


def heat(known: Set[str], read: Callable[[], str] = HEAT_FILE.read_text,
         pause: Callable[[float], None] = time.sleep) -> Wrong:
    """Whether the processor is too hot, in every one of a few looks."""
    coolest = None
    for attempt in range(HEAT_LOOKS):
        if attempt:
            pause(HEAT_PAUSE_SECONDS)
        try:
            degrees = int(read().strip()) / 1000
        except (OSError, ValueError):
            return {}  # it cannot be read on this machine
        coolest = degrees if coolest is None else min(coolest, degrees)
        if coolest < (HEAT_WELL if "heat" in known else HEAT_HIGH):
            return {}
    return {"heat": "The Pi is too hot: %.0f C. From 80 C it slows itself down. Is its fan turning, and has it air?"
                    % coolest}


def api_loops(known: Set[str], get: Callable[[str], Tuple[int, bytes]] = fetch) -> Wrong:
    """The loops inside the API whose passes fail one after another. One that was
    failing is well again once a pass has gone through."""
    code, said = get(SITE_HERE + "/api/metrics")
    if code != 200:
        # The API is not answering (which is said above), so nobody knows how they are.
        return {name: "The API's own work was failing at the last look (the %s), and the API does not say "
                      "how it is now." % name[4:] for name in sorted(known) if name.startswith("api ")}
    text = said.decode("utf-8", "replace")
    last = dict(LOOP_WHERE.findall(text))
    wrong: Wrong = {}
    for work, count in LOOP_LINE.findall(text):
        name, in_a_row = "api " + work, int(count)
        if in_a_row < (1 if name in known else LOOP_FAILING):
            continue
        meanwhile, in_the_log = LOOPS.get(work, ("", work))
        wrong[name] = ("The API's own work is failing (the %s): %s went wrong%s.%s To see more: "
                       "sudo docker logs --since 2h edfinder-api 2>&1 | grep -i '%s' | tail -20") % (
            work, "its last try" if in_a_row == 1 else "its last %d tries all" % in_a_row,
            ", the latest with %s" % last[work] if work in last else "",
            " %s." % meanwhile if meanwhile else "", in_the_log)
    return wrong


def site_and_machine(known: Set[str]) -> Wrong:
    return {**site_and_api(), **api_loops(known), **drives(known), **heat(known)}


def what_was_wrong(path: Path) -> Set[str]:
    """What was wrong at the last look; nothing where that is not known."""
    try:
        names = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return set()
    return {str(name) for name in names} if isinstance(names, list) else set()


def keep_what_is_wrong(path: Path, names: Set[str]) -> str:
    """Keep it for the next look, whole or not at all. Why not, if it cannot be."""
    fresh = path.with_name(path.name + ".new")
    try:
        path.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        fresh.write_text(json.dumps(sorted(names)) + "\n", encoding="utf-8")
        os.replace(fresh, path)
    except OSError as error:
        return "What is wrong could not be kept for the next look (%s)." % (error.strerror or error)
    return ""


def say_it_is_well() -> str:
    """Tell healthchecks.io that this check is well, so that the failure that
    follows is an email of its own. What went wrong with that, if anything."""
    try:
        import report_in  # beside this script
        sent, why = report_in.send_in_time(
            report_in.read_address(JOB),
            "%s: NOT all well. Something has changed since the last email; the next one, in a moment, says what." % JOB)
    except Exception as error:  # noqa: BLE001  (telling is never worth stopping for)
        return "Could not have healthchecks.io send a new email (%s)." % type(error).__name__
    return "" if sent else "Could not have healthchecks.io send a new email: %s." % why


def main(argv: Optional[Sequence[str]] = None, ask: Docker = docker,
         timers: Systemctl = systemctl, others: Optional[Callable[[Set[str]], Wrong]] = None,
         known_file: Optional[Path] = None, new_email: Optional[Callable[[], str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Look at the EDDN listener, and start it afresh if it has stopped working. "
                    "Also say whether any of ED-Finder's timers has stopped, whether the site and "
                    "the API answer, and whether a drive is nearly full or the Pi too hot.")
    parser.add_argument("--look", action="store_true",
                        help="only look and say; change nothing")
    arguments = parser.parse_args(argv)
    known_file = known_file or KNOWN_FILE
    known = what_was_wrong(known_file)
    well, lines = check(ask, restart=not arguments.look)
    going, more = stopped_timers(timers)
    lines += more
    wrong = (others or site_and_machine)(known)
    lines += wrong.values() if wrong else [ALL_WELL]
    now = set(wrong) | ({"listener"} if not well else set()) | ({"timers"} if not going else set())
    if not arguments.look:
        over = sorted(known - now)
        if over:
            lines.append("Over since the last look: %s." % ", ".join(over))
        # While anything stays wrong healthchecks.io says nothing new by itself.
        if known and now and now != known:
            lines.append((new_email or say_it_is_well)())
        lines.append(keep_what_is_wrong(known_file, now))
    for line in lines:
        if line:
            print(line, flush=True)
    return 1 if now else 0


if __name__ == "__main__":
    sys.exit(main())
