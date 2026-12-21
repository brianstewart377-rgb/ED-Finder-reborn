// The layouts a facility is built in, by the game's names for them: a
// Refinery is built as "Silenus"; a Coriolis as "No truss", "Quad truss" or
// "Dual truss". A site keeps the layout chosen for it (model.ts), Import a
// Raven file reads it (raven-apply.ts) and Download for Raven Colonial writes
// it (raven-export.ts). Plan's check never sees it: a layout changes nothing
// that the check counts.

/**
 * Each facility's layouts that real sites are built in, the most common
 * first. Every name is one the importer reads as that facility (BUILD_TYPES,
 * or Raven's own names, in raven-import.ts), spelled as Raven writes it, so
 * that a file for Raven carries it. The count beside each is the number of
 * real sites with exactly that build type in
 * __fixtures__/raven-build-types-seen.json (51,130 sites, read on 6 and 7
 * December 2026), so the first is also the one raven-export.ts writes for a
 * site with no layout of its own.
 *
 * Left out:
 * - the Asteroid Base, which Raven writes as "asteroid" whichever its layout
 *   (the sheet's ice, metal and rock are in no real site), so no file can
 *   carry its layout; and the Ocellus, whose one name is its own;
 * - the sheet's names that no real site carries, because Raven writes its
 *   own for them: no_truss_dodo (dodec), tellus_a (tellus_e), tellus_b
 *   (tellus_i) and comos (comus);
 * - two other spellings ("no truss", read as no_truss, and "coriolis", which
 *   names no layout).
 */
export const FACILITY_LAYOUTS: ReadonlyMap<string, readonly string[]> = new Map(
  [
    ['coriolis_station', ['no_truss', 'quad_truss', 'dual_truss']], // 1,098, 175, 109
    ['orbis_t3', ['apollo', 'artemis']], // 338, 114
    ['dodecahedron_t3', ['dodec', 'dec_truss', 'quint_truss']], // 847, 121, 49
    ['orbital_outpost_commercial', ['plutus']], // 1,682
    ['orbital_outpost_industrial', ['vulcan']], // 1,376
    ['orbital_outpost_criminal', ['dysnomia']], // 233
    ['orbital_outpost_civilian', ['vesta']], // 567
    ['orbital_outpost_scientific', ['prometheus']], // 1,058
    ['orbital_outpost_military', ['nemesis']], // 1,328
    ['orbital_installation_satellite', ['angelia', 'hermes', 'eirene']], // 964, 589, 404
    ['orbital_installation_comm_station', ['aletheia', 'pistis', 'soter']], // 1,785, 838, 546
    ['orbital_installation_space_farm', ['demeter']], // 2,273
    ['orbital_installation_pirate_base', ['apate', 'laverna']], // 161, 124
    ['orbital_installation_mining_outpost', ['euthenia', 'phorcys']], // 894, 638
    ['orbital_installation_relay_station', ['enodia', 'ichnaea']], // 1,362, 662
    ['orbital_installation_military', ['alastor', 'vacuna']], // 299, 230
    [
      'orbital_installation_security_station',
      ['dicaeosyne', 'nomos', 'eunomia', 'poena'], // 695, 232, 229, 219
    ],
    ['orbital_installation_government', ['harmonia']], // 1,021
    ['orbital_installation_medical', ['asclepius', 'eupraxia']], // 323, 238
    [
      'orbital_installation_research_station',
      ['astraeus', 'coeus', 'dione', 'dodona'], // 250, 97, 89, 72
    ],
    ['tourism_installation', ['hedone', 'pasithea', 'opora']], // 133, 72, 46
    ['orbital_installation_space_bar', ['bacchus', 'dionysus']], // 293, 186
    [
      'surface_planetary_port_outpost_civilian',
      ['atropos', 'clotho', 'hestia', 'decima', 'nona', 'lachesis'], // 433, 286, 273, 187, 173, 136
    ],
    [
      'surface_planetary_port_outpost_industrial',
      ['bia', 'hephaestus', 'mefitis', 'opis', 'tethys', 'ponos'], // 195, 120, 90, 71, 68, 35
    ],
    [
      'surface_planetary_port_outpost_scientific',
      ['ananke', 'providentia', 'porrima', 'necessitas', 'fauna', 'antevorta'], // 194, 118, 85, 78, 53, 41
    ],
    ['planetary_port', ['aphrodite', 'zeus', 'poseidon', 'hera']], // 161, 110, 79, 48
    ['surface_settlement_agriculture_t1_s', ['consus']], // 212
    ['surface_settlement_agriculture_t1_m', ['annona', 'picumnus']], // 495, 473
    ['surface_settlement_agriculture_t2_l', ['ceres', 'fornax']], // 515, 485
    ['surface_settlement_extraction_t1_s', ['ourea']], // 169
    ['surface_settlement_extraction_t1_m', ['orcus', 'mantus']], // 446, 387
    ['surface_settlement_extraction_t2_l', ['erebus', 'aerecura']], // 427, 347
    ['surface_settlement_industrial_t1_s', ['fontus']], // 174
    [
      'surface_settlement_industrial_t1_m',
      ['meteope', 'palici', 'minthe'], // 398, 254, 237
    ],
    ['surface_settlement_industrial_t2_l', ['gaea']], // 1,375
    ['surface_settlement_military_t1_s', ['ioke']], // 187
    [
      'surface_settlement_military_t1_m',
      ['polemos', 'bellona', 'enyo'], // 423, 333, 292
    ],
    ['surface_settlement_military_t2_l', ['minerva']], // 937
    ['surface_settlement_research_bio_t1_s', ['pheobe']], // 79
    ['surface_settlement_research_bio_t1_m', ['asteria', 'caerus']], // 63, 53
    ['surface_settlement_research_bio_t2_l', ['chronos']], // 1,523
    ['surface_settlement_tourism_t1_s', ['aergia']], // 64
    ['surface_settlement_tourism_t1_m', ['gelos', 'comus']], // 59, 55
    ['surface_settlement_tourism_t2_l', ['fufluns']], // 717
    ['extraction_facility', ['tartarus']], // 362
    ['surface_hub_civilian', ['aegle']], // 69
    ['surface_hub_exploration', ['tellus_e']], // 235
    ['surface_hub_outpost', ['io']], // 90
    ['surface_hub_scientific', ['athena', 'caelus']], // 396, 97
    ['military_installation', ['alala', 'ares']], // 141, 80
    ['refinery', ['silenus']], // 2,958
    ['hightech_research', ['janus']], // 458
    ['industrial_facility', ['eunostus', 'molae', 'tellus_i']], // 192, 67, 39
  ],
);

