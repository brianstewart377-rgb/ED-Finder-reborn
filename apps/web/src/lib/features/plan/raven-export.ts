// "Download for Raven Colonial": the plan as a file that Raven Colonial's
// "Restore" loads (on Raven, the pencil button, "Edit system data").
//
// Restore takes the file as the whole system, bodies and all, and shows it as
// unsaved changes. ED-Finder's bodies are not in Raven's form, so the file
// starts from Raven's own record for the system (raven-fetch.ts asks for it;
// it is the record Raven's own Download saves), and only its list of builds
// and the slot counts the plan knows are changed. Raven's bodies, body
// numbers and everything else stay as Raven has them.
//
// Nothing of Raven's is lost. A build of the plan that Raven already has (the
// same Raven site, or the same build on the same body with the same status)
// is written over that site, which keeps Raven's own id and other fields, and
// its layout unless the build has one of its own. Raven's builds that the plan does not have are kept, after the
// plan's and below Raven's cut line, so they are not counted. The file never
// asks Raven to delete anything.
import type { PlanBodiesV1 } from '$lib/api';
import type { Id64 } from '$lib/domain/id64';
import { isFacilityLayout } from './layouts';
import { resolvePlanLocations } from './locations';
import type { PlannerModel, PlannerSite } from './model';
import { clusterNumber } from './raven-apply';
import { RAVEN_NO_PLAN, RAVEN_UNREACHABLE } from './raven-fetch';
import {
  normalizeRavenBodyName,
  parseRavenLayout,
  ravenBuild,
} from './raven-import';

/**
 * The Raven build type written for a build of each facility when the build
 * has no layout of its own (layouts.ts) and no Raven site of the same
 * facility to keep one from: one made here with no layout chosen, or one
 * whose facility was changed here.
 *
 * Each is a name the importer reads back as that facility (BUILD_TYPES or
 * RAVEN_NAMES in raven-import.ts), never another. Where several names mean
 * the same facility, it is the layout Raven's members chose most often: the
 * count beside each is the number of real sites with exactly that build type
 * in __fixtures__/raven-build-types-seen.json (51,130 sites, read on 6 and 7
 * December 2026). The first name in the import table was not used: for four
 * facilities it is a name that no real site carries (ice, no_truss_dodo,
 * tellus_a, comos), because Raven itself writes asteroid, dodec, tellus_e
 * and comus. Only the colony ship has no Raven name, so it is never written.
 */
