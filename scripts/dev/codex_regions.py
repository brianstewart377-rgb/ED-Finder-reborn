"""Makes ``exobiology/codex_regions.json`` anew: in which of the galaxy's 42
regions anybody has ever reported each entry of the game's codex, from the files
of Canonn (https://canonn.science), who allow ED-Finder to use them with credit.

To run once or twice a year, on a PC and not on the Pi (Python's standard
library only; about 1,060 files, 200 MB, 30 minutes):

    python scripts/dev/codex_regions.py <an empty folder outside the repository>

A region once reported stays reported, so an old list lacks a few and is never
wrong; what our own listener hears is added to it (exobiology/codex.py).

  * Canonn has one file for each entry. They are fetched one at a time with a pause.
    One that is in the folder already is not fetched again, so this can be stopped
    and begun again. One that they refuse is told of and left out.
  * Each line has a system, its place, and its region twice: by its place, and by
    the box of space that its number says, which is what the game's own codex goes
    by. They differ for one line in 200, at the borders. Either counts.
  * Only the regions are kept: no system, no place, no count.
  * They have nothing of stars, and of planets only the green gas giants. So those
    two kinds are left out (``KINDS``): nothing is known of others there.

Delete the folder afterwards.
"""
from __future__ import annotations

import csv
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sys
import time
import urllib.error
import urllib.request

REFERENCE = "https://us-central1-canonn-api-236217.cloudfunctions.net/query/codex/ref"
FILES = "https://storage.googleapis.com/canonn-downloads/dumpr/"
KINDS = ("life", "geology", "guardian", "thargoid")
REGIONS = 42
PAUSE_SECONDS = 1.0
FOLDER = Path(__file__).resolve().parents[2] / "apps/api/src/edfinder_api/exobiology"
# The columns of a file: system, x, y, z, entry, number of the system, region by place, region by box.
ENTRY, BY_PLACE, BY_BOX, COLUMNS = 4, 6, 7, 8


def fetched(url: str, file: Path) -> bytes | None:
    """The file, from the folder or from Canonn; None where they refuse it."""
    if file.is_file():
        return file.read_bytes()
    for again in range(3):
        time.sleep(PAUSE_SECONDS * (1 + 20 * again))
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "codex-regions"})
            with urllib.request.urlopen(request, timeout=120) as answer:  # noqa: S310 - https, from the two above
                found = answer.read()
        except urllib.error.HTTPError as error:
            error.close()
            if error.code in (401, 403, 404):
                return None
            failure: Exception = error
        except OSError as error:
            failure = error
        else:
            part = file.with_suffix(".part")
            part.write_bytes(found)
            part.replace(file)
            return found
    raise SystemExit(f"{url} could not be fetched: {failure}. Run this again later: it goes on from here.")


def regions_of(text: str, entry: int) -> tuple[set[int], set[int]]:
    """The regions by place, and by box, of one file. 0 is outside them all."""
    by_place, by_box = set(), set()
    for number, line in enumerate(csv.reader(text.splitlines()), 1):
        if len(line) != COLUMNS or line[ENTRY] != str(entry):
            raise SystemExit(f"The file of {entry} is not what it was: line {number} is {line}")
        by_place.add(int(line[BY_PLACE] or 0))
        by_box.add(int(line[BY_BOX] or 0))
    if not by_place | by_box <= set(range(REGIONS + 1)):
        raise SystemExit(f"The file of {entry} names regions there are not: {sorted(by_place | by_box)}")
    return by_place - {0}, by_box - {0}


def entries() -> dict[str, tuple[str, str]]:
    """The species and the colour ("" for none) of each of the game's names, small."""
    species = json.loads((FOLDER / "codex_species.json").read_text(encoding="utf-8"))["species"]
    return {f"{one['code']}_{colour['code']}" if colour else one["code"]: (one["code"], colour["code"] if colour else "")
            for one in species if one["kind"] in KINDS for colour in one["colours"] or [None]}


def as_number(regions: set[int]) -> str:
    """Region 1 is the lowest bit, in hexadecimal."""
    return f"{sum(1 << region - 1 for region in regions):x}"


def main(folder: Path) -> None:
    if FOLDER.parents[4] in (folder, *folder.parents):
        raise SystemExit("The folder must be outside the repository.")
    folder.mkdir(parents=True, exist_ok=True)
    reference = fetched(REFERENCE, folder / "reference.json")
    if reference is None:
        raise SystemExit("Canonn's reference was refused.")
    ours, found, refused, differ, unknown = entries(), {}, [], [], []
    for one in json.loads(reference).values():
        code = re.sub(r"^\$codex_ent_|_name;$", "", one["name"].casefold())
        if code not in ours:
            unknown.append(code)
            continue
        if not one["dump"].startswith(FILES):
            raise SystemExit(f"The file of {code} is somewhere else now: {one['dump']}")
        lines = fetched(one["dump"], folder / f"{int(one['entryid'])}.csv")
        if lines is None:
            refused.append(code)
            continue
        by_place, by_box = regions_of(lines.decode("utf-8", errors="replace"), one["entryid"])
        if by_place != by_box:
            differ.append(f"{code}: only by place {sorted(by_place - by_box)}, only by box {sorted(by_box - by_place)}")
        # An entry can be in the reference under two numbers.
        species, colour = ours[code]
        found.setdefault(species, {}).setdefault(colour, set()).update(by_place | by_box)
    write(found)
    print(f"{sum(map(len, found.values()))} entries and colours, {sum(len(one) for of in found.values() for one in of.values())}"
          f" regions.\nRefused: {refused}\nIn no file: {sorted(set(ours) - {code for code in ours if ours[code][1] in found.get(ours[code][0], {})})}"
          f"\nNot in codex_species.json, or of a kind that is left out: {unknown}\nBy place and by box differ: {len(differ)}")
    print(*differ, sep="\n")


def write(found: dict[str, dict[str, set[int]]]) -> None:
    today = datetime.now(timezone.utc).date().isoformat()
    head = {
        "about": "In which of the galaxy's 42 regions anybody has ever reported each entry of the game's codex, by the species "
                 "and the colour of codex_species.json (\"\": it has no colour). A hexadecimal number whose lowest bit is region 1, "
                 "\"Galactic Centre\", as the game numbers them. It says yes or nothing: that a region is not in it does not mean "
                 "that it is not there. Made by scripts/dev/codex_regions.py.",
        "source": f"Canonn, https://canonn.science: their files of codex entries as of {today}, by way of "
                  f"{REFERENCE}. With Canonn's permission, given to ED-Finder's owner in December 2026 on condition of "
                  "credit, and with thanks to them and to everybody who reports to them. Only the regions are taken.",
        "made_on": today, "kinds": KINDS}
    lines = [f"    {json.dumps(species)}: {json.dumps({colour: as_number(colours[colour]) for colour in sorted(colours)})}"
             for species, colours in sorted(found.items())]
    text = "{\n" + "".join(f"  {json.dumps(name)}: {json.dumps(said)},\n" for name, said in head.items())
    (FOLDER / "codex_regions.json").write_text(text + '  "species": {\n' + ",\n".join(lines) + "\n  }\n}\n", encoding="utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(Path(sys.argv[1]).resolve())
