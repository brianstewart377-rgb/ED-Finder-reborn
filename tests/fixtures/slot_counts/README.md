# In-game ground-slot counts

`in_game_slot_counts.csv`: 7,403 bodies in 446 systems. Each has its ground
slots as read in the game's System Architect view (`ground_slots`) and the
body facts the slot rule uses, as Spansh holds them.

From the owner's "Colonization slot analysis" sheet, tab "Body data", on
22 November 2026. Left out: 610 rows Spansh gave no facts for, and 95 rows that
repeat a body. The sheet's "Error correction expedition" tab lists the 86
counts that disagreed with the prediction: 84 were read again in the game, and
81 of those had been entered wrongly.

`tests/test_slot_rule.py` checks the slot rule against every row.

# In-game orbital-slot totals

`orbital_totals.csv`: 370 systems, one row each, with no name and no id:

- `bodies_known`: the stars, planets and moons ED-Finder holds for the system
  (read on the Pi on 2 December 2026);
- `sheet_bodies`: the bodies the sheet lists for it;
- `orbital_slots`: the orbital slots of those listed bodies, added up.

From the same sheet, tab "Body data", as exported on 23 November 2026: 405
systems, of which 398 have every listed body's orbital count. The 370 here
are those of the 398 that `in_game_slot_counts.csv` also has. A body the sheet
lists twice (100 rows, in four systems) is counted once.

ED-Finder holds the same number of bodies as the sheet lists for 341 of them
and more for 29, where the sheet lists only part of the system (under half of
it in 23). It never holds fewer.

`tests/test_find_room.py` checks the orbital-slot range on Find's card
(`apps/api/src/edfinder_api/find_room.py`) against the 341.
