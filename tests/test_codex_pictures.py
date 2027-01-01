"""Pictures for My codex, without a database: what is taken from Canonn's list, what
is fetched and what is refused, how the small copies are drawn, how the three steps
are kept apart on the machine, and the address that serves the copies.

Every picture, name and address here is made up. What PostgreSQL makes of it is in
tests/test_codex_pictures_database.py. That the image can draw them, shut in as it is
on the Pi, is tried by the build itself (.github/workflows/images.yml).
"""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import threading
import time
import uuid
import warnings

from fastapi import FastAPI
import httpx
from PIL import Image
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://codex-pictures-test.invalid")

from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import codex_pictures as kept  # noqa: E402
from edfinder_api.routers import exobiology_codex_pictures as route  # noqa: E402
from spansh_delta import codex_picture_maker as maker  # noqa: E402
from spansh_delta import codex_pictures as job  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("codex_pictures_launcher", ROOT / "deploy" / "codex_pictures.py")
tool = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tool)

HERE = job.PICTURES + "codex_images/made%20up.png"
IMAGE = "ghcr.io/example/api:git-" + "a" * 40


def entry(name: str = "$Codex_Ent_Stratum_07_K_Name;", address: object = HERE, who: object = "Test Commander One") -> dict:
    return {"name": name, "image_url": address, "image_cmdr": who, "entryid": 1}


# -- Canonn's list ----------------------------------------------------------------------


@pytest.mark.parametrize("said, credit", [
    ("Test Commander One", "Test Commander One"),
    ("  CMDR   Test Commander One ", "Test Commander One"), ("cmdr. Tëst", "Tëst"), ("Cmdrson", "Cmdrson"),
    ("Two / Three", "Two / Three"),
    # It stays what it is, a text, and the page shows it as one.
    ("<img src=x onerror=alert(1)>", "<img src=x onerror=alert(1)>"),
    # What cannot be seen, turns the text round, ends a line or colours a terminal.
    ("One\u202eowT\u200b\ufeff", "OneowT"), ("One\r\nSet-Cookie: a=b", "One Set-Cookie: a=b"), ("\x1b[31mOne\x00", "[31mOne"),
    ("One\u2028Two\u00a0Three", "One Two Three"),
    ("", None), ("   ", None), ("\u200b", None), ("CMDR ", None), (None, None), (7, None), (["One"], None),
    ("x" * 64, "x" * 64), ("x" * 65, None), ("x" * 1_000_000, None),
])
def test_a_photographers_name_is_text_and_nothing_else(said, credit):
    if said == "CMDR ":
        credit = "CMDR"  # somebody may be called that
    assert job.credit_of(said) == credit


@pytest.mark.parametrize("address, good", [
    (HERE, True), (job.PICTURES + "screenshots/a-b_c~(1).JPG", True),
    ("http" + HERE.removeprefix("https"), False), ("https://storage.googleapis.com/another/a.png", False),
    ("https://storage.googleapis.com/canonn-downloads.example/a.png", False),
    ("https://storage.googleapis.com@127.0.0.1/canonn-downloads/a.png", False), ("file:///etc/passwd", False),
    (job.PICTURES, False), (job.PICTURES + "../another/a.png", False), (job.PICTURES + "a/%2E%2e/b.png", False),
    (job.PICTURES + "a%2f..%2Fb.png", False), (job.PICTURES + "a.png?x=1", False), (job.PICTURES + "a.png#x", False),
    (job.PICTURES + "a b.png", False), (job.PICTURES + "a\r\nHost: b", False), (job.PICTURES + "é.png", False),
    (job.PICTURES + "a" * 600, False), (None, False), (5, False),
])
def test_a_picture_is_only_fetched_from_canonns_own_folder(address, good):
    assert job.is_address(address) is good


