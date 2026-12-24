"""A clock that a test holds: for the API's code, the EDMC plugin and PostgreSQL.

Nothing waits. ``clock.now`` is the time until the test puts it on. The API reads
the time in two places, and both are given this one:

  * Python: ``datetime.now()`` in every module of the API that is loaded, and the
    seconds that the tracker's answers are kept for. The plugin's parts are handed
    their clocks (``clock.seconds``), as EDMC's are.
  * PostgreSQL: ``now()``, ``transaction_timestamp()`` and the like. A schema of its
    own has functions of those names, and it is looked in before PostgreSQL's own
    (``SEARCH_PATH``). What a column is filled with by itself was settled when its
    table was made, so those are told once more (``hold``).
"""
from __future__ import annotations

import datetime as dt
import sys
from typing import Any

SEARCH_PATH = 'held, pg_catalog, "$user", public'
_CLOCKS = ("now", "transaction_timestamp", "statement_timestamp", "clock_timestamp")

HELD_SQL = """
CREATE SCHEMA held;
CREATE TABLE held.clock (moment timestamptz NOT NULL);
INSERT INTO held.clock VALUES (pg_catalog.now());
""" + "\n".join("CREATE FUNCTION held.%s() RETURNS timestamptz LANGUAGE sql STABLE AS 'SELECT moment FROM held.clock';" % name
                for name in _CLOCKS)
# Every column that is filled with the time by itself.
FILLED_SQL = """
SELECT format('%I.%I', space.nspname, made.relname), field.attname, pg_get_expr(filled.adbin, filled.adrelid)
  FROM pg_attrdef filled
  JOIN pg_class made ON made.oid = filled.adrelid
  JOIN pg_namespace space ON space.oid = made.relnamespace
  JOIN pg_attribute field ON field.attrelid = filled.adrelid AND field.attnum = filled.adnum
 WHERE made.relkind IN ('r', 'p') AND pg_get_expr(filled.adbin, filled.adrelid) ~ '(now|_timestamp)\\(\\)'
"""


class HeldClock:
    def __init__(self, now: dt.datetime):
        self.now = now
        self.database: Any = None

    def seconds(self) -> float:
        return self.now.timestamp()

    def text(self) -> str:
        return self.now.strftime("%Y-%m-%dT%H:%M:%SZ")

    def put(self, now: dt.datetime) -> None:
        self.now = now
        if self.database is not None:
            self.database.execute("UPDATE held.clock SET moment = %s", (now,))

    def on(self, seconds: float) -> None:
        self.put(self.now + dt.timedelta(seconds=seconds))

    def hold(self, connection: Any) -> None:
        """Have this database go by this clock. Call it once, when every table is
        there. Another connection is given ``SEARCH_PATH`` as it opens."""
        connection.execute(HELD_SQL)
        connection.execute("SET search_path = " + SEARCH_PATH)
        for table, column, words in connection.execute(FILLED_SQL).fetchall():
            # The same words now mean the clock's own function.
            connection.execute('ALTER TABLE %s ALTER COLUMN "%s" SET DEFAULT %s'
                               % (table, column, words.replace("pg_catalog.", "")))
        self.database = connection
        self.put(self.now)

    def of_the_api(self, monkeypatch: Any) -> None:
        """Have every module of the API that is loaded go by this clock."""
        clock = self

        class Kind(type):
            def __instancecheck__(cls, one: Any) -> bool:
                return isinstance(one, dt.datetime)

        class Held(dt.datetime, metaclass=Kind):
            @classmethod
            def now(cls, tz: Any = None) -> dt.datetime:
                return clock.now.astimezone(tz) if tz is not None else clock.now.replace(tzinfo=None)

        for name, module in list(sys.modules.items()):
            if name.startswith("edfinder_api") and getattr(module, "datetime", None) is dt.datetime:
                monkeypatch.setattr(module, "datetime", Held)
