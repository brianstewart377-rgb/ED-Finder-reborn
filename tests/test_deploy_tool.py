"""The deploy tool's own logic, without Docker."""
from __future__ import annotations

import importlib.util
import json
import os
import re
import shutil
import socket
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location(
    "edfinder_deploy", ROOT / "deploy" / "edfinder_deploy.py")
tool = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tool)

SHA = "a" * 40


def settings(**environ) -> "tool.Settings":
    return tool.Settings(environ=environ, conf={})


# -- settings -------------------------------------------------------------------

def test_defaults_match_the_current_server():
    value = settings()
    assert value.network == "edfinder-v3-production"
    assert value.api_env_file == "/etc/ed-finder/v3-production/api.env"
    assert value.live_bind == "127.0.0.1:58080" and value.trial_bind == "127.0.0.1:58081"
    assert value.project == "edfinder" and value.trial_project == "edfinder-trial"
    assert value.public_origin == "https://ed-finder.app"


def test_environment_wins_over_the_conf_file_and_the_conf_file_over_defaults():
    value = tool.Settings(environ={"EDFINDER_NETWORK": "from-env"},
                          conf={"EDFINDER_NETWORK": "from-file", "EDFINDER_PROJECT": "pi"})
    assert value.network == "from-env" and value.project == "pi"


def test_conf_file_is_key_value_lines_with_comments(tmp_path):
    conf = tmp_path / "deploy.conf"
    conf.write_text('# for the Pi\nEDFINDER_NETWORK = "home"\n\nnot a setting\nEDFINDER_PROJECT=pi\n')
    assert tool.read_conf(conf) == {"EDFINDER_NETWORK": "home", "EDFINDER_PROJECT": "pi"}
    assert tool.read_conf(tmp_path / "missing.conf") == {}


def test_public_check_can_be_switched_off():
    assert settings(EDFINDER_PUBLIC_ORIGIN="").public_origin == ""


def test_the_visitors_address_comes_from_x_real_ip_unless_the_machine_says_cloudflare():
    assert settings().client_address_from == "x_real_ip"
    pi = settings(EDFINDER_CLIENT_ADDRESS_FROM="cf_connecting_ip")
    assert pi.client_address_from == "cf_connecting_ip"
    env = tool.compose_env(pi, "edfinder", "api-image", "web-image", pi.live_bind, "unless-stopped")
    assert env["EDFINDER_CLIENT_ADDRESS_FROM"] == "cf_connecting_ip"
    # Only the two known headers: anything else could change the web server's settings.
    for wrong in ("X-Real-IP", "cf_connecting_ip; return 200", "remote_addr"):
        with pytest.raises(tool.DeployError):
            settings(EDFINDER_CLIENT_ADDRESS_FROM=wrong)


# -- the keys folder -------------------------------------------------------------

def test_the_keys_folder_is_the_one_the_pi_makes_and_compose_is_told_it():
    value = settings()
    assert value.keys_dir == Path("/etc/edfinder-keys")
    env = tool.compose_env(value, "edfinder", "api-image", "web-image", value.live_bind, "unless-stopped")
    assert env["EDFINDER_KEYS_DIR"] == "/etc/edfinder-keys"
    assert settings(EDFINDER_KEYS_DIR="/srv/keys").keys_dir == Path("/srv/keys")


@pytest.mark.parametrize("wrong", [
    "keys", "etc/keys", "~/keys", "/", "/etc/my keys", "/etc/keys:/etc:rw", "/etc/keys,ro", "/etc/$KEYS",
])
def test_a_keys_folder_that_compose_would_read_as_something_else_is_refused(wrong):
    # A name that is not a full path would be made into a Docker volume; a
    # colon or comma would change the mount's own options.
    with pytest.raises(tool.DeployError):
        settings(EDFINDER_KEYS_DIR=wrong)


def test_a_keys_folder_that_is_missing_open_or_not_a_folder_is_named(tmp_path):
    folder = tmp_path / "keys"
    value = settings(EDFINDER_KEYS_DIR=str(folder))
    missing = tool.keys_folder_problem(value)
    assert "is not there" in missing
    assert "sudo install -d -m 700 -o root -g root %s" % folder in missing
    folder.write_text("")
    assert "is not a folder" in tool.keys_folder_problem(value)
    folder.unlink()
    folder.mkdir()
    for mode in (0o755, 0o750, 0o705):
        folder.chmod(mode)
        problem = tool.keys_folder_problem(value)
        assert "can be opened by other users" in problem, oct(mode)
        assert "(mode %o)" % mode in problem and "sudo chmod 700 %s" % folder in problem
    folder.chmod(0o700)
    assert tool.keys_folder_problem(value) == ""


def test_nothing_is_started_while_the_keys_folder_is_not_right(tmp_path, monkeypatch):
    ran = []
    monkeypatch.setattr(tool, "run", lambda *args, **kwargs: ran.append(args))
    monkeypatch.setattr(tool, "docker", lambda *args, **kwargs: "")
    folder = tmp_path / "keys"
    value = settings(EDFINDER_KEYS_DIR=str(folder))
    with pytest.raises(tool.Refused) as refused:
        tool.compose_up(value, "edfinder", release("a"), value.live_bind, "unless-stopped")
    assert "is not there" in str(refused.value) and ran == []
    folder.mkdir()
    folder.chmod(0o755)
    with pytest.raises(tool.Refused):
        tool.compose_up(value, "edfinder", release("a"), value.live_bind, "unless-stopped")
    assert ran == []
    folder.chmod(0o700)
    tool.compose_up(value, "edfinder", release("a"), value.live_bind, "unless-stopped")
    assert len(ran) == 1


@pytest.mark.parametrize("command", [["try", "main"], ["live", "main"], ["rollback"]])
def test_try_live_and_rollback_refuse_before_doing_anything_without_the_keys_folder(
        tmp_path, monkeypatch, capsys, command):
    def must_not_run(*args, **kwargs):
        raise AssertionError("Docker was asked for something")

    monkeypatch.setattr(tool, "run", must_not_run)
    monkeypatch.setattr(tool, "docker", must_not_run)
    monkeypatch.setenv("EDFINDER_KEYS_DIR", str(tmp_path / "missing"))
    monkeypatch.setenv("EDFINDER_STATE_DIR", str(tmp_path / "state"))
    assert tool.main(command) == 2
    printed = capsys.readouterr().out
    assert "REFUSED, nothing was changed" in printed and "is not there" in printed


def test_only_the_api_is_shown_the_keys_folder_and_only_to_read_as_a_folder():
    services = yaml.safe_load((ROOT / "deploy" / "compose.yml").read_text(encoding="utf-8"))["services"]
    # One folder (not one file, so a key made later needs no restart), read-only.
    assert services["api"]["volumes"] == [
        "${EDFINDER_KEYS_DIR:?set by edfinder_deploy.py}:/run/edfinder-keys:ro"]
    assert "volumes" not in services["web"]