def test_what_is_not_as_it_should_be_is_left_out_of_the_list():
    good = {"1": entry(), "2": entry("$Codex_Ent_Green_Giant_Name;", who="Two")}
    bad = [entry("Stratum"), entry("$Codex_Ent_../../etc/passwd_Name;"), entry("$Codex_Ent_%s_Name;" % ("a" * 81)), entry(None),
           entry("$Codex_Ent_Stratum_01_K_Name;", address="https://example.com/a.png"),
           entry("$Codex_Ent_Stratum_01_K_Name;", address=None), entry("$Codex_Ent_Stratum_01_K_Name;", who=None),
           "a text", None, 5, [], {}]
    said = {**good, **{str(10 + at): one for at, one in enumerate(bad)}}
    assert job.listed(json.dumps(said).encode()) == {
        "stratum_07_k": (HERE, "Test Commander One"), "green_giant": (HERE, "Two")}
    assert job.listed(json.dumps(list(said.values())).encode()) == job.listed(json.dumps(said).encode())
    assert job.listed(b"5") == {}
    for broken in (b"<html>", b"", b"\xff\xfe", b"[" * 200_000):
        with pytest.raises(job.Trouble, match="^Canonn's list could not be read$"):
            job.listed(broken)


def test_a_code_can_be_a_files_name_and_a_part_of_an_address():
    catalogue = json.loads((ROOT / "apps/api/src/edfinder_api/exobiology/codex_species.json").read_text(encoding="utf-8"))
    codes = {name for one in catalogue["species"]
             for name in (one["code"], *(f"{one['code']}_{colour['code']}" for colour in one["colours"]))}
    assert len(codes) > 1000 and all(maker.CODE.fullmatch(one) for one in codes)
    assert kept.CODE == f"^{maker.CODE.pattern}$"


# -- fetching ------------------------------------------------------------------------------


@pytest.fixture
def canonn():
    """A web server on this machine. ``answers``: what it says to each path."""
    asked: list[str] = []
    answers: dict[str, tuple[int, dict, bytes]] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            asked.append(self.path)
            code, headers, body = answers.get(self.path, (404, {}, b""))
            self.send_response(code)
            for name, value in {"Content-Length": str(len(body)), **headers}.items():
                if value is not None:
                    self.send_header(name, value)
            self.end_headers()
            for at in range(0, len(body), 1000) if self.path == "/slow" else ():
                self.wfile.write(body[at:at + 1000])
                time.sleep(0.05)
            if self.path != "/slow":
                self.wfile.write(body)

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    server.asked, server.answers, server.origin = asked, answers, "http://127.0.0.1:%d" % server.server_port
    yield server
    server.shutdown()
    server.server_close()


def test_what_is_fetched_is_whole_and_no_larger_than_it_may_be(canonn, monkeypatch):
    # A setting that names a proxy is not looked at.
    monkeypatch.setenv("http_proxy", "http://127.0.0.1:9")
    for name in ("no_proxy", "NO_PROXY"):
        monkeypatch.delenv(name, raising=False)
    canonn.answers.update({
        "/good": (200, {}, b"x" * 5000), "/big": (200, {}, b"x" * 5001),
        # It does not say how big it is.
        "/unsaid": (200, {"Content-Length": None}, b"x" * 6000), "/cut": (200, {"Content-Length": "4000"}, b"x" * 100),
        "/slow": (200, {}, b"x" * 5000), "/part": (206, {}, b"x"),
        "/on": (302, {"Location": "/good"}, b""), "/away": (301, {"Location": "http://localhost:1/"}, b""),
        "/file": (307, {"Location": "file:///etc/passwd"}, b"")})
    get = lambda path, seconds=5.0: job.get(canonn.origin + path, 5000, seconds)  # noqa: E731
    assert get("/good") == b"x" * 5000
    for path, why in (("/big", "too big"), ("/unsaid", "too big"), ("/cut", "."), ("/part", "206"), ("/on", "302"),
                      ("/away", "301"), ("/file", "307"), ("/none", "404")):
        with pytest.raises(job.Trouble, match=why):
            get(path)
    with pytest.raises(job.Trouble, match="too long"):
        get("/slow", 0.1)
    # No redirect was followed.
    assert canonn.asked.count("/good") == 1
    with pytest.raises(job.Trouble, match="could not be reached"):
        job.get("http://127.0.0.1:1/", 10)


