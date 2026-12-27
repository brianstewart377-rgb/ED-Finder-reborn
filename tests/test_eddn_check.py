"""The check on the EDDN listener (deploy/eddn_check.py).

The listener's sightings can only be gathered as they happen. Docker starts
it again when it stops, but does nothing about a container that is running
and no longer working, and nobody was told about one. The check asks Docker
how the listener is every half hour, starts an unwell one afresh, and fails
its run (which is reported, so an email follows) whenever it is not working.

Most of this is checked with Docker's answers played back. The last test
asks the real Docker about a real container that is unwell, because what
matters most here is that Docker's answer is read the way Docker gives it.
CI sets REQUIRE_DOCKER_TESTS=1, so that test cannot be skipped there.

The same run asks systemd whether any of ED-Finder's timers has stopped
(marked failed), and fails if one has: a stopped timer's job never runs, so
nothing else would say.

It also looks at the site, the API, the drives and the heat, and each trouble
is told once and once more when it is over (the last part of this file). In
the tests before those, all of that is well.
"""
from __future__ import annotations

import importlib.util
import json
import sys
import time
import uuid
from pathlib import Path

import pytest

from tests.test_deploy_docker import _REASON as NO_DOCKER
from tests.test_deploy_docker import base_image
from tests.test_deploy_docker import docker as real_docker

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "eddn_v3" / "src"))
from edfinder_observe.metrics import Metrics  # noqa: E402

_spec = importlib.util.spec_from_file_location("eddn_check", ROOT / "deploy" / "eddn_check.py")
tool = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tool)
REST_WELL = tool.ALL_WELL + "\n"


@pytest.fixture(autouse=True)
def the_rest_is_well(monkeypatch, tmp_path):
    """The site and the machine are well, and the last look is kept in a folder
    of the test's own."""
    monkeypatch.setattr(tool, "site_and_machine", lambda known: {})
    monkeypatch.setattr(tool, "KNOWN_FILE", tmp_path / "lib" / "eddn-check.json")
    monkeypatch.setattr(tool, "say_it_is_well", lambda: pytest.fail("nothing is sent in these tests"))


class PlayedBack:
    """Docker, answering "how is the listener?" with one fixed answer."""

    def __init__(self, answer: tuple[int, str], restart: tuple[int, str] = (0, "edfinder-eddn"),
                 health_log: str = "ok") -> None:
        self.answer, self.restart, self.health_log = answer, restart, health_log
        self.asked: list[list[str]] = []

    def __call__(self, arguments):
        self.asked.append(list(arguments))
        if tool.SAID_FORMAT in arguments:
            return 0, self.health_log
        return self.restart if arguments[0] == "restart" else self.answer

    @property
    def restarts(self) -> list[list[str]]:
        return [arguments for arguments in self.asked if arguments[0] == "restart"]


class Timers:
    """systemd, answering "which of ED-Finder's timers have failed?" with one
    fixed answer: none of them, unless a test says otherwise."""

    def __init__(self, answer: tuple[int, str] = (0, "")) -> None:
        self.answer = answer
        self.asked: list[list[str]] = []

    def __call__(self, arguments):
        self.asked.append(list(arguments))
        return self.answer


def run(docker: PlayedBack, *argv: str, capsys, timers: Timers | None = None) -> tuple[int, str]:
    code = tool.main(list(argv), ask=docker, timers=timers or Timers())
    return code, capsys.readouterr().out


def test_a_healthy_listener_is_left_alone(capsys):
    docker = PlayedBack((0, "running healthy 0"))
    code, said = run(docker, capsys=capsys)
    assert code == 0 and said == "The listener is running and healthy.\n" + REST_WELL
    assert docker.restarts == []
    # Two questions, about the listener's container and nothing else.
    assert docker.asked == [["inspect", "--type", "container", "--format", wanted, "edfinder-eddn"]
                            for wanted in (tool.FORMAT, tool.SAID_FORMAT)]