def test_only_the_live_site_is_shown_the_real_keys_folder_and_asks_frontier_for_carriers():
    value = settings()
    live = tool.compose_env(value, value.project, "api-image", "web-image", value.live_bind, "unless-stopped")
    assert live["EDFINDER_KEYS_DIR"] == "/etc/edfinder-keys" and live["EDFINDER_CARRIER_READER"] == "true"
    # The test copy of a new build shares the live database: it is shown an empty folder and does not ask.
    for other in (value.trial_project, "something-else", "edfinder-v2", ""):
        env = tool.compose_env(value, other, "api-image", "web-image", value.trial_bind, "no")
        assert env["EDFINDER_KEYS_DIR"] == str(value.empty_keys_dir), other
        assert env["EDFINDER_CARRIER_READER"] == "false", other
    assert value.empty_keys_dir == value.state_dir / "no-keys"
    assert value.empty_keys_dir != value.keys_dir


def test_the_empty_keys_folder_is_made_for_the_test_copy_only_and_stays_closed_and_empty(tmp_path, monkeypatch):
    monkeypatch.setattr(tool, "run", lambda *args, **kwargs: None)
    monkeypatch.setattr(tool, "docker", lambda *args, **kwargs: "")
    keys = tmp_path / "keys"
    keys.mkdir()
    keys.chmod(0o700)
    (keys / "frontier_token.key").write_text("secret\n")
    value = settings(EDFINDER_KEYS_DIR=str(keys), EDFINDER_STATE_DIR=str(tmp_path / "state"))
    tool.compose_up(value, value.project, release("a"), value.live_bind, "unless-stopped")
    assert not value.empty_keys_dir.exists(), "the live site is not shown it"
    tool.compose_up(value, value.trial_project, release("a"), value.trial_bind, "no")
    assert value.empty_keys_dir.is_dir() and list(value.empty_keys_dir.iterdir()) == []
    assert (value.empty_keys_dir.stat().st_mode & 0o777) == 0o700
    # Again changes nothing, and the test copy never touches the real folder.
    before = {p.name: (p.read_bytes(), p.stat().st_mtime_ns) for p in keys.iterdir()}
    tool.compose_up(value, value.trial_project, release("a"), value.trial_bind, "no")
    assert list(value.empty_keys_dir.iterdir()) == []
    assert {p.name: (p.read_bytes(), p.stat().st_mtime_ns) for p in keys.iterdir()} == before
    assert before["frontier_token.key"][0] == b"secret\n"


@pytest.fixture
def a_pi(tmp_path, monkeypatch):
    """The settings of a machine with an empty keys folder, and all that Docker is asked."""
    asked = []
    monkeypatch.setattr(tool, "run", lambda *args, **kwargs: asked.append((args, kwargs)))
    monkeypatch.setattr(tool, "docker", lambda *args, **kwargs: asked.append((args, kwargs)) or "")
    keys = tmp_path / "keys"
    keys.mkdir(mode=0o700)
    return settings(EDFINDER_KEYS_DIR=str(keys), EDFINDER_STATE_DIR=str(tmp_path / "state")), asked


def start(value, live=True):
    project, bind = (value.project, value.live_bind) if live else (value.trial_project, value.trial_bind)
    tool.compose_up(value, project, release("a"), bind, "unless-stopped" if live else "no")


def test_the_key_for_messages_on_phones_is_made_once_for_the_live_site_and_closed_to_all_but_root(a_pi):
    from cryptography.hazmat.primitives.asymmetric import ec

    value, _ = a_pi
    key = value.keys_dir / "phone_messages.key"
    start(value, live=False)
    assert not key.exists(), "a test copy made a key"
    umask = os.umask(0)  # however open this machine makes its files
    try:
        start(value)
    finally:
        os.umask(umask)
    # The tool runs as root on the Pi, so what it makes is root's; here it is whoever runs the test.
    about = key.lstat()
    assert (about.st_mode, about.st_uid, about.st_nlink) == (0o100600, os.geteuid(), 1)
    assert re.fullmatch(r"[0-9a-f]{64}\n", key.read_text())
    ec.derive_private_key(int(key.read_text(), 16), ec.SECP256R1())
    # The phones know the site by it: nothing makes another while it is there.
    first = key.read_text()
    start(value)
    assert key.read_text() == first and [p.name for p in value.keys_dir.iterdir()] == ["phone_messages.key"]
    key.unlink()
    start(value)
    assert key.read_text() != first


def test_the_key_never_reaches_what_is_printed_the_log_docker_or_the_test_copy(a_pi, capfd):
    value, asked = a_pi
    start(value)
    start(value, live=False)
    tool.State(value.state_dir).log("LIVE main")
    key = (value.keys_dir / "phone_messages.key").read_text().strip()
    printed = "".join(capfd.readouterr())
    # What the tool prints is what the journal of the Pi and update.py's own record have.
    assert "Made the key for messages on phones: %s." % (value.keys_dir / "phone_messages.key") in printed
    elsewhere = [path for path in value.state_dir.rglob("*") if path.is_file()]
    assert elsewhere and list(value.empty_keys_dir.iterdir()) == []
    for said in (printed, repr(asked), *(path.read_text() for path in elsewhere)):
        for form in (key, key.upper(), str(int(key, 16)), repr(bytes.fromhex(key))[2:-1]):
            assert form not in said


def test_a_key_that_was_cut_off_is_made_again_and_one_that_cannot_be_made_stops_nothing(a_pi, monkeypatch, capsys):
    value, asked = a_pi
    # A power cut while it was written: only half a key, under a name that nothing reads.
    (value.keys_dir / "phone_messages.key.new").write_text("0123")
    start(value)
    assert [p.name for p in value.keys_dir.iterdir()] == ["phone_messages.key"]
    assert len((value.keys_dir / "phone_messages.key").read_text()) == 65
    (value.keys_dir / "phone_messages.key").unlink()

    def full(*_args, **_kwargs):
        raise OSError(28, "No space left on device")
    monkeypatch.setattr(tool.os, "link", full)
    asked.clear()
    start(value)
    assert "could not be made (No space left on device). They stay switched off" in capsys.readouterr().out
    assert not (value.keys_dir / "phone_messages.key").exists() and asked, "the site was not started"


def test_only_what_compose_left_half_made_for_this_project_is_cleared_away(monkeypatch, capsys):
    listed = "\n".join(["a1 edfinder-api", "b2 edfinder-web", "c3 0123456789ab_edfinder-api",
                        "d4 0123456789ab_edfinder-trial-api", "e5 mine_edfinder-api", "f6 0123456789ab_edfinder-web"])
    asked = []

    def docker(*args, **kwargs):
        asked.append(args)
        return listed if args[0] == "ps" else ""

    monkeypatch.setattr(tool, "docker", docker)
    tool.remove_half_made("edfinder")
    assert asked[1:] == [("rm", "-f", "c3", "f6")]
    assert "label=com.docker.compose.project=edfinder" in asked[0]
    assert "half made" in capsys.readouterr().out
    listed = "a1 edfinder-api"
    del asked[:]
    tool.remove_half_made("edfinder")
    assert len(asked) == 1 and capsys.readouterr().out == ""