def test_members_finds_come_first_and_then_what_is_reported_most_widely():
    missing = ["a_01_k", "a_01_m", "b_01_f", "c_01", "c_02", "d_01"]
    found, reported = {"b_01", "c_02"}, {"d_01": 3, "a_01_m": 7, "c_01": 3}
    # b_01 was found with no word of its colour.
    assert job.in_turn(missing, found, reported) == ["c_02", "b_01_f", "a_01_m", "c_01", "d_01", "a_01_k"]
    assert job.in_turn(missing, set(), {}) == sorted(missing)


# -- the small copies ------------------------------------------------------------------------


def picture_file(kind: str = "PNG", size: tuple[int, int] = (1920, 1080), mode: str = "RGB", colour=(200, 40, 90), **more) -> bytes:
    held = io.BytesIO()
    Image.new(mode, size, colour).save(held, kind, **more)
    return held.getvalue()


def drawn(tmp_path: Path, data: bytes) -> tuple[Image.Image, Image.Image]:
    source = tmp_path / "source"
    source.write_bytes(data)
    maker.draw(source, tmp_path / "copy")
    whole, small = (tmp_path / ("copy" + end) for end in (maker.PICTURE_END, maker.THUMB_END))
    assert job.small_copy(whole.read_bytes(), maker.PICTURE) and job.small_copy(small.read_bytes(), maker.THUMB)
    found = []
    for path in (whole, small):
        with Image.open(path) as one:
            one.load()
            assert (one.format, one.mode, getattr(one, "n_frames", 1)) == ("WEBP", "RGB", 1)
            assert not one.getexif() and not {"exif", "icc_profile", "xmp"} & set(one.info)
            found.append(one.copy())
    return found[0], found[1]


def near(one: tuple, other: tuple) -> bool:
    return all(abs(a - b) < 12 for a, b in zip(one, other, strict=True))


@pytest.mark.parametrize("kind, size, whole", [
    ("PNG", (1920, 1080), (640, 360)), ("JPEG", (3440, 1440), (640, 268)), ("WEBP", (1000, 2000), (200, 400)),
    # A small one is not blown up.
    ("GIF", (300, 200), (300, 200))])
def test_a_picture_becomes_two_small_ones(tmp_path, kind, size, whole):
    mode, colour = ("P", 5) if kind == "GIF" else ("RGB", (200, 40, 90))
    large, small = drawn(tmp_path, picture_file(kind, size, mode, colour))
    assert (large.size, small.size) == (whole, (160, 100))
    if kind != "GIF":
        assert near(large.getpixel((50, 50)), colour) and near(small.getpixel((80, 50)), colour)


def test_nothing_that_was_hidden_in_a_picture_comes_along(tmp_path):
    from PIL.PngImagePlugin import PngInfo

    told = Image.Exif()
    told[0x010E], told[0x0112] = "a secret place", 6  # what it is of, and "turn me"
    data = picture_file("JPEG", (800, 400), exif=told, icc_profile=b"a secret profile", comment=b"a secret word")
    assert data.count(b"secret") == 3
    large, _ = drawn(tmp_path, data)
    assert large.size == (200, 400), "it is turned as it asks to be"
    text = PngInfo()
    text.add_text("Comment", "a secret word")
    drawn(tmp_path, picture_file(pnginfo=text) + b"a secret at the end")
    for path in tmp_path.glob("copy*"):
        assert b"secret" not in path.read_bytes()


def test_the_first_of_many_frames_and_black_behind_what_can_be_seen_through(tmp_path):
    frames = [Image.new("RGB", (200, 200), colour) for colour in ((250, 0, 0), (0, 250, 0))]
    held = io.BytesIO()
    frames[0].save(held, "GIF", save_all=True, append_images=frames[1:], duration=50)
    assert near(drawn(tmp_path, held.getvalue())[0].getpixel((100, 100)), (250, 0, 0))
    assert near(drawn(tmp_path, picture_file(size=(200, 200), mode="RGBA", colour=(250, 250, 250, 0)))[0].getpixel((100, 100)), (0, 0, 0))


