# Fifty real colony ports, and which building goods each had on sale

From Spansh's public station search, read on 22 December 2026 by
`scripts/dev/measure_what_ports_sell.py` (the "later" searches). For each port:
its kind, whether it is in orbit or on the ground, who runs it (the kind of
government), the day its market was read, its economies in points (140 is 1.40;
Spansh's "High Tech" and "Service" are written as Plan writes them, `HighTech`
and `Contraband`), and which of the 55 building goods it had in stock.

No station, system, faction or commander is named, and no market number is
kept. `why` says what each was picked for: every kind of port, a close second
place, level economies, a strong economy in third place, and so on. Within each
of those they were picked at random, before they were tried on the rule.
`tests/test_cpe_goods.py` sets what Plan says beside what each port sold.