def test_only_the_apis_container_is_told_whether_to_ask_frontier_for_carriers():
    services = yaml.safe_load((ROOT / "deploy" / "compose.yml").read_text(encoding="utf-8"))["services"]
    assert services["api"]["environment"] == {
        "CARRIER_READER_ENABLED": "${EDFINDER_CARRIER_READER:?set by edfinder_deploy.py}"}
    assert "CARRIER_READER_ENABLED" not in services["web"].get("environment", {})


@pytest.mark.parametrize("environ", [
    {"EDFINDER_LIVE_BIND": "58080"}, {"EDFINDER_LIVE_BIND": "127.0.0.1:x"},
    {"EDFINDER_LIVE_BIND": "127.0.0.1:0"}, {"EDFINDER_TRIAL_BIND": "127.0.0.1:58080"},
    {"EDFINDER_PROJECT": "Bad Name"}, {"EDFINDER_READY_SECONDS": "soon"},
])
def test_bad_settings_are_refused_with_a_plain_message(environ):
    with pytest.raises(tool.DeployError):
        settings(**environ)


def test_bind_is_split_and_turned_into_an_address():
    assert tool.split_bind("127.0.0.1:58080") == ("127.0.0.1", 58080)
    assert tool.origin_of("127.0.0.1:58081") == "http://127.0.0.1:58081"


# -- reading container descriptions ---------------------------------------------------

def container(**overrides) -> dict:
    value = {
        "Name": "/old-web",
        "Config": {"Image": "img", "Env": ["PATH=/bin", "EDFINDER_API_UPSTREAM=old-api:8000"]},
        "HostConfig": {"RestartPolicy": {"Name": "unless-stopped"}},
        "NetworkSettings": {"Ports": {"8080/tcp": [{"HostIp": "127.0.0.1", "HostPort": "58080"}],
                                      "80/tcp": None}},
    }
    value.update(overrides)
    return value


def test_container_serving_an_address_is_recognised():
    assert tool.publishes(container(), "127.0.0.1:58080")
    assert not tool.publishes(container(), "127.0.0.1:58081")
    assert not tool.publishes(container(), "10.0.0.5:58080")
    everywhere = container(NetworkSettings={"Ports": {"8080/tcp": [
        {"HostIp": "0.0.0.0", "HostPort": "58080"}]}})
    assert tool.publishes(everywhere, "127.0.0.1:58080")
    assert not tool.publishes(container(NetworkSettings={}), "127.0.0.1:58080")


def test_api_partner_restart_policy_and_name_are_read():
    assert tool.container_name(container()) == "old-web"
    assert tool.upstream_partner(container()) == "old-api"
    assert tool.upstream_partner(container(Config={"Env": ["PATH=/bin"]})) is None
    assert tool.restart_policy(container()) == "unless-stopped"
    assert tool.restart_policy(container(HostConfig={})) == "no"
    assert tool.restart_policy(container(HostConfig={"RestartPolicy": {"Name": "weird"}})) == "no"


def test_only_setting_names_are_taken_from_an_env_file(tmp_path):
    path = tmp_path / "api.env"
    path.write_text("# comment\nDATABASE_URL=postgresql://u:secret@h/db\n\nexport TOKEN = abc\nFLAG\n")
    assert tool.env_file_names(str(path)) == {"DATABASE_URL", "TOKEN", "FLAG"}
    assert tool.setting_names(["A=1", "B=x=y", "C"]) == {"A", "B", "C"}


# -- health and smoke checks against a tiny local server -----------------------------

FIND = "/api/find/economy"


class FakeSite:
    def __init__(self, **overrides) -> None:
        self.answers = {
            "/": (200, '<html><head><meta name="edfinder-build-sha" content="%s"></head></html>' % SHA),
            "/api/health": (200, json.dumps({"status": "ok", "database": "connected",
                                             "build_sha": SHA})),
            "/openapi.json": (200, json.dumps({"paths": {"/api/health": {},
                                                         "/api/v1/auth/session": {}}})),
            "/api/v1/auth/session": (200, json.dumps({"authenticated": False, "user": None})),
            FIND: (200, json.dumps({"results": [{"name": "A", "claim_status": "free"},
                                                {"name": "B", "claim_status": "claim_ended_unknown"}]})),
        }
        self.answers.update(overrides)
        self.posted: list = []
        answers, posted = self.answers, self.posted

        class Handler(BaseHTTPRequestHandler):
            def answer(self):
                answer = answers.get(self.path, (404, "missing"))
                # A list is answered in turn, its last answer from then on.
                if isinstance(answer, list):
                    answer = answer.pop(0) if len(answer) > 1 else answer[0]
                status, body = answer
                data = body.encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):  # noqa: N802
                self.answer()

            def do_POST(self):  # noqa: N802
                length = int(self.headers.get("Content-Length", "0"))
                posted.append((self.path, self.headers.get("Content-Type"),
                               json.loads(self.rfile.read(length))))
                self.answer()

            def log_message(self, *args):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.origin = "http://127.0.0.1:%d" % self.server.server_port
        threading.Thread(target=self.server.serve_forever, args=(0.02,), daemon=True).start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def fake_site():
    sites = []

    def make(**overrides) -> FakeSite:
        site = FakeSite(**overrides)
        sites.append(site)
        return site

    yield make
    for site in sites:
        site.close()


def test_healthy_release_passes_every_check(fake_site):
    site = fake_site()
    tool.wait_ready(site.origin, SHA, 5)
    tool.smoke(site.origin, SHA)


def test_find_check_runs_three_real_searches_of_find_by_economy(fake_site):
    """As the web app asks them (selectEconomyRequest in apps/web): not near
    any one system with no economy, one economy's list, and nearest-first
    around Sol. The colony types' Find is no longer asked (step 8)."""
    site = fake_site()
    tool.find_check(site.origin)
    assert [(path, kind) for path, kind, _ in site.posted] == [(FIND, "application/json")] * 3
    anywhere, refinery, nearest = (body for _, _, body in site.posted)
    assert anywhere == {"scope": "band", "economies": [], "reach_ly": 250, "size": 5, "from": 0}
    assert refinery == {"scope": "band", "economies": ["Refinery"], "order": "strongest",
                        "reach_ly": 250, "size": 5, "from": 0}
    assert nearest == {"scope": "near", "economies": [], "reference_coords": {"x": 0, "y": 0, "z": 0},
                       "radius_ly": 100, "reach_ly": 250, "size": 5, "from": 0}
    assert not any("archetypes" in path or "local/search" in path for path, _, _ in site.posted)


