"""The deploy tool, exercised against real Docker containers.

Stand-in API and web images (tests/deploy_stubs) play the app, so these tests
cover the tool's own behaviour: testing on the spare address, switching,
taking over from containers it did not start, rolling back and restoring.

Skipped when Docker is not available, unless REQUIRE_DOCKER_TESTS=1 is set
(CI sets it so they can never be skipped silently).
"""
from __future__ import annotations

import fcntl
import gzip
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

import pytest

from tests.helpers.quick_waits import quick_waits

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "deploy" / "edfinder_deploy.py"
STUBS = ROOT / "tests" / "deploy_stubs"
REQUIRED = os.environ.get("REQUIRE_DOCKER_TESTS") == "1"

SHA_OLD = "0" * 40
SHA_A = "a" * 40
SHA_B = "b" * 40
SHA_BAD = "c" * 40
SHA_FIND = "e" * 40
NEBULA = b"\xabKTX 20\xbb\r\n\x1a\n" + bytes(range(256)) * 16


def _docker_reason() -> str:
    if shutil.which("docker") is None:
        return "docker is not installed"
    if subprocess.run(["docker", "info"], capture_output=True).returncode != 0:
        return "the Docker daemon is not running"
    if subprocess.run(["docker", "compose", "version"], capture_output=True).returncode != 0:
        return "the Docker Compose plugin is missing"
    return ""


_REASON = _docker_reason()
if _REASON and REQUIRED:
    raise RuntimeError("Docker tests are required but cannot run: " + _REASON)
pytestmark = pytest.mark.skipif(bool(_REASON), reason=_REASON or "available")


def docker(*args: str, check: bool = True) -> str:
    result = subprocess.run(["docker", *args], capture_output=True, text=True)
    if check and result.returncode != 0:
        raise AssertionError("docker %s failed:\n%s" % (" ".join(args[:3]), result.stderr))
    return result.stdout.strip()


def two_free_ports() -> tuple[int, int]:
    """Both are held at once while they are chosen, so they are never the same."""
    with socket.socket() as one, socket.socket() as other:
        for probe in (one, other):
            probe.bind(("127.0.0.1", 0))
        return one.getsockname()[1], other.getsockname()[1]


def base_image() -> str:
    """The web image's own web-server base, so nothing extra is downloaded."""
    froms = re.findall(r"^FROM (\S+) AS runtime", (ROOT / "apps/web/Dockerfile").read_text(),
                       flags=re.MULTILINE)
    assert froms, "runtime base image not found in apps/web/Dockerfile"
    return froms[-1]


class Images:
    def __init__(self, suffix: str) -> None:
        self.api = "local/edft-%s-api" % suffix
        self.web = "local/edft-%s-web" % suffix


@pytest.fixture(scope="module")
def images(tmp_path_factory) -> Images:
    suffix = uuid.uuid4().hex[:8]
    names = Images(suffix)
    base = base_image()
    context = tmp_path_factory.mktemp("stub-context")
    shutil.copy(STUBS / "api.conf.template", context / "api.conf.template")
    shutil.copy(ROOT / "apps/web/nginx/default.conf.template", context / "default.conf.template")
    shutil.copy(ROOT / "apps/web/nginx/proxy_params", context / "proxy_params")
    built = []

    def build(kind: str, sha: str, tag: str, database: str = "connected",
              find_answer: str = "") -> None:
        html = context / "html"
        shutil.rmtree(html, ignore_errors=True)
        html.mkdir()
        page = ('<html><head><meta name="edfinder-build-sha" content="%s"></head>'
                '<body>stand-in</body></html>' % sha)
        (html / "index.html").write_text(page)
        (html / "200.html").write_text(page)
        # One file as the real build names them: by its contents, under /_app/immutable/.
        (html / "_app" / "immutable").mkdir(parents=True)
        (html / "_app" / "immutable" / ("app.%s.js" % sha[:8])).write_text("export const filler = '%s';" % ("x" * 4000))
        # And one of the map's nebula pictures, as far as the web server can tell.
        (html / "_app" / "immutable" / "crab-density.ktx2").write_bytes(NEBULA)
        (html / "favicon.png").write_bytes(b"stand-in")
        (html / "app.webmanifest").write_text("{}")
        reference = "%s:%s" % (names.api if kind == "api" else names.web, tag)
        extra = ["--build-arg", "FIND_ANSWER=" + find_answer] if find_answer else []
        docker("build", "-q", "-f", str(STUBS / ("%s.Dockerfile" % kind)),
               "--build-arg", "BASE=" + base, "--build-arg", "BUILD_SHA=" + sha,
               "--build-arg", "DATABASE=" + database, *extra, "-t", reference, str(context))
        built.append(reference)

    for sha in (SHA_OLD, SHA_A, SHA_B):
        build("api", sha, "git-" + sha)
        build("web", sha, "git-" + sha)
    build("api", SHA_BAD, "git-" + SHA_BAD, database="disconnected")
    # Healthy, but its Find lists an inhabited system.
    build("api", SHA_FIND, "git-" + SHA_FIND,
          find_answer='{"results":[{"name":"Sol","claim_status":"inhabited"}]}')
    build("web", SHA_FIND, "git-" + SHA_FIND)
    build("web", SHA_BAD, "git-" + SHA_BAD)
    build("api", SHA_B, "main")
    build("web", SHA_B, "main")
    build("api", SHA_A, "mixed")
    build("web", SHA_B, "mixed")
    yield names
    for reference in built:
        docker("rmi", "-f", reference, check=False)


