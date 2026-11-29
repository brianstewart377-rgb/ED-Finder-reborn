"""The game's goods for Haul (``v3_vocab.commodity``), kept by the nightly work.

"Haul — design", step 4. The list is ``commodities.csv`` beside this file:
each good's number in the game (the one Spansh's file and the game's market
files use), its symbol (the game's short name in lower case, as the journal
writes it inside ``$..._name;``), its English name and its kind. It was made
from EDDI's table of the game's goods (``DataDefinitions/CommodityDefinition.cs``
and its English names, commit ``a3572ab7``; Apache-2.0, THIRD_PARTY_NOTICES.md),
leaving out the goods EDDI gives only a stand-in number.

Each scoring run (``scores.apply_waiting``) brings the table up to date from
the file where migration 034 is applied: a new good is added, a good whose
name, symbol or kind changed is written again, and a good no longer in the
file is marked not active. Nothing else is touched, so a good the table has
already is not written again. ``construction`` (whether construction sites
ask for the good) is left alone: the nightly markets (step 5) set it.

About 450 rows, in one transaction. If it fails, the scoring run goes on and
reports why.
"""
from __future__ import annotations

import csv
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg

FILE = Path(__file__).with_name("commodities.csv")
TABLE = "v3_vocab.commodity"
NOT_KEPT = "not kept in this database (migration 034 has not been applied)"
_SYMBOL = re.compile(r"[a-z0-9_]+\Z")


@dataclass(frozen=True)
class Good:
    commodity_id: int
    symbol: str
    name: str
    category: str


def read(path: Path = FILE) -> list[Good]:
    """The goods in the file, checked: a number above zero, a lower-case
    symbol, a name and a kind, and no number or symbol twice."""
    goods: list[Good] = []
    with path.open(encoding="utf-8", newline="") as handle:
        rows = csv.DictReader(handle)
        if rows.fieldnames != ["commodity_id", "symbol", "name", "category"]:
            raise ValueError("%s: the columns are not commodity_id, symbol, name, category" % path.name)
        for number, row in enumerate(rows, start=2):
            commodity_id = int(row["commodity_id"])
            symbol, name, category = row["symbol"], row["name"].strip(), row["category"].strip()
            if commodity_id <= 0 or not _SYMBOL.match(symbol) or not name or not category:
                raise ValueError("%s line %d is not a good" % (path.name, number))
            goods.append(Good(commodity_id, symbol, name, category))
    if len({good.commodity_id for good in goods}) != len(goods) or len({good.symbol for good in goods}) != len(goods):
        raise ValueError("%s lists a good twice" % path.name)
    return goods


def available(connection: psycopg.Connection[Any]) -> bool:
    """Whether this database has the table (migration 034)."""
    return connection.execute("SELECT to_regclass(%s) IS NOT NULL", (TABLE,)).fetchone()[0]


@dataclass
class CommoditiesReport:
    """What the nightly scoring did to the commodity list."""

    # Why nothing was done, when nothing was.
    skipped: str | None = None
    in_file: int = 0
    added: int = 0
    changed: int = 0
    no_longer_listed: int = 0

    def as_dict(self) -> dict[str, Any]:
        if self.skipped is not None:
            return {"skipped": self.skipped}
        return {"in_file": self.in_file, "added": self.added, "changed": self.changed,
                "no_longer_listed": self.no_longer_listed}

    def lines(self) -> list[str]:
        if self.skipped is not None:
            return ["Haul's commodity list: " + self.skipped]
        return ["Haul's commodity list: %d goods in the file, %d added, %d changed, %d no longer listed"
                % (self.in_file, self.added, self.changed, self.no_longer_listed)]


def keep(connection: psycopg.Connection[Any], path: Path = FILE) -> CommoditiesReport:
    """Bring the table up to date from the file. ``connection`` must be
    autocommit; the work is one transaction. Any failure is reported, not
    raised, so the scoring run goes on."""
    if not available(connection):
        return CommoditiesReport(skipped=NOT_KEPT)
    try:
        goods = read(path)
    except (OSError, ValueError) as error:
        return CommoditiesReport(skipped="the file could not be read: %s" % error)
    report = CommoditiesReport(in_file=len(goods))
    try:
        with connection.transaction():
            # A symbol that moved to another number would clash on the way
            # in, so the rows whose symbol or number no longer match the file
            # make way first. Their number stays: only the symbol is freed.
            connection.execute(
                "UPDATE v3_vocab.commodity AS c SET symbol = 'old_' || c.commodity_id, active = false "
                "  FROM unnest(%s::bigint[], %s::text[]) AS f(commodity_id, symbol) "
                " WHERE c.symbol = f.symbol AND c.commodity_id <> f.commodity_id",
                ([good.commodity_id for good in goods], [good.symbol for good in goods]))
            rows = connection.execute(
                "INSERT INTO v3_vocab.commodity AS c (commodity_id, symbol, display_name, category, active) "
                "SELECT commodity_id, symbol, display_name, category, true "
                "  FROM unnest(%s::bigint[], %s::text[], %s::text[], %s::text[]) "
                "       AS f(commodity_id, symbol, display_name, category) "
                "ON CONFLICT (commodity_id) DO UPDATE "
                "   SET symbol = excluded.symbol, display_name = excluded.display_name, "
                "       category = excluded.category, active = true "
                " WHERE (c.symbol, c.display_name, c.category, c.active) "
                "       IS DISTINCT FROM (excluded.symbol, excluded.display_name, excluded.category, true) "
                "RETURNING (xmax = 0)",
                ([good.commodity_id for good in goods], [good.symbol for good in goods],
                 [good.name for good in goods], [good.category for good in goods])).fetchall()
            report.added = sum(1 for (inserted,) in rows if inserted)
            report.changed = len(rows) - report.added
            report.no_longer_listed = connection.execute(
                "UPDATE v3_vocab.commodity SET active = false "
                " WHERE active AND NOT (commodity_id = ANY(%s::bigint[]))",
                ([good.commodity_id for good in goods],)).rowcount
    except psycopg.Error as error:
        return CommoditiesReport(skipped="could not be written: %s" % str(error).splitlines()[0])
    return report