def test_find_check_asks_what_the_api_accepts():
    """Each search is a request the API's own model takes, as sent."""
    os.environ.setdefault("CORS_ORIGINS", "https://deploy-tool-test.invalid")
    from edfinder_api.models_find_economy import EconomySearchRequest

    for _, path, body, _ in tool.FIND_SEARCHES:
        assert path == "/api/find/economy"
        EconomySearchRequest.model_validate(body)


def test_find_check_accepts_answers_that_carry_no_claim_status(fake_site):
    """Rolling back to an older build must still pass: results with no claim
    status at all are not hidden ones."""
    tool.find_check(fake_site(**{FIND: (200, json.dumps({"results": [{"name": "Old"}]}))}).origin)


def results(*rows) -> tuple:
    return 200, json.dumps({"results": list(rows)})


FOUND = results({"name": "A", "claim_status": "free"})


@pytest.mark.parametrize("answers, message", [
    ([(503, "{}")], "search with no economy answered 503"),
    ([FOUND, (503, "{}")], "search for Refinery answered 503"),
    ([(200, "not json")], "search with no economy did not answer with JSON"),
    ([(200, json.dumps({"rows": []}))], "without a list of results"),
    ([FOUND, results()], "search for Refinery found no systems"),
    ([results({"name": "Sol", "claim_status": "inhabited"})], "listed Sol, which is inhabited"),
    ([FOUND, FOUND, results({"name": "Depot", "claim_status": "being_claimed"})],
     "nearest-first search around Sol listed Depot, which is being claimed"),
])
def test_find_check_fails_when_find_is_broken_or_lists_a_hidden_system(
        fake_site, answers, message):
    with pytest.raises(tool.DeployError, match=message):
        tool.find_check(fake_site(**{FIND: list(answers)}).origin)


def test_find_check_finding_nothing_near_sol_is_no_failure(fake_site):
    """Most systems near Sol are inhabited: the third search may find none."""
    assert tool.find_check(fake_site(**{FIND: [FOUND, FOUND, results()]}).origin) == (
        "Find answered 3 searches")


def waiting(detail: str) -> tuple:
    return 503, json.dumps({"detail": detail})


def test_find_check_says_so_when_find_waits_for_the_nightly_work(fake_site):
    """After a release that changes how the numbers are laid out, Find waits
    for the nightly work, which runs from the live build: such a release must
    still go live, and the check says why it could not search."""
    lists = waiting("Find's lists across the band were made for another build of ED-Finder; "
                    "the next nightly run makes them again.")
    said = tool.find_check(fake_site(**{FIND: [lists, FOUND, FOUND]}).origin)
    assert said == ("Find answered 2 of 3 searches; the others wait for the nightly work "
                    "(Find's lists across the band were made for another build of ED-Finder; "
                    "the next nightly run makes them again.)")
    facts = waiting("Find's facts for each system were worked out for another build of "
                    "ED-Finder; the next nightly run starts them again.")
    said = tool.find_check(fake_site(**{FIND: [facts]}).origin)
    assert said.startswith("Find answered 0 of 3 searches; the others wait for the nightly work ")
    assert said.count("Find's facts") == 1, "the same answer is said once"


@pytest.mark.parametrize("answer", [
    waiting("Server busy, try again shortly"),
    waiting("The galaxy tables are not published in this database yet."),
    (503, "not json"),
    (503, json.dumps(["Find's facts for each system"])),
])
def test_find_check_fails_on_any_other_503(fake_site, answer):
    with pytest.raises(tool.DeployError, match="search with no economy answered 503"):
        tool.find_check(fake_site(**{FIND: [answer]}).origin)


def api_waiting_answers() -> list:
    """Every 503 Find by economy gives while its facts or lists are not there
    for this build, made by the API's own code."""
    import asyncio

    os.environ.setdefault("CORS_ORIGINS", "https://deploy-tool-test.invalid")
    import asyncpg
    from fastapi import HTTPException

    from edfinder_api import find_economy

    other = "rulebook-0/facts-0"
    mine = "rulebook-0/" + find_economy.LAYOUT

    class Connection:
        def __init__(self, fills=None, current=None, missing=False):
            self.fills, self.current, self.missing = fills, current, missing

        async def fetch(self, *args):
            if self.missing:
                raise asyncpg.exceptions.UndefinedTableError("missing")
            return self.fills

        async def fetchrow(self, *args):
            if self.missing:
                raise asyncpg.exceptions.UndefinedTableError("missing")
            return self.current

        async def fetchval(self, *args):
            return 41_000_000

    def fill(version, finished):
        return {"fill_id": 1, "version": version, "systems": 5, "finished_at": finished}

    asked = [
        find_economy.facts_state(Connection(missing=True)),
        find_economy.facts_state(Connection(fills=[])),
        find_economy.facts_state(Connection(fills=[fill(mine, None)])),
        find_economy.facts_state(Connection(fills=[fill(other, object())])),
        find_economy.lists_state(Connection(missing=True), 0),
        find_economy.lists_state(Connection(current=None), 0),
        find_economy.lists_state(Connection(current={"build_id": 1, "version": other}), 0),
    ]
    answers = []
    for coroutine in asked:
        with pytest.raises(HTTPException) as refused:
            asyncio.run(coroutine)
        answers.append((refused.value.status_code, refused.value.detail))
    return answers


def test_find_check_knows_every_answer_the_api_gives_while_it_waits():
    answers = api_waiting_answers()
    assert len(answers) == 7
    for status, detail in answers:
        assert status == 503
        recognised = tool.waiting_for_the_nightly_work(status, json.dumps({"detail": detail}).encode())
        assert recognised == detail, detail


# -- warming Find up -------------------------------------------------------------------

ECONOMY_SEARCH = "/api/find/economy"
# 2 with no economy and 14 strongest (at both reaches), 7 purest and 21 pairs
# (at 250 ly), and near Sol.
WARM_COUNT = 45


@pytest.fixture(autouse=True)
def waits(monkeypatch) -> list:
    """The warm-up's waits, recorded and not waited: a test runs at once."""
    waited: list = []
    monkeypatch.setattr(tool, "_sleep", waited.append)
    return waited


class Clock:
    """A clock that moves only when the warm-up waits: each search answers
    at once."""

    def __init__(self) -> None:
        self.time = 1000.0
        self.waits: list = []

    def now(self) -> float:
        return self.time

    def sleep(self, seconds: float) -> None:
        self.waits.append(seconds)
        self.time += seconds