class Site:
    def __init__(self, images: Images, tmp_path: Path) -> None:
        self.images = images
        self.suffix = uuid.uuid4().hex[:8]
        self.project = "edft%s" % self.suffix
        self.network = "edft-net-%s" % self.suffix
        self.live_port, self.trial_port = two_free_ports()
        self.state_dir = tmp_path / "state"
        self.env_file = tmp_path / "api.env"
        self.env_file.write_text("STUB_SETTING=1\n")
        self.quick = quick_waits(tmp_path / "quick")
        # The folder for the key that locks members' Frontier keys: closed to
        # other users, as the Pi's is.
        self.keys_dir = tmp_path / "keys"
        self.keys_dir.mkdir()
        self.keys_dir.chmod(0o700)
        self.old_api = "edft-old-api-%s" % self.suffix
        self.old_web = "edft-old-web-%s" % self.suffix
        docker("network", "create", self.network)

    def tool(self, *args: str, ready_seconds: int = 30,
             environ: dict | None = None) -> subprocess.CompletedProcess:
        env = dict(os.environ)
        env.update({
            "EDFINDER_API_REPOSITORY": self.images.api,
            "EDFINDER_WEB_REPOSITORY": self.images.web,
            "EDFINDER_NETWORK": self.network,
            "EDFINDER_API_ENV_FILE": str(self.env_file),
            "EDFINDER_KEYS_DIR": str(self.keys_dir),
            "EDFINDER_LIVE_BIND": "127.0.0.1:%d" % self.live_port,
            "EDFINDER_TRIAL_BIND": "127.0.0.1:%d" % self.trial_port,
            "EDFINDER_PROJECT": self.project,
            "EDFINDER_STATE_DIR": str(self.state_dir),
            "EDFINDER_READY_SECONDS": str(ready_seconds),
            "EDFINDER_PUBLIC_ORIGIN": "",
            # These tests share one set of stand-in images between them, so
            # going live must not remove any. The one test of that removal
            # works on names of its own.
            "EDFINDER_KEEP_OLD_IMAGES": "1",
            "PYTHONPATH": self.quick,
        })
        env.update(environ or {})
        return subprocess.run([sys.executable, str(TOOL), "--no-pull", *args],
                              env=env, capture_output=True, text=True, timeout=300)

    def serving(self, port: int | None = None) -> str | None:
        """The build the given address is serving, or None if nothing answers."""
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open("http://127.0.0.1:%d/api/health" % (port or self.live_port),
                             timeout=5) as response:
                return json.loads(response.read())["build_sha"]
        except OSError:
            return None

    def page_build(self) -> str | None:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open("http://127.0.0.1:%d/" % self.live_port, timeout=5) as response:
                found = re.search(r'edfinder-build-sha" content="([0-9a-f]{40})"',
                                  response.read().decode())
                return found.group(1) if found else None
        except OSError:
            return None

    def state(self) -> dict:
        return json.loads((self.state_dir / "state.json").read_text())

    def names(self) -> set[str]:
        return set(docker("ps", "--format", "{{.Names}}").split())

    def restart_policy(self, name: str) -> str:
        return docker("inspect", "--format", "{{.HostConfig.RestartPolicy.Name}}", name)

    def start_old_site(self, *api_options: str) -> None:
        """A site this tool did not start, holding the live address."""
        docker("run", "-d", "--name", self.old_api, "--network", self.network,
               "--restart", "unless-stopped", *api_options,
               "%s:git-%s" % (self.images.api, SHA_OLD))
        docker("run", "-d", "--name", self.old_web, "--network", self.network,
               "--restart", "unless-stopped",
               "-e", "EDFINDER_API_UPSTREAM=%s:8000" % self.old_api,
               "-p", "127.0.0.1:%d:8080" % self.live_port,
               "%s:git-%s" % (self.images.web, SHA_OLD))
        for _ in range(300):
            if self.serving() == SHA_OLD:
                return
            time.sleep(0.1)
        raise AssertionError("the stand-in old site did not start")

    def cleanup(self) -> None:
        wanted = [self.old_api, self.old_web] + [
            "%s%s-%s" % (self.project, trial, role)
            for trial in ("", "-trial") for role in ("api", "web")]
        docker("rm", "-f", *wanted, check=False)
        docker("network", "rm", self.network, self.network + "-extra", check=False)


