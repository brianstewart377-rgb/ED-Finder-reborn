"""A Raspberry Pi for the updater's tests (deploy/update.py): a database, a site and
a listener that run, scripts and units in folders of their own, and a systemd that
writes down what it is asked.

Real: PostgreSQL in a container, Docker and Compose, the deploy tool, an image store,
and fetching from it and from a web server that hands out a commit's archive as
GitHub does. Stand-ins: the site's and the listener's programs (tests/deploy_stubs and
a listener that says what it is told to), systemd, and being root: Python is told that
it is, through a sitecustomize, so that it holds for every program the update starts.
Through it too the update looks again sooner than on the Pi (tests/helpers/quick_waits.py).
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import http.server
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
import threading
import time
from uuid import uuid4

from tests.helpers.new_pi import DATABASE, NewPi
from tests.helpers.quick_waits import quick_waits
from tests.test_deploy_docker import NEBULA, STUBS, base_image, docker, two_free_ports

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("edfinder_update", ROOT / "deploy" / "update.py")
update = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(update)

OLD, NEW, SAME, SICK, BAD = ("%s%s" % (letter * 8, "0" * 32) for letter in "12345")
# What each build's listener is, and whether its site is well. A listener is not
# well in its first second: the real one takes a while to start too.
BUILDS = {OLD: ("one", True), NEW: ("two", True), SAME: ("two", True), SICK: ("sick", True), BAD: ("two", False)}
MADE = {OLD: 1_766_000_000, NEW: 1_766_400_000, SAME: 1_766_500_000, SICK: 1_766_450_000, BAD: 1_766_450_001}

LISTENER = '''ARG BASE
FROM ${BASE}
ARG PROGRAM
USER root
RUN printf '#!/bin/sh\\nup=$(cut -d" " -f1 /proc/uptime | tr -d .)\\nbegan=$(cut -d" " -f22 /proc/1/stat)\\n[ $((up - began)) -ge 100 ] || { echo "starting"; exit 1; }\\necho "ok, program %s"\\n[ "%s" != sick ]\\n' "$PROGRAM" "$PROGRAM" > /usr/local/bin/python && chmod 755 /usr/local/bin/python
ENTRYPOINT []
CMD ["sh", "-c", "trap 'exit 0' TERM QUIT; while :; do sleep 0.1; done"]
ARG BUILD_SHA
LABEL org.opencontainers.image.revision="$BUILD_SHA"
'''

# -IS: without what it has no use for, as an update asks for it many times.
SYSTEMCTL = '''#!%(python)s -IS
import json, os, sys, time
here = os.environ["FAKE_SYSTEMD"] + "/"
with open(here + "said.json") as held:
    said = json.load(held)
args = sys.argv[1:]
with open(here + "calls.log", "a") as log:
    log.write(" ".join(args) + "\\n")
if args[0] in said["fails"]:
    sys.stderr.write("Failed to do it: made to fail by the test\\n")
    sys.exit(1)
if args[0] == "is-active":
    on = args[1] in said["running"]
    if args[1] == "edfinder-update.service" and os.path.exists(here + "update.pid"):
        try:
            with open(here + "update.pid") as pid:
                os.kill(int(pid.read()), 0)
            on = True
        except ProcessLookupError:
            pass
    print("active" if on else "inactive")
    sys.exit(0 if on else 3)
if args[0] == "show":
    when = said["next"].get(args[1])
    print("@%%d" %% when if when else "")
elif args[:2] == ["start", "edfinder-backup-small.service"]:
    if said["backup_fails"]:
        sys.exit(1)
    stamp = time.strftime("%%Y%%m%%dT%%H%%M%%SZ", time.gmtime())
    os.makedirs(os.path.join(os.environ["EDFINDER_BACKUP_DIR"], "small", "edfinder-small-" + stamp))
elif args[0] not in ("daemon-reload", "enable", "try-restart"):
    sys.exit(64)
'''

SYSTEMD_RUN = '''#!%(python)s
import os, subprocess, sys
from pathlib import Path
args = sys.argv[1:]
while args[0].startswith("--"):
    args.pop(0)
out = open(Path(os.environ["FAKE_SYSTEMD"]) / "unit.out", "wb")
unit = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=out, stderr=out, start_new_session=True)
(Path(os.environ["FAKE_SYSTEMD"]) / "update.pid").write_text(str(unit.pid))
'''


class Store:
    """An image store with every build in it, and the archives of their commits."""

    def __init__(self, folder: Path) -> None:
        self.name = "edfinder-update-ci-" + uuid4().hex[:8]
        docker("run", "-d", "--name", self.name, "-p", "127.0.0.1::5000", "registry:2")
        port = docker("port", self.name, "5000/tcp").splitlines()[0].rpartition(":")[2]
        self.images = {name: "localhost:%s/edf-%s/%s" % (port, uuid4().hex[:6], name) for name in ("api", "eddn", "web")}
        self.archives: dict[str, bytes] = {}
        # The builds share most of their layers, and the store has answered 500 when
        # two that hold the same one were pushed at the same moment.
        self.pushing = threading.Lock()
        self._build(folder)
        outer = self

        class Archives(http.server.BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802  (http.server's name)
                found = outer.archives.get(self.path.strip("/"))
                self.send_response(200 if found else 404)
                self.end_headers()
                self.wfile.write(found or b"")

            def log_message(self, *_: object) -> None:
                return

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Archives)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.address = "http://127.0.0.1:%d/%%s" % self.server.server_port

    def _build(self, folder: Path) -> None:
        base = base_image()
        with ThreadPoolExecutor(len(BUILDS)) as at_once:
            for done in [at_once.submit(self._build_one, base, folder / commit, commit) for commit in BUILDS]:
                done.result()

    def _build_one(self, base: str, context: Path, commit: str) -> None:
        program, well = BUILDS[commit]
        html = context / "html"
        (html / "_app" / "immutable").mkdir(parents=True)
        shutil.copy(STUBS / "api.conf.template", context / "api.conf.template")
        for name in ("default.conf.template", "proxy_params"):
            shutil.copy(ROOT / "apps/web/nginx" / name, context / name)
        (context / "eddn.Dockerfile").write_text(LISTENER)
        page = '<html><head><meta name="edfinder-build-sha" content="%s"></head><body>stand-in</body></html>' % commit
        for name in ("index.html", "200.html"):
            (html / name).write_text(page)
        (html / "_app" / "immutable" / "crab.ktx2").write_bytes(NEBULA)
        for name, extra in (("api", ["DATABASE=" + ("connected" if well else "disconnected")]), ("web", []),
                            ("eddn", ["PROGRAM=" + program])):
            file = context / "eddn.Dockerfile" if name == "eddn" else STUBS / (name + ".Dockerfile")
            tag = "%s:git-%s" % (self.images[name], commit)
            docker("build", "-q", "-f", str(file), *(part for one in ["BASE=" + base, "BUILD_SHA=" + commit, *extra]
                                                     for part in ("--build-arg", one)), "-t", tag, str(context))
            with self.pushing:
                docker("push", "-q", tag)
            if commit != OLD:  # so that it has to be fetched
                docker("rmi", tag)

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        docker("rm", "-f", "-v", self.name, check=False)
        for image in self.images.values():
            for tag in docker("image", "ls", "--format", "{{.Repository}}:{{.Tag}}", image).split():
                docker("rmi", "-f", tag, check=False)


def files_here() -> dict[str, bytes]:
    """What this checkout has for the Pi."""
    return {path.relative_to(ROOT).as_posix(): path.read_bytes() for folder in ("deploy", "sql/v3/migrations")
            for path in sorted((ROOT / folder).rglob("*"))
            if path.is_file() and update.is_ours(path.relative_to(ROOT).as_posix()) and "__pycache__" not in path.parts}


def archive(commit: str, files: dict[str, bytes], made: int) -> bytes:
    """A commit's files as GitHub packs them."""
    packed = io.BytesIO()
    with tarfile.open(fileobj=packed, mode="w", format=tarfile.PAX_FORMAT, pax_headers={"comment": commit}) as out:
        for path, data in {**files, "README.md": b"not for the Pi"}.items():
            item = tarfile.TarInfo("ED-Finder-reborn-%s/%s" % (commit, path))
            item.size, item.mtime = len(data), made
            out.addfile(item, io.BytesIO(data))
    return gzip.compress(packed.getvalue())