export const RAVEN_DEFAULT_BUILD_TYPES: ReadonlyMap<string, string> = new Map([
  ['coriolis_station', 'no_truss'], // 1,098 (dual_truss 109, quad_truss 175)
  ['asteroid_base', 'asteroid'], // 514 (ice, metal and rock: none)
  ['ocellus_station', 'ocellus'], // 248
  ['orbis_t3', 'apollo'], // 338 (artemis 114)
  ['dodecahedron_t3', 'dodec'], // 847 (dec_truss 121, quint_truss 49)
  ['orbital_outpost_commercial', 'plutus'], // 1,682
  ['orbital_outpost_industrial', 'vulcan'], // 1,376
  ['orbital_outpost_criminal', 'dysnomia'], // 233
  ['orbital_outpost_civilian', 'vesta'], // 567
  ['orbital_outpost_scientific', 'prometheus'], // 1,058
  ['orbital_outpost_military', 'nemesis'], // 1,328
  ['orbital_installation_satellite', 'angelia'], // 964 (hermes 589)
  ['orbital_installation_comm_station', 'aletheia'], // 1,785 (pistis 838)
  ['orbital_installation_space_farm', 'demeter'], // 2,273
  ['orbital_installation_pirate_base', 'apate'], // 161 (laverna 124)
  ['orbital_installation_mining_outpost', 'euthenia'], // 894 (phorcys 638)
  ['orbital_installation_relay_station', 'enodia'], // 1,362 (ichnaea 662)
  ['orbital_installation_military', 'alastor'], // 299 (vacuna 230)
  ['orbital_installation_security_station', 'dicaeosyne'], // 695 (nomos 232)
  ['orbital_installation_government', 'harmonia'], // 1,021
  ['orbital_installation_medical', 'asclepius'], // 323 (eupraxia 238)
  ['orbital_installation_research_station', 'astraeus'], // 250 (coeus 97)
  ['tourism_installation', 'hedone'], // 133 (pasithea 72)
  ['orbital_installation_space_bar', 'bacchus'], // 293 (dionysus 186)
  ['surface_planetary_port_outpost_civilian', 'atropos'], // 433 (clotho 286)
  ['surface_planetary_port_outpost_industrial', 'bia'], // 195 (hephaestus 120)
  ['surface_planetary_port_outpost_scientific', 'ananke'], // 194
  ['planetary_port', 'aphrodite'], // 161 (zeus 110)
  ['surface_settlement_agriculture_t1_s', 'consus'], // 212
  ['surface_settlement_agriculture_t1_m', 'annona'], // 495 (picumnus 473)
  ['surface_settlement_agriculture_t2_l', 'ceres'], // 515 (fornax 485)
  ['surface_settlement_extraction_t1_s', 'ourea'], // 169
  ['surface_settlement_extraction_t1_m', 'orcus'], // 446 (mantus 387)
  ['surface_settlement_extraction_t2_l', 'erebus'], // 427 (aerecura 347)
  ['surface_settlement_industrial_t1_s', 'fontus'], // 174
  ['surface_settlement_industrial_t1_m', 'meteope'], // 398 (palici 254)
  ['surface_settlement_industrial_t2_l', 'gaea'], // 1,375
  ['surface_settlement_military_t1_s', 'ioke'], // 187
  ['surface_settlement_military_t1_m', 'polemos'], // 423 (bellona 333)
  ['surface_settlement_military_t2_l', 'minerva'], // 937
  ['surface_settlement_research_bio_t1_s', 'pheobe'], // 79
  ['surface_settlement_research_bio_t1_m', 'asteria'], // 63 (caerus 53)
  ['surface_settlement_research_bio_t2_l', 'chronos'], // 1,523
  ['surface_settlement_tourism_t1_s', 'aergia'], // 64
  ['surface_settlement_tourism_t1_m', 'gelos'], // 59 (comus 55, comos none)
  ['surface_settlement_tourism_t2_l', 'fufluns'], // 717
  ['extraction_facility', 'tartarus'], // 362
  ['surface_hub_civilian', 'aegle'], // 69
  ['surface_hub_exploration', 'tellus_e'], // 235 (tellus_a none)
  ['surface_hub_outpost', 'io'], // 90
  ['surface_hub_scientific', 'athena'], // 396 (caelus 97)
  ['military_installation', 'alala'], // 141 (ares 80)
  ['refinery', 'silenus'], // 2,958
  ['hightech_research', 'janus'], // 458
  ['industrial_facility', 'eunostus'], // 192 (molae 67, tellus_i 39)
]);

/** Raven's word for each status a written build can have. */
const STATUSES: ReadonlyMap<PlannerSite['status'], string> = new Map([
  ['planned', 'plan'],
  ['building', 'build'],
  ['complete', 'complete'],
]);

export type LeftOutReason = 'no_body' | 'no_raven_type' | 'demolished';

export interface RavenExport {
  /** The file's text. */
  text: string;
  /** How many of the plan's builds are in it. */
  written: number;
  /** The plan's builds that are not, and why. */
  leftOut: Record<LeftOutReason, number>;
  /** Raven's own builds that the plan does not have, kept after the plan's. */
  kept: number;
}

export const RAVEN_EXPORT_NO_SYSTEM =
  'Raven Colonial has nothing for this system yet. Open the system on Raven Colonial once, then try again.';
export const RAVEN_EXPORT_UNREACHABLE =
  'Raven Colonial could not be reached, so no file was saved. Try again in a minute.';
export const RAVEN_EXPORT_UNREADABLE =
  "Raven Colonial's answer could not be read, so no file was saved.";

/** What the page says when no file could be made. Asking Raven's site goes
 * through raven-fetch.ts, whose words are for importing. */
export function ravenExportError(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (message === RAVEN_NO_PLAN) return RAVEN_EXPORT_NO_SYSTEM;
  if (message === RAVEN_UNREACHABLE || !message)
    return RAVEN_EXPORT_UNREACHABLE;
  return message;
}

type JsonObject = Record<string, unknown>;

function isPlainObject(value: unknown): value is JsonObject {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Raven's record for this system, from its text (with the system's number
 * already quoted, as fetchRavenLayout gives it). Raven's other numbers are
 * written back as they are read, so one that a browser would round is
 * refused rather than changed.
 */
export function readRavenRecord(text: string, systemId: Id64): JsonObject {
  let raw: unknown;
  try {
    raw = JSON.parse(text, (key: string, value: unknown) => {
      if (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        !Number.isSafeInteger(value)
      )
        throw new Error(RAVEN_EXPORT_UNREADABLE);
      return value;
    });
  } catch {
    throw new Error(RAVEN_EXPORT_UNREADABLE);
  }
  const result = parseRavenLayout(raw);
  if (!result.ok || !result.system || !isPlainObject(raw))
    throw new Error(RAVEN_EXPORT_UNREADABLE);
  if (result.system.id64 !== systemId)
    throw new Error(
      `Raven Colonial answered for another system (${result.system.id64}), so no file was saved.`,
    );
  return raw;
}