def test_warm_asks_no_more_searches_a_minute_than_the_api_allows(fake_site, monkeypatch, capsys):
    """On 5 December the first warm-up of 45 searches on the Pi was refused
    from the 31st on: the API lets one address ask 30 a minute."""
    os.environ.setdefault("CORS_ORIGINS", "https://deploy-tool-test.invalid")
    from edfinder_api.config import settings as api

    count, per = api.rate_limit_search.split("/")
    assert per == "minute"
    assert tool.WARM_SEARCHES_PER_MINUTE < int(count)
    assert tool.WARM_SPACING_SECONDS == 3
    clock = Clock()
    monkeypatch.setattr(tool, "_now", clock.now)
    monkeypatch.setattr(tool, "_sleep", clock.sleep)
    site = warm_site(fake_site)
    started = []
    real = tool.warm_one

    def asked(*arguments):
        started.append(clock.now())
        return real(*arguments)

    monkeypatch.setattr(tool, "warm_one", asked)
    tool.command_warm(warm_settings(site))
    assert len(started) == WARM_COUNT
    # One every 3 s from the first: never more than 20 in any minute.
    assert [round(moment - started[0], 6) for moment in started] == [3.0 * n for n in range(WARM_COUNT)]
    assert max(sum(1 for moment in started if first <= moment < first + 60) for first in started) == 20
    assert capsys.readouterr().out.splitlines()[-1] == "OK: Find is warmed up. Nothing was changed."


def test_warm_waits_a_minute_when_the_api_says_too_many(fake_site, monkeypatch, capsys):
    clock = Clock()
    monkeypatch.setattr(tool, "_now", clock.now)
    monkeypatch.setattr(tool, "_sleep", clock.sleep)
    answered = (200, json.dumps({"results": [], "total": 3, "total_is_capped": False}))
    site = warm_site(fake_site, **{ECONOMY_SEARCH: [(429, "{}"), answered]})
    tool.command_warm(warm_settings(site))
    printed = capsys.readouterr().out.splitlines()
    assert printed[0].startswith("Any economy, within 250 ly of inhabited space")
    assert printed[0].endswith("FAILED: answered 429: too many searches asked; asking once more in 60 s")
    assert printed[1].endswith("3 found")
    # A minute before it asks again, then 3 s between the rest.
    assert clock.waits[0] == 60
    assert set(clock.waits[1:]) == {3.0}
    assert printed[-1] == "OK: Find is warmed up. Nothing was changed."
    # Refused twice, it counts as failed, as any other failure does.
    capsys.readouterr()
    site = warm_site(fake_site, **{ECONOMY_SEARCH: (429, "{}")})
    with pytest.raises(tool.DeployError, match="%d of %d searches failed" % (WARM_COUNT, WARM_COUNT)):
        tool.command_warm(warm_settings(site))
    assert capsys.readouterr().out.splitlines()[1].endswith(
        "FAILED again: answered 429: too many searches asked")


def warm_site(fake_site, **overrides) -> FakeSite:
    """A site that answers every search warm asks, and nothing else."""
    answers = {ECONOMY_SEARCH: (200, json.dumps(
        {"results": [], "total": 1000, "total_is_capped": True, "total_is_counted": True}))}
    answers.update(overrides)
    return fake_site(**answers)


def warm_settings(site: FakeSite, **environ) -> "tool.Settings":
    return settings(EDFINDER_LIVE_BIND=site.origin.removeprefix("http://"), **environ)


def test_warm_runs_the_searches_visitors_start_with_on_the_live_address(fake_site, capsys):
    site = warm_site(fake_site)
    tool.command_warm(warm_settings(site))
    printed = capsys.readouterr().out.splitlines()
    assert len(printed) == WARM_COUNT + 1
    assert printed[-1] == "OK: Find is warmed up. Nothing was changed."
    assert printed[0].startswith("Any economy, within 250 ly of inhabited space")
    assert printed[0].endswith("1,000+ found")
    assert printed[1].startswith("Agriculture, strongest, within 250 ly of inhabited space")
    assert printed[8].startswith("Any economy, within 500 ly of inhabited space")
    assert printed[16].startswith("Agriculture, purest, within 250 ly of inhabited space")
    assert printed[23].startswith("Agriculture + Extraction, within 250 ly of inhabited space")
    assert printed[43].startswith("Refinery + Tourism, within 250 ly of inhabited space")
    assert printed[44].startswith("Any economy within 250 ly of Sol")
    assert all(re.search(r" \d+ ms  ", line) for line in printed[:-1])
    assert all(len(line.split("  ")[0]) <= 58 for line in printed[:-1])
    posted = [(path, kind) for path, kind, _ in site.posted]
    assert posted == [(ECONOMY_SEARCH, "application/json")] * WARM_COUNT
    bodies = [body for _, _, body in site.posted]
    # Each as the web app asks it (selectEconomyRequest in apps/web: an order
    # for one economy only, 50 to a page from the first), and waiting for
    # its count: Find otherwise answers the page without a slow count, and
    # what the count reads would stay cold.
    assert bodies[0] == {"scope": "band", "economies": [], "reach_ly": 250, "size": 50,
                         "from": 0, "wait_for_count": True}
    assert bodies[6] == {"scope": "band", "economies": ["Refinery"], "order": "strongest",
                         "reach_ly": 250, "size": 50, "from": 0, "wait_for_count": True}
    assert bodies[15] == {"scope": "band", "economies": ["Tourism"], "order": "strongest",
                          "reach_ly": 500, "size": 50, "from": 0, "wait_for_count": True}
    assert bodies[18] == {"scope": "band", "economies": ["HighTech"], "order": "purest",
                          "reach_ly": 250, "size": 50, "from": 0, "wait_for_count": True}
    assert bodies[42] == {"scope": "band", "economies": ["Military", "Tourism"],
                          "reach_ly": 250, "size": 50, "from": 0, "wait_for_count": True}
    # The search Home's box starts for Sol, with no economy chosen.
    assert bodies[44] == {"scope": "near", "economies": [],
                          "reference_coords": {"x": 0, "y": 0, "z": 0}, "radius_ly": 250,
                          "reach_ly": 250, "size": 50, "from": 0, "wait_for_count": True}
    # Every list once at the default reach, and nothing asked twice.
    keys = [json.dumps(body, sort_keys=True) for body in bodies]
    assert len(set(keys)) == WARM_COUNT


def test_warm_says_so_when_a_search_answered_without_its_count(fake_site, capsys):
    site = warm_site(fake_site, **{ECONOMY_SEARCH: (200, json.dumps(
        {"results": [], "total": 50, "total_is_capped": False, "total_is_counted": False}))})
    tool.command_warm(warm_settings(site))
    printed = capsys.readouterr().out.splitlines()
    # Not "50 found": 50 is how many rows the page showed, not a count.
    assert printed[0].endswith("answered, but its matches were not counted in time")
    assert "found" not in printed[0]
    assert printed[-1] == "OK: Find is warmed up. Nothing was changed."