class APi:
    """The machine. It is as it was before the update: build OLD, migrations up to
    045, older scripts, and no restore.py or edfinder-backup-again yet."""

    def __init__(self, folder: Path, database: NewPi, store: Store) -> None:
        self.database, self.store, self.folder = database, store, folder
        suffix = uuid4().hex[:8]
        self.project, self.network, self.listener = "edfu" + suffix, "edfu-net-" + suffix, "edfu-eddn-" + suffix
        self.live_port, trial_port = two_free_ports()
        self.tools, self.units, self.backups = folder / "opt", folder / "units", folder / "backups"
        self.systemd, self.own = folder / "systemd", folder / "update"
        programs = folder / "bin"
        for made in (self.tools, self.units, self.backups / "full", self.backups / "small", self.systemd, programs,
                     folder / "keys"):
            made.mkdir(parents=True)
        (folder / "keys").chmod(0o700)
        (folder / "api.env").write_text("STUB_SETTING=1\n")
        (folder / "eddn.env").write_text("STUB_SETTING=1\n")
        for name, text in (("systemctl", SYSTEMCTL), ("systemd-run", SYSTEMD_RUN), ("journalctl", "#!/bin/sh\necho it said this\n")):
            path = programs / name
            path.write_text(text % {"python": sys.executable} if "%(python)s" in text else text)
            path.chmod(path.stat().st_mode | stat.S_IXUSR)
        self.systemd_says()
        self.a_full_backup(days=2)
        self.environ = {
            **{key: value for key, value in os.environ.items() if not key.startswith("EDFINDER_")},
            "PATH": os.pathsep.join([str(programs), str(database.programs), os.environ["PATH"]]),
            "PYTHONPATH": quick_waits(folder / "custom", "import os\nos.geteuid = lambda: 0\n"), "FAKE_SYSTEMD": str(self.systemd),
            "EDFINDER_TOOLS_DIR": str(self.tools), "EDFINDER_UNITS_DIR": str(self.units),
            "EDFINDER_UPDATE_DIR": str(self.own), "EDFINDER_UPDATE_ARCHIVE": store.address,
            "EDFINDER_API_REPOSITORY": store.images["api"], "EDFINDER_WEB_REPOSITORY": store.images["web"],
            "EDFINDER_EDDN_REPOSITORY": store.images["eddn"], "EDFINDER_LISTENER": self.listener,
            "EDFINDER_LISTENER_STEADY_SECONDS": "1.5", "EDFINDER_BACKUP_DIR": str(self.backups),
            "EDFINDER_NETWORK": self.network, "EDFINDER_API_ENV_FILE": str(folder / "api.env"),
            "EDFINDER_KEYS_DIR": str(folder / "keys"), "EDFINDER_LIVE_BIND": "127.0.0.1:%d" % self.live_port,
            "EDFINDER_TRIAL_BIND": "127.0.0.1:%d" % trial_port, "EDFINDER_PROJECT": self.project,
            "EDFINDER_STATE_DIR": str(folder / "deploys"), "EDFINDER_READY_SECONDS": "8", "EDFINDER_PUBLIC_ORIGIN": "",
        }
        docker("network", "create", self.network)
        self.a_database()
        self.old_files()
        self.start()

    # -- how it is before ---------------------------------------------------------------

    def release_files(self) -> dict[str, bytes]:
        """This checkout's files, with the listener's start-up file made to fit here."""
        files = files_here()
        text = files[update.LISTENER_FILE].decode()
        for theirs, ours in (("ghcr.io/brianstewart377-rgb/ed-finder-reborn/eddn", self.store.images["eddn"]),
                             ("container_name: edfinder-eddn", "container_name: " + self.listener),
                             ("/etc/edfinder/eddn.env", str(self.folder / "eddn.env")),
                             ("    name: edfinder\n", "    name: %s\n" % self.network),
                             ("name: edfinder-eddn\n", "name: %s\n" % self.listener)):
            assert theirs in text, theirs
            text = text.replace(theirs, ours)
        return {**files, update.LISTENER_FILE: text.encode()}

    def a_database(self) -> None:
        """Every migration up to 045, made once and copied for each test."""
        base = "update_base"
        if self.database.sql("SELECT count(*) FROM pg_database WHERE datname = '%s'" % base, "postgres") == "0":
            self.database.empty()
            self.database.migrate(45)
            self.database.sql('ALTER DATABASE "%s" RENAME TO %s' % (DATABASE, base), "postgres")
        self.database.sql('DROP DATABASE IF EXISTS "%s" WITH (FORCE)' % DATABASE, "postgres")
        self.database.sql('CREATE DATABASE "%s" TEMPLATE %s' % (DATABASE, base), "postgres")

    def old_files(self) -> None:
        for source, data in self.release_files().items():
            where = update.target_of(SimpleSettings(self.tools, self.units), source)
            if where is None or Path(source).name in (
                    *update.ALSO_NEW, "pi_report.py"):
                continue
            if Path(source).name in ("backup.py", "update.py", "network_check.py", "edfinder_deploy.py",
                                     "edfinder-backup-full.service", "edfinder-eddn-check.timer"):
                data += b"\n# an older one\n"
            where[0].write_bytes(data)
        (self.tools / "postgres.yml").write_text("# only a comment is different\n" + (
            ROOT / "deploy/pi/postgres.yml").read_text())
        (self.tools / "tunnel.yml").write_bytes((ROOT / "deploy/pi/tunnel.yml").read_bytes())

    def start(self) -> None:
        for image in self.store.images.values():  # an earlier test's update may have removed them
            docker("pull", "-q", "%s:git-%s" % (image, OLD))
        done = subprocess.run([sys.executable, str(self.tools / "edfinder_deploy.py"), "--no-pull", "live", "git-" + OLD],
                              env=self.environ, capture_output=True, text=True)
        assert done.returncode == 0, done.stdout + done.stderr
        docker("tag", "%s:git-%s" % (self.store.images["eddn"], OLD), self.store.images["eddn"] + ":main")
        docker("compose", "-f", str(self.tools / "eddn.yml"), "up", "-d", "--pull", "never")

    def remove(self) -> None:
        docker("rm", "-f", self.listener, *("%s%s-%s" % (self.project, kind, part) for kind in ("", "-trial")
                                            for part in ("api", "web")), check=False)
        docker("network", "rm", self.network, check=False)

    # -- what a test changes ------------------------------------------------------------

    def systemd_says(self, running: tuple[str, ...] = (), next_: dict[str, float] | None = None,
                     backup_fails: bool = False, fails: tuple[str, ...] = ()) -> None:
        (self.systemd / "said.json").write_text(json.dumps(
            {"running": list(running), "next": next_ or {}, "backup_fails": backup_fails, "fails": list(fails)}))

    def a_full_backup(self, days: float) -> None:
        for old in (self.backups / "full").iterdir():
            old.unlink()
        stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(time.time() - days * 86400))
        (self.backups / "full" / ("edfinder-full-%s.dump" % stamp)).write_text("")

    def publish(self, commit: str, changes: dict[str, bytes | None] | None = None) -> str:
        """Put a commit's archive up, and give its fingerprint."""
        files = self.release_files()
        for path, data in (changes or {}).items():
            if data is None:
                files.pop(path, None)
            else:
                files[path] = data
        self.store.archives[commit] = archive(commit, files, MADE[commit])
        digests = {name: update.image_digest(image, "git-" + commit) for name, image in self.store.images.items()}
        return hashlib.sha256(update.describe(commit, files, digests).encode()).hexdigest()

    # -- the script -------------------------------------------------------------------------

    def script(self, *arguments: str, **more) -> subprocess.CompletedProcess:
        done = subprocess.run([sys.executable, str(self.tools / "update.py"), *arguments], env=self.environ,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=240, **more)
        return done

    def started(self, *arguments: str) -> subprocess.Popen:
        """The same, while it runs: what it says can be read as it says it."""
        return subprocess.Popen([sys.executable, str(self.tools / "update.py"), *arguments], env=self.environ,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, start_new_session=True)

    def cut_off(self, after_lines: int, a_little_later: float, *arguments: str) -> str | None:
        """Run it, and kill it and all it started at some moment. None if it came to
        its end before that, and otherwise what it had said."""
        process = self.started(*arguments)
        said, cut = [], False
        with process.stdout:
            for line in process.stdout:
                said.append(line)
                if len(said) >= after_lines:
                    time.sleep(a_little_later)
                    if process.poll() is None:
                        os.killpg(process.pid, signal.SIGKILL)
                        cut = True
                        break
        process.wait()
        assert cut or process.returncode == 0, "".join(said)
        return "".join(said) if cut else None

    # -- what is there ------------------------------------------------------------------------

    def serving(self) -> str | None:
        return update.site_runs(SimpleSettings(self.tools, self.units, live="http://127.0.0.1:%d" % self.live_port))

    def listener_build(self) -> str | None:
        image = subprocess.run(["docker", "inspect", "--format", "{{.State.Status}} {{.Image}}", self.listener],
                               capture_output=True, text=True).stdout.split()
        if not image or image[0] != "running":
            return None
        return docker("image", "inspect", "--format", update.REVISION, image[1])

    def calls(self) -> list[str]:
        """What systemd was asked to do, less the questions."""
        path = self.systemd / "calls.log"
        lines = path.read_text().splitlines() if path.exists() else []
        return [line for line in lines if not line.startswith(("is-active", "show"))]

    def everything(self) -> dict[str, object]:
        """What an update may change, and a look may not."""
        ids = {name: docker("inspect", "--format", "{{.Id}} {{.State.StartedAt}}", name, check=False)
               for name in (self.listener, self.project + "-api", self.project + "-web", self.database.name)}
        files = {str(path): path.read_bytes() for folder in (self.tools, self.units, self.backups)
                 for path in sorted(folder.rglob("*")) if path.is_file() and "__pycache__" not in path.parts}
        return {"containers": ids, "files": files, "tables": sorted(self.database.counts()), "asked": self.calls(),
                "backups": sorted(os.listdir(self.backups / "small")),
                "images": sorted(docker("image", "ls", "--format", "{{.Repository}}:{{.Tag}}").split())}


class SimpleSettings:
    def __init__(self, tools: Path, units: Path, live: str = "") -> None:
        self.tools, self.units, self.live = tools, units, live