def test_what_the_listener_says_about_planets_is_passed_on(capsys):
    """Its own words (metrics.planets), newest last, as Docker keeps them."""
    metrics = Metrics(clock=lambda: 1000.0)
    waiting = metrics.planets()
    metrics.body_tables_missing(12)
    docker = PlayedBack((0, "running healthy 0"), health_log="ok\n%s\n\nok\n%s\n" % (waiting, metrics.planets()))
    code, said = run(docker, capsys=capsys)
    assert code == 0
    assert "About planets, it says: waiting for migration 042. Since the start: 0 flag" in said
    assert "12 sightings lost or left out" in said and "nothing to save yet" not in said


def test_planet_sightings_that_cannot_be_saved_fail_the_run_without_a_restart(capsys):
    metrics = Metrics(clock=lambda: 1000.0)
    metrics.body_flush_failure(4)
    docker = PlayedBack((0, "running healthy 0"), health_log="ok\n%s\n" % metrics.planets())
    code, said = run(docker, capsys=capsys)
    assert code == 1
    assert "FAILING (4 failed writes in a row)" in said and "station sightings are not affected" in said
    assert docker.restarts == []


def test_what_is_saved_beside_the_dockings_fails_the_run_once_it_has_gone_wrong_for_long(capsys):
    clock = [1000.0]
    metrics = Metrics(clock=lambda: clock[0])

    def look() -> tuple[int, str]:
        docker = PlayedBack((0, "running healthy 0"),
                            health_log="ok\n%s\n%s\n" % (metrics.planets(), metrics.stations()))
        code, said = run(docker, capsys=capsys)
        assert docker.restarts == []
        return code, said

    code, said = look()
    assert code == 0 and "About stations, it says: 0 dockings read and 0 refused since the start." in said
    metrics.markets_failed(dropped=False)
    clock[0] += 870
    metrics.markets_failed(dropped=False)
    assert look()[0] == 0
    clock[0] += 60
    metrics.markets_failed(dropped=False)
    code, said = look()
    assert code == 1 and "The dockings themselves are still saved, and it was not started afresh." in said
    assert ("About stations, it says: FAILING: what each has in stock has not been saved for 16 minutes "
            "(3 tries in a row). 0 dockings read") in said
    # Saved once: that is over.
    metrics.markets_saved(1, 0)
    assert look()[0] == 0


def test_a_listener_that_has_just_started_is_given_time(capsys):
    docker = PlayedBack((0, "running starting 0"))
    code, said = run(docker, capsys=capsys)
    assert code == 0 and "has just started" in said
    assert docker.restarts == []


def test_a_listener_that_runs_but_is_unwell_is_started_afresh_and_the_run_fails(capsys):
    docker = PlayedBack((0, "running unhealthy 7"))
    code, said = run(docker, capsys=capsys)
    # Failed, so that it is reported and an email follows.
    assert code == 1
    assert "its own health check has failed 7 times in a row" in said
    assert "It has been started afresh." in said
    # Thirty seconds to write what it holds: the same as in deploy/pi/eddn.yml.
    assert docker.restarts == [["restart", "-t", "30", "edfinder-eddn"]]
    assert "stop_grace_period: 30s" in (ROOT / "deploy" / "pi" / "eddn.yml").read_text()


def test_looking_only_changes_nothing(capsys):
    docker = PlayedBack((0, "running unhealthy 1"))
    code, said = run(docker, "--look", capsys=capsys)
    assert code == 1
    assert "has failed 1 time in a row" in said and "Nothing was changed (--look)." in said
    assert docker.restarts == []


@pytest.mark.parametrize("status", ["exited", "restarting", "paused", "created", "dead"])
def test_a_listener_that_is_not_running_fails_the_run_and_is_not_started(status, capsys):
    """It may have been stopped on purpose, and Docker's own restart rule is
    already at work on one that crashed."""
    docker = PlayedBack((0, "%s none 0" % status))
    code, said = run(docker, capsys=capsys)
    assert code == 1
    assert "The listener is not running (Docker says: %s)." % status in said
    assert "sudo docker compose -f /opt/edfinder/eddn.yml up -d" in said
    assert docker.restarts == []


@pytest.mark.parametrize("printed", [
    "Error response from daemon: No such container: edfinder-eddn",
    "Error: No such object: edfinder-eddn",
])
def test_a_machine_without_the_listener_says_how_to_start_it(printed, capsys):
    docker = PlayedBack((1, printed))
    code, said = run(docker, capsys=capsys)
    assert code == 1
    assert "The listener's container (edfinder-eddn) is not on this machine." in said
    assert docker.restarts == []


