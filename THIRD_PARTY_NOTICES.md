# Third-Party Notices

The machine-readable per-file rights chain is maintained in
[`assets/PROVENANCE.json`](assets/PROVENANCE.json). This notice does not apply a
repository or software license to third-party media beyond the grant stated by
that media's source.

## Coalsack background images

The following bundled files are resized and/or recompressed derivatives of
ESO image `eso1539c`, **Wide-field view of part of the Coalsack Nebula**:

- `frontend/public/bg/coalsack-1600.jpg`
- `frontend/public/bg/coalsack-2560.jpg`

Source: <https://www.eso.org/public/images/eso1539c/>

License: [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/)

Required credit (retained unaltered from the source):

> ESO/Digitized Sky Survey 2. Acknowledgment: Davide De Martin

The source page, the JPEGs' retained EXIF description, and
[ESO's reuse terms](https://www.eso.org/public/outreach/copyright/) were
verified on 2026-08-12. ESO permits adaptation and commercial reuse under CC
BY 4.0 when the full credit remains clear, visible, and associated with the
image. The material must not be presented as an ESO endorsement. These are
real astronomical survey images and are not derived from Frontier game media.

## Web fonts

The site serves its own copies of three fonts from `apps/web/static/fonts/`, and
asks no other server for any. All three are under the **SIL Open Font License,
Version 1.1 (OFL-1.1)**; each licence text is served beside its font.

- **Inter** (`Inter-latin.woff2`), for reading. Copyright 2016 The Inter Project
  Authors (<https://github.com/rsms/inter>). Cut down to the letters the site
  uses and to weights 400 to 750, from `@fontsource-variable/inter` 5.3.2.
  Licence: `OFL-Inter.txt`.
- **Saira Semi Condensed** (`SairaSemiCondensed-SemiBold.woff2` and `-Bold.woff2`),
  the Steel look's headings. Copyright 2016 The Saira Project Authors
  (omnibus.type@gmail.com), with reserved font name "Saira". Packed as WOFF2,
  otherwise unchanged. Licence: `OFL-SairaSemiCondensed.txt`.
- **Chakra Petch** (`ChakraPetch-SemiBold.woff2` and `-Bold.woff2`), the HUD look's
  headings. Copyright 2018 The Chakra Petch Project Authors
  (<https://github.com/m4rc1e/Chakra-Petch.git>). The Latin files of
  `@fontsource/chakra-petch` 5.3.1, unchanged. Licence: `OFL-ChakraPetch.txt`.

The site's logos, its two tab icons and the brushed-metal picture are
ED-Finder's own work. The letters of the logos were drawn for the site and are
not set in any font.

## Pictures in My codex

No picture of the codex is bundled with ED-Finder or in this repository. An
installation fetches players' screenshots from the reference of the Canonn Research
Group (<https://canonn.science>) by itself and keeps small copies for its members
(`deploy/codex_pictures.py`). The Canonn Research Group said in December 2026 that they
may be used with credit. Beside each stands: "Picture: CMDR <name>, Canonn Research Group".
What they show is from Elite Dangerous, and is used under Frontier Developments'
rules for non-commercial use.

## EDAssets

No EDAssets media file is currently bundled or copied into ED-Finder. EDAssets
has been inspected only as a discovery and provenance catalogue:

- Site: <https://edassets.org/#/about>
- Repository: <https://github.com/Venefilyn/EDAssets>

The EDAssets repository's MIT license applies to its licensed repository code;
it is not a blanket license for all catalogued media. EDAssets' statement that
its own project was created with Frontier permission is site-specific and is
not transferable permission for ED-Finder. Any future EDAssets-sourced file
requires its own source URL, named creator credit, media license or written
grant, Frontier-derived flag, and approval record before it is added.

## Elite Dangerous Colonization Mega Guide

`docs/reference/colonisation/sources/mega-guide-v2.3.0/mega-guide-v2.3.0.txt`
is an unmodified text extraction (images omitted) of the **Elite Dangerous
Colonization Mega Guide**, version 2.3.0 (2.4.0 WIP), written by CMDR Mechan
with input from dozens of CMDRs, and released through the Frontier Forums
thread
[Colonization Mega Guide](https://forums.frontier.co.uk/threads/colonization-mega-guide-v1-0b-released.638126/).
It is redistributed under the guide's licence,
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); any adaptation
must be shared under the same licence. The guide states:

> This Elite Dangerous Colonization Mega Guide was created using assets and
> imagery from Elite Dangerous, with the permission of Frontier Developments
> plc, for non-commercial purposes. It is not endorsed by nor reflects the views
> or opinions of Frontier Developments and no employee of Frontier Developments
> was involved in the making of it. This guide is made available to you under
> CC BY-SA 4.0.

No Frontier assets or imagery from the guide are committed. The text is held as
reference material within ED-Finder's Frontier noncommercial fan-project
posture because it describes Elite Dangerous game mechanics. Attribution,
checksums and extraction details are in the folder's `README.md`.

## CRE rulebook

`apps/api/src/edfinder_api/cpe/data/rulebook.json` is the repository owner's colonisation
rulebook, copied from the Colonisation Research Engine release
`cre-knowledge-v0.5.0`. On 22 November 2026 one rule condition was added here
by the owner's decision, and its release tag became
`cre-knowledge-v0.5.0+edfinder.1`. On 9 December 2026 a second set of changes
was made here by the owner's decision, with their evidence
(`docs/development/p2-rulebook-evidence.md`), and its release tag became
`cre-knowledge-v0.5.0+edfinder.2`. On 22 December 2026 the wording about the first
starport's weighting was brought up to date (Plan offers it as an experimental
option); no figure and no release tag changed. A third set of changes, measured on
real colonies (`docs/development/rulebook-real-colonies.md`), made its release tag
`cre-knowledge-v0.5.0+edfinder.3`. A fourth, measured on farms
(`docs/development/rulebook-landable-and-locks.md`), made it
`cre-knowledge-v0.5.0+edfinder.4`. It quotes short passages from the
**Elite Dangerous Colonization Mega Guide** (CMDR Mechan and contributing CMDRs,
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); see the section
above) and from Frontier Developments' update notes, and it describes Elite
Dangerous game mechanics. The quoted guide passages stay under CC BY-SA 4.0. The
file is held as reference data within ED-Finder's Frontier noncommercial
fan-project posture and is not endorsed by Frontier Developments. Its checksum is in
its entry in `assets/PROVENANCE.json`.

## The guide's table of economy compatibilities, on Find's cards

`apps/api/src/edfinder_api/find_card.py` holds, as data, the "Summary table of
compatibilities" from page 72 of the **Elite Dangerous Colonization Mega Guide**
version 2.3.0 (CMDR Mechan and contributing CMDRs,
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); see the section
above): for each two economies, which of the guide's four colours their cell
has. The table is made of coloured cells with no words in them, so it was read
cell by cell from the guide's own document on 2 December 2026. Find's cards show
it for economies in third place or lower, as the guide does, with the guide's
own note that the colours are its authors' best assessment. The same file cites
guide pages for the notes a card carries. The table's content stays under
CC BY-SA 4.0.

## Frontier Developments fan-media boundary

Frontier's [official Elite Dangerous media guidance](https://customersupport.frontier.co.uk/hc/en-us/articles/4404292442642-How-can-I-use-Elite-Dangerous-media)
covers specified fan and community uses for noncommercial purposes, requires
clear attribution to Frontier Developments plc, prohibits misleading use or
implied endorsement, and requires advance permission for promotional or
commercial use.

ED-Finder uses Frontier-derived region names and geometry only under that
noncommercial fan-media posture and displays Frontier's preferred long-form
community-site attribution. This permission does not replace the rights or
credit of any other per-file creator. Every Frontier-derived file must retain a
separate rights chain, and no such file is approved for commercial use without
a recorded written commercial grant from Frontier and every other rights
holder.

## EliteDangerousRegionMap

The galaxy map library's region lookup (see "Almanac Galaxy-Map" below) derives from
[`klightspeed/EliteDangerousRegionMap`](https://github.com/klightspeed/EliteDangerousRegionMap).
ED-Finder's own copy of that lookup and its region grid, which the old importer
used, was removed with it in November 2026; this notice is kept for the library's.

MIT License

Copyright (c) 2020 Ben Peddell

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

This notice records the upstream software license. It does not make a claim
about separate rights that may apply to Elite Dangerous names or game-derived
geometry.

## Home page background (Elite Dangerous screenshot)

The home page background uses two resized WebP derivatives of an Elite Dangerous
in-game screenshot of a black hole, taken by the ED-Finder owner, who has given
permission for ED-Finder to use it:

- `apps/web/static/assets/home-hero-black-hole-1920.webp`
- `apps/web/static/assets/home-hero-black-hole-960.webp`

Required credit:

> ED-Finder was created using assets and imagery from Elite Dangerous, with the
> permission of Frontier Developments plc, for non-commercial purposes. It is not
> endorsed by nor reflects the views or opinions of Frontier Developments and no
> employee of Frontier Developments was involved in the making of it.

Frontier's [Elite Dangerous media guidance](https://customersupport.frontier.co.uk/hc/en-us/articles/4404292442642-How-can-I-use-Elite-Dangerous-media)
permits community fan use for noncommercial purposes only. The owner's
permission covers ED-Finder's use of the screenshot; because it shows Elite
Dangerous imagery, these files stay recorded as noncommercial-only and are not
approved for promotional or commercial use.

## Cosmos, and Pixel Planets

The System Map (`apps/web/src/lib/system-map/`) draws its planets and stars
with [Cosmos](https://github.com/Eluvade/cosmos) by Eluvade
(`@eluvade/cosmos` 1.3.0, an npm dependency of `apps/web`), used with the
author's agreement. Cosmos's planet shaders are ported from Deep-Fold's
[Pixel Planets](https://github.com/Deep-Fold/PixelPlanets). Both are under the
MIT License. Their licence texts are served beside the site, at
`/licences/cosmos-LICENSE.txt` and `/licences/pixel-planets-LICENSE.txt`
(`apps/web/static/licences/`), and the map's legend links to them.

Cosmos: Copyright (c) 2026 Eluvade. Pixel Planets: Copyright (c) 2020
Deep-Fold. The pictures are drawn by these programs from each body's class;
they are illustrations, not pictures of the real surface or Frontier media.

## Almanac Galaxy-Map

The galaxy map on Explore (`apps/web/src/lib/galaxy-map/`) is
[Galaxy-Map](https://github.com/Elite-Dangerous-Almanac/Galaxy-Map) by the
Elite Dangerous Almanac project (`@elite-dangerous-almanac/galaxy-map` 0.7.1, an
npm dependency of `apps/web`), used as published but for two numbers: how far out
the region borders are drawn (`apps/web/patches/README.md`). It is under the
**PolyForm Noncommercial License 1.0.0**, which allows noncommercial use only
and requires this line to be passed on with it:

> Required Notice: Copyright 2026 Dark Session (https://github.com/Elite-Dangerous-Almanac/Galaxy-Map)

The page shows that line beside the map, with links to the licence and to the
library's own third-party notices. ED-Finder is a noncommercial, invite-only
fan project; a commercial use would need new permission from the licensor and
from every holder the library's notices name.

The names of nebulae in the map's Exploring view are the library's own, read in the
browser from the file it draws them from (`galaxy-map/nebula-names.ts`). No copy of them
is in this repository.

The library draws the game's galaxy: its nebula art, galaxy pictures and marker
shapes are Frontier Developments plc's, used by the library under Frontier's
noncommercial media rules (see "Frontier Developments fan-media boundary"
above). It bundles the Chakra Petch and IBM Plex Mono fonts (SIL Open Font
License 1.1) for its own panels, and its region lookup comes from
EliteDangerousRegionMap (MIT; see the section above).

It depends on `@elite-dangerous-almanac/core` 0.2.16 (MIT, Copyright 2026 Elite
Dangerous Community) and `gl-matrix` 3.4.4 (MIT). The licence texts and notices
of all three are served beside the site, copied unchanged from the installed
packages (`apps/web/static/licences/`):

- `/licences/galaxy-map-LICENSE.txt`
- `/licences/galaxy-map-THIRD_PARTY_NOTICES.txt`
- `/licences/almanac-core-LICENSE.txt`
- `/licences/almanac-core-THIRD_PARTY_NOTICES.txt`
- `/licences/gl-matrix-LICENSE.txt`

A test compares each of these with the package's own file, so a version change
that alters a licence or notice fails until the copy is renewed.

## EDDI sample journal lines

`tests/fixtures/haul/eddi-colonisation-samples.jsonl` holds five journal lines
copied unchanged from the sample lines in the source of
[EDDI](https://github.com/EDCD/EDDI) (`Events/ColonisationContributionEvent.cs`
and `Events/ColonisationConstructionDepotEvent.cs`, commit
`a3572ab7a3a541c4b1834738d1d85c6f69dd4202`). They are used only as test data.
`tests/fixtures/haul/eddi-loadout-samples.jsonl` holds two `Loadout` lines from
EDDI's `Tests/ShipMonitorTests.cs` at the same commit, also only as test data, and
`tests/fixtures/haul/eddi-fighter-loadout.jsonl` the `Loadout` line in EDDI's
`Tests/Properties/fighterLoadout.json`.
`tests/fixtures/haul/eddi-carrier-whereabouts.jsonl` holds five lines about a fleet
carrier from its `Events` and `Tests/JournalMonitorTests.cs` at that commit, with the
carrier's number and call sign replaced, also only as test data.
`tests/fixtures/eddn_bodies/eddi-journal-samples.jsonl` holds sixteen lines about
planets and species from EDDI's `Events` and `Tests/JournalMonitorTests.cs` at commit
`1b927c6d9e15120749ce0347483c5e3c74f480a5`, also only as test data.
`tests/fixtures/journal/eddi-journal-samples.jsonl` holds three lines (two sales and a
step onto a planet) and `tests/fixtures/journal/eddi-sales-scans-and-deaths.jsonl` eight
(sales, scans, a death and two ways back) from EDDI's `Events` and `Tests` at the same
commit, also only as test data.

License: [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0),
as stated in EDDI's `LICENSE.md`. Copyright EDDI's contributors.

## EDDI's lists of what the codex can log

`apps/api/src/edfinder_api/exobiology/codex_species.json`, every species with its
colours, and every kind of geology, star, planet, Guardian and Thargoid thing, was made
from [EDDI](https://github.com/EDCD/EDDI)'s `DataDefinitions/OrganicVariant.cs`,
`OrganicSpecies.cs`, `CodexGeologyOrAnomoly.cs`, `CodexStellarBody.cs`,
`CodexCivilizationGuardian.cs` and `CodexCivilizationThargoid.cs` and their `.resx` files,
at commit `1b927c6d9e15120749ce0347483c5e3c74f480a5`. Only the codes, names and groups
are taken, and lower case, order, hues and the names of planets are changed. EDDI's rules
and regions for where a species grows are not taken.

License: [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0),
as stated in EDDI's `LICENSE.md`. Copyright EDDI's contributors.

## Canonn's codex reference

23 colours of life and four Thargoid entries in
`apps/api/src/edfinder_api/exobiology/codex_species.json`, listed there under
`from_canonn`, are from the codex reference of
[Canonn](https://canonn.science), the players' group that studies the codex
(<https://us-central1-canonn-api-236217.cloudfunctions.net/query/codex/ref>, read on
25 December 2026). EDDI's lists do not have them. Their codes and names are taken.

`apps/api/src/edfinder_api/exobiology/codex_regions.json` says in which of the galaxy's 42
regions each entry of the codex was ever reported. It was made from Canonn's own files of
codex entries (<https://github.com/canonn-science/Dumpr>) by
`scripts/dev/codex_regions.py`. Only the regions are taken: no system, no place, no count.

Used with Canonn's permission, given to ED-Finder's owner in December 2026 on condition
that they are credited. The permission is for ED-Finder: ask Canonn before you use them
elsewhere. With thanks to Canonn and to everybody who reports to them.

## EDDI's prices of species, and its sum for scans

`apps/api/src/edfinder_api/exobiology/species_prices.json`, what each species pays, was made from
EDDI's `DataDefinitions/OrganicSpecies.cs` and
`DataDefinitions/Properties/OrganicSpecies.resx`, and the figures in
`apps/api/src/edfinder_api/exobiology/scan_values.json`, roughly what a scan pays, from its
`DataDefinitions/Body.cs`, all at commit
`1b927c6d9e15120749ce0347483c5e3c74f480a5`. The sum in
`apps/api/src/edfinder_api/exobiology/my_samples.py` follows the one there. EDDI gives the credit
for it to MattG's thread on Frontier's forum. The figures for an Earth-like world are changed after that
thread: it is counted as one that can be terraformed.

License: [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0),
as stated in EDDI's `LICENSE.md`. Copyright EDDI's contributors.

The plugin for EDMC (`apps/edmc-plugin/EDFinder`) carries copies of `species_prices.json` and
`scan_values.json`, unchanged, and the sum for a planet's scan (`edfinder_maps.py`), with the licence's text beside it (`LICENSE-APACHE`).

## EDDI's table of the game's goods

`apps/importer/src/spansh_delta/commodities.csv`, Haul's list of the game's
goods (each good's number, symbol, English name and kind), was made from
EDDI's `DataDefinitions/CommodityDefinition.cs` and its English names in
`DataDefinitions/Properties/Commodities.resx` and `CommodityCategories.resx`,
at commit `a3572ab7a3a541c4b1834738d1d85c6f69dd4202`. Goods EDDI gives only a
stand-in number are left out.

License: [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0),
as stated in EDDI's `LICENSE.md`. Copyright EDDI's contributors.

## BGS-Tally's construction costs

`apps/importer/src/spansh_delta/construction_goods.txt`, the 55 goods Haul counts as
construction goods, is the list of goods named in
[BGS-Tally](https://github.com/aussig/BGS-Tally)'s `data/base_costs.json` (what each
kind of facility costs to build), at commit
`a1b9491689d0a511d4e7403b26702f7f20766933`. Only the goods' names are taken.
`tests/fixtures/haul/bgs-tally-colonisation-ship-docked.jsonl` is one `Docked`
line from BGS-Tally's `tests/journal_config/colonisation_build_events.json` at
the same commit, used only as test data.

MIT License

Copyright (c) 2020 tezw21

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## DaftMav's Colonization Construction sheet

Three things in ED-Finder are made from **Colonization Construction v3**, a
spreadsheet by DaftMav, released through the Frontier Forums
([the post for version 3.4](https://forums.frontier.co.uk/threads/v3-of-the-colonization-construction-spreadsheet-is-now-available.635762/post-10831804)):

- `apps/api/src/edfinder_api/domain/facility_catalogue_v1.json`, Plan's catalogue of
  facilities, from the sheet's Stats tab, with seven unlocks added that it
  leaves out;
- the layout names in `apps/web/src/lib/features/plan/raven-import.ts`, from
  its Lists tab;
- `apps/api/src/edfinder_api/cpe/data/cargo.json`, what each facility takes to build, from
  the Commodities tab of version 3.4, read on 8 December 2026. Six of its 55
  structures are held at other figures than the sheet's, corrected on 27
  December 2026 from what real sites of those kinds ask for: the totals as
  Raven Colonial's public records have them, and the goods from the game's own
  lists and the players' table of construction requirements on Frontier's
  forum. The file has the sheet's figure beside each.

The sheet states no licence. Its data is used with the author's permission,
given to the repository owner. The sheet itself is not committed. Its figures
describe Elite Dangerous game mechanics as its players have recorded them, and
are held within ED-Finder's Frontier noncommercial fan-project posture.

## Spansh's station search

`apps/api/src/edfinder_api/cpe/data/goods.json`, which economy each building good comes with,
is counted from the public station search of [Spansh](https://spansh.co.uk), read
on 22 December 2026 (`docs/development/what-ports-sell.md`). Only the counts are
kept, and `tests/fixtures/ports_and_goods/ports.json` has the figures of fifty of
those ports, with no name of any.

## Spansh's finds of life

`apps/edmc-plugin/EDFinder/species_where.json`, which species of a kind of life grows on which
planets, and `apps/edmc-plugin/EDFinder/likely_worth.json`, what the life on a planet pays by what
was on planets like it, are counted from the bodies search of [Spansh](https://spansh.co.uk), read
on 24 December 2026. Only the counts and the limits are kept, with no name of a system or a player.
`tests/fixtures/exobiology/worth-before-mapping.json` has 1,949 planets from the same search, read on
26 December 2026, with no name or place of any.

## Elite Dangerous region map

Which of the galaxy's 42 regions a system is in
(`apps/api/src/edfinder_api/exobiology/regions.json`, read by `regions.py` beside it) is the
table of
[klightspeed/EliteDangerousRegionMap](https://github.com/klightspeed/EliteDangerousRegionMap)
at commit `6c1191a58e1e593966f44f16235ab39d1ad24d84` (`RegionMapData.json`),
unchanged but for its layout. The outlines that My codex draws
(`apps/web/src/lib/features/codex/galaxy-regions.json`) are made from it by
`apps/web/scripts/galaxy_regions.py`.

MIT License

Copyright (c) 2020 Ben Peddell

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Yokeshi's colony sourcing

The fewest-stops plan on the Haul page (`fewest_stops` in
`apps/api/src/edfinder_api/haul/sellers.py`) is adapted from `make_plan` in
[Yokeshi/Elit-Dangerous-colony-sourcing](https://github.com/Yokeshi/Elit-Dangerous-colony-sourcing)
at commit `227cfec3d9c9cbe0c76c35bbd47c6559ddaed572`: each round takes the
station that covers the most of what is still uncovered. ED-Finder counts
tonnes where the original counts goods, and lets the nearer station win a tie.

MIT License

Copyright (c) 2026 Yokeshi-cmdr

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
