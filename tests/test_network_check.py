"""The check that keeps the Pi on the home network (deploy/network_check.py).

On 1 December 2026 the Pi's Wi-Fi froze during the night's downloads and the
site was gone for ten hours, until the owner pulled the plug. The check asks
the router to answer every two minutes; without an answer it makes the
connection again after 6 minutes, and restarts the Pi after 15, with the
limits the owner agreed: not while a backup runs, not in the Pi's first 15
minutes, not twice within 6 hours.

Commands are played back here: nothing pings, reconnects or restarts.
"""
from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("network_check", ROOT / "deploy" / "network_check.py")
tool = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tool)

MINUTE = 60.0
HEADER = "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT"
# The home router, 192.168.178.1, as the kernel writes it (little-endian hex).
WIFI_WAY = "wlan0\t00000000\t01B2A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0"
WIFI_NET = "wlan0\t00B2A8C0\t00000000\t0001\t0\t0\t600\t00FFFFFF\t0\t0\t0"
CABLE_WAY = "eth0\t00000000\t01B2A8C0\t0003\t0\t0\t100\t00000000\t0\t0\t0"
DOCKER_NET = "docker0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0"


def table(*lines: str) -> str:
    return "\n".join((HEADER,) + lines) + "\n"


# -- the way to the router ----------------------------------------------------------------------


def test_the_router_is_read_from_the_kernels_routing_table():
    assert tool.router(table(DOCKER_NET, WIFI_NET, WIFI_WAY)) == ("192.168.178.1", "wlan0")


def test_with_a_cable_and_the_wi_fi_the_way_the_kernel_uses_is_taken():
    assert tool.router(table(WIFI_WAY, CABLE_WAY, WIFI_NET)) == ("192.168.178.1", "eth0")


@pytest.mark.parametrize("routes", [
    table(),
    table(WIFI_NET, DOCKER_NET),
    table("wlan0\t00000000\tnot-hex\t0003\t0\t0\t600\t00000000\t0\t0\t0", "short line"),
])
def test_no_way_out_is_none(routes):
    assert tool.router(routes) is None


def test_this_machines_own_table_is_read_without_trouble():
    routes = Path("/proc/net/route")
    if not routes.exists():
        pytest.skip("no /proc/net/route here")
    way = tool.router(routes.read_text(encoding="utf-8"))
    assert way is None or (way[0].count(".") == 3 and way[1])


# -- what to do, round by round ------------------------------------------------------------------


class Rounds:
    """The check's rounds, two minutes apart, on a Pi that started long ago."""

    def __init__(self, uptime: float = 10 * 60 * MINUTE) -> None:
        self.state: dict = {}
        self.now = 1_000_000.0
        self.uptime = uptime

    def go(self, reached: bool, backup: bool = False, minutes: float = 2):
        self.now += minutes * MINUTE
        self.uptime += minutes * MINUTE
        self.state, action, lines = tool.decide(self.state, self.now, self.uptime, reached, backup)
        return action, lines


def test_while_the_router_answers_nothing_is_done_or_said():
    rounds = Rounds()
    for _ in range(5):
        assert rounds.go(True) == (None, [])
    assert rounds.state.get("down_since") is None


def test_no_answer_first_reconnects_once_then_restarts_the_pi():
    rounds = Rounds()
    action, lines = rounds.go(False)
    assert action is None and "does not answer" in lines[0]
    assert rounds.go(False)[0] is None  # 2 minutes
    assert rounds.go(False)[0] is None  # 4 minutes
    action, lines = rounds.go(False)  # 6 minutes
    assert action == "reconnect" and lines[0] == "The router has not answered for 6 minutes."
    for _ in range(4):  # 8 to 14 minutes: the connection is not made again and again
        assert rounds.go(False)[0] is None
    action, lines = rounds.go(False)  # 16 minutes
    assert action == "restart" and lines == ["The router has not answered for 16 minutes.",
                                             "Restarting the Pi."]
    assert rounds.state["restarted_at"] == rounds.now


def test_when_the_router_answers_again_that_is_said_and_the_count_starts_afresh():
    rounds = Rounds()
    for _ in range(4):
        rounds.go(False)
    action, lines = rounds.go(True)
    assert action is None and lines == ["The router answers again, after 8 minutes without it."]
    assert rounds.state["down_since"] is None and not rounds.state["reconnected"]
    rounds.go(False)
    for _ in range(2):
        assert rounds.go(False)[0] is None
    # A new spell: the connection is made again once more.
    assert rounds.go(False)[0] == "reconnect"


def test_the_pi_is_not_restarted_while_a_backup_is_running():
    rounds = Rounds()
    rounds.go(False)
    action, lines = rounds.go(False, backup=True, minutes=20)
    assert action is None and lines[-1] == "The Pi is not restarted while a backup is running or being brought back."
    assert rounds.go(False)[0] == "restart"


def test_a_pi_that_has_just_started_is_given_its_full_15_minutes():
    rounds = Rounds(uptime=0)
    rounds.go(False)  # up 2 minutes, without the router since then
    assert rounds.go(False, minutes=12)[0] == "reconnect"  # up 14 minutes
    assert rounds.go(False, minutes=4)[0] == "restart"  # 16 minutes without the router


def test_a_spell_from_before_the_pi_started_is_over():
    rounds = Rounds(uptime=3 * MINUTE)
    rounds.state = {"down_since": rounds.now - 60 * MINUTE, "reconnected": True,
                    "restarted_at": rounds.now - 61 * MINUTE}
    action, lines = rounds.go(False)
    assert action is None and "does not answer" in lines[0]
    assert rounds.state["down_since"] == rounds.now and not rounds.state["reconnected"]


