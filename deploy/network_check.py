#!/usr/bin/env python3
"""Keep the Pi on the home network: notice when it can no longer reach the
router, and bring it back.

    python3 network_check.py          what edfinder-network-check.service runs:
                                      look every two minutes, for ever
    python3 network_check.py --look   look once and say; change nothing

Why. On 1 December 2026 the Pi's Wi-Fi froze at 03:35, five minutes into the
night's big downloads from Spansh. It still looked connected, but nothing got
through: not the site (Cloudflare's error 1033), not SSH, not a ping. It
stayed that way for ten hours, until the owner pulled the plug. The Wi-Fi
chip reported no error. Pulling the plug, that is starting the Pi afresh,
was what brought it back.

What it does. Every two minutes it asks the router (the Pi's way out to the
internet, read from the kernel's routing table) to answer a ping:

    the router answers          all is well (said only when it had not been)
    no answer, under 6 minutes  noted, nothing done: a router restarting takes
                                a few minutes, and so does the Wi-Fi rejoining
    no answer for 6 minutes     the connection the Pi reaches the router through
                                is dropped and made again, once
    no answer for 15 minutes    the Pi is restarted (the owner agreed this on
                                1 December 2026), unless
                                  - a backup is running, or one is being
                                    brought back: that is between the Pi's
                                    own drives and needs no network;
                                  - this check restarted it less than 6 hours
                                    ago: if the router itself is down, the Pi
                                    is not restarted over and over.

The minutes are counted from the Pi's start at the earliest: a spell without
the router that began before the Pi started is over, so a Pi that has just
started has its full 6 and 15 minutes to find the router.

The database comes back from a restart by itself, as from a power cut, and
the site, the tunnel and the nightly jobs' timers start again with the Pi.
A nightly job that a restart stops carries on from where it was the next time
it runs.

What it saw last is kept in /var/lib/edfinder/network-check.json, so a
restart it made is remembered across the restart.

Standard library only; needs Python 3.8 or newer, and root (to restart the
connection and the Pi). Uses ping, nmcli (NetworkManager) and systemctl.
"""
from __future__ import annotations

import argparse
import json
import os
import socket
import struct
import subprocess
import sys
import time
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence, Tuple

EVERY_SECONDS = 120
RECONNECT_AFTER_SECONDS = 6 * 60
RESTART_AFTER_SECONDS = 15 * 60
# The Pi is not restarted again by this check within this long of the last time.
RESTART_GAP_SECONDS = 6 * 60 * 60
PINGS = 3
COMMAND_SECONDS = 120

ROUTES = Path("/proc/net/route")
UPTIME = Path("/proc/uptime")
STATE = Path("/var/lib/edfinder/network-check.json")
# Used when no route to the router is left at all.
WIFI = "wlan0"
# What the Pi is not restarted beside: a backup, a restore test (its name begins
# the same), a full restore, which cannot be carried on after a restart and takes
# a day, and an update. The last three are "active" while they run, not
# "activating" as a timer's job is.
BACKUPS = ("edfinder-backup-*.service", "edfinder-restore-*.service", "edfinder-update.service")

Run = Callable[[Sequence[str]], Tuple[int, str]]


def run(arguments: Sequence[str]) -> Tuple[int, str]:
    """Run one command. Its exit code, and what it printed (both streams)."""
    try:
        result = subprocess.run(list(arguments), capture_output=True, text=True,
                                timeout=COMMAND_SECONDS)
    except FileNotFoundError:
        return 127, "%s is not installed" % arguments[0]
    except subprocess.TimeoutExpired:
        return 124, "%s did not finish within %d seconds" % (arguments[0], COMMAND_SECONDS)
    except PermissionError:
        return 126, "%s could not be run; this needs sudo" % arguments[0]
    return result.returncode, (result.stdout + result.stderr).strip()


def router(routes: str) -> Optional[Tuple[str, str]]:
    """The router's address and the connection that reaches it, from the
    kernel's routing table (/proc/net/route), or None when there is no way
    out. With two ways out (a cable and the Wi-Fi), the one the kernel uses:
    the lowest metric."""
    best = None
    for line in routes.splitlines()[1:]:
        fields = line.split()
        if len(fields) < 8 or fields[1] != "00000000":
            continue
        try:
            flags, gateway, metric = int(fields[3], 16), int(fields[2], 16), int(fields[6])
        except ValueError:
            continue
        if not flags & 0x2 or gateway == 0:  # RTF_GATEWAY
            continue
        address = socket.inet_ntoa(struct.pack("<I", gateway))
        if best is None or metric < best[0]:
            best = (metric, address, fields[0])
    return None if best is None else (best[1], best[2])


def answers(address: str, ask: Run) -> bool:
    """Whether the router answers a ping, given three tries."""
    return any(ask(["ping", "-c", "1", "-W", "2", address])[0] == 0 for _ in range(PINGS))


def backup_running(ask: Run) -> bool:
    code, printed = ask(["systemctl", "list-units", "--type=service", "--state=activating,active",
                         "--plain", "--no-legend", "--no-pager", *BACKUPS])
    return code == 0 and any(".service" in line for line in printed.splitlines())


