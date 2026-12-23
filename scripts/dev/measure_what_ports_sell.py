#!/usr/bin/env python3
"""What real colony ports sell: ask Spansh, and make Plan's table of goods.

    python3 scripts/dev/measure_what_ports_sell.py ask /tmp/ports.jsonl
    python3 scripts/dev/measure_what_ports_sell.py check /tmp/ports.jsonl
    python3 scripts/dev/measure_what_ports_sell.py write /tmp/ports.jsonl

``ask`` puts ``SEARCHES`` to Spansh's public station search, one after another
with a pause between them, and keeps each port's figures: its kind, its
economies, and what is in stock and asked for. No name of a station, system,
faction or commander is kept, and the file stays out of the repository.
``check`` makes the table from the ports read first and tries it on the ports
of the later searches. ``write`` makes ``apps/api/src/edfinder_api/cpe/data/goods.json``
from all of them.

What is said of a port comes from Plan's own engine (cpe/goods.py), so what is
checked here is what a member is told. How the table is made, and what was
found, is in docs/development/what-ports-sell.md.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
import time
import urllib.request
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Sequence
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps/api/src"))

from edfinder_api.cpe.goods import NEVER, SURE, USE_BANDS, goods_from, port_goods  # noqa: E402

OUT = ROOT / "apps/api/src/edfinder_api/cpe/data/goods.json"
GOODS = ROOT / "apps/importer/src/spansh_delta"
SEARCH = "https://spansh.co.uk/api/stations/search"
PAUSE_SECONDS = 20
# The game began to sell beer and wine at farm ports on the ground between 8
# and 10 December 2026, so a market read before that is of another game.
FROM = "2026-12-10"
# Spansh's names for the economies, as Plan writes them. The criminal
# outpost's Contraband is "Service" there.
ECONOMIES = {"High Tech": "HighTech", "Service": "Contraband"}
NAMES = ("Refinery", "Industrial", "HighTech", "Agriculture", "Military", "Extraction", "Tourism",
         "Terraforming", "Contraband")
SMALL, BIG = ["Outpost", "Asteroid base"], ["Coriolis Starport", "Orbis Starport", "Ocellus Starport", "Dodec Starport"]
GROUND = ["Planetary Outpost", "Planetary Port"]
# An economy that makes a good has it on sale at nearly every port where it is
# one of the two strongest; one that makes it now and then, at this share.
NOW_AND_THEN = 0.15
# An economy that uses a good up leaves hardly a port without demand for it.
NO_DEMAND = 0.04
FEWEST = 8


def _of(kinds: Sequence[str], **more: Any) -> dict[str, Any]:
    return {"type": {"value": list(kinds)}, **{key: value for key, value in more.items()}}


def _led_by(*names: str) -> dict[str, Any]:
    return {"value": list(names)}


def _ly(least: int, most: int) -> dict[str, str]:
    return {"min": str(least), "max": str(most)}


def _people(least: int, most: int) -> dict[str, Any]:
    return {"value": [least, most], "comparison": "<=>"}


NEAR, FAR = {"distance": {"direction": "asc"}}, {"distance": {"direction": "desc"}}
OLDEST, NEWEST = {"market_updated_at": {"direction": "asc"}}, {"market_updated_at": {"direction": "desc"}}
# (name, filters, order, how many). The first are by kind, distance and size;
# the "later" ones were asked afterwards, to try the table on.
SEARCHES: tuple[tuple[str, dict[str, Any], dict[str, Any], int], ...] = (
    *((f"newest-{name}", {"primary_economy": _led_by(name)}, NEWEST, 500) for name in (
        "Refinery", "Industrial", "High Tech", "Agriculture", "Military", "Extraction", "Tourism")),
    ("outpost-near", _of(["Outpost"], distance=_ly(0, 250)), NEAR, 400),
    ("outpost-small", _of(["Outpost"], system_population=_people(1, 100_000)), OLDEST, 300),
    ("coriolis-far", _of(["Coriolis Starport"], distance=_ly(300, 2000)), NEAR, 400),
    ("coriolis-small", _of(["Coriolis Starport"], system_population=_people(1, 500_000)), NEAR, 300),
    ("orbis", _of(["Orbis Starport"]), OLDEST, 300),
    ("ocellus", _of(["Ocellus Starport"]), NEAR, 300),
    ("asteroid", _of(["Asteroid base"]), NEAR, 400),
    ("ground-near", _of(["Planetary Outpost"], distance=_ly(0, 200)), NEAR, 400),
    ("ground-small", _of(["Planetary Outpost"], system_population=_people(1, 200_000)), OLDEST, 300),
    ("ground-tier-3", _of(["Planetary Port"]), FAR, 400),
    ("far", _of([*SMALL, *BIG, "Planetary Outpost"], distance=_ly(600, 70_000)), FAR, 400),
    ("outpost-military", _of(["Outpost"], primary_economy=_led_by("Military")), OLDEST, 200),
    ("outpost-high-tech", _of(["Outpost"], primary_economy=_led_by("High Tech")), OLDEST, 200),
    ("outpost-industrial", _of(["Outpost"], primary_economy=_led_by("Industrial")), OLDEST, 200),
    ("many-people", _of([*SMALL, *BIG, "Planetary Outpost"],
                        system_population=_people(1_000_000_000, 100_000_000_000)), OLDEST, 300),
    ("later-ground-refinery", _of(["Planetary Outpost"], primary_economy=_led_by("Refinery")), FAR, 300),
    ("later-ground-farm", _of(GROUND, primary_economy=_led_by("Agriculture")), NEAR, 400),
    ("later-ground-other", _of(GROUND, primary_economy=_led_by(
        "Industrial", "High Tech", "Extraction", "Tourism", "Military")), FAR, 400),
    ("later-dodec", _of(["Dodec Starport"]), FAR, 300),
    ("later-coriolis-refinery", _of(["Coriolis Starport"], primary_economy=_led_by("Refinery")), NEAR, 300),
    ("later-coriolis-farm", _of(["Coriolis Starport"], primary_economy=_led_by("Agriculture", "Tourism")), FAR, 300),
    ("later-coriolis-mining", _of(["Coriolis Starport"], primary_economy=_led_by("Extraction")), NEAR, 300),
    ("later-outpost-middle", _of(["Outpost"], distance=_ly(250, 600)), NEAR, 400),
    ("later-orbis", _of(["Orbis Starport", "Ocellus Starport"]), FAR, 400),
    ("later-asteroid", _of(["Asteroid base"]), FAR, 300),
    ("later-big", _of(BIG), {"market_id": {"direction": "desc"}}, 300),
    ("later-small", _of([*SMALL, "Planetary Outpost"]), {"market_id": {"direction": "desc"}}, 300),
)


def goods_by_symbol() -> dict[str, str]:
    """The 55 goods, by the game's own name, with Spansh's."""
    with (GOODS / "commodities.csv").open(encoding="utf-8") as file:
        names = {row["symbol"]: row["name"] for row in csv.DictReader(file)}
    lines = (GOODS / "construction_goods.txt").read_text(encoding="utf-8").splitlines()
    return {line: names[line] for line in lines if line and not line.startswith("#")}


# -- asking --------------------------------------------------------------------


def kept(record: dict[str, Any], search: str, names: Iterable[str]) -> dict[str, Any]:
    """What is kept of one station: figures only."""
    wanted = {name.lower(): name for name in names}
    return {
        "search": search, "id": record.get("market_id"), "type": record.get("type"),
        "planetary": bool(record.get("is_planetary")), "coordinates": record.get("latitude") is not None,
        "government": record.get("government"), "people": record.get("system_population"),
        "read": (record.get("market_updated_at") or "")[:10],
        "visits": [record.get(key) for key in ("visits_7d", "visits_all_time")],
        "economies": {item["name"]: item["share"] for item in record.get("economies") or []},
        "goods": {wanted[item["commodity"].lower()]: [item.get("supply") or 0, item.get("demand") or 0]
                  for item in record.get("market") or [] if item["commodity"].lower() in wanted},
    }


def ask(path: Path, until: str) -> None:
    names = [("Biowaste" if name == "Bio-waste" else name) for name in goods_by_symbol().values()]
    with path.open("a", encoding="utf-8") as file:
        for number, (search, filters, order, size) in enumerate(SEARCHES):
            if number:
                time.sleep(PAUSE_SECONDS)
            body = {"filters": {"system_is_colonised": {"value": True}, "has_market": {"value": True},
                                "market_updated_at": {"value": [f"{FROM}T00:00:00.000Z", f"{until}T23:59:59.999Z"],
                                                      "comparison": "<=>"}, **filters},
                    "sort": [order], "size": size, "page": 0, "reference_system": "Sol"}
            request = urllib.request.Request(SEARCH, json.dumps(body).encode(), {
                "Content-Type": "application/json", "User-Agent": "station-market-survey/1.0"})
            with urllib.request.urlopen(request, timeout=300) as answer:
                found = json.load(answer).get("results") or []
            for record in found:
                file.write(json.dumps(kept(record, search, names)) + "\n")
            print(f"{search}: {len(found)}", flush=True)


# -- reading -------------------------------------------------------------------


def place_of(record: dict[str, Any]) -> str | None:
    """In orbit or on the ground. Spansh calls some stations in orbit
    planetary: they have no coordinates on the ground, and sell what only a
    port in orbit sells. None where that cannot be told."""
    if "Planetary" not in record["type"]:
        return "orbital"
    if record["type"] == "Planetary Port":
        return "surface"
    if record["coordinates"] is None:
        return None
    return "surface" if record["coordinates"] else "orbital"


def read(path: Path) -> list[dict[str, Any]]:
    """Each port once: finished ones only, read since the game's change."""
    ports: dict[int, dict[str, Any]] = {}
    symbols = {name.lower(): symbol for symbol, name in goods_by_symbol().items()} | {"biowaste": "biowaste"}
    for line in path.read_text(encoding="utf-8").splitlines():
        record = json.loads(line)
        kind = record["type"] or ""
        if (kind not in (*SMALL, *BIG, *GROUND) or record["government"] == "Megaconstruction"
                or record["read"] < FROM or not record["economies"]):
            continue
        place = place_of(record)
        if place is None:
            continue
        stock = {symbols[name.lower()]: amounts for name, amounts in record["goods"].items()}
        economies = {ECONOMIES.get(name, name): share for name, share in record["economies"].items() if share > 0}
        ranked = sorted(economies.values(), reverse=True)
        third = ranked[2] if len(ranked) > 2 else 0
        # The later answer replaces an earlier one: it is the newer reading.
        ports[record["id"]] = {
            **record, "place": place, "economies": economies, "third": third,
            "top": {name for name, share in sorted(economies.items(), key=lambda item: (-item[1], item[0]))[:2]
                    if share > third},
            "sold": {symbol for symbol, (supply, _) in stock.items() if supply > 0},
            "wanted": {symbol for symbol, (_, demand) in stock.items() if demand > 1},
        }
    return list(ports.values())


