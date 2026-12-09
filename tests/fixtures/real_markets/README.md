# Five real systems, with the markets the game shows for their finished ports

`markets.json` holds five real, colonised systems. For each one it has the
bodies that carry a build (and their parents), the finished builds, the
system's reserve level, and the economy figures of every finished port that has
a market, as the game showed them (hundredths: 140 is 1.40).
`tests/test_cpe_real_markets.py` works each system out with Plan's engine and
sets every figure beside the game's.

- **Body facts** (class, parents, tidal lock, volcanism, terraformable, signals,
  rings, reserve): Raven Colonial's public record of each system, read on
  9 December 2026.
- **Finished builds**: the same record, turned into facilities by the page's own
  Import from Raven table (`BUILD_TYPES` in
  `apps/web/src/lib/features/plan/raven-import.ts`).
- **Market figures**: Spansh's record of each port, which Raven's record points
  to by market number. Only figures read from 1 August 2026 are kept, which is
  after the game fixed the terraformable boost to Agriculture. The reads run from
  4 August to 8 December 2026.

There are no site names and no commander names in the file, and nothing here
says whose systems they are.

The five were chosen because every figure matches. They are not a sample: in the
42 systems read in the same sweep, about 88 in 100 figures match (the rest are
set out in `docs/development/p2-rulebook-evidence.md`). All five have pristine
reserves. They hold the cases the rulebook release `edfinder.2` changed, and the
test fails if either change is switched off:

- a terraformable body's Agriculture: a Coriolis at 980, one at 180, and a
  planetary civilian outpost at 225;
- the planetary Industrial and Scientific outposts, the orbital Scientific
  outposts and the Asteroid Base, each with the system's reserve level and
  their body's boosts.