def minutes(seconds: float) -> str:
    whole = int(seconds // 60)
    if whole >= 120 and whole % 60 == 0:
        return "%d hours" % (whole // 60)
    return "%d minute%s" % (whole, "" if whole == 1 else "s")


def decide(state: Dict, now: float, uptime: float, reached: bool,
           backup: bool) -> Tuple[Dict, Optional[str], List[str]]:
    """What to do this round. Returns the new state, the action ("reconnect",
    "restart" or None) and the lines to say.

    The state holds when the router stopped answering (``down_since``),
    whether the connection has been made again since (``reconnected``), and
    when this check last restarted the Pi (``restarted_at``).
    """
    state = dict(state)
    down_since = state.get("down_since")
    if reached:
        if down_since is None:
            return state, None, []
        state.update(down_since=None, reconnected=False)
        return state, None, ["The router answers again, after %s without it."
                             % minutes(now - down_since)]
    boot = now - uptime
    if down_since is None or down_since < boot:
        # A new spell without the router; one from before the Pi started is over.
        state.update(down_since=now, reconnected=False)
        return state, None, ["The router does not answer. The connection is made again "
                             "after %s without it, and the Pi restarted after %s."
                             % (minutes(RECONNECT_AFTER_SECONDS), minutes(RESTART_AFTER_SECONDS))]
    down = now - down_since
    said = "The router has not answered for %s." % minutes(down)
    if down >= RESTART_AFTER_SECONDS:
        restarted = state.get("restarted_at")
        if backup:
            return state, None, [said, "The Pi is not restarted while a backup is running or being brought back."]
        if restarted is not None and now - restarted < RESTART_GAP_SECONDS:
            return state, None, [said, "This check restarted the Pi %s ago, so it is not "
                                 "restarted again until %s have passed; the router itself "
                                 "may be down." % (minutes(now - restarted),
                                                   minutes(RESTART_GAP_SECONDS))]
        state["restarted_at"] = now
        return state, "restart", [said, "Restarting the Pi."]
    if down >= RECONNECT_AFTER_SECONDS and not state.get("reconnected"):
        state["reconnected"] = True
        return state, "reconnect", [said, "Making the connection again."]
    return state, None, [said]


def reconnect(connection: str, ask: Run) -> List[str]:
    code, printed = ask(["nmcli", "device", "disconnect", connection])
    lines = [] if code == 0 else ["Dropping %s failed: %s" % (connection, printed or code)]
    code, printed = ask(["nmcli", "--wait", "60", "device", "connect", connection])
    lines.append("%s is connected again." % connection if code == 0
                 else "Connecting %s again failed: %s" % (connection, printed or code))
    return lines


def load(path: Path) -> Dict:
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return state if isinstance(state, dict) else {}


def save(path: Path, state: Dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    spare = path.with_suffix(".new")
    # Pushed to the drive before the swap and the folder after it: a power cut
    # then leaves the old file or the new one, whole, and never an empty one.
    with open(spare, "w", encoding="utf-8") as out:
        out.write(json.dumps(state))
        out.flush()
        os.fsync(out.fileno())
    os.replace(spare, path)
    folder = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(folder)
    finally:
        os.close(folder)


def one_round(ask: Run, state_path: Path, routes: Path, uptime_path: Path,
              now: Callable[[], float], change: bool, say: Callable[[str], None]) -> bool:
    """Look once, and act unless ``change`` is False. Whether the router answered."""
    try:
        way = router(routes.read_text(encoding="utf-8"))
    except OSError:
        way = None
    reached = way is not None and answers(way[0], ask)
    if not change:
        say("The router (%s, through %s) %s." % (way[0], way[1], "answers" if reached
                                                 else "does not answer")
            if way else "The Pi has no way out to the router: no default route.")
        return reached
    try:
        uptime = float(uptime_path.read_text(encoding="ascii").split()[0])
    except (OSError, ValueError, IndexError):
        uptime = 0.0
    before = load(state_path)
    state, action, lines = decide(before, now(), uptime, reached,
                                  backup=not reached and backup_running(ask))
    if action == "reconnect":
        lines += reconnect(way[1] if way else WIFI, ask)
    if state != before or action:
        save(state_path, state)
    for line in lines:
        say(line)
    if action == "restart":
        code, printed = ask(["systemctl", "reboot"])
        if code != 0:
            say("Restarting failed: %s" % (printed or code))
    return reached


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Notice when the Pi can no longer reach the router, and bring it back.")
    parser.add_argument("--look", action="store_true", help="look once and say; change nothing")
    arguments = parser.parse_args(argv)

    def say(line: str) -> None:
        print(line, flush=True)

    if arguments.look:
        return 0 if one_round(run, STATE, ROUTES, UPTIME, time.time, False, say) else 1
    while True:
        try:
            one_round(run, STATE, ROUTES, UPTIME, time.time, True, say)
        except Exception as failure:  # noqa: BLE001 - the check must keep going
            say("The check failed this round: %s" % failure)
        time.sleep(EVERY_SECONDS)


if __name__ == "__main__":
    sys.exit(main())
