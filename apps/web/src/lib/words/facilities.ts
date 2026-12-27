/**
 * What the site calls each thing that can be built, on every page: the size
 * first and in words, then what it is for, then its kind ("Large industrial
 * settlement"). By the catalogue's id, which is never shown.
 *
 * Only words to read. The ids, the rulebook, a plan's file and what goes to
 * Raven Colonial know nothing of them. (Until 23 December 2026 Plan showed the
 * catalogue's own names, "Industrial T2 L", and Find names of its own.)
 */
export const FACILITY_NAMES: Readonly<Record<string, string>> = {
  asteroid_base: 'Asteroid base',
  coriolis_station: 'Coriolis',
  dodecahedron_t3: 'Dodecahedron',
  ocellus_station: 'Ocellus',
  orbis_t3: 'Orbis',

  orbital_outpost_civilian: 'Civilian outpost',
  orbital_outpost_commercial: 'Commercial outpost',
  orbital_outpost_criminal: 'Criminal outpost',
  orbital_outpost_industrial: 'Industrial outpost',
  orbital_outpost_military: 'Military outpost',
  orbital_outpost_scientific: 'Scientific outpost',

  orbital_installation_comm_station: 'Comm station',
  orbital_installation_government: 'Government installation',
  orbital_installation_medical: 'Medical installation',
  orbital_installation_military: 'Military installation',
  // "Mining Outpost" in the sheets, but nobody docks there: it is no port.
  orbital_installation_mining_outpost: 'Mining installation',
  orbital_installation_pirate_base: 'Pirate base',
  orbital_installation_relay_station: 'Relay station',
  orbital_installation_research_station: 'Research station',
  orbital_installation_satellite: 'Satellite',
  orbital_installation_security_station: 'Security station',
  orbital_installation_space_bar: 'Space bar',
  orbital_installation_space_farm: 'Space farm',
  tourism_installation: 'Tourist installation',

  planetary_port: 'Planetary port',
  surface_planetary_port_outpost_civilian: 'Civilian outpost',
  surface_planetary_port_outpost_industrial: 'Industrial outpost',
  surface_planetary_port_outpost_scientific: 'Scientific outpost',

  surface_settlement_agriculture_t1_s: 'Small agriculture settlement',
  surface_settlement_agriculture_t1_m: 'Medium agriculture settlement',
  surface_settlement_agriculture_t2_l: 'Large agriculture settlement',
  surface_settlement_extraction_t1_s: 'Small extraction settlement',
  surface_settlement_extraction_t1_m: 'Medium extraction settlement',
  surface_settlement_extraction_t2_l: 'Large extraction settlement',
  surface_settlement_industrial_t1_s: 'Small industrial settlement',
  surface_settlement_industrial_t1_m: 'Medium industrial settlement',
  surface_settlement_industrial_t2_l: 'Large industrial settlement',
  surface_settlement_military_t1_s: 'Small military settlement',
  surface_settlement_military_t1_m: 'Medium military settlement',
  surface_settlement_military_t2_l: 'Large military settlement',
  surface_settlement_research_bio_t1_s: 'Small bio research settlement',
  surface_settlement_research_bio_t1_m: 'Medium bio research settlement',
  surface_settlement_research_bio_t2_l: 'Large bio research settlement',
  surface_settlement_tourism_t1_s: 'Small tourism settlement',
  surface_settlement_tourism_t1_m: 'Medium tourism settlement',
  surface_settlement_tourism_t2_l: 'Large tourism settlement',

  extraction_facility: 'Extraction hub',
  hightech_research: 'High Tech hub',
  industrial_facility: 'Industrial hub',
  military_installation: 'Military hub',
  refinery: 'Refinery hub',
  surface_hub_civilian: 'Civilian hub',
  surface_hub_exploration: 'Exploration hub',
  surface_hub_outpost: 'Outpost hub',
  surface_hub_scientific: 'Scientific hub',
};

/** Names that a thing in orbit and a thing on the ground both have. */
const TWICE = new Set(
  Object.values(FACILITY_NAMES).filter(
    (name, at, all) => all.indexOf(name) !== at,
  ),
);

/** Where it is built, for the few that share their name with another: "in
 * orbit" or "on the ground". Null for one whose name is its own. */
export function facilityPlace(id: string): string | null {
  if (!TWICE.has(FACILITY_NAMES[id] ?? '')) return null;
  return id.startsWith('surface_') ? 'on the ground' : 'in orbit';
}

const HUBS_ON_THE_GROUND: ReadonlySet<string> = new Set([
  'extraction_facility',
  'hightech_research',
  'industrial_facility',
  'military_installation',
  'planetary_port',
  'refinery',
]);
/** Whether it stands on the ground: everything else is built in orbit. */
export const onTheGround = (id: string): boolean =>
  id.startsWith('surface_') || HUBS_ON_THE_GROUND.has(id);

const SIZE = /^(Small|Medium|Large) /u;
/** "Large industrial settlement" as "Industrial settlement"; null for one that
 * has no size. */
export function withoutSize(name: string): string | null {
  const rest = name.replace(SIZE, '');
  return rest === name ? null : rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** A name inside a sentence: "large industrial settlement", "Refinery hub". */
export const midSentence = (name: string): string =>
  name.replace(SIZE, (size) => size.toLowerCase());

/**
 * Facilities that do the same, each named once: "Refinery hub". Several sizes
 * of one settlement are the settlement of any size: "Tourism settlement".
 */
export function facilityWords(ids: readonly string[]): string[] {
  const names = ids.map((id) => FACILITY_NAMES[id] ?? id.replaceAll('_', ' '));
  const sizes = names.map(withoutSize);
  return [
    ...new Set(
      names.map((name, at) => {
        const any = sizes[at];
        return any && sizes.filter((one) => one === any).length > 1
          ? any
          : midSentence(name);
      }),
    ),
  ];
}