@pytest.fixture
def site(images, tmp_path) -> Site:
    site = Site(images, tmp_path)
    yield site
    site.cleanup()


def tag(sha: str) -> str:
    return "git-" + sha


# -- check and try --------------------------------------------------------------

def test_check_reports_a_ready_machine_and_changes_nothing(site):
    result = site.tool("check")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "OK: this machine is ready. Nothing was changed." in result.stdout
    assert "contents not shown" in result.stdout
    assert "STUB_SETTING" not in result.stdout
    assert site.names().isdisjoint({site.project + "-api", site.project + "-web"})
    assert not (site.state_dir / "state.json").exists()


def test_check_names_a_missing_network(site):
    docker("network", "rm", site.network)
    result = site.tool("check")
    assert result.returncode == 1
    assert "Docker network %s does not exist" % site.network in result.stdout


def test_check_names_a_keys_folder_that_is_open_to_others_or_missing(site):
    result = site.tool("check")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Keys folder %s: present, closed to other users (contents not shown)" % site.keys_dir in result.stdout
    site.keys_dir.chmod(0o755)
    result = site.tool("check")
    assert result.returncode == 1
    assert "can be opened by other users" in result.stdout
    site.keys_dir.chmod(0o700)
    site.keys_dir.rmdir()
    result = site.tool("check")
    assert result.returncode == 1
    assert "is not there" in result.stdout and "sudo install -d -m 700" in result.stdout


def test_a_release_is_not_started_without_the_keys_folder_and_docker_does_not_make_it(site):
    site.keys_dir.rmdir()
    result = site.tool("live", tag(SHA_A))
    assert result.returncode == 2, result.stdout + result.stderr
    assert "REFUSED, nothing was changed" in result.stdout and "is not there" in result.stdout
    assert not site.keys_dir.exists()
    assert site.serving() is None and site.serving(site.trial_port) is None
    assert not any(name.startswith(site.project) for name in site.names())


def test_the_api_is_shown_the_keys_folder_read_only_and_a_key_made_later_needs_no_restart(site):
    result = site.tool("live", tag(SHA_A))
    assert result.returncode == 0, result.stdout + result.stderr
    api = site.project + "-api"
    (site.keys_dir / "made-later.key").write_text("made after the start\n")
    assert docker("exec", api, "cat", "/run/edfinder-keys/made-later.key") == "made after the start"
    # The live site is the one that asks Frontier for members' carriers (the test copy is told "false"
    # and shown an empty folder; tests/test_deploy_tool.py checks what it is given).
    assert docker("exec", api, "sh", "-c", "echo $CARRIER_READER_ENABLED") == "true"
    refused = subprocess.run(["docker", "exec", api, "touch", "/run/edfinder-keys/not-allowed"],
                             capture_output=True, text=True)
    assert refused.returncode != 0 and "Read-only" in refused.stderr, refused.stderr
    assert not (site.keys_dir / "not-allowed").exists()
    # The web container is not shown it.
    shown = subprocess.run(["docker", "exec", site.project + "-web", "ls", "/run/edfinder-keys"],
                           capture_output=True, text=True)
    assert shown.returncode != 0


def test_try_passes_and_leaves_nothing_running(site):
    result = site.tool("try", tag(SHA_A))
    assert result.returncode == 0, result.stdout + result.stderr
    assert "The live site was not touched." in result.stdout
    assert site.serving(site.trial_port) is None
    assert site.serving() is None
    assert not any(name.startswith(site.project) for name in site.names())


def test_try_of_a_broken_release_fails_and_cleans_up(site):
    result = site.tool("try", tag(SHA_BAD), ready_seconds=4)
    assert result.returncode == 1
    assert "database is 'disconnected', not connected" in result.stdout
    assert not any(name.startswith(site.project) for name in site.names())


# -- going live -----------------------------------------------------------------