@pytest.mark.parametrize("answer, reason", [
    ((126, "docker could not be run; this needs sudo"), "this needs sudo"),
    ((1, "Cannot connect to the Docker daemon at unix:///var/run/docker.sock."), "Cannot connect"),
    ((0, "something else entirely"), "was not understood"),
    ((0, ""), "was not understood"),
])
def test_when_docker_cannot_say_the_run_fails_with_the_reason(answer, reason, capsys):
    docker = PlayedBack(answer)
    code, said = run(docker, capsys=capsys)
    assert code == 1
    assert "Could not ask Docker about the listener" in said and reason in said
    assert docker.restarts == []


def test_a_listener_with_no_health_check_is_not_called_well(capsys):
    docker = PlayedBack((0, "running none 0"))
    code, said = run(docker, capsys=capsys)
    assert code == 1 and "has no health check" in said
    assert docker.restarts == []


def test_a_restart_that_fails_is_said(capsys):
    docker = PlayedBack((0, "running unhealthy 3"),
                        restart=(1, "Error response from daemon: cannot restart container"))
    code, said = run(docker, capsys=capsys)
    assert code == 1
    assert "Starting it afresh failed: Error response from daemon: cannot restart container" in said


# -- ED-Finder's timers ----------------------------------------------------------------

HEALTHY = (0, "running healthy 0")
# What the Pi itself printed on 25 November 2026 (systemctl --failed), three
# days after its weekly full backup's timer had stopped.
THE_PIS_OWN_LINE = "● edfinder-backup-full.timer loaded    failed failed ED-Finder: back up the whole database"


def test_a_timer_that_has_stopped_fails_the_run_and_is_named(capsys):
    docker, timers = PlayedBack(HEALTHY), Timers((0, THE_PIS_OWN_LINE))
    code, said = run(docker, capsys=capsys, timers=timers)
    assert code == 1
    assert said.splitlines() == [
        "The listener is running and healthy.",
        "The timer edfinder-backup-full.timer has stopped: systemd could not start its job and has "
        "given up on the timer. The job will not run again until the timer is restarted.",
        "To see why: systemctl status edfinder-backup-full.timer --no-pager",
        "To restart it (a job whose time was missed then starts at once): "
        "sudo systemctl restart edfinder-backup-full.timer",
        tool.ALL_WELL]
    # systemd is asked one thing, which changes nothing: no timer is restarted
    # from here, and nor is the healthy listener.
    assert timers.asked == [["list-units", "--type=timer", "--state=failed", "--all", "--plain",
                             "--no-legend", "--no-pager", "edfinder-*.timer"]]
    assert docker.restarts == []


def test_every_stopped_timer_is_named_once_however_systemd_lists_it(capsys):
    listed = ("edfinder-galaxy-update.timer loaded failed failed ED-Finder: bring the galaxy up to date\n"
              "  edfinder-backup-small.timer  loaded  failed  failed  ED-Finder: back up the users\n"
              "* edfinder-galaxy-update.timer loaded failed failed ED-Finder: bring the galaxy up to date\n"
              "\n")
    code, said = run(PlayedBack(HEALTHY), "--look", capsys=capsys, timers=Timers((0, listed)))
    assert code == 1
    assert said.count("The timer edfinder-galaxy-update.timer has stopped") == 1
    assert said.count("The timer edfinder-backup-small.timer has stopped") == 1
    assert said.index("edfinder-galaxy-update.timer") < said.index("edfinder-backup-small.timer")


def test_with_no_timer_stopped_nothing_more_is_said(capsys):
    timers = Timers((0, ""))
    code, said = run(PlayedBack(HEALTHY), capsys=capsys, timers=timers)
    assert (code, said) == (0, "The listener is running and healthy.\n" + REST_WELL)
    assert len(timers.asked) == 1


def test_a_stopped_timer_and_an_unwell_listener_are_both_said(capsys):
    docker = PlayedBack((0, "running unhealthy 3"))
    code, said = run(docker, capsys=capsys, timers=Timers((0, THE_PIS_OWN_LINE)))
    assert code == 1 and len(docker.restarts) == 1
    assert "It has been started afresh." in said
    assert "The timer edfinder-backup-full.timer has stopped" in said