/** A facility's layouts, the most common first; none for one not listed. */
export function facilityLayouts(facilityId: string): readonly string[] {
  return FACILITY_LAYOUTS.get(facilityId) ?? [];
}

/** Whether a name is one of the facility's layouts. */
export function isFacilityLayout(facilityId: string, layout: string): boolean {
  return facilityLayouts(facilityId).includes(layout);
}

/**
 * The layout of a site imported from Raven, from Raven's build type: none
 * where Raven has the facility but not its layout ("euthenia?", Raven's way
 * of saying a Mining Outpost of either layout) or where the name is not one
 * of the facility's layouts. Raven also writes "no truss" for no_truss.
 */
export function ravenLayout(
  facilityId: string,
  buildType: string,
): string | undefined {
  const name = buildType.trim().replaceAll(' ', '_');
  return isFacilityLayout(facilityId, name) ? name : undefined;
}

// Where Raven's name is not the layout's own: its no-truss Dodecahedron (the
// sheet's no_truss_dodo), and the Tellus of each of two hubs (the sheet's
// tellus_a and tellus_b), which the game calls the same.
const LAYOUT_WORDS: ReadonlyMap<string, string> = new Map([
  ['dodec', 'No truss'],
  ['tellus_e', 'Tellus'],
  ['tellus_i', 'Tellus'],
]);

/** A layout as the game writes it: "Silenus", "No truss". */
export function layoutWords(layout: string): string {
  const words = LAYOUT_WORDS.get(layout) ?? layout.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A facility's name with the site's layout after it: "Refinery (Silenus)";
 * just the name for a site with none. */
export function withLayout(name: string, layout: string | undefined): string {
  return layout ? `${name} (${layoutWords(layout)})` : name;
}

/** A layout as a choice is worded: the most common of several says so. */
export function layoutChoiceWords(
  layouts: readonly string[],
  at: number,
): string {
  const words = layoutWords(layouts[at]);
  return at === 0 && layouts.length > 1 ? `${words} (most common)` : words;
}