def test_live_address_held_outside_docker_stops_check_as_it_stops_live(site):
    """On the Pi, 13 Nov: "check" said the machine was ready, then "live"
    refused because a program outside Docker held the live address. "check"
    has to make the same test."""
    result = site.tool("check")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Live address 127.0.0.1:%d: free" % site.live_port in result.stdout

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", site.live_port))
        listener.listen()

        result = site.tool("check")
        assert result.returncode == 1
        assert "live address 127.0.0.1:%d is in use by a program outside Docker" % site.live_port \
            in result.stdout
        named = "(process %d)" % os.getpid() in result.stdout
        told_how = "sudo ss -H -ltnp 'sport = :%d'" % site.live_port in result.stdout
        assert named if shutil.which("ss") else told_how

        result = site.tool("live", tag(SHA_A))
        assert result.returncode == 2
        assert "REFUSED, nothing was changed: the live address" in result.stdout
        assert "outside Docker" in result.stdout
        assert named if shutil.which("ss") else told_how
        assert site.project + "-web" not in site.names()

    # With the address given back, the same release goes live.
    result = site.tool("live", tag(SHA_A))
    assert result.returncode == 0, result.stdout + result.stderr
    assert site.serving() == SHA_A


def test_first_release_goes_live_on_a_free_address(site):
    result = site.tool("live", tag(SHA_A))
    assert result.returncode == 0, result.stdout + result.stderr
    assert "LIVE: the site is now running" in result.stdout
    assert site.serving() == SHA_A and site.page_build() == SHA_A
    assert site.restart_policy(site.project + "-api") == "unless-stopped"
    assert site.restart_policy(site.project + "-web") == "unless-stopped"
    state = site.state()
    assert state["current"]["sha"] == SHA_A and state["previous"] is None
    assert site.serving(site.trial_port) is None
    assert "LIVE git-" + SHA_A in (site.state_dir / "deploy.log").read_text()


def test_the_api_gets_each_visitors_address_from_the_header_the_machine_names(site):
    def address_seen(**headers: str) -> str:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        request = urllib.request.Request(
            "http://127.0.0.1:%d/api/stub/visitor-address" % site.live_port,
            headers={name.replace("_", "-"): value for name, value in headers.items()})
        with opener.open(request, timeout=5) as response:
            return json.loads(response.read())["x_real_ip"]

    # The Pi: reached only through a Cloudflare Tunnel, so Cloudflare's own
    # header holds the visitor, and an X-Real-IP the visitor sends is not believed.
    result = site.tool("live", tag(SHA_A), environ={"EDFINDER_CLIENT_ADDRESS_FROM": "cf_connecting_ip"})
    assert result.returncode == 0, result.stdout + result.stderr
    assert address_seen(CF_Connecting_IP="198.51.100.7", X_Real_IP="203.0.113.9") == "198.51.100.7"
    assert address_seen(X_Real_IP="203.0.113.9") == ""
    # The current server: its own web server in front sets X-Real-IP, passed on as it came.
    result = site.tool("live", tag(SHA_B))
    assert result.returncode == 0, result.stdout + result.stderr
    assert address_seen(CF_Connecting_IP="198.51.100.7", X_Real_IP="203.0.113.9") == "203.0.113.9"


def test_the_web_server_says_what_a_browser_may_keep_and_packs_text(site):
    """The Pi sends everything up a home line, so what need not be sent again
    should not be: the build's own files are named by their contents and may
    be kept for a year, the page that names them is asked for afresh every
    time, and text is sent packed."""
    assert site.tool("live", tag(SHA_A)).returncode == 0

    def ask(path: str) -> tuple[int, dict[str, str]]:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        request = urllib.request.Request(
            "http://127.0.0.1:%d%s" % (site.live_port, path),
            headers={"Accept-Encoding": "gzip", "Via": "1.1 cloudflare"})
        try:
            with opener.open(request, timeout=5) as response:
                return response.status, {name.lower(): value for name, value in response.headers.items()}
        except urllib.error.HTTPError as error:
            with error:
                return error.code, {name.lower(): value for name, value in error.headers.items()}

    file_path = "/_app/immutable/app.%s.js" % SHA_A[:8]
    status, headers = ask(file_path)
    assert status == 200 and headers["cache-control"] == "max-age=31536000"
    assert headers["content-encoding"] == "gzip", "text is packed, also for a request that came through Cloudflare"
    # The map's nebula pictures too, and they come out as they went in.
    nebula = "/_app/immutable/crab-density.ktx2"
    status, headers = ask(nebula)
    assert (status, headers["content-encoding"], headers["cache-control"]) == (200, "gzip", "max-age=31536000")
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(urllib.request.Request(
            "http://127.0.0.1:%d%s" % (site.live_port, nebula), headers={"Accept-Encoding": "gzip"}), timeout=5) as sent:
        packed = sent.read()
    assert gzip.decompress(packed) == NEBULA and len(packed) < len(NEBULA) / 2
    # The page, by its own address and by any address of the app: asked for afresh.
    for path in ("/", "/find", "/plan/123"):
        status, headers = ask(path)
        assert status == 200 and headers["cache-control"] == "no-cache", path
        assert headers["content-type"].startswith("text/html")
    # What makes the site an app, by its own kind, and never kept.
    status, headers = ask("/app.webmanifest")
    assert (status, headers["content-type"], headers["cache-control"]) == (200, "application/manifest+json", "no-cache")
    # A file of the build that is not there is "not found": never the page
    # in its place, and nothing a browser may keep.
    status, headers = ask("/_app/immutable/app.00000000.js")
    assert status == 404 and "cache-control" not in headers
    # Other files, and the API's answers, are given no keeping time by this server.
    for path in ("/favicon.png", "/api/stub/visitor-address"):
        status, headers = ask(path)
        assert status == 200 and "cache-control" not in headers and "expires" not in headers, path
    # The security headers are on every one of them, the new places included.
    for path in (file_path, "/", "/_app/immutable/app.00000000.js", "/favicon.png", "/api/stub/visitor-address"):
        _, headers = ask(path)
        assert headers["x-frame-options"] == "SAMEORIGIN", path
        assert headers["x-content-type-options"] == "nosniff", path
        assert headers["content-security-policy"] == (
            "frame-ancestors 'self'; object-src 'none'; base-uri 'self'"), path