@pytest.mark.parametrize("answer, reason", [
    ((1, "Failed to connect to bus: Host is down"), "Failed to connect to bus: Host is down"),
    ((127, "systemctl is not installed"), "systemctl is not installed"),
    ((1, ""), "systemctl gave no reason"),
])
def test_when_systemd_cannot_say_the_run_fails_with_the_reason(answer, reason, capsys):
    code, said = run(PlayedBack(HEALTHY), capsys=capsys, timers=Timers(answer))
    assert code == 1
    assert said.splitlines() == ["The listener is running and healthy.",
                                 "Could not ask systemd about ED-Finder's timers: " + reason,
                                 tool.ALL_WELL]


def test_the_real_systemctl_answers_or_says_why_not():
    """On a machine with systemd it lists the failed ones (none of ours here);
    on one without, the reason comes back and nothing is raised."""
    code, printed = tool.systemctl(["list-units", "--type=timer", "--state=failed", "--all", "--plain",
                                    "--no-legend", "--no-pager", "edfinder-test-no-such-*.timer"])
    assert isinstance(code, int) and isinstance(printed, str)
    assert (code, printed) == (0, "") or (code != 0 and printed)
    well, lines = tool.stopped_timers(lambda arguments: (code, printed))
    assert well is (code == 0) and bool(lines) is (code != 0)


def test_the_timer_runs_it_every_half_hour_and_the_listener_keeps_its_health_check():
    timer = (ROOT / "deploy" / "edfinder-eddn-check.timer").read_text()
    assert "OnCalendar=*-*-* *:07,37:00 UTC" in timer.splitlines()
    service = (ROOT / "deploy" / "edfinder-eddn-check.service").read_text().splitlines()
    assert "ExecStart=/usr/bin/python3 /opt/edfinder/eddn_check.py" in service
    # The check reads the health check the listener's image carries.
    assert "HEALTHCHECK" in (ROOT / "apps" / "eddn_v3" / "Dockerfile").read_text()


@pytest.mark.skipif(bool(NO_DOCKER), reason=NO_DOCKER or "available")
def test_the_real_docker_is_read_rightly_about_a_real_unwell_container(monkeypatch, capsys):
    name = "edft-eddn-check-" + uuid.uuid4().hex[:8]
    monkeypatch.setattr(tool, "CONTAINER", name)
    monkeypatch.setattr(tool, "STOP_SECONDS", 2)

    def wait_for(health: str) -> tuple[str, str, int]:
        seen = ("", "", 0)
        for _ in range(120):
            seen = tool.look(tool.docker)
            if seen[1] == health:
                return seen
            time.sleep(0.25)
        raise AssertionError("the container never became %s; last seen: %r" % (health, seen))

    assert tool.look(tool.docker) == ("absent", "none", 0)
    assert tool.main([], ask=tool.docker, timers=Timers()) == 1
    assert "is not on this machine" in capsys.readouterr().out
    try:
        # A container with a health check that fails until a file is made in
        # it: running, and unwell, as a stuck listener would be.
        real_docker("run", "-d", "--name", name, "--health-cmd", "test -f /tmp/well",
                    "--health-interval", "1s", "--health-retries", "1",
                    "--health-start-period", "0s", base_image())
        running, health, failed = wait_for("unhealthy")
        assert running == "running" and failed >= 1
        started = real_docker("inspect", "--format", "{{.State.StartedAt}}", name)

        assert tool.main(["--look"], ask=tool.docker, timers=Timers()) == 1
        assert "Nothing was changed (--look)." in capsys.readouterr().out
        assert real_docker("inspect", "--format", "{{.State.StartedAt}}", name) == started

        assert tool.main([], ask=tool.docker, timers=Timers()) == 1
        assert "It has been started afresh." in capsys.readouterr().out
        assert real_docker("inspect", "--format", "{{.State.StartedAt}}", name) != started

        # Made well, it is found well and left alone.
        real_docker("exec", name, "touch", "/tmp/well")
        wait_for("healthy")
        started = real_docker("inspect", "--format", "{{.State.StartedAt}}", name)
        assert tool.main([], ask=tool.docker, timers=Timers()) == 0
        assert capsys.readouterr().out == (
            "The listener is running and healthy.\n" + REST_WELL + "Over since the last look: listener.\n")
        assert real_docker("inspect", "--format", "{{.State.StartedAt}}", name) == started

        # Stopped by hand: said, and not started.
        real_docker("stop", "-t", "1", name)
        assert tool.main([], ask=tool.docker, timers=Timers()) == 1
        assert "The listener is not running (Docker says: exited)." in capsys.readouterr().out
        assert tool.look(tool.docker)[0] == "exited"
    finally:
        real_docker("rm", "-f", name, check=False)


