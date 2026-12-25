"""Draws the small copies of the pictures for My codex.

    python -I codex_picture_maker.py all FOLDER     each file in FOLDER/in
    python -I codex_picture_maker.py one FROM TO    one of them (``all`` starts this
                                                    for each)

This is the one place where strangers' pictures are opened. deploy/codex_pictures.py
runs it in a container with no network, no database, no settings, no rights and
nothing it can write to but FOLDER/out. It is run as a file and imports nothing of
the site, and what it leaves is checked again by the one that takes it
(spansh_delta.codex_pictures.keep).

  * Each picture is opened in a process of its own, with a limit on its memory, its time
    and what it writes. One that brings it down leaves the others alone.
  * Only PNG, JPEG, GIF and WebP are opened, by what the file says itself. Its size
    is looked at first, and past ``MOST_PIXELS`` it is not read.
  * The copy is a new picture that only the dots are drawn into. So nothing else that
    was in the file comes along: no place, no camera, no text, no second frame.
"""
from __future__ import annotations

import argparse
from collections.abc import Sequence
import os
from pathlib import Path
import re
import resource
import subprocess
import sys
import time
from typing import Final, NamedTuple


class Size(NamedTuple):
    width: int
    height: int
    most_bytes: int


# As large as it fits into, and one cut to fill it. The table holds no more (064).
PICTURE: Final = Size(640, 400, 200_000)
THUMB: Final = Size(160, 100, 40_000)
PICTURE_END: Final = ".webp"
THUMB_END: Final = "-small.webp"
QUALITIES: Final = (78, 60, 40)
KINDS: Final = ("PNG", "JPEG", "GIF", "WEBP")
# An 8K screen has 33 million.
MOST_PIXELS: Final = 50_000_000

# What a file may be called: the code of its entry, and no path.
CODE: Final = re.compile(r"[a-z0-9_]{1,80}")

MEMORY_BYTES: Final = 1_000_000_000
SECONDS_EACH: Final = 30
SECONDS_ALL: Final = 600


def draw(source: Path, target: Path) -> None:
    """The two copies of one picture. ``target`` is their name without its end."""
    from PIL import Image, ImageOps

    Image.MAX_IMAGE_PIXELS = MOST_PIXELS
    with Image.open(source, formats=KINDS) as opened:
        width, height = opened.size
        if width * height > MOST_PIXELS or min(width, height) < 16 or max(width, height) > 20 * min(width, height):
            raise ValueError("a size that is not used")
        turned = ImageOps.exif_transpose(opened)
        whole = turned.convert("RGBA") if turned.has_transparency_data else turned.convert("RGB")
    fitting = ImageOps.contain(whole, (PICTURE.width, PICTURE.height)) if (
        whole.width > PICTURE.width or whole.height > PICTURE.height) else whole
    for copy, size, end in ((fitting, PICTURE, PICTURE_END), (ImageOps.fit(whole, (THUMB.width, THUMB.height)), THUMB, THUMB_END)):
        clean = Image.new("RGB", copy.size)
        clean.paste(copy, (0, 0), copy if copy.mode == "RGBA" else None)
        path = target.with_name(target.name + end)
        for quality in QUALITIES:
            clean.save(path, "WEBP", quality=quality, method=4)
            if path.stat().st_size <= size.most_bytes:
                break
        else:
            raise ValueError("a copy that stays too big")


def _limits() -> None:
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
    resource.setrlimit(resource.RLIMIT_CPU, (SECONDS_EACH, SECONDS_EACH))
    resource.setrlimit(resource.RLIMIT_FSIZE, (1_000_000, 1_000_000))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def one(source: Path, target: Path) -> int:
    _limits()
    try:
        draw(source, target)
    except Exception:  # whatever it is, there is no copy, and nobody is told what the file said
        return 1
    return 0


def every(folder: Path) -> int:
    """How many could be drawn."""
    drawn, ends = 0, time.monotonic() + SECONDS_ALL
    for name in sorted(entry.name for entry in os.scandir(folder / "in")
                       if CODE.fullmatch(entry.name) and entry.is_file(follow_symlinks=False)):
        if time.monotonic() > ends:
            break
        try:
            drawn += subprocess.run(
                [sys.executable, "-I", __file__, "one", str(folder / "in" / name), str(folder / "out" / name)],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                timeout=SECONDS_EACH + 10).returncode == 0
        except subprocess.TimeoutExpired:
            continue
    return drawn


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Draw small copies of the pictures for My codex.")
    modes = parser.add_subparsers(dest="mode", required=True)
    modes.add_parser("all").add_argument("folder", type=Path)
    alone = modes.add_parser("one")
    alone.add_argument("source", type=Path)
    alone.add_argument("target", type=Path)
    args = parser.parse_args(argv)
    if args.mode == "one":
        return one(args.source, args.target)
    every(args.folder)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