def test_the_web_servers_log_keeps_no_sign_in_code_and_no_watchlist_key(site):
    """Two kinds of address carry something that must not be kept. Frontier's
    sign-in sends its one-time code in the query of the callback address, and
    a watchlist address carries the browser's own key. The log has the rest
    of each line, and every other address whole."""
    assert site.tool("live", tag(SHA_A)).returncode == 0
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    asked = (
        "/api/v1/auth/frontier/callback?code=one-time-code&state=its-state",
        "/api/auth/frontier/callback?code=one-time-code",
        "/api/v2/watchlist/the-browsers-key",
        "/api/v2/watchlist/the-browsers-key/8216113749",
        "/api/profile/sync/the-browsers-key",
        "/api/stub/visitor-address?kept=yes",
    )
    for path in asked:
        try:
            opener.open("http://127.0.0.1:%d%s" % (site.live_port, path), timeout=5).close()
        except urllib.error.HTTPError as error:
            # The stand-in API need not know the address: the web server
            # writes its line whatever the answer was.
            error.close()

    last_line = '"GET /api/stub/visitor-address?kept=yes HTTP/1.1"'
    log = ""
    for _ in range(25):
        log = docker("logs", site.project + "-web")
        if last_line in log:
            break
        time.sleep(0.2)
    assert last_line in log, "an address with nothing to hide is written whole:\n" + log
    for secret in ("one-time-code", "its-state", "the-browsers-key"):
        assert secret not in log, secret
    assert '"GET /api/v1/auth/frontier/callback HTTP/1.1"' in log
    assert '"GET /api/auth/frontier/callback HTTP/1.1"' in log
    assert '"GET /api/v2/watchlist/(hidden) HTTP/1.1"' in log
    assert '"GET /api/v2/watchlist/(hidden)/8216113749 HTTP/1.1"' in log
    assert '"GET /api/profile/sync/(hidden) HTTP/1.1"' in log


def test_newer_release_replaces_the_live_one_and_rollback_returns(site):
    assert site.tool("live", tag(SHA_A)).returncode == 0
    result = site.tool("live", tag(SHA_B))
    assert result.returncode == 0, result.stdout + result.stderr
    assert site.serving() == SHA_B and site.page_build() == SHA_B
    assert (site.state()["current"]["sha"], site.state()["previous"]["sha"]) == (SHA_B, SHA_A)

    result = site.tool("rollback")
    assert result.returncode == 0, result.stdout + result.stderr
    assert site.serving() == SHA_A and site.page_build() == SHA_A
    assert (site.state()["current"]["sha"], site.state()["previous"]["sha"]) == (SHA_A, SHA_B)