# -- the site, the API, the drives and the heat ---------------------------------------

PAGE = (200, b'<meta name="edfinder-build-sha" content="x">')
API_WELL = (200, b'{"status":"ok","database":"connected"}')


class Web:
    """The three addresses, each with its answers in turn; the last one stays."""

    def __init__(self, here=(PAGE,), outside=(PAGE,), api=(API_WELL,)) -> None:
        self.answers = {tool.SITE_HERE + "/": list(here), tool.SITE_OUTSIDE + "/": list(outside),
                        tool.SITE_HERE + "/api/health": list(api)}
        self.asked: list[str] = []
        self.pauses: list[float] = []

    def __call__(self, address):
        self.asked.append(address)
        answers = self.answers[address]
        return answers.pop(0) if len(answers) > 1 else answers[0]

    def look(self) -> dict:
        return tool.site_and_api(self, self.pauses.append)


GONE = (0, b"[Errno 111] Connection refused")


def test_a_site_that_answers_is_asked_once():
    web = Web()
    assert web.look() == {} and web.pauses == []
    assert sorted(web.asked) == sorted(web.answers)


@pytest.mark.parametrize("web, names, said", [
    (Web(here=[GONE]), ["site"], "on this machine itself: no answer: [Errno 111] Connection refused."),
    (Web(here=[(200, b"Welcome to nginx!")]), ["site"], "what came is not a page of the site"),
    # Cloudflare's own code for a tunnel with nobody at the other end.
    (Web(outside=[(530, b"")]), ["outside"], "from outside (https://ed-finder.app): it answered with code 530."),
    (Web(api=[(503, b"")]), ["api"], "cannot reach the database, or every connection is taken"),
    (Web(api=[(502, b"")]), ["api"], "The API does not answer: it answered with code 502."),
    (Web(api=[(200, b"<html>")]), ["api"], "not that it is well"),
    (Web(here=[GONE], outside=[(502, b"")], api=[GONE]), ["api", "outside", "site"], "on this machine itself"),
])
def test_what_does_not_answer_in_three_tries_is_named(web, names, said):
    wrong = web.look()
    assert sorted(wrong) == names and said in " ".join(wrong.values())
    assert web.pauses == [tool.SITE_PAUSE_SECONDS] * 2
    # What answered at the first try is not asked again.
    assert len(web.asked) == 3 + 2 * len(names)


def test_a_new_build_going_live_is_not_a_trouble():
    web = Web(here=[GONE, PAGE], outside=[(502, b""), (502, b""), PAGE], api=[(502, b""), API_WELL])
    assert web.look() == {}


def test_a_door_that_does_not_like_this_visitor_is_still_open():
    """Cloudflare may turn a program away (403) or slow it down (429)."""
    assert Web(outside=[(403, b"")]).look() == {} and Web(outside=[(429, b"")]).look() == {}


def test_a_real_web_server_is_read_rightly(monkeypatch):
    from http.server import BaseHTTPRequestHandler, HTTPServer
    import threading

    class Answers(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            code, said = {"/": PAGE, "/api/health": API_WELL}.get(self.path, (503, b"busy"))
            self.send_response(code)
            self.end_headers()
            self.wfile.write(said)

        def log_message(self, *_):
            pass

    monkeypatch.setenv("no_proxy", "127.0.0.1")
    with HTTPServer(("127.0.0.1", 0), Answers) as server:
        threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True).start()
        here = "http://127.0.0.1:%d" % server.server_port
        assert (tool.fetch(here + "/"), tool.fetch(here + "/api/health")) == (PAGE, API_WELL)
        assert tool.fetch(here + "/other") == (503, b"")
        server.shutdown()
    code, why = tool.fetch(here + "/")
    assert code == 0 and b"refused" in why


