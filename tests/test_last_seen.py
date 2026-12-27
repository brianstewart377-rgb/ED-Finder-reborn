"""A signed-in member's requests do not each write to the database.

Every request goes through the sign-in check, which notes when the session was
last seen: that keeps a session alive, and the owner's page says when somebody
was last here. It is written at most every five minutes (auth.LAST_SEEN_EVERY).
Signing out, running out and the hourly change are in tests/test_invites.py,
with the same real cookies; so is a member who is stopped, who is out at once.

Needs RATINGS_V4_VALIDATION_DATABASE_URL, as those do.
"""
from __future__ import annotations

from edfinder_api.config import settings
from tests.test_invites import (  # noqa: F401
    ALL_BUT_THE_END, AUTH, ONE, a_member, account_of, database, frontier, invites_database, let_time_pass, pg, the_owner,
    through,
)


def row(connection) -> tuple:
    """Where the session's row stands, and which change made or last locked it:
    any write at all to it, a lock among them, shows in one of the three."""
    return connection.execute(
        "SELECT ctid::text, xmin::text, xmax::text FROM v3_identity.session WHERE account_id = %s "
        "AND session_state = 'ACTIVE'", (account_of(connection, ONE),)).fetchone()


def times(connection) -> tuple:
    return connection.execute(
        "SELECT now() - last_seen_at < interval '1 minute', idle_expires_at - last_seen_at = %s * interval '24 hours' "
        "FROM v3_identity.session WHERE account_id = %s AND session_state = 'ACTIVE'",
        (settings.sign_in_unused_days, account_of(connection, ONE))).fetchone()


@pg
def test_requests_close_together_write_nothing_and_a_later_one_does(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        member = await a_member(await the_owner(open_browser), open_browser, ONE)

        async def ask() -> int:
            return (await member.ask("GET", AUTH + "/commanders")).status_code

        before = row(database)
        answers = [await ask() for _ in range(5)]
        same = row(database) == before
        # Four minutes on, still nothing; six minutes on, it is noted, and the
        # time a session may go unused starts again.
        let_time_pass(database, ONE, "4 minutes", *ALL_BUT_THE_END)
        before = row(database)
        answers.append(await ask())
        same = same and row(database) == before
        let_time_pass(database, ONE, "2 minutes", *ALL_BUT_THE_END)
        before = row(database)
        answers.append(await ask())
        return answers, same, row(database) != before, times(database)

    answers, same, noted, now = through(database, frontier, scenario)
    assert answers == [200] * 7
    assert same, "a request wrote to the session's row, or locked it"
    assert noted and now == (True, True)
