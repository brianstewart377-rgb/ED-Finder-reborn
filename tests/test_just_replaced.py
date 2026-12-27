"""The one minute that a changed key of a sign-in is still good for
(edfinder_api/just_replaced.py), with a clock of its own. No database: what the site
answers in that minute is in tests/test_invites.py ("the cookie changes every hour").
"""
from __future__ import annotations

import os

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://just-replaced-test.invalid")

from edfinder_api import just_replaced  # noqa: E402
from edfinder_api.auth import token_digest  # noqa: E402
from edfinder_api.config import settings  # noqa: E402

OLD, NEW = token_digest("the old key"), token_digest("the new key")
HOME, ELSEWHERE = "192.0.2.1", "192.0.2.99"


@pytest.fixture
def clock(monkeypatch):
    time = [1000.0]
    monkeypatch.setattr(just_replaced, "_now", lambda: time[0])
    monkeypatch.setattr(just_replaced, "_old", {})
    just_replaced.replaced(OLD, NEW, "the new key", HOME)
    return time


def test_the_old_key_stands_for_the_new_one_for_a_minute_and_no_longer(clock):
    clock[0] += 59
    assert just_replaced.follower(OLD) == NEW
    assert just_replaced.follower(NEW) is None and just_replaced.follower(token_digest("a guess")) is None
    clock[0] += 1
    assert just_replaced.follower(OLD) is None and just_replaced.key_again(OLD, HOME) is None
    assert just_replaced._old == {}


def test_the_new_key_is_given_again_until_it_has_come_and_only_where_it_was_asked_for(clock):
    assert just_replaced.key_again(OLD, ELSEWHERE) is None
    assert just_replaced.key_again(OLD, HOME) == just_replaced.key_again(OLD, HOME) == "the new key"
    just_replaced.arrived(token_digest("another member's key"))
    assert just_replaced.key_again(OLD, HOME) == "the new key"
    just_replaced.arrived(NEW)
    # Not even in memory any more, and the old key is still good for who they are.
    assert just_replaced.key_again(OLD, HOME) is None and just_replaced._old[OLD].key is None
    assert just_replaced.follower(OLD) == NEW


def test_another_change_leaves_the_first_ones_minute_as_it_was(clock):
    clock[0] += 40
    just_replaced.replaced(token_digest("another's"), token_digest("theirs now"), "theirs now", ELSEWHERE)
    clock[0] += 20
    assert just_replaced.follower(OLD) is None
    assert just_replaced.key_again(token_digest("another's"), ELSEWHERE) == "theirs now"


def test_nothing_that_lasts_can_be_done_in_that_minute():
    """What lasts longer than a sign-in, a plugin's key or a linked commander, needs a sign-in of
    the last minutes. A key is first changed when that is over, so an old one never has it."""
    assert settings.auth_session_rotation_seconds > settings.auth_recent_auth_ttl_seconds + just_replaced.GRACE_SECONDS
