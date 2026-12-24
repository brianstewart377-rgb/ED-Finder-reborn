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