def test_going_live_removes_the_images_no_release_needs_any_more(site):
    """Every deploy fetches two images, and nothing used to remove any, so the
    Pi's drive filled a little with each deploy. The live build's images are
    kept, and those of the build before it, which rollback starts without
    fetching. Here under names of this test's own, because the other tests
    share their images."""
    own = {role: "%s-tidy-%s" % (getattr(site.images, role), site.suffix) for role in ("api", "web")}
    shas = (SHA_OLD, SHA_A, SHA_B)

    def name(role: str, sha: str) -> str:
        return "%s:git-%s" % (own[role], sha)

    def on_the_machine() -> set[str]:
        return {line for role in ("api", "web")
                for line in docker("image", "ls", "--format", "{{.Repository}}:{{.Tag}}", own[role]).split()}

    def both(*wanted: str) -> set[str]:
        return {name(role, sha) for role in ("api", "web") for sha in wanted}

    environ = {"EDFINDER_KEEP_OLD_IMAGES": "0",
               "EDFINDER_API_REPOSITORY": own["api"], "EDFINDER_WEB_REPOSITORY": own["web"]}

    def go_live(sha: str) -> str:
        # As a fetch would leave it: the build's two images under their names.
        for role in ("api", "web"):
            docker("tag", "%s:git-%s" % (getattr(site.images, role), sha), name(role, sha))
        result = site.tool("live", tag(sha), environ=environ)
        assert result.returncode == 0, result.stdout + result.stderr
        assert site.serving() == sha
        return result.stdout

    try:
        # One release, then two: the live one and the one before it. Nothing to remove.
        assert "Removed" not in go_live(SHA_OLD)
        assert on_the_machine() == both(SHA_OLD)
        assert "Removed" not in go_live(SHA_A)
        assert on_the_machine() == both(SHA_OLD, SHA_A)
        # A third: the oldest is no longer the one before, and its two images go.
        said = go_live(SHA_B)
        assert "Removed 2 older images of the site from this machine" in said
        assert on_the_machine() == both(SHA_A, SHA_B)
        # The one before is still here, so rollback needs nothing fetched.
        result = site.tool("rollback", environ=environ)
        assert result.returncode == 0, result.stdout + result.stderr
        assert site.serving() == SHA_A
        assert on_the_machine() == both(SHA_A, SHA_B)
    finally:
        for sha in shas:
            for role in ("api", "web"):
                docker("rmi", "-f", name(role, sha), check=False)


def test_broken_release_is_caught_on_the_spare_address_and_the_site_is_untouched(site):
    assert site.tool("live", tag(SHA_A)).returncode == 0
    started = docker("inspect", "--format", "{{.State.StartedAt}}", site.project + "-web")
    result = site.tool("live", tag(SHA_BAD), ready_seconds=4)
    assert result.returncode == 1
    assert "the test start failed" in result.stdout
    assert site.serving() == SHA_A
    assert docker("inspect", "--format", "{{.State.StartedAt}}",
                  site.project + "-web") == started
    assert site.state()["current"]["sha"] == SHA_A


def test_release_whose_find_lists_an_inhabited_system_never_goes_live(site):
    assert site.tool("live", tag(SHA_A)).returncode == 0
    result = site.tool("live", tag(SHA_FIND))
    assert result.returncode == 1
    assert "listed Sol, which is inhabited" in result.stdout
    assert site.serving() == SHA_A and site.state()["current"]["sha"] == SHA_A
    # With the Find check switched off (a machine with no Finder data yet)
    # the same release is accepted.
    result = site.tool("live", tag(SHA_FIND), environ={"EDFINDER_FIND_CHECK": "0"})
    assert result.returncode == 0, result.stdout + result.stderr
    assert site.serving() == SHA_FIND


def test_broken_release_that_skips_the_test_is_rolled_back(site):
    assert site.tool("live", tag(SHA_A)).returncode == 0
    result = site.tool("live", tag(SHA_BAD), "--skip-trial", ready_seconds=4)
    assert result.returncode == 1
    assert "did not go live" in result.stdout
    assert "is serving the site again" in result.stdout
    assert site.serving() == SHA_A and site.page_build() == SHA_A
    assert site.state()["current"]["sha"] == SHA_A
    assert "rolled back to git-" + SHA_A in (site.state_dir / "deploy.log").read_text()


def test_first_release_that_fails_with_nothing_to_return_to_says_so(site):
    result = site.tool("live", tag(SHA_BAD), "--skip-trial", ready_seconds=4)
    assert result.returncode == 1
    assert "There was no earlier release to go back to" in result.stdout
    assert not (site.state_dir / "state.json").exists() or site.state()["current"] is None


def test_moving_tag_is_pinned_to_the_build_it_held(site):
    result = site.tool("live", "main")
    assert result.returncode == 0, result.stdout + result.stderr
    state = site.state()
    assert state["current"]["tag"] == "git-" + SHA_B
    assert state["current"]["api"] == "%s:git-%s" % (site.images.api, SHA_B)
    assert docker("inspect", "--format", "{{.Config.Image}}",
                  site.project + "-api") == "%s:git-%s" % (site.images.api, SHA_B)


# -- taking over from containers the tool did not start ------------------------------

def test_site_started_by_something_else_is_not_replaced_without_being_asked(site):
    site.start_old_site()
    result = site.tool("live", tag(SHA_A))
    assert result.returncode == 2
    assert "REFUSED, nothing was changed" in result.stdout
    assert "--take-over" in result.stdout and site.old_web in result.stdout
    assert "Testing" not in result.stdout  # refused before any work was done
    assert site.serving() == SHA_OLD
    assert {site.old_api, site.old_web} <= site.names()


