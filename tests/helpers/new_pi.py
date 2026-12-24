"""A new Raspberry Pi for the restore tests: a database server of its own, in a
container of the test database's own image, with nothing in it but the empty
database a first start makes. The two roles the site's database uses are not
there, which the shared test server cannot show: there the migrations of other
tests have made them.

``run`` gives a command of the README to bash word for word. What stands in:
``docker`` is the real one with the live container's name read as the new one's;
``sudo`` and ``systemd-run`` run what they are given, here and now;
``systemctl`` has every timer on until one is stopped, and no job running;
``journalctl`` has nothing to show; and the folders the commands name are the
test's own.
"""
from __future__ import annotations

import os
from pathlib import Path
import shutil
import stat
import subprocess
import time
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
CONTAINER = "edfinder-v3-phase4c-full-20260827_r5-postgres"
DATABASE = "edfinder_v3_phase4c_full_20260827_r5"
USER = "edfinder_v3"
TOOLS = "/opt/edfinder/"

# In bash and not in Python: an update asks for it a hundred times, and it starts four times as soon.
DOCKER = '''#!/usr/bin/env bash
# docker, with the live container's name read as this test's.
case "$1" in stop|start) exit 0 ;; esac  # the site's own containers: there are none here
exec "%(real)s" "${@//%(live)s/%(new)s}"
'''
SUDO = '#!/bin/sh\nexec "$@"\n'
SYSTEMD_RUN = '''#!/bin/sh
while [ "${1#--}" != "$1" ]; do shift; done
exec "$@"
'''
SYSTEMCTL = '''#!/bin/sh
# A timer is on until a file of its name says that it was stopped.
off="$(dirname "$0")/stopped"; mkdir -p "$off"
what="$1"; shift; code=0
for unit in "$@"; do
    case "$what:$unit" in
        stop:*) touch "$off/$unit" ;;
        start:*) rm -f "$off/$unit" ;;
        is-active:*.timer) if [ -e "$off/$unit" ]; then echo inactive; code=3; else echo active; fi ;;
        is-active:*) echo inactive; code=3 ;;
    esac
done
exit $code
'''

COUNT = ("SELECT schemaname || '.' || tablename, (xpath('/row/c/text()', query_to_xml(format("
         "'SELECT count(*) AS c FROM %I.%I', schemaname, tablename), false, true, '')))[1]::text "
         "FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1")
# Every row of a table as text, in one order, as one fingerprint.
CONTENT = ("SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text COLLATE \"C\"), '')) FROM %s t")


def migrations() -> list[Path]:
    return sorted((ROOT / "sql/v3/migrations").glob("[0-9][0-9][0-9]_*.sql"))


class NewPi:
    def __init__(self, folder: Path, image: str) -> None:
        self.real = shutil.which("docker")
        self.name = "edfinder-restore-ci-" + uuid4().hex[:12]
        self.programs = folder / "new-pi-bin"
        self.programs.mkdir()
        for name, text in (("docker", DOCKER), ("sudo", SUDO), ("systemd-run", SYSTEMD_RUN), ("systemctl", SYSTEMCTL),
                           ("journalctl", "#!/bin/sh\nexit 0\n")):
            path = self.programs / name
            path.write_text(text if name != "docker" else text % {
                "real": self.real, "live": CONTAINER, "new": self.name})
            path.chmod(path.stat().st_mode | stat.S_IXUSR)
        self.docker("run", "-d", "--name", self.name, "-e", "POSTGRES_USER=" + USER, "-e", "POSTGRES_DB=" + DATABASE,
                    "-e", "POSTGRES_HOST_AUTH_METHOD=trust", image, "-c", "fsync=off")
        for _ in range(120):
            # Over the network: while it is being set up it answers on its socket only.
            if self.docker("exec", self.name, "psql", "-h", "127.0.0.1", "-U", USER, "-d", DATABASE, "-c", "SELECT 1",
                           check=False).returncode == 0:
                return
            time.sleep(0.5)
        raise AssertionError("the new database server did not start")

    def docker(self, *args: str, check: bool = True, **more) -> subprocess.CompletedProcess:
        done = subprocess.run([self.real, *args], capture_output=True, text=True, **more)
        assert not check or done.returncode == 0, "docker %s: %s" % (" ".join(args[:3]), done.stderr[-2000:])
        return done

    def remove(self) -> None:
        self.docker("rm", "-f", "-v", self.name, check=False)

    def sql(self, statement: str, database: str = DATABASE) -> str:
        return self.docker("exec", "-i", self.name, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", USER, "-d", database,
                           "-At", "-F", "|", input=statement).stdout.strip()

    def empty(self) -> None:
        """As it was on its first start: an empty database, and no role but its own."""
        self.sql('DROP DATABASE IF EXISTS "%s" WITH (FORCE)' % DATABASE, "postgres")
        self.sql("DROP ROLE IF EXISTS v3_station_observer; DROP ROLE IF EXISTS v3_derived_purge_executor", "postgres")
        self.sql('CREATE DATABASE "%s"' % DATABASE, "postgres")

    def migrate(self, through: int = 999) -> None:
        """The tables made from the migrations alone, with nothing else in them. In one
        call, and each in a session of its own, as on the Pi."""
        texts = ["\\echo %s\n\\connect\n%s\n" % (path.name, path.read_text(encoding="utf-8")) for path in migrations()
                 if int(path.name[:3]) <= through]
        done = self.docker("exec", "-i", self.name, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-U", USER, "-d", DATABASE,
                           input="".join(texts), check=False)
        assert done.returncode == 0, "%s: %s" % ((done.stdout.split() or ["?"])[-1], done.stderr[-2000:])

    def run(self, command: str, backups: Path) -> subprocess.CompletedProcess:
        """A command as the README gives it. The tools have the settings they
        have on the Pi, but for the backups' folder and the drives it is on."""
        environment = {key: value for key, value in os.environ.items() if not key.startswith("EDFINDER_")}
        environment.update(PATH="%s%s%s" % (self.programs, os.pathsep, os.environ["PATH"]),
                           EDFINDER_BACKUP_DIR=str(backups), EDFINDER_BACKUP_DATA_DIR="", EDFINDER_BACKUP_FSTAB="")
        return subprocess.run(["bash", "-c", command.replace(TOOLS, str(ROOT / "deploy") + "/")],
                              capture_output=True, text=True, env=environment)

    def timers_off(self) -> set[str]:
        return {path.name for path in (self.programs / "stopped").glob("*")}

    def counts(self, database: str = DATABASE) -> dict[str, int]:
        return {name: int(rows) for name, rows in (line.split("|") for line in self.sql(COUNT, database).splitlines())}

    def contents(self, tables: list[str]) -> dict[str, str]:
        found = self.sql("".join(CONTENT % table + ";\n" for table in tables)).splitlines()
        return dict(zip(tables, found, strict=True))


def readme_commands(heading: str) -> list[str]:
    """The commands (```bash blocks) under one heading of the README."""
    text = (ROOT / "README.md").read_text(encoding="utf-8")
    level = heading.split(" ")[0]
    section = text.split("\n" + heading + "\n", 1)[1]
    for shallower in range(1, len(level) + 1):
        section = section.split("\n" + "#" * shallower + " ", 1)[0]
    return [block.split("\n```", 1)[0] for block in section.split("```bash\n")[1:]]
