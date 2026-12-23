"""The twelve real systems most database tests stand on.

``tests/fixtures/ratings_v4_sources`` holds them as Spansh gave them in August
2026 and as the old server's galaxy tables then held them.
"""
from __future__ import annotations

from hashlib import sha256
import json
from pathlib import Path
import re
from zipfile import ZipFile

_SHA256 = re.compile(r'[0-9a-f]{64}')


def load_source_fixture(directory: Path) -> tuple[dict, dict, tuple[dict, ...]]:
    """Read the retained originals only after validating their byte checksums."""
    manifest = json.loads((directory / 'manifest.json').read_bytes())
    if set(manifest['files_sha256']) != {'canonical.json', 'source-metadata.json', 'spansh-system-dumps.zip'}:
        raise ValueError('incomplete fixture checksum manifest')
    for name, digest in manifest['files_sha256'].items():
        if Path(name).name != name or not _SHA256.fullmatch(digest):
            raise ValueError('invalid fixture manifest entry')
        if sha256((directory / name).read_bytes()).hexdigest() != digest:
            raise ValueError(f'fixture checksum mismatch: {name}')
    canonical = json.loads((directory / 'canonical.json').read_bytes())
    metadata = json.loads((directory / 'source-metadata.json').read_bytes())
    with ZipFile(directory / 'spansh-system-dumps.zip') as archive:
        names = archive.namelist()
        if len(names) != len(set(names)) or any(not re.fullmatch(r'[0-9]+\.json', name) for name in names):
            raise ValueError('invalid or duplicate subtype artifact member')
        subtypes = tuple(json.loads(archive.read(name)) for name in sorted(names))
    return canonical, metadata, subtypes
