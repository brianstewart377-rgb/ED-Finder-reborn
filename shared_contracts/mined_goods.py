"""The mined goods whose price and demand are kept (migration 070), and what counts as wanting one.

The 13 goods that have hotspots in rings, and the seven metals and minerals worth the most that come out of
the same rocks. The cheap ones (indite, bauxite, water and so on) are left out. By the game's own short name, as in
``v3_vocab.commodity``.

Three programs go by this list: the nightly work (spansh_delta/mining_markets.py), the site
(edfinder_api/mining_places.py) and the EDDN listener, which ships without this folder and has the same list written
out (edfinder_observe/market_seen.py). tests/test_mining_markets.py holds the two together.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Final

HOTSPOTS: Final = (
    "alexandrite", "benitoite", "bromellite", "grandidierite", "lowtemperaturediamond", "monazite", "musgravite", "opal",
    "painite", "platinum", "rhodplumsite", "serendibite", "tritium")
WITH_THEM: Final = ("osmium", "gold", "silver", "palladium", "praseodymium", "samarium", "bertrandite")
MINED: Final = (*HOTSPOTS, *WITH_THEM)

# What each way of mining brings, by players' word: cut off the surface with a laser, or blown out of a rock's core.
LASER: Final = (*WITH_THEM, "platinum", "painite", "lowtemperaturediamond", "bromellite", "tritium")
CORE: Final = ("alexandrite", "benitoite", "grandidierite", "monazite", "musgravite", "opal", "rhodplumsite", "serendibite",
               "lowtemperaturediamond", "bromellite", "platinum", "painite")

# The number of each one's hotspots in v3_vocab.signal_type and ring_signal_current, as the galaxy's importer gives them
# (v3_spansh/adapter.py): 101 to 113, in this order.
SIGNAL_TYPES: Final = {101 + place: good for place, good in enumerate(HOTSPOTS)}

# The day the list last changed: stations kept before it are written again by the nightly work.
SINCE: Final = datetime(2027, 1, 1, tzinfo=timezone.utc)

# The game lists a demand of 1 for goods that the station itself sells. That is no demand.
NO_DEMAND: Final = 1
