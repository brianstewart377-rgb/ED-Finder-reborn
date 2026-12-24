# ED-Finder: rules for coding agents

**Read `docs/ARCHITECTURE.md` before you change the database, the nightly work, anything on the Pi, Plan's solver, Exobiology, the EDMC plugin or test fixtures, or when you need the reason for a rule.**

## Stack and folders
- `apps/web`: the only frontend. Svelte 5, SvelteKit, TypeScript. Svelte owns the app; the two map libraries only draw. Use the generated API client in `apps/web/src/lib/api/`. Shared TypeScript is in `packages`.
- `apps/api`: Python 3.14, FastAPI, asyncpg. Parameterised SQL only. Python shared with the importer is in `shared_contracts`.
- `apps/importer`: the nightly work. `apps/eddn_v3`: the live EDDN listener. `apps/edmc-plugin`: the plugin members install.
- `sql/v3/migrations`: migrations. `deploy`: scripts that run on the Pi as root, Python standard library only. `tests`: Python tests.

## Commands (run the checks and tests before every push)
- Web, in `apps/web`, Node 24, `pnpm` not `npm`: `pnpm install --frozen-lockfile`, then `pnpm shared:check && pnpm shared:lint && pnpm shared:test && pnpm shared:build && pnpm check && pnpm lint && pnpm format:check && pnpm test && pnpm build`
- Browser journeys, in `apps/web`: `pnpm build && pnpm preview --port 4174` in one terminal, `pnpm test:e2e` in a second.
- Python, in the repo's own folder: `python -m ruff check . && python -m ty check --error-on-warning && python -m pytest -q tests`. Setup and the test database: `README.md`, "Running the Python tests".

## The scale
- 10–20 invite-only users, usually 2–3 at once, on one Raspberry Pi 5 at home. Build for that. Find's facts are kept only within 500 ly of an inhabited system and updated every night; nothing is worked out "on request".
- Only two exceptions: Plan's layout solver, and Exobiology's list within its limits: at most 100 ly, the nearest 10,000 systems, 600 planets, 50 targets, 5 seconds a statement. (A test reads these numbers here.)

## How we work
- Copy, don't rewrite: improve one thing at a time, through a pull request.
- No governance docs, receipts, sign-off ledgers or changelog file.
- Once all of CI is green, merge your own pull request. Answer a Codex review if one appears; don't wait for one.
- A change to the plan (`docs/plan-2026-11-08.pdf`) is said in the PR. A finished step or a new order of work goes into `docs/roadmap.md` in the same PR.
- Keep `CLAUDE.local.md` (never committed) as short notes on the job in progress: the task and its PR, what was decided, what was tried and failed, what waits on the owner at the Pi. Read it after every compact; empty it when the job is done.
- Never commit secrets, passwords, tokens, keys or private `.env` files.
- Never tie a star system, a commander's name or a network address to the owner or any player. Real systems may be test data; never say whose they are.

## The database
- A new or changed table needs the owner's agreement to its design first.
- A migration changes the shape of tables and nothing else: no statement reads or writes millions of rows.
- Changed row contents get a new layout name, and the nightly work rewrites them in small batches.
- A build and its migration must be safe in either order, or the PR says which comes first and why.

## The Pi
- You have no access to it. The owner runs everything there, and applies migrations only after a fresh backup.
- No heavy one-off job where the nightly work can do the same in small pieces.
- One change per restart.
- Fetching a script onto it: the fingerprint check and the swap are one command, so the check cannot be skipped.

## Tests: one job per tool
- Vitest: unit and component. Cypress: user journeys in CI. Playwright: only map recordings on the owner's gaming PC. A test lives in exactly one.
- Fixtures are real data only (one exception, in `docs/ARCHITECTURE.md`).
- Map checks test meaning (star classes differ, markers show), not "some pixels changed".
- Flaky tests are quarantined and fixed, never retried until green.

## Talking to the owner
- Plain, concrete language, no jargon. He needs this exactness; it is not a matter of style.
- Anything to run: the exact command in full, one per block. Never "the same as before".
- Before each block say what it is (a command, a file edit, or text not to be run), which machine it is for and what it should print.
- A read-only check first, before any step that might already be done.
- Nothing that needs Ctrl+C or Ctrl+D. A long job runs in the background (`systemd-run`) and is watched with commands that return.
- Say so plainly when his idea will not work, or when you got something wrong.
- Tell him when it is a good time to compact: once a pull request is merged or a task is finished, before the next starts. Never halfway through a fix or a set of commands on the Pi. Give him the exact `/compact` line, saying what to keep. For an unrelated task, suggest `/clear`.