/**
 * Each planner location's Raven body number: the Raven body whose name the
 * importer would match to it (raven-apply.ts), so that the file reads back
 * onto the same bodies. A belt takes the Raven body with its own name if
 * there is one, otherwise its first cluster in Raven's list.
 */
function ravenBodyNumbers(
  ravenBodies: unknown,
  data: PlanBodiesV1,
): Map<string, number> {
  const locations = resolvePlanLocations(data);
  const visible = new Set(locations.map((location) => location.body_ref));
  const belts = locations.filter((location) => location.kind === 'belt');
  const byName = new Map<string, string | null>();
  for (const body of data.bodies) {
    const key = normalizeRavenBodyName(body.name);
    // Two bodies of one name cannot be told apart, as on import.
    byName.set(
      key,
      byName.has(key) && byName.get(key) !== body.body_id ? null : body.body_id,
    );
  }
  const numbers = new Map<string, number>();
  const exact = new Set<string>();
  const seen = new Set<number>();
  for (const body of Array.isArray(ravenBodies) ? ravenBodies : []) {
    if (!isPlainObject(body)) continue;
    const { num, name } = body;
    if (
      typeof num !== 'number' ||
      !Number.isSafeInteger(num) ||
      num < 0 ||
      typeof name !== 'string' ||
      !name.trim() ||
      seen.has(num)
    )
      continue;
    seen.add(num);
    const key = normalizeRavenBodyName(name);
    const beltMatches = belts.filter(
      (belt) =>
        key === normalizeRavenBodyName(belt.name) ||
        clusterNumber(name, belt.name) !== null,
    );
    if (beltMatches.length > 1) continue;
    const belt = beltMatches[0];
    const ref = belt ? belt.body_ref : byName.get(key);
    if (!ref || !visible.has(ref)) continue;
    const named = !belt || key === normalizeRavenBodyName(belt.name);
    if (!numbers.has(ref) || (named && !exact.has(ref))) {
      numbers.set(ref, num);
      if (named) exact.add(ref);
    }
  }
  return numbers;
}

/** Raven's record as a file: the system's number goes back to a JSON number,
 * with all its digits, as Raven itself writes it. */
function backupText(record: JsonObject): string {
  return JSON.stringify(record, null, 2).replace(
    /^( {2}"id64": )"(\d{1,19})"/m,
    '$1$2',
  );
}

/**
 * The plan, in plan order (the Primary Port first), written into Raven's own
 * record for the system. `stamp` starts the ids of builds new to Raven (Raven
 * gives a new site "x" and the time); pass Date.now().
 */
