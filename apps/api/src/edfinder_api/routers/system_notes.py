"""A member's own notes and bookmarks on systems (``/api/v1/notes``).

- ``GET``: all of them, with each system's name and place. The pages search
  and mark from this one answer.
- ``PUT /{system}/note``: keep a note, sent with the text it was changed from.
  When another tab or device has kept something else since, nothing is written
  and the answer holds what is there now.
- ``PUT /{system}/bookmark``: bookmark it, or take the bookmark off.
- ``POST /bookmarks``: bookmark many, for the systems a browser had saved by
  itself.

Only the signed-in member's own, always. A note is text and is never read as
anything else. Until migration 045 has been applied the list says that it is
not ready, and the writes answer 503. See edfinder_api/system_notes.py.
"""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StringConstraints

from edfinder_api import changes, system_notes as notes
from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.haul.colonies import Place, places
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/notes", tags=["notes"])

NOT_READY = "Notes and bookmarks are not ready on this site yet."
FULL = f"You have {notes.MAX_SYSTEMS:,} systems saved, which is the most. Remove one first."
PRIVATE = {"Cache-Control": "private, no-store"}

SystemNumber = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,18}$")]
SystemInPath = Annotated[int, Path(ge=1, le=9223372036854775807)]


def _whole_characters(text: Any) -> Any:
    """Half an emoji, as cutting a text off can leave, becomes the sign for a
    character that could not be read: it cannot be kept as it is."""
    return text.encode("utf-8", "surrogatepass").decode("utf-8", "replace") if isinstance(text, str) else text


# The one character a text in the database cannot hold is refused.
NoteText = Annotated[str, BeforeValidator(_whole_characters),
                     StringConstraints(max_length=notes.MAX_NOTE, pattern=r"^[^\x00]*$")]


class SystemNotePlace(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: float
    y: float
    z: float


class SystemNote(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_id64: str
    # Neither is known for a system the galaxy's tables do not have.
    system_name: Optional[str] = None
    place: Optional[SystemNotePlace] = None
    bookmarked: bool
    # Plain text; empty for a bookmark alone.
    note: str
    changed_at: datetime


class SystemNotes(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False until the site's database has a place for them.
    ready: bool
    # The last changed first.
    notes: list[SystemNote]


class SystemNoteSave(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: NoteText
    # The text this one was changed from, as the site last gave it.
    was: NoteText


class SystemNoteSaved(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False: another text has been kept since, and nothing was written.
    saved: bool
    # What is kept now; none when the system has neither note nor bookmark.
    now: Optional[SystemNote] = None


class SystemBookmark(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bookmarked: bool


class SystemBookmarks(BaseModel):
    model_config = ConfigDict(extra="forbid")

    systems: list[SystemNumber] = Field(min_length=1, max_length=notes.MAX_SYSTEMS)


class SystemBookmarksKept(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bookmarked: int
    # The ones there was no room for.
    left_out: list[str]


async def _member(request: Request) -> AuthenticatedUser:
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    return user


async def _ready(conn: Any) -> None:
    if not await notes.ready(conn):
        raise HTTPException(503, NOT_READY)


def _shown(kept: notes.Kept, place: Optional[Place]) -> SystemNote:
    return SystemNote(
        system_id64=str(kept.system_id64), system_name=place.name if place else None,
        place=SystemNotePlace(x=place.x, y=place.y, z=place.z) if place else None,
        bookmarked=kept.bookmarked, note=kept.note, changed_at=kept.changed_at)


async def _with_places(conn: Any, galaxy: Optional[str], found: list[notes.Kept]) -> list[SystemNote]:
    where = await places(conn, galaxy, [one.system_id64 for one in found])
    return [_shown(one, where.get(one.system_id64)) for one in found]


@router.get("", response_model=SystemNotes, operation_id="getSystemNotes")
@limiter.limit("120/minute")
async def get_system_notes(
    request: Request, response: Response, pool: asyncpg.Pool = Depends(get_pool),
) -> SystemNotes:
    """All of the member's notes and bookmarks. Only their own."""
    user = await _member(request)
    response.headers.update(PRIVATE)
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if not await notes.ready(conn):
            return SystemNotes(ready=False, notes=[])
        return SystemNotes(ready=True, notes=await _with_places(conn, galaxy, await notes.load(conn, user.account_id)))


@router.put("/{system_id64}/note", response_model=SystemNoteSaved, operation_id="putSystemNote")
@limiter.limit("120/minute")
@changes.says(changes.NOTES)
async def put_system_note(
    request: Request, response: Response, system_id64: SystemInPath, body: SystemNoteSave,
    pool: asyncpg.Pool = Depends(get_pool),
) -> SystemNoteSaved:
    """Keep a note. One of nothing but spaces is no note."""
    require_same_origin(request)
    user = await _member(request)
    response.headers.update(PRIVATE)
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        await _ready(conn)
        try:
            async with conn.transaction():
                saved, now = await notes.save_note(
                    conn, user.account_id, system_id64, body.note if body.note.strip() else "", body.was)
        except notes.NoRoom:
            raise HTTPException(409, FULL) from None
        return SystemNoteSaved(saved=saved, now=(await _with_places(conn, galaxy, [now]))[0] if now else None)


@router.put("/{system_id64}/bookmark", response_model=SystemNoteSaved, operation_id="putSystemBookmark")
@limiter.limit("120/minute")
@changes.says(changes.NOTES)
async def put_system_bookmark(
    request: Request, response: Response, system_id64: SystemInPath, body: SystemBookmark,
    pool: asyncpg.Pool = Depends(get_pool),
) -> SystemNoteSaved:
    """Bookmark a system, or take the bookmark off. Its note stays."""
    require_same_origin(request)
    user = await _member(request)
    response.headers.update(PRIVATE)
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        await _ready(conn)
        try:
            async with conn.transaction():
                now = await notes.bookmark(conn, user.account_id, system_id64, body.bookmarked)
        except notes.NoRoom:
            raise HTTPException(409, FULL) from None
        return SystemNoteSaved(saved=True, now=(await _with_places(conn, galaxy, [now]))[0] if now else None)


@router.post("/bookmarks", response_model=SystemBookmarksKept, operation_id="addSystemBookmarks")
@limiter.limit("20/minute")
@changes.says(changes.NOTES)
async def add_system_bookmarks(
    request: Request, response: Response, body: SystemBookmarks, pool: asyncpg.Pool = Depends(get_pool),
) -> SystemBookmarksKept:
    """Bookmark many at once. Nothing already kept is changed but for that."""
    require_same_origin(request)
    user = await _member(request)
    response.headers.update(PRIVATE)
    numbers = [int(one) for one in body.systems]
    if max(numbers) >= 1 << 63:
        raise HTTPException(422, "No system has such a number.")
    async with pool.acquire() as conn:
        await _ready(conn)
        async with conn.transaction():
            kept, left_out = await notes.bookmark_all(conn, user.account_id, numbers)
    return SystemBookmarksKept(bookmarked=kept, left_out=[str(one) for one in left_out])