def test_warm_asks_for_the_apis_own_economies_pairs_reaches_and_distance():
    # The API's settings are read when find_economy is first imported.
    os.environ.setdefault("CORS_ORIGINS", "https://deploy-tool-test.invalid")
    from edfinder_api.cpe.body_facts import ECONOMIES, PAIRS
    from edfinder_api.find_economy import RADIUS_MAX_LY
    from edfinder_api.reach_rule import DEFAULT_REACH_LY, REACH_CHOICES

    assert tool.ECONOMIES == ECONOMIES
    assert tool.WARM_REACHES == REACH_CHOICES
    assert tool.WARM_DEFAULT_REACH == DEFAULT_REACH_LY
    assert tool.WARM_NEAR_SOL_RADIUS_LY == RADIUS_MAX_LY
    pairs = [tuple(body["economies"]) for _, _, body in tool.warm_searches()
             if len(body["economies"]) == 2]
    assert pairs == list(PAIRS)


def test_warm_asks_what_the_api_accepts():
    """Each body is a request the API's own model takes, as sent."""
    from edfinder_api.models_find_economy import EconomySearchRequest

    for _, path, body in tool.warm_searches():
        assert path == "/api/find/economy"
        request = EconomySearchRequest.model_validate(body)
        assert request.wait_for_count is True


def test_warm_runs_every_search_and_then_fails_if_any_did(fake_site, capsys):
    answered = (200, json.dumps({"results": [], "total": 3, "total_is_capped": False}))
    # The first search answers well; the second never with JSON; the third
    # with 503 both times; the rest answer.
    site = warm_site(fake_site, **{ECONOMY_SEARCH: [
        answered, (200, "not json"), (200, "not json"), (503, "{}"), (503, "{}"), answered]})
    with pytest.raises(tool.DeployError, match="2 of %d searches failed" % WARM_COUNT):
        tool.command_warm(warm_settings(site))
    printed = capsys.readouterr().out.splitlines()
    # 43 searches answered; the two that did not were each asked twice.
    assert len(printed) == WARM_COUNT + 2
    failures = [line for line in printed if "FAILED" in line]
    assert [line.split("  ")[0] for line in failures] == [
        "Agriculture, strongest, within 250 ly of inhabited space"] * 2 + ["Extraction, strongest, within 250 ly of inhabited space"] * 2
    assert failures[0].endswith("FAILED: did not answer with JSON; asking once more")
    assert failures[1].endswith("FAILED again: did not answer with JSON")
    assert failures[2].endswith("FAILED: answered 503; asking once more")
    assert failures[3].endswith("FAILED again: answered 503")


def test_warm_asks_a_search_once_more_when_it_fails_the_first_time(fake_site, capsys):
    """Cold, a search can run out of time; the first try still reads some of
    what it needs, and the second is quicker."""
    first = [(503, "{}"), (200, json.dumps(
        {"results": [], "total": 1000, "total_is_capped": True}))]
    site = warm_site(fake_site, **{ECONOMY_SEARCH: first})
    tool.command_warm(warm_settings(site))
    printed = capsys.readouterr().out.splitlines()
    assert printed[0].startswith("Any economy, within 250 ly of inhabited space")
    assert printed[0].endswith("FAILED: answered 503; asking once more")
    assert printed[1].startswith("Any economy, within 250 ly of inhabited space")
    assert printed[1].endswith("1,000+ found")
    assert printed[-1] == "OK: Find is warmed up. Nothing was changed."
    assert len(site.posted) == WARM_COUNT + 1


def test_warm_says_so_when_the_site_does_not_answer(capsys):
    with socket.socket() as spare:
        spare.bind(("127.0.0.1", 0))
        port = spare.getsockname()[1]
    with pytest.raises(tool.DeployError,
                       match="%d of %d searches failed" % (WARM_COUNT, WARM_COUNT)):
        tool.command_warm(settings(EDFINDER_LIVE_BIND="127.0.0.1:%d" % port))
    assert "FAILED: no answer from http://127.0.0.1:%d" % port in capsys.readouterr().out


def test_warm_does_nothing_on_a_machine_without_find_data(capsys):
    tool.command_warm(settings(EDFINDER_FIND_CHECK="0", EDFINDER_LIVE_BIND="127.0.0.1:9"))
    assert capsys.readouterr().out == (
        "Find has no data on this machine (EDFINDER_FIND_CHECK=0): nothing to warm up.\n")


def test_warm_is_a_command_that_needs_no_lock(fake_site, monkeypatch, capsys):
    site = warm_site(fake_site)
    monkeypatch.setenv("EDFINDER_LIVE_BIND", site.origin.removeprefix("http://"))
    monkeypatch.setenv("EDFINDER_FIND_CHECK", "1")

    def no_lock(directory):
        raise AssertionError("warm must not take the deploy lock")

    monkeypatch.setattr(tool, "single_run", no_lock)
    assert tool.main(["warm"]) == 0
    assert capsys.readouterr().out.endswith("OK: Find is warmed up. Nothing was changed.\n")


# -- older images ---------------------------------------------------------------

API, WEB = "ghcr.io/example/site/api", "ghcr.io/example/site/web"


class FakeDocker:
    """Docker's list of images, as far as the tidy-up after going live uses it:
    each name and the image it is a name for."""

    def __init__(self, images: dict[str, str]) -> None:
        self.images = dict(images)
        self.in_use: set[str] = set()
        self.unreadable: set[str] = set()
        self.asked: list[tuple[str, ...]] = []

    def docker(self, *args: str, check: bool = True, timeout: float = 900) -> str:
        self.asked.append(args)
        if args[:2] == ("image", "inspect"):
            return "" if args[-1] in self.unreadable else self.images.get(args[-1], "")
        if args[:2] == ("image", "ls"):
            return "\n".join("%s %s" % (name, identity) for name, identity in self.images.items()
                             if name.rsplit(":", 1)[0] == args[-1])
        raise AssertionError("not expected of the tidy-up: docker %s" % " ".join(args))

    def run(self, command, *, check: bool = True, **_) -> subprocess.CompletedProcess:
        assert command[:3] == ["docker", "image", "rm"] and len(command) == 4, command
        self.asked.append(tuple(command[1:]))
        if command[3] in self.in_use:
            return subprocess.CompletedProcess(command, 1, "", "image is being used by a container")
        del self.images[command[3]]
        return subprocess.CompletedProcess(command, 0, "", "")


def release(letter: str) -> "tool.Release":
    sha = letter * 40
    return tool.Release("git-" + sha, sha, "%s:git-%s" % (API, sha), "%s:git-%s" % (WEB, sha))


def images_of(*letters: str) -> dict[str, str]:
    return {"%s:git-%s" % (repository, letter * 40): "sha256:%s-%s" % (role, letter)
            for letter in letters for role, repository in (("api", API), ("web", WEB))}


@pytest.fixture
def fake_docker(monkeypatch):
    def install(images: dict[str, str]) -> FakeDocker:
        fake = FakeDocker(images)
        monkeypatch.setattr(tool, "docker", fake.docker)
        monkeypatch.setattr(tool, "run", fake.run)
        return fake
    return install


def tidy_settings(**environ) -> "tool.Settings":
    return settings(EDFINDER_API_REPOSITORY=API, EDFINDER_WEB_REPOSITORY=WEB, **environ)