def test_take_over_keeps_the_old_containers_and_restore_old_brings_them_back(site):
    site.start_old_site()
    result = site.tool("live", tag(SHA_A), "--take-over")
    assert result.returncode == 0, result.stdout + result.stderr
    assert site.serving() == SHA_A and site.page_build() == SHA_A
    running = site.names()
    assert site.old_api not in running and site.old_web not in running
    # stopped, not deleted, and they will not start themselves again
    assert docker("inspect", "--format", "{{.State.Status}}", site.old_web) == "exited"
    assert docker("inspect", "--format", "{{.State.Status}}", site.old_api) == "exited"
    assert site.restart_policy(site.old_web) == "no" and site.restart_policy(site.old_api) == "no"
    assert site.state()["original_containers"] == [
        {"name": site.old_api, "restart": "unless-stopped"},
        {"name": site.old_web, "restart": "unless-stopped"}]

    result = site.tool("restore-old")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "RESTORED" in result.stdout
    assert site.serving() == SHA_OLD
    assert site.restart_policy(site.old_web) == "unless-stopped"
    assert site.restart_policy(site.old_api) == "unless-stopped"
    assert not any(name.startswith(site.project) for name in site.names())
    assert site.state()["current"] is None


def test_take_over_that_fails_restarts_the_old_containers(site):
    site.start_old_site()
    result = site.tool("live", tag(SHA_BAD), "--take-over", "--skip-trial", ready_seconds=4)
    assert result.returncode == 1
    assert "serving it again" in result.stdout
    assert site.serving() == SHA_OLD
    assert site.restart_policy(site.old_web) == "unless-stopped"
    assert site.restart_policy(site.old_api) == "unless-stopped"
    assert not any(name.startswith(site.project) for name in site.names())


def test_take_over_with_a_broken_release_never_touches_the_old_site(site):
    site.start_old_site()
    started = docker("inspect", "--format", "{{.State.StartedAt}}", site.old_web)
    result = site.tool("live", tag(SHA_BAD), "--take-over", ready_seconds=4)
    assert result.returncode == 1
    assert "the test start failed" in result.stdout
    assert site.serving() == SHA_OLD
    assert docker("inspect", "--format", "{{.State.StartedAt}}", site.old_web) == started


def test_later_releases_after_a_take_over_need_no_flag(site):
    site.start_old_site()
    assert site.tool("live", tag(SHA_A), "--take-over").returncode == 0
    result = site.tool("live", tag(SHA_B))
    assert result.returncode == 0, result.stdout + result.stderr
    assert site.serving() == SHA_B


# -- refusals -------------------------------------------------------------------

def test_api_and_web_images_from_different_builds_are_refused(site):
    result = site.tool("live", "mixed")
    assert result.returncode == 1
    assert "different builds" in result.stdout
    assert site.serving() is None


def test_release_that_is_not_on_the_machine_is_refused(site):
    result = site.tool("live", "git-" + "d" * 40)
    assert result.returncode == 1
    assert "is not on this machine" in result.stdout


def test_rollback_with_no_history_is_refused(site):
    result = site.tool("rollback")
    assert result.returncode == 2
    assert "no earlier release" in result.stdout


def test_restore_old_with_nothing_replaced_is_refused(site):
    assert site.tool("live", tag(SHA_A)).returncode == 0
    result = site.tool("restore-old")
    assert result.returncode == 2
    assert site.serving() == SHA_A


def test_two_deploys_cannot_run_at_once(site):
    site.state_dir.mkdir(parents=True)
    with open(site.state_dir / "lock", "w") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        result = site.tool("live", tag(SHA_A))
    assert result.returncode == 2
    assert "another deploy is running" in result.stdout
    assert site.serving() is None


def test_status_describes_what_is_live(site):
    assert site.tool("live", tag(SHA_A)).returncode == 0
    result = site.tool("status")
    assert result.returncode == 0
    assert "Recorded live release:     build %s" % SHA_A[:12] in result.stdout
    assert "served by container %s-web" % site.project in result.stdout
    assert "status=ok database=connected build=%s" % SHA_A[:12] in result.stdout


# -- differences between the running site and its replacement ------------------------

def test_check_confirms_when_the_running_site_matches_what_would_replace_it(site):
    site.start_old_site()
    result = site.tool("check")
    assert result.returncode == 0, result.stdout
    assert "same network, and every setting of the live API is in the settings file" in result.stdout


