// The table of every facility that the facility picker's "Compare all" opens,
// like Raven Colonial's big table of build types: one row per facility of the
// catalogue, in words, with filters and a sort by any column. Everything in
// it comes from the catalogue alone. What a facility would cost in this plan
// is the picker's (from the server's check of the plan with it added).
import type { PlanFacilityV1 } from '$lib/api';
import {
  facilityKind,
  facilityName,
  facilitySearch,
  searchFinds,
  type FacilityKind,
} from './facility-names';
import {
  allowedLocationWords,
  facilityEconomy,
  facilityPad,
  facilityStats,
  facilityUnlocks,
  requirementName,
  type FacilityEconomy,
  type FacilityPad,
  type FacilityStat,
} from './picker-details';

export type FacilityStatKey = FacilityStat['key'];

export interface FacilityTableRow {
  facility: PlanFacilityV1;
  /** "Coriolis", "Large industrial settlement". */
  name: string;
  /** What a search may find it by (facility-names.ts). */
  search: string;
  kind: FacilityKind;
  /** "Orbital starport", "Surface settlement". */
  where: string;
  /** "ring or belt", "landable body", or nothing for any other orbit. */
  whereDetail: string;
  /** "Orbital, around a ringed body or in an asteroid belt". */
  whereWords: string;
  surface: boolean;
  pad: FacilityPad | null;
  economy: FacilityEconomy | null;
  /** "−3 T2", "−6 T3", or nothing. */
  costs: string;
  /** "+1 T3", or nothing. */
  earns: string;
  /** A Tier 2 or Tier 3 port: its cost goes up after the first two. */
  rises: boolean;
  /** All five, in the Summary's order. */
  stats: FacilityStat[];
  /** Each group of what it needs first, in words. Every one must be there. */
  needs: string[];
  unlocks: { kind: string; text: string }[];
}

/** The picker's sections, in its order. */
const KIND_ORDER: readonly FacilityKind[] = [
  'starport',
  'outpost',
  'installation',
  'port',
  'settlement',
  'hub',
];

const PAD_RANK: Readonly<Record<string, number>> = { S: 1, M: 2, L: 3 };

/** "−3 T2 · −6 T3" with a true minus sign, or "+1 T3"; nothing for none. */
function points(t2: number, t3: number, sign: '+' | '\u2212'): string {
  return [t2 ? `${sign}${t2} T2` : '', t3 ? `${sign}${t3} T3` : '']
    .filter(Boolean)
    .join(' · ');
}

export function facilityTableRow(
  facility: PlanFacilityV1,
  facilities: readonly PlanFacilityV1[],
): FacilityTableRow {
  const kind = facilityKind(facility);
  const allowed = facility.allowed_location.toLowerCase();
  const surface = allowed.includes('surface');
  return {
    facility,
    name: facilityName(facility, facilities),
    search: facilitySearch(facility, facilities),
    kind,
    where: `${surface ? 'Surface' : 'Orbital'} ${kind}`,
    whereDetail: surface
      ? 'landable body'
      : allowed.includes('ring')
        ? 'ring or belt'
        : '',
    whereWords: allowedLocationWords(facility),
    surface,
    pad: facilityPad(facility),
    economy: facilityEconomy(facility),
    costs: points(facility.yellow_cp_cost, facility.green_cp_cost, '\u2212'),
    earns: points(
      facility.yellow_cp_generated,
      facility.green_cp_generated,
      '+',
    ),
    rises: facility.escalating_port_tier != null,
    stats: facilityStats(facility),
    needs: facility.prerequisites.map((group) =>
      requirementName(group, facilities),
    ),
    unlocks: facilityUnlocks(facility),
  };
}

export function facilityTableRows(
  facilities: readonly PlanFacilityV1[],
): FacilityTableRow[] {
  return facilities.map((facility) => facilityTableRow(facility, facilities));
}

export type FacilityWhere = 'both' | 'orbital' | 'surface';

/** The economy filter's value for a facility that gives no economy. */
export const NO_ECONOMY = 'none';

export interface FacilityFilters {
  where: FacilityWhere;
  /** 1, 2 or 3; null for every tier. */
  tier: number | null;
  /** An economy's catalogue name ("HighTech", "Colony"), NO_ECONOMY, or
   *  null for every economy. */
  economy: string | null;
  search: string;
}

export const NO_FACILITY_FILTERS: FacilityFilters = {
  where: 'both',
  tier: null,
  economy: null,
  search: '',
};

/** The economy a row is filtered by: its catalogue name, or NO_ECONOMY. */
function economyValue(row: FacilityTableRow): string {
  return row.economy?.name ?? NO_ECONOMY;
}