def test_a_drive_is_nearly_full_under_a_tenth_and_well_again_a_little_later():
    def with_free(percent):
        return lambda folder: (2000 * 10**9, 0, percent * 20 * 10**9 if folder == "/srv/data" else 10**12)

    assert tool.drives(set(), with_free(10)) == {}
    wrong = tool.drives(set(), with_free(9))
    assert wrong == {"drive /srv/data": "The database's drive is nearly full: 180 GB free of 2000 GB (/srv/data)."}
    # Once told, it is not over at the first gigabyte: that would be an email each half hour.
    assert set(tool.drives(set(wrong), with_free(11))) == set(wrong)
    assert tool.drives(set(wrong), with_free(12)) == {}


def test_a_drive_that_is_not_there_is_left_out():
    def room(folder):
        if folder != "/":
            raise FileNotFoundError(folder)
        return 100 * 10**9, 0, 1 * 10**9

    assert list(tool.drives(set(), room)) == ["drive /"]


def test_the_drives_are_the_ones_the_backups_really_go_to(tmp_path, monkeypatch):
    """On the Pi the backups are not in the usual folder. That one is on the system's
    drive there, so the backups' own was never looked at."""
    def room(folder):
        return 12000 * 10**9, 0, (100 if folder == "/mnt/backup" else 6000) * 10**9

    monkeypatch.delenv("EDFINDER_BACKUP_DIR", raising=False)
    monkeypatch.delenv("EDFINDER_BACKUP_DATA_DIR", raising=False)
    monkeypatch.setattr(tool, "HERE", tmp_path)
    assert [folder for _, folder in tool.folders()] == ["/", "/srv/data", "/var/backups/edfinder"]
    assert tool.drives(set(), room) == {}
    (tmp_path / "deploy.conf").write_text('# where\nEDFINDER_BACKUP_DIR="/mnt/backup"\n', encoding="utf-8")
    assert tool.drives(set(), room) == {
        "drive /mnt/backup": "The backups' drive is nearly full: 100 GB free of 12000 GB (/mnt/backup)."}
    monkeypatch.setenv("EDFINDER_BACKUP_DIR", "/elsewhere")
    assert tool.folders()[-1] == ("the backups' drive", "/elsewhere")


def test_the_drives_go_by_the_names_the_other_tools_know_them_by():
    from tests.test_pi_report import tool as report

    assert {key: usual for _, key, usual in tool.FOLDERS} == {
        key: report.DEFAULTS[key] for key in ("EDFINDER_BACKUP_DATA_DIR", "EDFINDER_BACKUP_DIR")}


@pytest.mark.parametrize("known, read, hot", [
    (set(), ["80000", "82500", "81000"], "80 C."),
    (set(), ["85000", "79900"], None),
    (set(), ["60000"], None),
    # Told already: over only when it is well cooler.
    ({"heat"}, ["78000", "77000", "76000"], "76 C."),
    ({"heat"}, ["78000", "74000"], None),
    (set(), ["not a number"], None),
])
def test_the_heat_counts_when_it_lasts(known, read, hot):
    left, pauses = [one + "\n" for one in read], []
    wrong = tool.heat(known, lambda: left.pop(0), pauses.append)
    assert left == []
    assert (hot in wrong["heat"]) if hot else wrong == {}


# -- each trouble told once, and once more when it is over ------------------------------


class Owner:
    """What healthchecks.io makes of run after run: an email when the check goes
    from well to failed or back, and at nothing else."""

    def __init__(self, tmp_path, capsys) -> None:
        self.known, self.capsys = tmp_path / "kept.json", capsys
        self.failed, self.emails = False, []

    def hears(self, failed: bool, said: str) -> None:
        if failed != self.failed:
            self.emails.append("failed: " + said if failed else "well")
        self.failed = failed

    def new_email(self) -> str:
        self.hears(False, "")
        return ""

    def run(self, *wrong: str, argv=(), docker=(0, "running healthy 0")) -> list[str]:
        """One half-hourly run; the emails it caused."""
        before = len(self.emails)
        code = tool.main(list(argv), ask=PlayedBack(docker), timers=Timers(), known_file=self.known,
                         others=lambda known: {name: name + " is wrong" for name in wrong}, new_email=self.new_email)
        said = self.capsys.readouterr().out
        assert code == (1 if wrong or docker[1] != "running healthy 0" else 0)
        if "--look" not in argv:
            self.hears(code != 0, said)
        return self.emails[before:]