def test_going_live_removes_images_that_neither_the_live_build_nor_the_one_before_uses(
        fake_docker, tmp_path, capsys):
    fake = fake_docker({
        **images_of("a", "b", "c", "d"),
        # A second name for the live build's API image: the tag it was fetched by.
        API + ":main": "sha256:api-d",
        # Not the site's: the database, and the listener.
        "postgres:18.6-trixie": "sha256:postgres",
        "ghcr.io/example/site/eddn:main": "sha256:eddn",
    })
    state = tool.State(tmp_path)
    state.current, state.previous = release("d"), release("c")

    tool.remove_old_images(tidy_settings(), state)

    assert fake.images == {**images_of("c", "d"), API + ":main": "sha256:api-d",
                           "postgres:18.6-trixie": "sha256:postgres",
                           "ghcr.io/example/site/eddn:main": "sha256:eddn"}
    said = capsys.readouterr().out
    assert "Removed 4 older images of the site from this machine." in said
    assert "REMOVED 4 older images" in (tmp_path / "deploy.log").read_text()


def test_with_nothing_older_on_the_machine_nothing_is_removed_or_said(fake_docker, tmp_path, capsys):
    fake = fake_docker(images_of("c", "d"))
    state = tool.State(tmp_path)
    state.current, state.previous = release("d"), release("c")
    tool.remove_old_images(tidy_settings(), state)
    assert fake.images == images_of("c", "d")
    assert capsys.readouterr().out == ""


def test_the_first_release_keeps_its_own_images_only(fake_docker, tmp_path):
    fake = fake_docker(images_of("a", "d"))
    state = tool.State(tmp_path)
    state.current = release("d")
    tool.remove_old_images(tidy_settings(), state)
    assert fake.images == images_of("d")


def test_no_image_is_removed_unless_every_image_to_keep_can_be_read(fake_docker, tmp_path, capsys):
    """If Docker cannot say what the build before is, comparing against the
    rest would remove it. So nothing is removed at all."""
    fake = fake_docker(images_of("a", "c", "d"))
    fake.unreadable.add("%s:git-%s" % (WEB, "c" * 40))
    state = tool.State(tmp_path)
    state.current, state.previous = release("d"), release("c")
    tool.remove_old_images(tidy_settings(), state)
    assert fake.images == images_of("a", "c", "d")
    assert "Older images were left alone" in capsys.readouterr().out


def test_an_image_a_container_still_uses_is_left_and_said(fake_docker, tmp_path, capsys):
    fake = fake_docker(images_of("a", "b", "d"))
    fake.in_use.add("%s:git-%s" % (API, "a" * 40))
    state = tool.State(tmp_path)
    state.current = release("d")
    tool.remove_old_images(tidy_settings(), state)
    assert set(fake.images) == set(images_of("d")) | {"%s:git-%s" % (API, "a" * 40)}
    said = capsys.readouterr().out
    assert "Removed 3 older images of the site" in said
    assert "1 older image is still in use and left as it is." in said


def test_the_tidy_up_cannot_fail_a_deploy_that_is_already_live(monkeypatch, tmp_path, capsys):
    def docker_is_stuck(*args, **kwargs):
        raise tool.DeployError("timed out after 900 s: docker image inspect")
    monkeypatch.setattr(tool, "docker", docker_is_stuck)
    state = tool.State(tmp_path)
    state.current = release("d")
    tool.remove_old_images(tidy_settings(), state)
    assert "Older images were left alone: timed out after 900 s" in capsys.readouterr().out


def test_old_images_can_be_kept_and_only_0_or_1_says_so(fake_docker, tmp_path):
    assert settings().keep_old_images is False
    fake = fake_docker(images_of("a", "d"))
    state = tool.State(tmp_path)
    state.current = release("d")
    tool.remove_old_images(tidy_settings(EDFINDER_KEEP_OLD_IMAGES="1"), state)
    assert fake.images == images_of("a", "d") and fake.asked == []
    with pytest.raises(tool.DeployError, match="EDFINDER_KEEP_OLD_IMAGES must be 0 or 1"):
        settings(EDFINDER_KEEP_OLD_IMAGES="yes")


def unit_lines(name: str) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {}
    for line in (ROOT / "deploy" / name).read_text(encoding="utf-8").splitlines():
        if line and not line.startswith(("#", "[")):
            key, _, value = line.partition("=")
            found.setdefault(key, []).append(value)
    return found


def test_the_warm_up_follows_the_jobs_that_read_the_most():
    warm = unit_lines("edfinder-find-warmup.service")
    assert warm["Type"] == ["oneshot"]
    assert warm["ExecStart"] == ["/usr/bin/python3 /opt/edfinder/edfinder_deploy.py warm"]
    # Started when the galaxy update or the full backup has ended well...
    for job in ("edfinder-galaxy-update.service", "edfinder-backup-full.service"):
        assert unit_lines(job)["OnSuccess"][0].split()[0] == "edfinder-find-warmup.service"
    # ...and when one part of the galaxy update went wrong: it has read as much...
    assert unit_lines("edfinder-galaxy-update.service")["OnFailure"][0].split()[0] == "edfinder-find-warmup.service"
    # ...but not by the state refresh: the galaxy update follows it each night.
    assert "OnSuccess" not in unit_lines("edfinder-state-refresh.service")
    # It waits for any nightly job still running.
    assert set(warm["After"][0].split()) >= {
        "edfinder-state-refresh.service", "edfinder-galaxy-update.service",
        "edfinder-backup-full.service"}
    # Its timer goes off once after the machine has started, and at no hour of the day:
    # what a restart emptied is put back once, and the nightly jobs see to the rest.
    timer = unit_lines("edfinder-find-warmup.timer")
    assert timer["OnBootSec"] == ["10min"] and timer["WantedBy"] == ["timers.target"]
    assert not {"OnCalendar", "OnUnitActiveSec", "OnUnitInactiveSec", "Persistent"} & set(timer)


def test_find_check_can_be_switched_off_only_with_0_or_1():
    assert settings().find_check is True
    assert settings(EDFINDER_FIND_CHECK="0").find_check is False
    with pytest.raises(tool.DeployError, match="EDFINDER_FIND_CHECK must be 0 or 1"):
        settings(EDFINDER_FIND_CHECK="no")


def health(**changes) -> tuple:
    value = {"status": "ok", "database": "connected", "build_sha": SHA}
    value.update(changes)
    return 200, json.dumps(value)


