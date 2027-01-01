# Real lines of mining and selling for merits

Both files hold lines the game wrote in 2026 in a member's journal, used with that member's yes.
Changed in them, so that they name nobody and no place: the system, its number and position, the station and its
number, the powers, the commander's rank, total of merits and time pledged, the system's figures of the week, and the
dates. How far the port is from its star and its landing pads are left out for the same reason. Real and unchanged: the
goods, the tons, the prices, the merits each sale gave, the order of the lines and the seconds between them. Of the journal only
these kinds of lines were taken, and of the mining only its last lines.

`one-run.jsonl`: the end of one mining run and its seven sales, each followed by its `PowerplayMerits` within a second. Every
sale gives 1 merit for about 2,560 credits. One line on the way, `PowerplayRank`, is no merits.

`a-sale-without-merits.jsonl`: three sales one after the other. The one of 2 t of platinum, made one second after another
good's, was never followed by merits, and the next total shows that none came. Nobody knows why.

What a market's own file (`Market.json`) looks like is in `tests/test_plugin_tracker.py`.
