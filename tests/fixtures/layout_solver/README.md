# Three real systems, as the Plan page hands them to its engine

Each file is one real, colonised system in the shape of the Plan page's
evaluation request (`PlanRequestV1`), for the layout solver's tests
(`tests/test_layout_solver.py`):

- `cats-paw-sector-hr-w-d1-4.json`: Cat's Paw Sector HR-W d1-4 (62 stars,
  planets and moons; 50 sites: 7 complete, 4 building, 39 planned);
- `praea-euq-wv-w-b2-2.json`: Praea Euq WV-W b2-2 (42 stars, planets and
  moons and two asteroid belts; 50 sites: 20 complete, 5 building, 24 planned,
  1 demolished). Its standing sites earn fewer T3 points than its big ports
  cost, so its T3 points are below zero before anything new is built;
- `col-359-sector-ba-x-c2-7.json`: Col 359 Sector BA-X c2-7 (12 stars, planets
  and moons; 5 sites, all complete). Its one moon to land on is full, with the
  only military settlement and the only extraction settlement of the system.

## What is in a file

- `plan`: the system, its bodies (with barycentres, as the page sends them),
  its sites and its reserve, exactly as the page's own code builds the request
  (`toPlanRequest` in `apps/web/src/lib/features/plan/model.ts`).
- `surface_predictions`: the page's own ground-slot prediction for each body
  that can be landed on. In the first two every such body also has a count read
  in the game, so `predicted_surface_slots` (the bodies whose count in `plan`
  is a prediction) is empty; a test that needs predicted counts swaps them in.
  The prediction and the count read in the game agree for 64 of the 66 bodies.
- `body_names`: each body's short name ("3 a"), for reading a test.

There are no site names and no commander names in them, and nothing here says
whose systems they are.

## Where the facts come from

(Of the first two. All of the third, bodies too, is as Raven Colonial's public
record of the system listed it in December 2026, put into the page's shape;
it has no `surface_predictions`.)

- **Body facts** (class, parents, tidal lock, volcanism, signals, rings, belts,
  reserve): Spansh's record of each system, fetched on 7 December 2026, put
  through this repository's own galaxy update into PostgreSQL 18 with every
  migration applied, and read back by the Plan page's own route
  (`bodies` in `apps/api/src/edfinder_api/routers/plan.py`), at commit `94df02c`.
- **Slot counts and sites**: as Raven Colonial's public record of each system
  listed them on 7 December 2026, turned into the page's facilities and
  statuses by the page's own Import from Raven table
  (`BUILD_TYPES` in `apps/web/src/lib/features/plan/raven-import.ts`) and
  matched to bodies by name, as the page does. Two sites of Raven's plain
  build type `asteroid`, which that table does not list, are asteroid bases.
  Site ids are numbered in Raven's order; the first is the primary port.

`tests/test_layout_solver.py` checks, for each file, that Plan's engine gives
the points this file's sites are known to come to.