# -- the table -----------------------------------------------------------------


def _seen(ports: Iterable[dict[str, Any]], good: str) -> list[int]:
    listed = list(ports)
    return [sum(good in port["sold"] for port in listed), len(listed)]


def _rule(ports: list[dict[str, Any]], good: str) -> dict[str, Any]:
    makers: dict[str, list[int]] = {}
    # Who makes it for certain, then who else makes it where none of those is.
    for sure in (True, False):
        known = set(makers)
        for name in NAMES:
            if name in known:
                continue
            seen = _seen((port for port in ports if name in port["top"] and not known & set(port["economies"])), good)
            if seen[1] >= FEWEST and seen[0] / seen[1] >= (SURE if sure else NOW_AND_THEN):
                makers[name] = seen
        if not sure:
            # Of those, only the ones no other of them explains.
            for name in sorted(set(makers) - known, key=lambda item: makers[item][0] / makers[item][1]):
                others = set(makers) - {name}
                seen = _seen((port for port in ports if name in port["top"] and not others & set(port["economies"])),
                             good)
                if seen[1] < FEWEST or seen[0] / seen[1] < NOW_AND_THEN:
                    del makers[name]
                else:
                    makers[name] = seen
    whole = {name for name, seen in makers.items() if seen[0] / seen[1] >= SURE}
    idle = [port for port in ports if not set(makers) & set(port["economies"])]
    users = []
    for name in NAMES:
        there = [port for port in idle if name in port["economies"]]
        if (name not in makers and len(there) >= FEWEST
                and sum(good not in port["wanted"] for port in there) / len(there) <= NO_DEMAND):
            users.append(name)
    unused, used = [0, 0], [[0, 0] for _ in range(len(USE_BANDS) + 1)]
    for port in ports:
        there = port["economies"]
        mine = [name for name in makers if name in there]
        if not (whole or set(makers)) & set(mine) or set(mine) & port["top"] or any(there[name] == port["third"] > 0 and (
                len(port["top"]) < 2) for name in mine):
            continue
        weight = sum(there[name] for name in users if name in there) / sum(there[name] for name in mine)
        box = unused if not weight else used[sum(weight >= edge for edge in USE_BANDS)]
        box[0] += good in port["sold"]
        box[1] += 1
    return {"made_by": makers, "used_by": users, "unused": unused, "used": used}


