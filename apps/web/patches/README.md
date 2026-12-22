# Changes we make to packages

pnpm applies these when it installs (`patchedDependencies` in
`pnpm-workspace.yaml`). A patch is for one exact version: when the package is
updated the install stops until the patch is made again or dropped.

- **`@elite-dangerous-almanac/galaxy-map@0.7.1`** (22 December 2026): the
  region borders and their names were only drawn within 30,000 light years, and
  the map opens at 60,000, so they were missing at first and appeared part of
  the way in. They are now full up to 70,000 light years and gone at 90,000.
  Two numbers, and nothing else. The package's licence (PolyForm Noncommercial
  1.0.0) allows changes for a noncommercial purpose; its notices stay as they
  are.