def test_what_is_no_picture_or_too_large_is_not_drawn_and_the_others_are(tmp_path, monkeypatch):
    for name in ("in", "out"):
        (tmp_path / name).mkdir()
    whole = picture_file()
    # As large as it says, and hardly a byte in it.
    huge = bytearray(whole)
    huge[16:24] = (60_000).to_bytes(4, "big") * 2
    files = {"good_01": whole, "good_02": picture_file("JPEG"), "cut": whole[: len(whole) // 2], "words": b"no picture",
             "empty": b"", "huge": bytes(huge), "svg": b"<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>",
             "bmp": picture_file("BMP", (50, 50)), "thin": picture_file(size=(4000, 20)), "tiny": picture_file(size=(4, 4)),
             "Not-A-Code": whole}
    for name, data in files.items():
        (tmp_path / "in" / name).write_bytes(data)
    (tmp_path / "in" / "a_link").symlink_to("/etc/passwd")
    done = subprocess.run([sys.executable, "-I", maker.__file__, "all", str(tmp_path)], capture_output=True, timeout=120)
    assert (done.returncode, done.stdout, done.stderr) == (0, b"", b"")
    left = {path.name for path in (tmp_path / "out").iterdir()}
    assert left == {"good_01.webp", "good_01-small.webp", "good_02.webp", "good_02-small.webp"}


def test_a_file_that_asks_for_too_many_dots_is_never_read(tmp_path, monkeypatch):
    """By its own word for its size, before anything of it is unpacked."""
    source = tmp_path / "source"
    source.write_bytes(picture_file(size=(300, 300)))
    monkeypatch.setattr(maker, "MOST_PIXELS", 89_999)
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", Image.MAX_IMAGE_PIXELS)
    with pytest.raises(ValueError, match="a size that is not used"):
        with warnings.catch_warnings(action="ignore"):
            maker.draw(source, tmp_path / "copy")


@pytest.mark.parametrize("change", [
    lambda data: b"", lambda data: data[:-1], lambda data: data + b"<script>", lambda data: b"GIF89a" + data[6:],
    # Another kind of WebP, that has room for more than a picture.
    lambda data: data[:12] + b"VP8X" + data[16:], lambda data: data[:12] + b"VP8L" + data[16:],
    lambda data: data[:16] + b"\xff\xff\xff\x7f" + data[20:], lambda data: data[:4] + b"\0\0\0\0" + data[8:],
    lambda data: data[:23] + b"\0\0\0" + data[26:], lambda data: data[:26] + (4000).to_bytes(2, "little") + data[28:],
    lambda data: data[:28] + b"\0\0" + data[30:], lambda data: data[:20] + bytes([data[20] | 1]) + data[21:]])
def test_a_copy_that_is_not_as_the_maker_makes_them_is_not_kept(tmp_path, change):
    data = picture_file("WEBP", (600, 300))
    assert job.small_copy(data, maker.PICTURE) and not job.small_copy(data, maker.THUMB)
    assert not job.small_copy(change(data), maker.PICTURE)


def test_only_a_plain_file_is_taken_from_the_maker(tmp_path):
    (tmp_path / "plain").write_bytes(b"12345")
    (tmp_path / "link").symlink_to(tmp_path / "plain")
    os.mkfifo(tmp_path / "pipe")
    (tmp_path / "folder").mkdir()
    assert job._plain_file(tmp_path / "plain", 5) == b"12345"
    assert [job._plain_file(tmp_path / name, 5) for name in ("link", "pipe", "folder", "none")] == [None] * 4
    assert job._plain_file(tmp_path / "plain", 4) is None


# -- on the machine --------------------------------------------------------------------------

# Stands in for docker. "fetch" leaves as many pictures as it is told to, and the
# maker is the real one, on the folders it was given.
FAKE_DOCKER = r'''#!%(python)s
import json, os, subprocess, sys, time
args, state = sys.argv[1:], json.load(open(os.environ["FAKE_DOCKER_STATE"]))
with open(os.environ["FAKE_DOCKER_LOG"], "a") as log:
    log.write(json.dumps(args) + "\n")
if args[0] == "inspect":
    print("%(image)s")
if args[0] == "exec":
    print(state.get("psql", ""))
if args[0] != "run":
    sys.exit(0)
mounts = [args[at + 1].split(":") for at, one in enumerate(args) if one == "--volume"]
step = args[-2]
rounds = sum(1 for line in open(os.environ["FAKE_DOCKER_LOG"]) if '"fetch"' in line)
code = state.get(step, 0)
if step == "fetch" and code == 0 and rounds <= state["rounds"]:
    for name, source in state["pictures"].items():
        open(os.path.join(mounts[0][0], "in", name), "wb").write(open(source, "rb").read())
if step == "all" and code == 0:
    folder = os.path.dirname(mounts[0][0])
    code = subprocess.run([sys.executable, "-I", %(maker)r, "all", folder]).returncode
if step == "keep":
    print("kept", sorted(os.listdir(os.path.join(mounts[0][0], "out"))))
if code == "slow":
    time.sleep(30)
sys.exit(code)
'''


@pytest.fixture
def machine(tmp_path, monkeypatch):
    class Machine:
        folder = tmp_path / "galaxy"
        state = {"rounds": 1, "pictures": {}}

        def calls(self, *verbs: str) -> list[list[str]]:
            return [call for call in map(json.loads, (tmp_path / "log").read_text().splitlines()) if call[0] in verbs]

        def run(self, **changes) -> int:
            (tmp_path / "state").write_text(json.dumps({**self.state, **changes}))
            return tool.cmd_run(tool.galaxy.Settings(environ={"EDFINDER_GALAXY_DIR": str(self.folder)}, conf={}))

    (tmp_path / "a.png").write_bytes(picture_file(size=(300, 200)))
    Machine.state["pictures"] = {"stratum_07_k": str(tmp_path / "a.png")}
    binary = tmp_path / "bin" / "docker"
    binary.parent.mkdir()
    binary.write_text(FAKE_DOCKER % {"python": sys.executable, "image": IMAGE, "maker": maker.__file__})
    binary.chmod(binary.stat().st_mode | stat.S_IXUSR)
    monkeypatch.setenv("PATH", f"{binary.parent}{os.pathsep}{os.environ['PATH']}")
    monkeypatch.setenv("FAKE_DOCKER_STATE", str(tmp_path / "state"))
    monkeypatch.setenv("FAKE_DOCKER_LOG", str(tmp_path / "log"))
    return Machine()


def options(call: list[str]) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {}
    for at, one in enumerate(call[: call.index(IMAGE)]):
        if one.startswith("--"):
            value = call[at + 1]
            found.setdefault(one, []).append("" if value.startswith("--") or value == IMAGE else value)
    return found


def test_the_three_steps_are_kept_apart(machine, capfd):
    assert machine.run(rounds=2) == 0
    fetch, draw, keep, *_, last = machine.calls("run")
    assert [call[-2] for call in machine.calls("run")] == ["fetch", "all", "keep"] * 2 + ["fetch"]
    folder = str(machine.folder / "codex-pictures")
    # Strangers' files are opened where there is nothing: no network, no database, no
    # setting, no rights, and one folder to write to.
    drawing = options(draw)
    assert drawing["--network"] == ["none"] and drawing["--user"] == ["65534:65534"] and drawing["--cap-drop"] == ["ALL"]
    assert drawing["--volume"] == [f"{folder}/in:/data/in:ro", f"{folder}/out:/data/out"]
    assert drawing["--security-opt"] == ["no-new-privileges:true"] and "--read-only" in drawing
    assert {"--pids-limit", "--memory", "--cpus"} <= set(drawing) and "--env-file" not in drawing
    assert all(one.startswith("PYTHON") for one in drawing["--env"])
    assert draw[draw.index(IMAGE) + 1:] == ["python", "-I", "/app/spansh_delta/codex_picture_maker.py", "all", "/data"]
    # The others have the database, and never open one.
    for call, end in ((fetch, ""), (keep, ":ro"), (last, "")):
        other = options(call)
        assert other["--network"] == ["container:edfinder-v3-phase4c-full-20260827_r5-postgres"]
        assert other["--volume"] == [f"{folder}:/data{end}"]
        assert call[call.index(IMAGE) + 1:-2] == ["python", "-m", "spansh_delta.codex_pictures"]
    assert all(options(call)["--name"] == ["edfinder-codex-pictures"] for call in machine.calls("run"))
    said = capfd.readouterr().out
    assert said.count("kept ['stratum_07_k-small.webp', 'stratum_07_k.webp']") == 2 and "left out" not in said
    # Nothing of theirs stays on the drive.
    assert not Path(folder).exists()


def test_a_night_is_six_rounds_at_most(machine):
    machine.run(rounds=99)
    assert len(machine.calls("run")) == 3 * tool.ROUNDS == 18
    assert tool.ROUNDS * job.A_ROUND == job.A_NIGHT == 150


@pytest.mark.parametrize("changes, why, steps", [
    ({"fetch": 1}, 'the step "fetch" ended with code 1', 1), ({"all": 137}, "the small copies could not be drawn (code 137)", 2),
    ({"keep": 1}, 'the step "keep" ended with code 1', 3)])
def test_when_it_goes_wrong_it_says_so_in_one_line_and_ends_well(machine, capfd, changes, why, steps):
    assert machine.run(**changes) == 0
    said = [line for line in capfd.readouterr().out.splitlines() if "left out" in line]
    assert said == [f"Pictures for the codex: left out this time: {why}. The next night carries on."]
    assert len(machine.calls("run")) == steps and not (machine.folder / "codex-pictures").exists()


def test_it_ends_when_its_time_is_up_and_takes_its_container_with_it(machine, capfd, monkeypatch):
    monkeypatch.setattr(tool, "MOST_SECONDS", 61)
    monkeypatch.setattr(tool, "run", lambda command, seconds, run=tool.run: run(command, min(seconds, 1)))
    assert machine.run(fetch="slow") == 0
    assert "left out this time: it took too long." in capfd.readouterr().out
    assert machine.calls("rm")[-1] == ["rm", "--force", "edfinder-codex-pictures"]


def test_a_database_that_takes_no_local_client_is_asked_the_other_way(machine):
    machine.run(fetch=3)
    first, second = machine.calls("run")
    assert options(second)["--env-file"] == ["/etc/ed-finder/v3-production/api.env"] and "--env-file" not in options(first)


def test_what_comes_after_the_galaxy_update_cannot_touch_it():
    def unit(name: str) -> dict[str, str]:
        lines = (ROOT / "deploy" / name).read_text(encoding="utf-8").splitlines()
        return dict(line.split("=", 1) for line in lines if line and line[0] not in "#[")
    update, pictures = unit("edfinder-galaxy-update.service"), unit("edfinder-codex-pictures.service")
    for key in ("OnSuccess", "OnFailure"):
        assert update[key].split() == ["edfinder-find-warmup.service", "edfinder-codex-pictures.service"]
    assert {"edfinder-galaxy-update.service", "edfinder-find-warmup.service"} <= set(pictures["After"].split())
    assert pictures["ExecStart"] == "/usr/bin/python3 /opt/edfinder/codex_pictures.py run"
    assert pictures["TimeoutStartSec"] == "45min" and tool.MOST_SECONDS + 2 * 120 < 45 * 60
    assert not {"Requires", "OnFailure"} & set(pictures)
    # It reports its end like the other nightly jobs, and the report cannot fail it (the dash).
    assert pictures["ExecStopPost"] == "-/usr/bin/python3 /opt/edfinder/report_in.py codex-pictures"


# What the database says of the pictures: listed, here, the day the list was last read,
# their bytes, and how many days ago that day is.
STANDS = "412|380|2026-12-30|5200000|%d"
LAST_LINE = "Pictures for the codex: 380 of 412 are here, 5.2 MB. Canonn's list was last read on 2026-12-30."


def test_every_run_ends_with_how_many_are_here_and_when_the_list_was_last_read(machine, capfd):
    assert machine.run(psql=STANDS % 2) == 0
    assert capfd.readouterr().out.splitlines()[-1] == LAST_LINE
    # A night that went wrong says why, and then the same: one night is only a picture missing.
    assert machine.run(psql=STANDS % 13, fetch=1) == 0
    said = capfd.readouterr().out.splitlines()
    assert said[-2:] == ['Pictures for the codex: left out this time: the step "fetch" ended with code 1. '
                         'The next night carries on.', LAST_LINE]


def test_a_list_not_read_for_two_weeks_is_a_failed_run_that_says_what_to_look_at(machine, capfd):
    """It is read again every six and a half days, so two readings have been missed:
    the pictures have stopped coming, and each night by itself ended well."""
    assert tool.LIST_STOPPED_DAYS == 14 and job.LIST_AGAIN.days * 2 < tool.LIST_STOPPED_DAYS
    assert machine.run(psql=STANDS % 14, fetch=1) == 1
    said = capfd.readouterr().out.splitlines()
    assert said[-2] == LAST_LINE
    assert said[-1] == ("FAILED: Canonn's list of pictures has not been read for 14 days, and it is read every week. "
                        "The pictures for My codex have stopped coming; the ones that are here are still shown. "
                        "To see why: sudo journalctl -u edfinder-codex-pictures.service --since '3 days ago' "
                        "--no-pager -o cat | tail -40")
    # Also when the night itself went through: what counts is that the list was not read.
    assert machine.run(psql=STANDS % 30) == 1
    capfd.readouterr()
    # Looking by hand says the same first line, and is never a failure.
    (machine.folder.parent / "state").write_text(json.dumps({**machine.state, "psql": STANDS % 30}))
    settings = tool.galaxy.Settings(environ={"EDFINDER_GALAXY_DIR": str(machine.folder)}, conf={})
    assert tool.cmd_status(settings) == 30
    assert capfd.readouterr().out.splitlines() == [LAST_LINE]


@pytest.mark.parametrize("psql, last", [
    ("", "There is no place for the codex's pictures in this database yet (migration 064)."),
    ("0|0||0|", "Pictures for the codex: none yet. The first are fetched after the next galaxy update."),
    ("412|380|2026-12-30|5200000|", LAST_LINE)])
def test_where_nothing_says_how_old_the_list_is_the_run_ends_well(machine, capfd, psql, last):
    assert machine.run(psql=psql) == 0
    assert capfd.readouterr().out.splitlines()[-1] == last


def test_the_status_command_changes_nothing_and_ends_well_whatever_it_finds(machine, capfd, monkeypatch):
    (machine.folder.parent / "state").write_text(json.dumps({**machine.state, "psql": STANDS % 30}))
    monkeypatch.setenv("EDFINDER_GALAXY_DIR", str(machine.folder))
    monkeypatch.setattr(tool.galaxy, "HERE", machine.folder)  # no deploy.conf of this machine's
    assert tool.main(["status"]) == 0
    assert capfd.readouterr().out.splitlines() == [LAST_LINE] and machine.calls("run") == []


def test_the_builds_own_try_draws_the_made_up_picture(machine, tmp_path, capfd):
    (tmp_path / "state").write_text(json.dumps(machine.state))
    assert tool.main(["try", IMAGE]) == 0 and "DONE: this image draws" in capfd.readouterr().out
    (tmp_path / "state").write_text(json.dumps({**machine.state, "all": 1}))
    assert tool.main(["try", IMAGE]) == 1 and "FAILED" in capfd.readouterr().out


# -- the address --------------------------------------------------------------------------------


class Table:
    """The table of pictures, with one in it."""

    def __init__(self, there: bool = True):
        self.there, self.asked = there, []

    @asynccontextmanager
    async def acquire(self):
        yield self

    async def fetchval(self, statement, *values):
        if statement == kept.READY_SQL:
            return self.there
        self.asked.append(values)
        if values != ("stratum_07_k", "0123456789abcdef"):
            return None
        return b"the thumb" if statement == kept.COPY_SQL["thumb"] else b"the picture"

    async def fetch(self, statement):
        assert statement == kept.LISTED_SQL
        return [{"code": "stratum_07_k", "credit": "Test Commander One", "digest": "0123456789abcdef"},
                {"code": "stratum_07_m", "credit": "<b>Two</b>", "digest": "f" * 16}]


@pytest.fixture
def ask(monkeypatch):
    limiter.reset()

    async def who_is_asking(request):
        return AuthenticatedUser(
            account_id=uuid.UUID(int=7), commander_name=None, is_owner=False, session_id=uuid.uuid4(),
            recent_auth_at=datetime(2026, 12, 25, tzinfo=timezone.utc)) if "X-Test-Member" in request.headers else None
    monkeypatch.setattr(route, "get_request_user", who_is_asking)

    def get(address: str, table: Table, signed_in: bool = True) -> httpx.Response:
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: table

        async def run():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://pictures.test") as client:
                return await client.get(address, headers={"X-Test-Member": "1"} if signed_in else {})
        return asyncio.run(run())
    yield get
    limiter.reset()


def test_a_member_gets_the_copies_and_the_browser_is_told_what_they_are(ask):
    one = asyncio.run(kept.listed(Table()))["stratum_07_k"]
    for address, data in ((one.url, b"the picture"), (one.thumb, b"the thumb")):
        answer = ask(address, Table())
        assert (answer.status_code, answer.content, answer.headers["content-type"]) == (200, data, "image/webp")
        assert answer.headers["x-content-type-options"] == "nosniff"
        assert answer.headers["content-security-policy"] == "default-src 'none'; sandbox"
        assert answer.headers["cache-control"] == "private, max-age=31536000, immutable"


def test_nobody_else_gets_one_and_no_other_address_is_answered(ask):
    one, table = asyncio.run(kept.listed(Table()))["stratum_07_k"], Table()
    for address in (one.url, one.thumb):
        assert ask(address, table, signed_in=False).status_code == 401
    begin = one.url.removesuffix("/0123456789abcdef.webp")
    for wrong, code in ((f"{begin}/{'0' * 16}.webp", 404), (f"{begin}/0123456789ABCDEF.webp", 422), (f"{begin}/1.webp", 422),
                        (f"{begin}/{one.digest}.png", 404), (one.url.replace("stratum_07_k", "..%2f..%2fetc"), 404),
                        (one.url.replace("stratum_07_k", "Stratum"), 422), (one.url.replace("stratum_07_k", "a" * 81), 422)):
        answer = ask(wrong, table)
        assert answer.status_code == code, wrong
        assert "immutable" not in answer.headers.get("cache-control", "")
    assert table.asked == [("stratum_07_k", "0" * 16)]
    assert ask(one.url, Table(there=False)).status_code == 404


def test_what_the_codexs_answer_takes_from_here():
    pictures = asyncio.run(kept.listed(Table()))
    assert route.said(pictures["stratum_07_m"]).model_dump() == {
        "url": "/api/v1/exobiology/codex/pictures/stratum_07_m/ffffffffffffffff.webp",
        "thumb": "/api/v1/exobiology/codex/pictures/stratum_07_m/ffffffffffffffff-small.webp",
        "credit": "Picture: CMDR <b>Two</b>, Canonn Research Group"}
    assert route.said(None) is None
    # A species with no picture of its own has that of its first colour with one.
    assert kept.of_species(pictures, "stratum_07", ["f", "m", "k"]) == pictures["stratum_07_m"]
    assert kept.of_species(pictures, "stratum_07_k") == pictures["stratum_07_k"]
    assert kept.of_species(pictures, "stratum_07") is None and kept.of_species({}, "stratum_07", ["k"]) is None
    assert asyncio.run(kept.listed(Table(there=False))) == {}