/** The rows that pass every filter. The search looks in the name, the
 * catalogue's own ("Industrial T2 L") and the kind ("Orbital starport"),
 * whatever their case. */
export function filterFacilityRows(
  rows: readonly FacilityTableRow[],
  filters: FacilityFilters,
): FacilityTableRow[] {
  const search = filters.search.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (filters.where === 'both' ||
        row.surface === (filters.where === 'surface')) &&
      (filters.tier === null || row.facility.tier === filters.tier) &&
      (filters.economy === null || economyValue(row) === filters.economy) &&
      (!search ||
        searchFinds(`${row.search} | ${row.where.toLowerCase()}`, search)),
  );
}

/** The economy filter's choices: each economy the catalogue gives, in words,
 * A to Z, then "No economy" if any facility gives none. */
export function economyChoices(
  rows: readonly FacilityTableRow[],
): { value: string; label: string }[] {
  const choices = new Map<string, string>();
  for (const row of rows)
    if (row.economy) choices.set(row.economy.name, row.economy.words);
  const named = [...choices]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return rows.some((row) => !row.economy)
    ? [...named, { value: NO_ECONOMY, label: 'No economy' }]
    : named;
}

export type FacilitySortKey =
  | 'name'
  | 'where'
  | 'tier'
  | 'pad'
  | 'economy'
  | 'costs'
  | 'earns'
  | FacilityStatKey
  | 'needs'
  | 'unlocks';

export interface FacilitySort {
  key: FacilitySortKey;
  descending: boolean;
}

/** The order the table opens in: by kind, as the picker's sections go. */
export const DEFAULT_FACILITY_SORT: FacilitySort = {
  key: 'where',
  descending: false,
};

/** A new column sorts from the lowest (A to Z); the same column again
 * turns the order round. */
export function nextFacilitySort(
  sort: FacilitySort,
  key: FacilitySortKey,
): FacilitySort {
  return sort.key === key
    ? { key, descending: !sort.descending }
    : { key, descending: false };
}

function text(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
}

/** The largest pad of any of its layouts: L for "S/L"; 0 for none. */
function padRank(row: FacilityTableRow): number {
  return Math.max(
    0,
    ...(row.pad?.short.split('/') ?? []).map((size) => PAD_RANK[size] ?? 0),
  );
}

function statValue(row: FacilityTableRow, key: FacilityStatKey): number {
  return row.facility.stats?.[key] ?? 0;
}

/** As the picker lists them: by kind, then the highest tier, then by name. */
function byKind(a: FacilityTableRow, b: FacilityTableRow): number {
  return (
    KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
    b.facility.tier - a.facility.tier ||
    text(a.name, b.name) ||
    a.facility.id.localeCompare(b.facility.id)
  );
}

function byColumn(
  a: FacilityTableRow,
  b: FacilityTableRow,
  key: FacilitySortKey,
): number {
  const x = a.facility;
  const y = b.facility;
  switch (key) {
    case 'name':
      return text(a.name, b.name);
    case 'where':
      // A ringed orbit only after the other orbits of its kind.
      return (
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        text(a.whereDetail, b.whereDetail)
      );
    case 'tier':
      return x.tier - y.tier;
    case 'pad':
      return padRank(a) - padRank(b);
    case 'economy':
      return text(a.economy?.words ?? '', b.economy?.words ?? '');
    // Tier 3 points first: a port that costs Tier 3 points sorts after
    // every one that costs only Tier 2 points.
    case 'costs':
      return (
        x.green_cp_cost - y.green_cp_cost || x.yellow_cp_cost - y.yellow_cp_cost
      );
    case 'earns':
      return (
        x.green_cp_generated - y.green_cp_generated ||
        x.yellow_cp_generated - y.yellow_cp_generated
      );
    case 'needs':
      return text(a.needs.join(' and '), b.needs.join(' and '));
    case 'unlocks':
      return text(
        a.unlocks.map((unlock) => unlock.text).join(' · '),
        b.unlocks.map((unlock) => unlock.text).join(' · '),
      );
    default:
      return statValue(a, key) - statValue(b, key);
  }
}

/** Sorted by the column, ties as the picker lists them; descending is the
 * same order turned round exactly. Nothing to show sorts as the lowest. */
export function sortFacilityRows(
  rows: readonly FacilityTableRow[],
  sort: FacilitySort,
): FacilityTableRow[] {
  const direction = sort.descending ? -1 : 1;
  return [...rows].sort(
    (a, b) => direction * (byColumn(a, b, sort.key) || byKind(a, b)),
  );
}
