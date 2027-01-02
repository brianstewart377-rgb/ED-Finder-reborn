# The look: Steel and HUD

The site has one layout and one set of parts, in two looks. The switch in the
header, **Steel | HUD**, changes colours, metal, corners, buttons, gauges,
lettering and the logo. It never moves anything.

## How it works

- `apps/web/src/app.css` starts with two blocks of names and values ("tokens").
  `:root` is Steel, and what a page shows before anyone has chosen.
  `:root[data-look='hud']` gives the same names their HUD values.
- `apps/web/src/app.html` puts the kept look on `<html>` before anything is
  drawn, so the other one never flashes past. `lib/look/look.ts` keeps it from
  then on, in every open tab. It is kept in this browser only
  (`ed-finder:look:v1`).
- Below the tokens, `app.css` paints the shared parts from them: frames, keys,
  switches, tabs, fields. A page that uses those classes, or the components
  below, has both looks with nothing more to do.

## Rules

1. **No colour outside the tokens.** A test reads every component and fails on
   a `#...`, `rgb()`, `white` or `black`.
2. **No component asks which look is on.** If the two must differ, that is a new
   token with two values. Where they need different drawings (the logo, a
   gauge), both are in the page and a token shows one.
3. **Nothing may move between the looks.** A width, height or gap is never a
   HUD value of its own.
4. **Words can be read**: 4.5 to 1 against anything they stand on, 3 to 1 for
   large numbers. `lib/look/tokens.test.ts` works it out from `app.css`; add a
   pair there for a new kind of surface.
5. **It runs beside the game.** Nothing moves by itself, no blur, no filter over
   a large area. Movement answers a press, and stops for anyone who has asked
   their computer for less of it.
6. **A key is called by the words on it.** Where a key needs a longer name for a
   screen reader, that name has the words on the key in it, in their order, and
   what it adds comes after them: "Put back Test Site", "0/1 orbital slots used
   on 3 a". Someone who speaks to their computer says what they see. The
   journeys check it.
7. **An orange bar is how much is done**: delivered, built. Figures that are only
   compared stand beside each other without one, or with a legend that says what
   the bar is. One full bar cannot mean "all there" on Haul and "nothing yet" on
   Now.

## Which token

| For                              | Use                                                                     |
| -------------------------------- | ----------------------------------------------------------------------- |
| A solid colour behind words      | `--panel`, `--panel-raised`, `--panel-sunken`                           |
| A whole background               | the `...-face` names: `--frame-face`, `--plate-face`, `--well-face`     |
| Words                            | `--text`, `--text-muted`; on metal `--text-on-plate`                    |
| A page's name, a panel's name    | `--title`, `--heading`; on metal `--heading-on-plate`                   |
| A system's or a body's name      | `--name`: white in both, so that names and figures are told apart       |
| Lit, chosen, a link              | `--accent`, `--neon`, `--neon-hi`, `--neon-soft`                        |
| Good, careful, bad               | `--ok`, `--warn`, `--danger`; a filled alarm is `--alarm` or `--hazard` |
| A build, in its economy's colour | the `--build-...` names, on the tile (`plan/BuildTile.svelte`)          |
| The line planets stand on        | `--rail-face`, `--rail-tick`, `--shadow-rail`                           |
| A sign of the map's views        | the `--mark-...` names; its shape is in `galaxy-map/marks/signs.ts`     |
| Corners                          | a `--radius-...` and, for a cut corner, the `--shape-...` beside it     |
| Headings, menus, large numbers   | `--font-hud`                                                            |

In HUD a figure inside a gauge's ring is white, as names are; every other
figure is orange or amber.

`corner-shape` cuts HUD's corners. A browser that does not know it shows small
round corners instead.

## The parts (`apps/web/src/lib/components/kit`)

| Part                   | What it is                                                                     |
| ---------------------- | ------------------------------------------------------------------------------ |
| `PageHeader`           | The top of a page: name, facts, switches, and its one main action at the right |
| `Panel`                | A frame round a dark screen; `sunk` is a screen inside a frame                 |
| `Key`                  | A button, or a link that looks like one: `main`, `quiet`, `danger`             |
| `Switch`               | A choice of a few, side by side; with addresses, a way between pages           |
| `Field`, `Select`      | A box to fill in or choose from, with its name above                           |
| `Badge`                | A word that says how something stands: plain, `good`, `quiet`, `bad`           |
| `Gauge`                | One figure on an instrument: a `level`, or a `balance` either side of nothing  |
| `StatBar`, `BigNumber` | One line to compare by; the figure a panel is about                            |
| `SystemName`           | A system's name with its copy button                                           |
| `Nothing`              | Nothing is here, a sign-in is wanted, or no answer came: always this frame     |
| `ask()`                | A question that has to be answered first, in place of the browser's grey box   |
| `Grip`                 | The handle of a row that is moved by hand (`rows-by-hand.svelte.ts`)           |

Ask only where Undo cannot bring it back: otherwise do it, and say so with the
way back beside it.

A `title="..."` is shown by `kit/Hints.svelte`, once for the whole site: when the
mouse rests on it, when the keyboard gets there, and when a finger stays on it.
Write the title and nothing else. A word that wants explaining is a `Term`,
which has a mark that says so.

The side panel (`components/SidePanel.svelte`) and the explained word
(`explore/Term.svelte`) are part of the kit too. The shared classes
(`primary-button`, `secondary-button`, `quiet-button`, `kit-pill`, `panel`,
`plan-pane`) wear the same paint.

What a word means is written once, in `lib/words/glossary.ts`: `<Term of="t2" />`
puts it on the word, and "What the words mean" at the foot of every page lists
them all. A `help` of its own is for what only that place knows (a date, a hold).

Find and Exobiology share four more, in `lib/features/explore`: `SearchStage`
(the search at the left, what it found beside it; on a phone the search folds
into one line once it has found something), `SystemTile` in a `FoundList`
(one system, with its star, its gauge and its keys; the best one is large) and
`AmongThese` (the ones to look at first).
