# Real systems for the Exobiology page's tests

`spansh-system-dumps.zip`: 33 systems within 60 ly of Eta Carinae, a
well-known landmark, one file each, exactly as Spansh's `/api/dump/{id64}`
gave them on 22 December 2026. Nothing in them is edited.

They are Eta Carinae itself and every system within 60 ly of it that Spansh
lists with a high metal content world under a thin carbon dioxide, ammonia,
sulphur dioxide or water atmosphere. They are not every system in that space:
one with no such planet is not here.

What they hold that the tests need:

- planets whose surface map lists Stratum (Bleia Eork XR-U c19-6), and one
  where players logged Stratum Tectonicas itself (Bleia Eork XF-L d9-8 B 6,
  under a class K star whose distant companion is a class G star);
- planets of the right kind under a class G star;
- records from before Odyssey, and later ones that say "not landable";
- planets just colder than 165 K, and ones heavier than has been measured.

`spansh-species-sightings.zip`: 25 more systems, taken the same way on the same
day and not edited, for the other high-value species. None has any inhabitants.

- For each of the ten species, the nearest system to Eta Carinae where Spansh
  lists a player's find of it (its bodies search, asked by species). One of
  them, NGC 3324 Sector QP-L b22-1, is already in the first file. The dumps do
  not carry the finds themselves; tests/test_exobiology.py names the planets.
- The systems within 50 ly of Stock 14 Sector MS-T c3-0, one of those, that
  have a planet with a thin atmosphere of a kind one of the species is found
  under: a neighbourhood with Stratum Tectonicas, Fumerola Extremus and a
  planet with three of the species.

`spansh-stations.json`: the two nearest systems to Eta Carinae, 3,118 and
3,122 ly from it, where a station buys samples (Vista Genomics) or scans
(Universal Cartographics), from the same `/api/dump/{id64}` on 22 December 2026.
CUT: each keeps its main star, the stations with either service and one
construction site; markets, outfitting, shipyards and factions are taken out.
CHANGED: the fleet carrier's call sign and number are made up.

`spansh-cucumisis.zip`: three more systems with no inhabitants, taken the same
way on 23 December 2026 and not edited, where Spansh lists a player's find of
Stratum Cucumisis: Outorst KW-E d11-18 and KW-E d11-15, 69 ly apart, and Flyeia
Dryiae FZ-A d0. By Spansh all three are in the Elysian Shore; by where the
systems are they are just over its border, in the Inner Orion Spur.

`stratum-finds.json`: 97 planets where Spansh lists a player's find of a
Stratum (its bodies search, 23 December 2026), CUT to where the system is, the
region Spansh gives it and what the species' rule looks at:

- Stratum Cucumisis: all 47 that Spansh puts outside the species' ten regions,
  and the nearest and the 40th from Sol in each of the ten;
- Stratum Frigus: the twelve nearest to Sol under sulphur dioxide and the twelve
  under carbon dioxide that would fit Stratum Cucumisis but for their region;
- Stratum Excutitus: six in the ten regions that would fit but for the cold.

`spansh-names.json`: the id64s and names of real systems, for those that nobody
has reported (Spansh's systems search, 24 December 2026), CUT to the systems
with a c in their name and to these two columns:

- `near`: every one within 100 ly of a point near Hypou Aim LX-L d7-104, a place
  chosen at random, far from anywhere;
- `hand-named`: every one within 85 ly of Eta Carinae, where a nebula has names
  of its own;
- `beside-sol`: every one in a cube beside Sol;
- `near-colonia`: every one in the fullest box of a cube near Colonia.

`spansh-known-by-name.json`: every system within 50 ly of the first place of
`spansh-names.json` (Spansh's systems search, 27 December 2026), 86 of them, CUT to the
id64, the name, the place, and how many stars and planets it has on record: 0 for 63.

`stratum-mapped.json`: 800 high metal content worlds under a thin atmosphere,
160 K or warmer, that somebody has mapped, from Spansh's bodies search on 24
December 2026. CUT to what the rules look at, with no name or place: atmosphere,
gravity in g, temperature in K, biological signals, the stars the planet goes
round from the nearest outwards, and whether the surface map lists Stratum (1)
or not (0). Drawn at random from the 6,018 whose orbit has an argument of
periapsis of 260 to 261 or 320 to 321 degrees, a number that has nothing to do
with life; left out are those that go round a pair of stars, or a star with no
class. The lines of the tables in `rules.json` were chosen on other planets
(20 to 21 and 140 to 141 degrees) and their figures then counted on all.

`species-mapped.json`: 900 planets somebody has mapped, of the kinds the other
high-value species grow on, from Spansh's bodies search on 24 December 2026. CUT to
what the rules look at, with no name or place: kind of planet, atmosphere, gravity
in g, temperature in K, volcanism, distance from the arrival star in light seconds,
region of the galaxy, the star it goes round, biological signals, the kinds of life
the surface map lists, and the species players logged there; of the last two only
the eleven kinds those species belong to. Drawn at random from 2,204 in systems that
no figure in `species_cells.json` is from; left out are those that go round a pair of
stars, and those far out whose star is not the one they arrive at. The figures were
made from about 59,000 others, drawn by the argument of periapsis.

`worth-before-mapping.json`: 700 systems with two or more planets that somebody mapped, 1,949
planets, from Spansh's bodies search on 26 December 2026: drawn at random from those nearest to
14 places, themselves drawn at random over the galaxy. None of them was used for the plugin's
`likely_worth.json`. CUT to one line a system and, for each planet, what the plugin looks at, with no
name or place: kind of planet, atmosphere and volcanism in the journal's words, temperature in K,
gravity in g, light seconds from the arrival star, the class of its nearest star ("pair": it goes
round two; null: not known), biological signals; then what all its life pays and the best kind of
it, in millions at list price: by the species players logged there, else by the one it nearly always
is on such a planet, else by the average of those it can be.
