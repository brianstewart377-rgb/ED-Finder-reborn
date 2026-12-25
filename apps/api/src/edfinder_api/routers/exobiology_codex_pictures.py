"""``GET /api/v1/exobiology/codex/pictures/{code}/{digest}.webp`` and
``.../{digest}-small.webp``: the small copies of the codex's pictures
(``edfinder_api.exobiology.codex_pictures``).

For signed-in members. It hands on the bytes that the nightly work made, with
words to the browser that they are a picture and nothing else: a file that was
something else all the same could run nothing here.
"""
from __future__ import annotations

from typing import Final, Literal

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from pydantic import BaseModel, ConfigDict

from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.exobiology import codex_pictures

router = APIRouter(prefix="/api/v1/exobiology/codex", tags=["exobiology"])

NOT_KEPT: Final = {"Cache-Control": "private, no-store"}
AS_A_PICTURE: Final = {
    # Its address changes with what is in it.
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
}


class CodexPicture(BaseModel):
    """A picture of a species or a colour, for the codex's answer."""

    model_config = ConfigDict(extra="forbid")

    # At most 640 by 400, and 160 by 100.
    url: str
    thumb: str
    # To stand beside it wherever it is shown. Text: a stranger chose the name in it.
    credit: str


def said(one: codex_pictures.Picture | None) -> CodexPicture | None:
    return one and CodexPicture(url=one.url, thumb=one.thumb, credit=one.credit)


async def _copy(request: Request, code: str, digest: str, which: Literal["picture", "thumb"], pool: asyncpg.Pool) -> Response:
    if await get_request_user(request) is None:
        raise HTTPException(401, "Sign-in required", headers=NOT_KEPT)
    async with pool.acquire() as connection:
        data = await codex_pictures.copy(connection, code, digest, which)
    if data is None:
        raise HTTPException(404, "There is no such picture.", headers=NOT_KEPT)
    return Response(data, media_type="image/webp", headers=AS_A_PICTURE)


# The longer address first: the other one's fingerprint would not fit it, but it says so plainly.
@router.get("/pictures/{code}/{digest}-small.webp", include_in_schema=False)
@limiter.limit("1200/minute")
async def codex_picture_small(
    request: Request, code: str = Path(pattern=codex_pictures.CODE), digest: str = Path(pattern=codex_pictures.DIGEST),
    pool: asyncpg.Pool = Depends(get_pool),
) -> Response:
    return await _copy(request, code, digest, "thumb", pool)


@router.get("/pictures/{code}/{digest}.webp", include_in_schema=False)
@limiter.limit("1200/minute")
async def codex_picture(
    request: Request, code: str = Path(pattern=codex_pictures.CODE), digest: str = Path(pattern=codex_pictures.DIGEST),
    pool: asyncpg.Pool = Depends(get_pool),
) -> Response:
    return await _copy(request, code, digest, "picture", pool)
