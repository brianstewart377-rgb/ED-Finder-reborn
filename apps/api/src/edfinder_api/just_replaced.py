"""The key of a sign-in that was changed a moment ago is still good, for one minute.

Once an hour a page that is opened gets a new key for its sign-in, and the one
before is done with (``auth.load_session``). Two tabs opened at once both send the
one before. The second was told that nobody is signed in, and its answer took the
new key out of the browser too. And where the answer with the new key got lost, on a
phone or because the page was loaded twice, the browser had none that was any good.

So for ``GRACE_SECONDS`` the old key says who somebody is, as before. It never leads
to another change, and what it is worth is what the new one is worth: where that
sign-in has been ended, on this device or everywhere, the old key is no good either.

SOMEBODY WHO STOLE THE OLD KEY must gain nothing beyond that minute. So the new key
is given again only while nobody has come with it yet (the browser that got it does
so within a second), and only to the address the change was asked from. For anything
that lasts, a key for a plugin, a commander linked or a member let in, the site asks for
a sign-in of the last minutes, and no key is changed as early as that.

In memory alone (the API is one process, haul/tracker.py), and the new key itself
only until it has come back. After a start of the API the old key is no good at once.
"""
from __future__ import annotations

from dataclasses import dataclass
import time
from typing import Final, Optional

GRACE_SECONDS: Final = 60.0


@dataclass
class _Old:
    until: float
    # What the key that took its place is known by.
    follower: bytes
    # That key itself, until somebody has come with it.
    key: Optional[str]
    asked_from: str


# By what the old key is known by (``auth.token_digest``).
_old: dict[bytes, _Old] = {}


def _now() -> float:
    return time.monotonic()


def _tidy() -> None:
    now = _now()
    for digest in [one for one, old in _old.items() if now >= old.until]:
        del _old[digest]


def replaced(old: bytes, follower: bytes, key: str, asked_from: str) -> None:
    """Said before the change is written: the second tab waits for nothing else."""
    _tidy()
    _old[old] = _Old(_now() + GRACE_SECONDS, follower, key, asked_from)


def arrived(digest: bytes) -> None:
    """Somebody came with this key and it is good: it needs giving to nobody again."""
    _tidy()
    for old in _old.values():
        if old.follower == digest:
            old.key = None


def follower(digest: bytes) -> Optional[bytes]:
    """The key that took this one's place within the last minute."""
    _tidy()
    old = _old.get(digest)
    return old.follower if old else None


def key_again(digest: bytes, asked_from: str) -> Optional[str]:
    """The new key, for a browser that it has not reached."""
    _tidy()
    old = _old.get(digest)
    return old.key if old and old.asked_from == asked_from else None