def test_setting_missing_from_the_settings_file_is_named_but_never_shown(site):
    site.start_old_site("-e", "EXTRA_SECRET=do-not-print-this-value")
    result = site.tool("check")
    assert result.returncode == 1
    assert "has settings that are not in" in result.stdout and "EXTRA_SECRET" in result.stdout
    assert "do-not-print-this-value" not in result.stdout + result.stderr

    result = site.tool("live", tag(SHA_A), "--take-over")
    assert result.returncode == 2
    assert "EXTRA_SECRET" in result.stdout and "--accept-differences" in result.stdout
    assert "do-not-print-this-value" not in result.stdout + result.stderr
    assert site.serving() == SHA_OLD

    # once the settings file has it, there is nothing left to accept
    with open(site.env_file, "a") as handle:
        handle.write("# a comment\nexport EXTRA_SECRET=do-not-print-this-value\n")
    assert site.tool("check").returncode == 0
    result = site.tool("live", tag(SHA_A), "--take-over")
    assert result.returncode == 0, result.stdout
    assert site.serving() == SHA_A


def test_running_api_on_an_extra_network_blocks_the_take_over_until_accepted(site):
    extra = site.network + "-extra"
    docker("network", "create", extra)
    site.start_old_site()
    docker("network", "connect", extra, site.old_api)
    result = site.tool("check")
    assert result.returncode == 1
    assert "is also on Docker network(s) %s" % extra in result.stdout

    result = site.tool("live", tag(SHA_A), "--take-over")
    assert result.returncode == 2 and site.serving() == SHA_OLD

    result = site.tool("live", tag(SHA_A), "--take-over", "--accept-differences")
    assert result.returncode == 0, result.stdout
    assert site.serving() == SHA_A


# -- the spare address ------------------------------------------------------------

def test_spare_address_held_by_something_else_is_reported_and_never_disturbed(site):
    squatter = "edft-squatter-%s" % site.suffix
    docker("run", "-d", "--name", squatter, "--network", site.network,
           "-p", "127.0.0.1:%d:8000" % site.trial_port,
           "%s:git-%s" % (site.images.api, SHA_OLD))
    try:
        result = site.tool("check")
        assert result.returncode == 1
        assert squatter in result.stdout and "EDFINDER_TRIAL_BIND" in result.stdout

        result = site.tool("live", tag(SHA_A))
        assert result.returncode == 2
        assert "spare address" in result.stdout and squatter in result.stdout
        assert squatter in site.names()
        assert site.serving() is None
    finally:
        docker("rm", "-f", squatter, check=False)


def test_leftover_test_containers_of_this_tool_are_cleared_by_the_next_run(site):
    leftover = site.project + "-trial-web"
    docker("run", "-d", "--name", site.project + "-trial-api", "--network", site.network,
           "--label", "com.docker.compose.project=%s-trial" % site.project,
           "%s:git-%s" % (site.images.api, SHA_OLD))
    docker("run", "-d", "--name", leftover, "--network", site.network,
           "--label", "com.docker.compose.project=%s-trial" % site.project,
           "-e", "EDFINDER_API_UPSTREAM=%s-trial-api:8000" % site.project,
           "-p", "127.0.0.1:%d:8080" % site.trial_port,
           "%s:git-%s" % (site.images.web, SHA_OLD))
    result = site.tool("check")
    assert result.returncode == 0, result.stdout
    assert "leftover test of this tool" in result.stdout

    result = site.tool("live", tag(SHA_A))
    assert result.returncode == 0, result.stdout
    assert site.serving() == SHA_A
    assert leftover not in site.names()


@pytest.mark.parametrize("service", ["api", "web"])
@pytest.mark.parametrize("old_one", ["still there", "gone"])
def test_a_container_left_half_made_by_a_cut_does_not_stop_the_next_release(site, service, old_one):
    """Seen in CI on 23 December 2026, after the updater had been killed in the middle of
    the switch: "The container name is already in use"."""
    assert site.tool("live", tag(SHA_A)).returncode == 0
    name = "%s-%s" % (site.project, service)
    replaced = json.loads(docker("inspect", name))[0]
    labels = [part for key, value in replaced["Config"]["Labels"].items()
              for part in ("--label", "%s=%s" % (key, value))]
    half_made = "%s_%s" % (replaced["Id"][:12], name)
    docker("create", "--name", half_made, "--network", site.network, *labels, replaced["Config"]["Image"])
    if old_one == "gone":
        docker("rm", "-f", name)
    result = site.tool("live", tag(SHA_B))
    assert result.returncode == 0, result.stdout + result.stderr
    assert "had left half made" in result.stdout
    assert site.serving() == SHA_B and site.page_build() == SHA_B
    assert half_made not in docker("ps", "-a", "--format", "{{.Names}}").split()
