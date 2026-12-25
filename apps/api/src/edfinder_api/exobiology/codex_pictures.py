"""The pictures of My codex: players' own, from the Canonn Research Group, each with
its photographer's name.

The nightly work fetches them and draws the small copies that are kept here
(apps/importer/src/spansh_delta/codex_pictures.py, migration 064). The API only
hands on what is in the table: it opens no picture, and never asks Canonn, nor
does the page. Until the table is there, or a picture in it, there is none.

A copy's address has the fingerprint of what is in it, so a browser can keep it for
good: another picture has another address.
"""
from __future__ import annotations

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from typing import Final, Literal

import asyncpg

CODE: Final = r"^[a-z0-9_]{1,80}$"
DIGEST: Final = r"^[0-9a-f]{16}$"
ADDRESS: Final = "/api/v1/exobiology/codex/pictures"

READY_SQL = "SELECT to_regclass('v3_state.codex_picture') IS NOT NULL"
# About 1,000 rows at most. The copies themselves lie outside them and are not read.
LISTED_SQL = "SELECT code, credit, digest FROM v3_state.codex_picture WHERE digest IS NOT NULL LIMIT 5000"
# By the key of the table.
COPY_SQL = {
    "picture": "SELECT picture FROM v3_state.codex_picture WHERE code = $1 AND digest = $2",
    "thumb": "SELECT thumb FROM v3_state.codex_picture WHERE code = $1 AND digest = $2",
}


@dataclass(frozen=True)
class Picture:
    code: str
    # The photographer's name: text that a stranger chose, to be shown as text.
    photographer: str
    digest: str

    @property
    def url(self) -> str:
        """At most 640 by 400."""
        return f"{ADDRESS}/{self.code}/{self.digest}.webp"

    @property
    def thumb(self) -> str:
        """160 by 100."""
        return f"{ADDRESS}/{self.code}/{self.digest}-small.webp"

    @property
    def credit(self) -> str:
        """What stands beside it wherever it is shown."""
        return f"Picture: CMDR {self.photographer}, Canonn Research Group"


async def listed(connection: asyncpg.Connection) -> dict[str, Picture]:
    """All that there are, by the code of their entry ("stratum_07_k")."""
    if not await connection.fetchval(READY_SQL):
        return {}
    return {row["code"]: Picture(row["code"], row["credit"], row["digest"])
            for row in await connection.fetch(LISTED_SQL)}


def of_species(pictures: Mapping[str, Picture], code: str, colours: Collection[str] = ()) -> Picture | None:
    """That of a species: its own, or else that of the first of these colours of it that has one."""
    return next((pictures[one] for one in (code, *(f"{code}_{colour}" for colour in colours)) if one in pictures), None)


async def copy(connection: asyncpg.Connection, code: str, digest: str,
               which: Literal["picture", "thumb"]) -> bytes | None:
    if not await connection.fetchval(READY_SQL):
        return None
    return await connection.fetchval(COPY_SQL[which], code, digest)
