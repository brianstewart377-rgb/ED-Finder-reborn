"""Three small files on the Pi that a tool reads back at its next run, and what a
power cut may leave of them.

    deploy/edfinder_deploy.py   state.json: which build is live, and the one before
    deploy/network_check.py     what the network check knew at its last look
    deploy/state_refresh.py     the records of the state refresh and the galaxy update

Each was written beside the old file and renamed over it, which keeps a reader
from ever seeing half a file. But the new file was not pushed to the drive first.
After a power cut at the wrong moment the new name can then be on a file that is
still empty: the deploy tool stops with "state.json is damaged", and moved aside,
`rollback` no longer knows the build before. Now each pushes the new file to the
drive, swaps it in, and pushes the folder, as deploy/update.py and deploy/backup.py
already did.

No database and no Docker are needed here.
"""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import stat
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]


def load(name: str):
    sys.path.insert(0, str(ROOT / "deploy"))
    try:
        spec = importlib.util.spec_from_file_location("state_files_" + name, ROOT / "deploy" / (name + ".py"))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    finally:
        sys.path.remove(str(ROOT / "deploy"))
    return module


def deploy_tool_saves(tool, folder: Path, build: str) -> Path:
    state = tool.State(folder)
    state.current = tool.Release(build, "a" * 40, "api@sha256:" + "1" * 64, "web@sha256:" + "2" * 64, "2026-12-01T00:00:00Z")
    state.save()
    # What was saved is what the tool reads at its next run.
    assert tool.State(folder).current.tag == build
    return folder / "state.json"


def network_check_saves(tool, folder: Path, build: str) -> Path:
    tool.save(folder / "network-check.json", {"seen": build})
    return folder / "network-check.json"


def state_refresh_saves(tool, folder: Path, build: str) -> Path:
    tool.write_record(folder / "last-load.json", {"loaded": build})
    return folder / "last-load.json"


TOOLS = {"edfinder_deploy": deploy_tool_saves, "network_check": network_check_saves,
         "state_refresh": state_refresh_saves}


@pytest.fixture(params=sorted(TOOLS))
def saves(request):
    tool = load(request.param)
    return tool, lambda folder, build: TOOLS[request.param](tool, folder, build)


def test_the_new_file_is_on_the_drive_before_it_takes_the_old_ones_place_and_the_folder_after(saves, tmp_path, monkeypatch):
    tool, save = saves
    path = save(tmp_path, "first")
    before = path.read_text()
    happened: list[tuple] = []
    real_fsync, real_replace = os.fsync, os.replace

    def fsync(descriptor):
        about = os.fstat(descriptor)
        if stat.S_ISDIR(about.st_mode):
            happened.append(("folder pushed", os.path.samestat(about, os.stat(tmp_path)), path.read_text()))
        else:
            # What has been handed to the system by now is what the push puts on the drive.
            there = [one for one in tmp_path.iterdir() if os.path.samestat(about, one.stat())]
            happened.append(("file pushed", [one.name for one in there], there[0].read_text() if there else None,
                             path.read_text()))
        return real_fsync(descriptor)

    def replace(source, target):
        happened.append(("swapped", Path(source).parent == tmp_path, Path(target) == path))
        return real_replace(source, target)

    monkeypatch.setattr(tool.os, "fsync", fsync)
    monkeypatch.setattr(tool.os, "replace", replace)
    save(tmp_path, "second")
    after = path.read_text()
    assert "second" in after and "first" not in after
    assert [one[0] for one in happened] == ["file pushed", "swapped", "folder pushed"], happened
    pushed, swapped, folder = happened
    # The file pushed is the new one, whole, beside the old one, which is still as it was.
    assert len(pushed[1]) == 1 and pushed[1][0] != path.name and pushed[2] == after and pushed[3] == before
    assert swapped[1:] == (True, True)
    # The folder pushed is the one the file is in, with the new one under its name by then.
    assert folder[1:] == (True, after)
    assert sorted(one.name for one in tmp_path.iterdir()) == [path.name], "nothing is left beside it"


def test_a_save_that_is_cut_off_before_the_swap_leaves_the_old_file_whole(saves, tmp_path, monkeypatch):
    tool, save = saves
    path = save(tmp_path, "first")
    before = path.read_text()

    def power_cut(descriptor):
        raise OSError(5, "Input/output error")
    monkeypatch.setattr(tool.os, "fsync", power_cut)
    with pytest.raises(OSError):
        save(tmp_path, "second")
    assert path.read_text() == before and json.loads(before)