export function planToRaven(
  model: PlannerModel,
  data: PlanBodiesV1,
  record: JsonObject,
  stamp: number,
): RavenExport {
  const numbers = ravenBodyNumbers(record.bodies, data);
  const ravenSites: unknown[] = Array.isArray(record.sites) ? record.sites : [];
  const facilityOf = (site: JsonObject) =>
    typeof site.buildType === 'string' ? ravenBuild(site.buildType)?.[0] : '';
  const used = new Set<number>();
  const byId = new Map<string, number>();
  ravenSites.forEach((site, index) => {
    if (
      isPlainObject(site) &&
      typeof site.id === 'string' &&
      !byId.has(site.id)
    )
      byId.set(site.id, index);
  });

  const leftOut: Record<LeftOutReason, number> = {
    no_body: 0,
    no_raven_type: 0,
    demolished: 0,
  };
  type Writable = { site: PlannerSite; num: number; status: string };
  const writable: Writable[] = [];
  for (const site of model.sites) {
    const status = STATUSES.get(site.status);
    const num = site.body_ref === null ? undefined : numbers.get(site.body_ref);
    if (!status) leftOut.demolished++;
    else if (!RAVEN_DEFAULT_BUILD_TYPES.has(site.facility_id))
      leftOut.no_raven_type++;
    else if (num === undefined) leftOut.no_body++;
    else writable.push({ site, num, status });
  }

  // Which of Raven's sites each build is: first the same site (a build that
  // came from Raven keeps its id as "raven:<id>"), then, for the rest, the
  // first free one of the same facility on the same body with the same
  // status. The same site is matched for every build before any other, so
  // that a lookalike never takes a build's own site.
  const match: (number | undefined)[] = writable.map(({ site }) => {
    const index = site.site_id.startsWith('raven:')
      ? byId.get(site.site_id.slice('raven:'.length))
      : undefined;
    if (index === undefined || used.has(index)) return undefined;
    used.add(index);
    return index;
  });
  writable.forEach(({ site, num, status }, position) => {
    if (match[position] !== undefined) return;
    const index = ravenSites.findIndex(
      (candidate, at) =>
        !used.has(at) &&
        isPlainObject(candidate) &&
        candidate.bodyNum === num &&
        candidate.status === status &&
        facilityOf(candidate) === site.facility_id,
    );
    if (index === -1) return;
    used.add(index);
    match[position] = index;
  });

  const ids = new Set(byId.keys());
  let next = stamp;
  const newId = () => {
    while (ids.has(`x${next}`)) next++;
    const id = `x${next++}`;
    ids.add(id);
    return id;
  };
  const sites = writable.map(({ site, num, status }, position) => {
    const index = match[position];
    const own = index === undefined ? null : (ravenSites[index] as JsonObject);
    // The build's own layout, where it has one of its facility's; else
    // Raven's own build type for the site, while it is the same facility;
    // else the facility's most common layout.
    const buildType =
      site.layout && isFacilityLayout(site.facility_id, site.layout)
        ? site.layout
        : own && facilityOf(own) === site.facility_id
          ? (own.buildType as string)
          : RAVEN_DEFAULT_BUILD_TYPES.get(site.facility_id)!;
    return {
      ...(own ?? { id: newId() }),
      // A build with no name of its own here keeps Raven's name for it.
      name: site.name || (typeof own?.name === 'string' ? own.name : ''),
      bodyNum: num,
      buildType,
      status,
    };
  });
  const kept = ravenSites.filter((_, index) => !used.has(index));

  const slots: JsonObject = isPlainObject(record.slots)
    ? { ...record.slots }
    : {};
  for (const [ref, counts] of Object.entries(model.slots)) {
    const num = numbers.get(ref);
    if (num === undefined) continue;
    const before = slots[String(num)];
    const [orbital, surface] = Array.isArray(before) ? before : [-1, -1];
    // Raven writes -1 for a count it does not know; a count unknown here
    // leaves Raven's own.
    slots[String(num)] = [
      counts.orbital_slots ?? orbital ?? -1,
      counts.surface_slots ?? surface ?? -1,
    ];
  }

  const backup: JsonObject = {
    ...record,
    sites: [...sites, ...kept],
    slots,
    // Raven counts the builds above its cut line: the plan's, as here.
    idxCalcLimit: sites.length,
    updateIDs: [],
    // Raven deletes, on Save, the sites a restored file lists here: none.
    deleteIDs: [],
  };
  // As Raven's own Download leaves them out.
  delete backup.cmdr;
  delete backup.primaryPortId;
  delete backup.revs;
  return {
    text: backupText(backup),
    written: sites.length,
    leftOut,
    kept: kept.length,
  };
}

const builds = (count: number) => (count === 1 ? '1 build' : `${count} builds`);

/** The line the page shows when the file is saved, or why it was not. */
export function ravenExportNote(result: RavenExport): string {
  const reasons = (
    [
      [result.leftOut.no_body, 'no body'],
      [result.leftOut.no_raven_type, 'no Raven type'],
      [result.leftOut.demolished, 'demolished'],
    ] as const
  ).filter(([count]) => count > 0);
  const out = reasons.reduce((sum, [count]) => sum + count, 0);
  const lines = [
    result.written
      ? `Saved for Raven Colonial: ${builds(result.written)}. On Raven Colonial open the system, press the pencil (“Edit system data”), then Restore, and Save there once it looks right.`
      : 'Nothing to save for Raven Colonial.',
  ];
  if (out)
    lines.push(
      `${builds(out)} left out: ${
        reasons.length === 1
          ? reasons[0][1]
          : reasons.map(([count, why]) => `${count} ${why}`).join(', ')
      }.`,
    );
  if (result.written && result.kept)
    lines.push(
      `${builds(result.kept)} Raven already has ${result.kept === 1 ? 'is' : 'are'} kept as ${result.kept === 1 ? 'it is' : 'they are'} there, at the end of its list.`,
    );
  return lines.join(' ');
}

/** The file's name: ed-finder_<system>_plan.json. */
export function ravenFileName(systemName: string): string {
  // Characters a file name cannot hold on some computers become "_".
  const safe = Array.from(systemName.trim(), (character) =>
    character < ' ' || '\\/:*?"<>|'.includes(character) ? '_' : character,
  ).join('');
  return `ed-finder_${safe || 'system'}_plan.json`;
}