def test_a_trouble_is_told_once_and_once_more_when_it_is_over(tmp_path, capsys):
    owner = Owner(tmp_path, capsys)
    assert owner.run() == []
    told = owner.run("heat")
    assert len(told) == 1 and "heat is wrong" in told[0]
    assert owner.run("heat") == [] and owner.run("heat") == []
    assert owner.run() == ["well"]
    assert owner.run() == []


def test_one_that_begins_or_ends_during_another_is_told_too(tmp_path, capsys):
    owner = Owner(tmp_path, capsys)
    owner.run("drive /")
    told = owner.run("drive /", "api")
    assert told[0] == "well" and "api is wrong" in told[1] and "drive / is wrong" in told[1]
    assert owner.run("drive /", "api") == []
    told = owner.run("drive /")
    assert len(told) == 2 and "Over since the last look: api." in told[1] and "drive / is wrong" in told[1]
    # The listener's own trouble counts among them.
    told = owner.run("drive /", docker=(0, "exited none 0"))
    assert len(told) == 2 and "The listener is not running" in told[1]
    assert owner.run() == ["well"]


def test_looking_by_hand_sends_and_keeps_nothing(tmp_path, capsys):
    owner = Owner(tmp_path, capsys)
    owner.run("api")
    kept = owner.known.read_text()
    assert owner.run("heat", argv=["--look"]) == [] and owner.known.read_text() == kept == '["api"]\n'


def test_what_is_kept_can_be_missing_broken_or_impossible_to_write(tmp_path, capsys):
    for text in ("", "{", '{"a": 1}', "3"):
        (tmp_path / "kept.json").write_text(text)
        assert tool.what_was_wrong(tmp_path / "kept.json") == set()
    assert tool.what_was_wrong(tmp_path / "nowhere.json") == set()
    (tmp_path / "a-file").write_text("")
    why = tool.keep_what_is_wrong(tmp_path / "a-file" / "kept.json", {"api"})
    assert "could not be kept for the next look" in why
    assert tool.keep_what_is_wrong(tmp_path / "new" / "kept.json", {"heat", "api"}) == ""
    assert json.loads((tmp_path / "new" / "kept.json").read_text()) == ["api", "heat"]


def test_the_word_before_a_new_email_goes_to_this_jobs_own_check(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "deploy"))
    import report_in

    monkeypatch.undo()
    sent = []
    monkeypatch.setitem(sys.modules, "report_in", report_in)
    monkeypatch.setattr(report_in, "read_address", lambda job: "https://check.invalid/" + job)
    monkeypatch.setattr(report_in, "send_in_time", lambda address, body: sent.append((address, body)) or (True, ""))
    assert tool.say_it_is_well() == ""
    (address, body), = sent
    # "Well" is the bare address: /fail on the end would be no news.
    assert address == "https://check.invalid/eddn-check" and "NOT all well" in body
    service = (ROOT / "deploy" / "edfinder-eddn-check.service").read_text()
    assert "report_in.py %s\n" % tool.JOB in service

    def not_set_up(job):
        raise report_in.NotSetUp("/etc/edfinder/report/eddn-check.url does not exist")
    monkeypatch.setattr(report_in, "read_address", not_set_up)
    assert tool.say_it_is_well() == "Could not have healthchecks.io send a new email (NotSetUp)."


def test_the_names_and_addresses_are_the_ones_the_site_runs_under():
    deploy = (ROOT / "deploy" / "edfinder_deploy.py").read_text()
    assert '"EDFINDER_LIVE_BIND": "%s"' % tool.SITE_HERE.removeprefix("http://") in deploy
    assert '"EDFINDER_PROJECT": "edfinder"' in deploy and "container_name: edfinder-tunnel" in (
        ROOT / "deploy" / "pi" / "tunnel.yml").read_text()
    assert tool.PAGE_MARK.decode() in (ROOT / "apps" / "web" / "Dockerfile").read_text()
