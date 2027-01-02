"""Download ED-Finder's EDMC plugin (``GET /api/v1/plugin/download``).

"Haul — design", step 3. Members download the plugin from the Account page
and unzip it into EDMC's plugins folder; it is not listed in EDMC's plugin
browser. The zip is made from the plugin's own folder, which the API image
carries (apps/api/Dockerfile.release), so the plugin a member downloads is
always the one the running site was built with.
"""
from __future__ import annotations

import io
import re
import zipfile
from functools import lru_cache
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

router = APIRouter(prefix="/api/v1/plugin", tags=["plugin"])

FOLDER = "EDFinder"
FILES = (
    "load.py", "edfinder_journal.py", "edfinder_panels.py", "edfinder_watcher.py", "edfinder_maps.py", "edfinder_life.py", "edfinder_planets.py", "edfinder_carriers.py", "edfinder_bank.py",
    "edfinder_unsold.py", "edfinder_srv.py", "edfinder_way.py", "edfinder_mining.py", "edfinder_mined.py", "edfinder_choices.py",
    "edfinder_sending.py", "edfinder_follow.py", "edfinder_past.py", "edfinder_missed.py", "edfinder_flight.py", "edfinder_target.py",
    "edfinder_this_pc.py", "edfinder_wiring.py", "edfinder_window.py", "edfinder_settings_page.py", "tracker.py", "over_game.py", "route.py",
    "edfinder_one_folder_too_many.py", "species_prices.json", "species_where.json", "likely_worth.json", "scan_values.json", "LICENSE", "LICENSE-APACHE", "README.md")
# Which of them says the plugin's version.
SAYS_VERSION = "edfinder_sending.py"
# Beside the folder, for whoever puts the whole of what they unzipped in EDMC: then EDMC
# finds this and says what to do.
BESIDE, BESIDE_FROM = "load.py", "edfinder_one_folder_too_many.py"
_HERE = Path(__file__).resolve()
# In the API image the plugin is beside the API's code (/app/edmc_plugin); in
# the repository it is in apps/edmc-plugin, five folders up from this file.
PLACES = tuple(
    [_HERE.parents[2] / "edmc_plugin" / FOLDER]
    + ([_HERE.parents[5] / "apps" / "edmc-plugin" / FOLDER] if len(_HERE.parents) > 5 else []))
_VERSION = re.compile(r'^VERSION = "(([0-9]+)\.([0-9]+)\.([0-9]+))"$', re.MULTILINE)


def plugin_folder() -> Optional[Path]:
    for place in PLACES:
        if all((place / name).is_file() for name in FILES):
            return place
    return None


@lru_cache(maxsize=1)
def plugin_zip() -> tuple[str, bytes]:
    folder = plugin_folder()
    if folder is None:
        raise FileNotFoundError("the plugin's folder is not here")
    found = _VERSION.search((folder / SAYS_VERSION).read_text(encoding="utf-8"))
    if found is None:
        raise FileNotFoundError("the plugin has no version")
    # Each version's files have a time of their own, and the same one from every build.
    # A new version is put over the old one, and there Windows and Python both take a
    # file of the same length and time for the same file.
    major, minor, patch = (int(part) for part in found.groups()[1:])
    made = (2026, 1, 1, major % 24, minor % 60, patch % 30 * 2)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, kept in [*(("%s/%s" % (FOLDER, name), name) for name in FILES), (BESIDE, BESIDE_FROM)]:
            info = zipfile.ZipInfo(name, date_time=made)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, (folder / kept).read_bytes())
    return found.group(1), buffer.getvalue()


def given_out() -> Optional[str]:
    """The version of the plugin that this site gives out; None where it has none."""
    try:
        return plugin_zip()[0]
    except FileNotFoundError:
        return None


@router.get("/download", operation_id="downloadPlugin",
            responses={200: {"content": {"application/zip": {}}}})
async def download_plugin() -> Response:
    try:
        version, data = plugin_zip()
    except FileNotFoundError:
        raise HTTPException(404, "The plugin is not on this site") from None
    return Response(
        content=data, media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="EDFinder-plugin-%s.zip"' % version,
                 "Cache-Control": "no-cache"})