def table(ports: list[dict[str, Any]]) -> dict[str, Any]:
    goods = {}
    for good in goods_by_symbol():
        entry: dict[str, Any] = {}
        # A good only some governments allow: never sold under any other.
        under = defaultdict(list)
        for port in ports:
            under[port["government"]].append(port)
        rates = {name: _seen(there, good) for name, there in under.items() if len(there) >= 20}
        allowed = sorted(name for name, seen in rates.items() if seen[0] / seen[1] > NEVER)
        legal = ports
        if allowed and len(allowed) <= len(rates) // 2:
            entry["only_under"] = allowed
            legal = [port for port in ports if port["government"] in allowed]
        for place in ("orbital", "surface"):
            entry[place] = _rule([port for port in legal if port["place"] == place], good)
        goods[good] = entry
    return goods


def said(ports: list[dict[str, Any]], goods: dict[str, Any]) -> dict[str, list[int]]:
    """What Plan would say of these ports' goods, and how often it was on sale."""
    rules = goods_from({"goods": goods})
    counts: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for port in ports:
        found = port_goods([(name, share / 100) for name, share in port["economies"].items()], port["place"], rules)
        for symbol, good in found.goods.items():
            box = counts[good.word]
            box[0] += symbol in port["sold"]
            box[1] += 1
    return {word: counts[word] for word in ("sells", "perhaps", "too_close", "no")}