def test_the_pi_is_not_restarted_twice_within_6_hours():
    rounds = Rounds()
    rounds.go(False)
    assert rounds.go(False, minutes=16)[0] == "restart"
    # The router itself is down: the Pi comes back, waits, and is not restarted again.
    rounds.uptime = 0
    rounds.go(False)
    rounds.go(False, minutes=20)
    action, lines = rounds.go(False, minutes=60)
    assert action is None and "is not restarted again until 6 hours have passed" in lines[-1]
    # Six hours after the last restart, it may restart once more.
    assert rounds.go(False, minutes=4 * 60)[0] is None  # 5 hours 22 minutes after it
    assert rounds.go(False, minutes=60)[0] == "restart"  # 6 hours 22 minutes after it


# -- one round, with the commands played back --------------------------------------------------


class PlayedBack:
    """The commands the check runs, answered from a fixed list."""

    def __init__(self, ping: int = 0, backups: str = "") -> None:
        self.ping, self.backups = ping, backups
        self.asked: list[list[str]] = []

    def __call__(self, arguments):
        self.asked.append(list(arguments))
        if arguments[0] == "ping":
            return self.ping, ""
        if arguments[:2] == ["systemctl", "list-units"]:
            return 0, self.backups
        return 0, ""

    def of(self, command: str) -> list[list[str]]:
        return [asked for asked in self.asked if asked[0] == command]


@pytest.fixture
def pi(tmp_path):
    routes, uptime = tmp_path / "route", tmp_path / "uptime"
    routes.write_text(table(WIFI_NET, WIFI_WAY), encoding="utf-8")
    uptime.write_text("86400.25 300000.00\n", encoding="ascii")
    return tmp_path / "state" / "network-check.json", routes, uptime


def one(ask, pi, now, change=True):
    said: list[str] = []
    reached = tool.one_round(ask, pi[0], pi[1], pi[2], lambda: now, change, said.append)
    return reached, said


def test_a_round_with_the_router_answering_writes_nothing(pi):
    ask = PlayedBack(ping=0)
    assert one(ask, pi, 1000.0) == (True, [])
    assert ask.of("ping") == [["ping", "-c", "1", "-W", "2", "192.168.178.1"]]
    assert not pi[0].exists()


def test_rounds_without_the_router_reconnect_the_wi_fi_then_restart_the_pi(pi):
    ask = PlayedBack(ping=1)
    assert one(ask, pi, 1000.0)[0] is False
    assert len(ask.of("ping")) == 3 and pi[0].exists()
    one(ask, pi, 1000.0 + 6 * MINUTE)
    assert ask.of("nmcli") == [["nmcli", "device", "disconnect", "wlan0"],
                               ["nmcli", "--wait", "60", "device", "connect", "wlan0"]]
    reached, said = one(ask, pi, 1000.0 + 15 * MINUTE)
    assert said[-1] == "Restarting the Pi." and ask.of("systemctl")[-1] == ["systemctl", "reboot"]
    assert tool.load(pi[0])["restarted_at"] == 1000.0 + 15 * MINUTE


def test_a_restore_its_test_and_an_update_hold_it_too():
    """They are started through systemd-run, and are "active" while they run. A
    timer's job is "activating"."""
    asked = []
    tool.backup_running(lambda command: (asked.append(list(command)), (0, ""))[1])
    assert "--state=activating,active" in asked[0]
    assert asked[0][-3:] == ["edfinder-backup-*.service", "edfinder-restore-*.service", "edfinder-update.service"]
    # The name the README starts a full restore under. Cut off after a day, it has to begin again.
    text = (Path(__file__).resolve().parents[1] / "README.md").read_text(encoding="utf-8")
    assert "systemd-run --unit=edfinder-restore-full " in text


def test_a_running_backup_holds_the_restart(pi):
    ask = PlayedBack(ping=1, backups="edfinder-backup-full.service loaded activating start x")
    one(ask, pi, 1000.0)
    reached, said = one(ask, pi, 1000.0 + 20 * MINUTE)
    assert said[-1] == "The Pi is not restarted while a backup is running or being brought back."
    assert ["systemctl", "reboot"] not in ask.asked


def test_with_no_way_out_left_the_wi_fi_is_connected_again(pi):
    pi[1].write_text(table(WIFI_NET), encoding="utf-8")
    ask = PlayedBack()
    one(ask, pi, 1000.0)
    one(ask, pi, 1000.0 + 6 * MINUTE)
    assert ask.of("ping") == []
    assert ask.of("nmcli")[-1] == ["nmcli", "--wait", "60", "device", "connect", "wlan0"]


def test_looking_only_changes_nothing(pi):
    ask = PlayedBack(ping=1)
    reached, said = one(ask, pi, 1000.0, change=False)
    assert reached is False and said == ["The router (192.168.178.1, through wlan0) does not answer."]
    assert not pi[0].exists() and ask.of("nmcli") == [] and ask.of("systemctl") == []


def test_a_state_file_that_cannot_be_read_is_started_afresh(pi):
    pi[0].parent.mkdir()
    pi[0].write_text("not json", encoding="utf-8")
    assert tool.load(pi[0]) == {}
    pi[0].write_text("[]", encoding="utf-8")
    assert tool.load(pi[0]) == {}


# -- the service ---------------------------------------------------------------------------------


def test_the_service_runs_the_check_all_the_time_and_starts_with_the_pi():
    lines = (ROOT / "deploy" / "edfinder-network-check.service").read_text(encoding="utf-8").splitlines()
    for line in ("ExecStart=/usr/bin/python3 /opt/edfinder/network_check.py",
                 "Type=simple", "Restart=always", "WantedBy=multi-user.target"):
        assert line in lines
