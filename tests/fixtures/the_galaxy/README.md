`before_036.json`: what the Pi's database held for the twelve real systems of
`../ratings_v4_sources` before migration 036 dropped Ratings V4's tables.

- `find_rows`: their rows of Find's table (`v3_derived.system_search`).
- `bodies`: what Ratings V4 held for each of their bodies.

Both were written down on 23 December 2026 from what the frozen build code
made of those systems, just before that code was deleted (#421 compares the two
in every table). They are never made again: the nightly work writes Find rows
its own way (`spansh_delta.find_rows`), and `tests/test_find_rows.py` holds that
way to these.