def _line(seen: Sequence[int]) -> str:
    return f"{seen[0]:>7,} of {seen[1]:>7,}  {100 * seen[0] / seen[1]:6.2f}%" if seen[1] else "none"


def check(ports: list[dict[str, Any]]) -> dict[str, list[int]]:
    """The table from the first searches, tried on the ports of the later ones."""
    later = [port for port in ports if port["search"].startswith("later-")]
    first = [port for port in ports if not port["search"].startswith("later-")]
    counts = said(later, table(first))
    print(f"Made from {len(first):,} ports, tried on {len(later):,} others:")
    for word, seen in counts.items():
        print(f"  {word:<10}{_line(seen)}")
    return counts


def breakdown(ports: list[dict[str, Any]], goods: dict[str, Any]) -> None:
    """Where the first rule might fail: by kind of port, people and lead."""
    def two_strongest(there: list[dict[str, Any]]) -> list[int]:
        counts = [0, 0]
        for port in there:
            for symbol, entry in goods.items():
                made_by = entry[port["place"]]["made_by"]
                if not entry.get("only_under") and any(
                        made_by[name][0] / made_by[name][1] >= SURE for name in port["top"] if name in made_by):
                    counts[0] += symbol in port["sold"]
                    counts[1] += 1
        return counts

    def by(title: str, key: Callable[[dict[str, Any]], Any]) -> None:
        groups = defaultdict(list)
        for port in ports:
            groups[key(port)].append(port)
        print(title)
        for name in sorted((name for name in groups if name is not None), key=str):
            print(f"  {name!s:<28}{len(groups[name]):>6,} ports  {_line(two_strongest(groups[name]))}")

    def lead(port: dict[str, Any]) -> str | None:
        ranked = sorted(port["economies"].values(), reverse=True)
        if len(ranked) < 3 or ranked[1] == ranked[2]:
            return None
        ahead = ranked[1] - ranked[2]
        return next(name for most, name in ((5, "a: 5 or less"), (10, "b: 6 to 10"), (25, "c: 11 to 25"),
                                            (50, "d: 26 to 50"), (1e9, "e: more than 50")) if ahead <= most)

    print("Goods of a port's two strongest economies, on sale:")
    by("By kind of port", lambda port: port["type"])
    by("In orbit or on the ground", lambda port: port["place"])
    by("By people in the system, digits", lambda port: f"{len(str(port['people'] or 0)):>2}")
    by("By how far the second is ahead of the third", lead)
    by("Spansh first saw it within 7 days", lambda port: bool(port["visits"][0]) and port["visits"][0] == port["visits"][1])


def write(ports: list[dict[str, Any]]) -> None:
    goods = table(ports)
    data = {
        "release": "goods-1",
        "read": {"first": min(port["read"] for port in ports), "last": max(port["read"] for port in ports),
                 "ports": len(ports), **Counter(port["place"] for port in ports)},
        "source": "Spansh station search (https://spansh.co.uk), finished ports in colonised systems. "
                  "Made by scripts/dev/measure_what_ports_sell.py; see docs/development/what-ports-sell.md.",
        "tried": check(ports),
        "goods": goods,
    }
    lines = json.dumps({key: value for key, value in data.items() if key != "goods"}, indent=2)[:-2]
    rows = ",\n".join(f"    {json.dumps(good)}: {json.dumps(entry)}" for good, entry in goods.items())
    OUT.write_text(f"{lines},\n  \"goods\": {{\n{rows}\n  }}\n}}\n", encoding="utf-8")
    breakdown(ports, goods)
    print(f"Wrote {OUT}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("what", choices=("ask", "check", "write"))
    parser.add_argument("file", type=Path)
    parser.add_argument("--until", default=time.strftime("%Y-%m-%d", time.gmtime()))
    given = parser.parse_args()
    if given.what == "ask":
        ask(given.file, given.until)
        return 0
    ports = read(given.file)
    if given.what == "write":
        write(ports)
    else:
        check(ports)
        breakdown(ports, table(ports))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