@pytest.mark.parametrize("overrides, message", [
    ({"/api/health": health(database="disconnected")}, "database is 'disconnected'"),
    ({"/api/health": health(status="degraded")}, "status is 'degraded'"),
    ({"/api/health": health(build_sha="b" * 40)}, "it reports build bbbbbbbbbbbb"),
    ({"/api/health": (503, "down")}, "/api/health answered 503"),
    ({"/api/health": (200, "not json")}, "the API did not answer with JSON"),
    ({"/": (200, "<html><head></head></html>")}, "the web page is not build"),
    ({"/": (500, "oops")}, "/ answered 500"),
    ({"/openapi.json": (200, json.dumps({"paths": {}}))}, "missing expected routes"),
    ({"/api/v1/auth/session": (200, json.dumps({"authenticated": True, "user": {"id": 1}}))},
     "was not reported as signed out"),
])
def test_each_kind_of_broken_release_fails_the_checks(fake_site, overrides, message):
    site = fake_site(**overrides)
    with pytest.raises(tool.DeployError, match=message):
        tool.smoke(site.origin, SHA)


def test_waiting_gives_up_with_the_reason(fake_site):
    site = fake_site(**{"/api/health": health(database="disconnected")})
    with pytest.raises(tool.DeployError, match="not healthy after 1 s: database is 'disconnected'"):
        tool.wait_ready(site.origin, SHA, 1)
    with pytest.raises(tool.DeployError, match="not healthy after 1 s"):
        tool.wait_ready("http://127.0.0.1:9", SHA, 1)


def test_waiting_for_any_healthy_build_ignores_which_build_it_is(fake_site):
    site = fake_site(**{"/api/health": health(build_sha="f" * 40)})
    tool.wait_ready(site.origin, None, 5)


# -- state ----------------------------------------------------------------------

def test_state_survives_being_saved_and_read_back(tmp_path):
    state = tool.State(tmp_path / "state")
    assert state.current is None and state.previous is None and state.original_containers == []
    state.current = tool.Release("git-" + SHA, SHA, "repo/api:git-" + SHA, "repo/web:git-" + SHA,
                                 "2026-11-09T23:00:00Z")
    state.original_containers = [{"name": "old-api", "restart": "unless-stopped"}]
    state.save()
    state.log("LIVE something")
    again = tool.State(tmp_path / "state")
    assert again.current.sha == SHA and again.current.api == "repo/api:git-" + SHA
    assert again.original_containers == [{"name": "old-api", "restart": "unless-stopped"}]
    assert "LIVE something" in (tmp_path / "state" / "deploy.log").read_text()


def test_damaged_state_file_is_reported_not_guessed_at(tmp_path):
    (tmp_path / "state.json").write_text("{not json")
    with pytest.raises(tool.DeployError, match="is damaged"):
        tool.State(tmp_path)


@pytest.mark.parametrize("value", [None, "text", {}, {"tag": "x", "sha": "short", "api": "a", "web": "w"}])
def test_release_records_that_make_no_sense_are_ignored(value):
    assert tool.Release.from_json(value) is None


def test_only_one_deploy_can_hold_the_lock(tmp_path):
    with tool.single_run(tmp_path):
        with pytest.raises(tool.Refused, match="another deploy is running"):
            with tool.single_run(tmp_path):
                pass
    with tool.single_run(tmp_path):
        pass


def test_without_root_the_lock_refusal_says_to_use_sudo(tmp_path, monkeypatch):
    """On the Pi, 13 Nov: "live" typed without sudo ended in a Python error
    trace about the lock file. It must say what to do instead."""
    def no_permission(self, *args, **kwargs):
        raise PermissionError(13, "Permission denied", str(self))

    monkeypatch.setattr(Path, "mkdir", no_permission)
    monkeypatch.setattr(tool.os, "geteuid", lambda: 1000)
    with pytest.raises(tool.Refused) as refusal:
        with tool.single_run(tmp_path / "state"):
            pass
    assert "sudo in front of it" in str(refusal.value)
    assert str(tmp_path / "state") in str(refusal.value)

    # Root is not told to use sudo: for root the cause is something else.
    monkeypatch.setattr(tool.os, "geteuid", lambda: 0)
    with pytest.raises(tool.Refused) as refusal:
        with tool.single_run(tmp_path / "state"):
            pass
    assert "sudo" not in str(refusal.value)
    assert str(tmp_path / "state") in str(refusal.value)


def test_a_refused_permission_anywhere_is_said_in_plain_words(monkeypatch, capsys):
    def no_permission(settings):
        raise PermissionError(13, "Permission denied", "/var/lib/edfinder-deploy/state.json")

    monkeypatch.setattr(tool, "command_status", no_permission)
    monkeypatch.setattr(tool.os, "geteuid", lambda: 1000)

    assert tool.main(["status"]) == 1
    printed = capsys.readouterr().out
    assert printed.startswith("FAILED: the machine would not allow it")
    assert "/var/lib/edfinder-deploy/state.json" in printed
    assert "sudo in front of it" in printed
    assert "Traceback" not in printed


def test_programs_are_read_from_what_ss_prints():
    # Printed by `ss -H -ltnp 'sport = :58080'` (iproute2 5.15) with a Python
    # web server listening there, 13 Nov 2026.
    listing = 'LISTEN 0      5      127.0.0.1:58080 0.0.0.0:* users:(("python3",pid=4,fd=3))\n'
    assert tool.programs_in(listing) == ["python3 (process 4)"]
    # With nothing listening it prints nothing.
    assert tool.programs_in("") == []


def test_an_address_held_outside_docker_is_reported_with_its_program():
    """On the Pi, 13 Nov: "live" refused because the live address was in use
    "by a program outside Docker" and did not say which. This process listens
    on an address here, and the tool has to name it, or say how to find out
    where the machine has no `ss`."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        bind = "127.0.0.1:%d" % port

        assert tool.port_is_free(bind) is False
        report = tool.held_outside_docker(bind)

    assert report.startswith("in use by a program outside Docker")
    if shutil.which("ss"):
        assert "(process %d)" % os.getpid() in report
    else:
        assert "sudo ss -H -ltnp 'sport = :%d'" % port in report


def test_tags_that_are_not_image_tags_are_refused():
    for bad in ("", "has space", "semi;colon", "../etc", "a" * 200):
        with pytest.raises(tool.DeployError, match="not a valid image tag"):
            tool.resolve_release(settings(), bad, pull=False)


def test_the_stand_in_web_image_renders_the_web_servers_settings_as_the_real_one_does():
    """The Docker tests run the real nginx settings in a stand-in image; it must
    fill in the same settings, with the same default, or they test something else."""
    def settings_of(dockerfile: Path) -> tuple:
        text = dockerfile.read_text()
        found = tuple(re.search(r'%s="([^"]*)"' % name, text).group(1)
                      for name in ("NGINX_ENVSUBST_FILTER", "EDFINDER_CLIENT_ADDRESS_FROM"))
        return found

    real = settings_of(ROOT / "apps" / "web" / "Dockerfile")
    assert real == ("^EDFINDER_(API_UPSTREAM|CLIENT_ADDRESS_FROM)$", "x_real_ip")
    assert settings_of(ROOT / "tests" / "deploy_stubs" / "web.Dockerfile") == real
