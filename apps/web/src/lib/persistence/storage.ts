import { get, writable, type Readable } from 'svelte/store';
import { ADMIN_TOKEN_SESSION_KEY as SHARED_ADMIN_TOKEN_SESSION_KEY } from '@ed-finder/api-client/core';

import type { Mark, MarkedDay, MarkKind, Marks } from '../api/marks';
import { parseId64, type Id64 } from '../domain/id64';

/**
 * The one browser-storage key authority for the Svelte application. Runtime
 * consumers import these names instead of redeclaring string keys.
 */
export const PERSISTENCE_KEYS = {
  pins: 'ed_pinned',
  compare: 'ed_compare_v2',
  legacyColony: 'ed_colony_v2',
  selectedRoute: 'ed_selected_route',
  myWork: 'ed_my_work_v1',
  colonyProjects: 'ed_colony_projects_v1',
  expansionPlans: 'ed_expansion_plans_v1',
  fcRoute: 'ed_fc_v2',
  profileSyncKey: 'ed_profile_sync_key',
  profileSyncLast: 'ed_profile_sync_last',
  selectedSystem: 'ed-finder:selected-system-context',
  density: 'ed_density_v1',
  mapLayers: 'ed-finder:map-layers:v1',
  mapPanel: 'ed-finder:map-panel:v1',
  recentSystems: 'ed-finder:recent-systems:v1',
  planCharts: 'ed-finder:plan-charts:v1',
  planSystemView: 'ed-finder:plan-system-view:v1',
  planTiling: 'ed-finder:plan-tiling:v1',
  planHideEmptyBodies: 'ed-finder:plan-hide-empty-bodies:v1',
  planBodyFilter: 'ed-finder:plan-body-filter:v1',
  planShowNames: 'ed-finder:plan-show-names:v1',
  planSchematic: 'ed-finder:plan-schematic:v1',
  exobiology: 'ed-finder:exobiology:v1',
  mining: 'ed-finder:mining:v1',
  planStatsWeighting: 'ed-finder:plan-stats-weighting:v1',
  planFavourites: 'ed-finder:plan-favourites:v1',
  planCopies: 'ed-finder:plan-copies:v1',
  planLinks: 'edfinder.plan.joined-sites',
  planAccount: 'ed-finder:plan-account:v1',
  plansOf: 'ed-finder:plans-of:v1',
  look: 'ed-finder:look:v1',
  screenOn: 'ed-finder:screen-on:v1',
  broughtOver: 'ed-finder:brought-over:v1',
  savedFree: 'ed-finder:saved-free:v1',
  takenBodies: 'ed-finder:taken-bodies:v1',
  commanderShown: 'ed-finder:commander-shown:v1',
  oldJournalsNote: 'ed-finder:old-journals-note:v1',
  claimMarks: 'ed-finder:claim-marks:v1',
  nextTargets: 'ed-finder:next-targets:v1',
  planetMarks: 'ed-finder:planet-marks:v1',
  systemMarks: 'ed-finder:system-marks:v1',
  buildMarks: 'ed-finder:build-marks:v1',
  followedFactions: 'ed-finder:followed-factions:v1',
  newsMarks: 'ed-finder:news-marks:v1',
  claimsMarked: 'ed-finder:claims-marked:v1',
  lastSearch: 'ed-finder:find-last:v1',
  findStart: 'ed-finder:find-start:v1',
  invite: 'ed-finder:invite:v1',
  goOn: 'ed-finder:go-on:v1',
  adminToken: SHARED_ADMIN_TOKEN_SESSION_KEY,
} as const;

export const LOCAL_STORAGE_KEYS = [
  PERSISTENCE_KEYS.pins,
  PERSISTENCE_KEYS.compare,
  PERSISTENCE_KEYS.legacyColony,
  PERSISTENCE_KEYS.selectedRoute,
  PERSISTENCE_KEYS.myWork,
  PERSISTENCE_KEYS.colonyProjects,
  PERSISTENCE_KEYS.expansionPlans,
  PERSISTENCE_KEYS.fcRoute,
  PERSISTENCE_KEYS.profileSyncKey,
  PERSISTENCE_KEYS.profileSyncLast,
  PERSISTENCE_KEYS.selectedSystem,
  PERSISTENCE_KEYS.density,
  PERSISTENCE_KEYS.mapLayers,
  PERSISTENCE_KEYS.mapPanel,
  PERSISTENCE_KEYS.recentSystems,
  PERSISTENCE_KEYS.planCharts,
  PERSISTENCE_KEYS.planSystemView,
  PERSISTENCE_KEYS.planTiling,
  PERSISTENCE_KEYS.planHideEmptyBodies,
  PERSISTENCE_KEYS.planBodyFilter,
  PERSISTENCE_KEYS.planShowNames,
  PERSISTENCE_KEYS.planSchematic,
  PERSISTENCE_KEYS.exobiology,
  PERSISTENCE_KEYS.mining,
  PERSISTENCE_KEYS.planStatsWeighting,
  PERSISTENCE_KEYS.planFavourites,
  PERSISTENCE_KEYS.planCopies,
  PERSISTENCE_KEYS.planLinks,
  PERSISTENCE_KEYS.planAccount,
  PERSISTENCE_KEYS.plansOf,
  PERSISTENCE_KEYS.look,
  PERSISTENCE_KEYS.screenOn,
  PERSISTENCE_KEYS.broughtOver,
  PERSISTENCE_KEYS.savedFree,
  PERSISTENCE_KEYS.takenBodies,
  PERSISTENCE_KEYS.commanderShown,
  PERSISTENCE_KEYS.oldJournalsNote,
  PERSISTENCE_KEYS.claimMarks,
  PERSISTENCE_KEYS.nextTargets,
  PERSISTENCE_KEYS.planetMarks,
  PERSISTENCE_KEYS.systemMarks,
  PERSISTENCE_KEYS.buildMarks,
  PERSISTENCE_KEYS.followedFactions,
  PERSISTENCE_KEYS.newsMarks,
  PERSISTENCE_KEYS.claimsMarked,
  PERSISTENCE_KEYS.lastSearch,
  PERSISTENCE_KEYS.findStart,
] as const;

export const SESSION_STORAGE_KEYS = [
  PERSISTENCE_KEYS.adminToken,
  PERSISTENCE_KEYS.invite,
  PERSISTENCE_KEYS.goOn,
] as const;

export const ADMIN_TOKEN_SESSION_KEY = PERSISTENCE_KEYS.adminToken;

export type LocalStorageKey = (typeof LOCAL_STORAGE_KEYS)[number];
export type SessionStorageKey = (typeof SESSION_STORAGE_KEYS)[number];
export type StorageAreaName = 'local' | 'session';
export type PersistenceProblem =
  'corrupt-json' | 'invalid-shape' | 'unsupported-version' | 'unavailable';

export interface PersistenceDiagnostic {
  key: LocalStorageKey | SessionStorageKey;
  problem: PersistenceProblem;
  /** Raw data is deliberately not included: session values may be sensitive. */
  detail: string;
  recoverable: boolean;
}

export interface PersistedState<T> {
  value: T;
  hydrated: boolean;
  diagnostic: PersistenceDiagnostic | null;
}

export interface StoredPersistedState<T> {
  present: boolean;
  state: PersistedState<T>;
}

type InspectedPersistedState<T> = StoredPersistedState<T> & {
  raw: string | null;
};

type DecodeResult<T> =
  | { ok: true; value: T }
  | { ok: false; problem: PersistenceProblem; detail: string };

export interface Codec<T> {
  readonly version: number;
  decode(raw: string): DecodeResult<T>;
  encode(value: T): string;
}

export interface PersistedStore<T> extends Readable<PersistedState<T>> {
  readonly key: LocalStorageKey | SessionStorageKey;
  readonly area: StorageAreaName;
  readonly crossTab: boolean;
  hydrate(): void;
  set(value: T): boolean;
  setFromJsonValue(value: unknown): boolean;
  clear(): boolean;
  read(): PersistedState<T>;
  readStored(): StoredPersistedState<T>;
  /**
   * The value as the browser has it at this moment, which another tab may
   * have changed since this page last heard, and the page is told. A change
   * the browser could not keep is still in it until then.
   */
  latest(): T;
}

type PersistedStoreOptions<T> = {
  initial: () => T;
  codec: Codec<T>;
  crossTab?: boolean;
  persistInitial?: boolean;
  migrateOnHydrate?: boolean;
  /**
   * Whose this is, for what is kept apart for each member who uses the
   * browser: an account's id, null for nobody's in particular (what is made
   * while signed out), or undefined while it is not known yet. Each has a
   * place of its own, so one member's is never read or written as another's.
   */
  of?: () => string | null | undefined;
} & (
  | { key: LocalStorageKey; area?: 'local' }
  | { key: SessionStorageKey; area: 'session' }
);

export function nullableCodec<T>(codec: Codec<T>): Codec<T | null> {
  return {
    version: codec.version,
    decode: codec.decode,
    // createPersistedStore removes null values before encoding.
    encode: (value) => (value === null ? '' : codec.encode(value)),
  };
}

function storageFor(area: StorageAreaName): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return area === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function createPersistedStore<T>(
  options: PersistedStoreOptions<T>,
): PersistedStore<T> {
  const area = options.area ?? 'local';
  const inner = writable<PersistedState<T>>({
    value: options.initial(),
    hydrated: false,
    diagnostic: null,
  });
  let listening = false;
  /** What this page last read or wrote, and where. */
  let seen: { key: string | null; raw: string | null } | null = null;

  /** Where it is kept now; null while it is not known whose is wanted. */
  function place(): string | null {
    const whose = options.of ? options.of() : null;
    if (whose === undefined) return null;
    return whose === null ? options.key : `${options.key}:${whose}`;
  }

  function inspectStored(): InspectedPersistedState<T> {
    const storage = storageFor(area);
    const key = place();
    if (key === null)
      return {
        present: false,
        raw: null,
        state: { value: options.initial(), hydrated: false, diagnostic: null },
      };
    if (!storage) {
      return {
        present: false,
        raw: null,
        state: {
          value: options.initial(),
          hydrated: true,
          diagnostic:
            typeof window === 'undefined'
              ? null
              : diagnostic('unavailable', 'Storage is unavailable', true),
        },
      };
    }
    let raw: string | null;
    try {
      raw = storage.getItem(key);
    } catch {
      return {
        present: false,
        raw: null,
        state: {
          value: options.initial(),
          hydrated: true,
          diagnostic: diagnostic('unavailable', 'Storage read failed', true),
        },
      };
    }
    if (raw === null)
      return {
        present: false,
        raw: null,
        state: {
          value: options.initial(),
          hydrated: true,
          diagnostic: null,
        },
      };
    const decoded = options.codec.decode(raw);
    return {
      present: true,
      raw,
      state: decoded.ok
        ? { value: decoded.value, hydrated: true, diagnostic: null }
        : {
            value: options.initial(),
            hydrated: true,
            diagnostic: diagnostic(decoded.problem, decoded.detail, true),
          },
    };
  }

  function readStored(): StoredPersistedState<T> {
    const { present, state } = inspectStored();
    return { present, state };
  }

  function read(): PersistedState<T> {
    return inspectStored().state;
  }

  function diagnostic(
    problem: PersistenceProblem,
    detail: string,
    recoverable: boolean,
  ): PersistenceDiagnostic {
    return { key: options.key, problem, detail, recoverable };
  }

  function show(stored: InspectedPersistedState<T>): void {
    seen = { key: place(), raw: stored.raw };
    inner.set(stored.state);
  }

  function latest(): T {
    const key = place();
    let raw: string | null = null;
    try {
      raw = key === null ? null : (storageFor(area)?.getItem(key) ?? null);
    } catch {
      return get(inner).value;
    }
    if (!seen || seen.key !== key || seen.raw !== raw) show(inspectStored());
    return get(inner).value;
  }

  function hydrate() {
    const stored = inspectStored();
    show(stored);
    if (
      options.persistInitial &&
      !stored.present &&
      stored.state.diagnostic === null
    ) {
      set(stored.state.value);
    }
    if (
      options.migrateOnHydrate &&
      stored.present &&
      stored.state.diagnostic === null &&
      options.codec.encode(stored.state.value) !== stored.raw
    ) {
      set(stored.state.value);
    }
    if (
      !listening &&
      options.crossTab &&
      area === 'local' &&
      typeof window !== 'undefined'
    ) {
      listening = true;
      window.addEventListener('storage', (event) => {
        const local = storageFor('local');
        if (
          (event.storageArea === null || event.storageArea === local) &&
          event.key === place()
        )
          show(inspectStored());
      });
    }
  }

  function setFromJsonValue(value: unknown): boolean {
    let raw: string | undefined;
    try {
      raw = JSON.stringify(value);
    } catch {
      return false;
    }
    if (raw === undefined) return false;
    const decoded = options.codec.decode(raw);
    return decoded.ok ? set(decoded.value) : false;
  }

  function set(value: T): boolean {
    const key = place();
    if (key === null) return false;
    const storage = storageFor(area);
    if (!storage) {
      inner.set({
        value,
        hydrated: true,
        diagnostic: diagnostic('unavailable', 'Storage is unavailable', true),
      });
      return false;
    }
    if (value === null) {
      try {
        storage.removeItem(key);
        seen = { key, raw: null };
        inner.set({ value, hydrated: true, diagnostic: null });
        return true;
      } catch {
        return false;
      }
    }
    // A future envelope belongs to a newer application. Never erase it.
    let current: string | null;
    try {
      current = storage.getItem(key);
    } catch {
      inner.set({
        value,
        hydrated: true,
        diagnostic: diagnostic('unavailable', 'Storage read failed', true),
      });
      return false;
    }
    if (current) {
      const parsed = safeJson(current);
      if (
        parsed.ok &&
        isRecord(parsed.value) &&
        typeof parsed.value.version === 'number' &&
        Number.isFinite(parsed.value.version) &&
        Number.isInteger(parsed.value.version) &&
        parsed.value.version >= 0 &&
        parsed.value.version > options.codec.version
      ) {
        const existing = read();
        inner.set({
          value: existing.value,
          hydrated: true,
          diagnostic: diagnostic(
            'unsupported-version',
            `Stored version ${parsed.value.version} is newer than ${options.codec.version}`,
            true,
          ),
        });
        return false;
      }
    }
    try {
      const raw = options.codec.encode(value);
      storage.setItem(key, raw);
      seen = { key, raw };
      inner.set({ value, hydrated: true, diagnostic: null });
      return true;
    } catch {
      inner.set({
        value,
        hydrated: true,
        diagnostic: diagnostic('unavailable', 'Storage write failed', true),
      });
      return false;
    }
  }

  function clear(): boolean {
    const storage = storageFor(area);
    const key = place();
    if (!storage || key === null) return false;
    try {
      storage.removeItem(key);
      seen = { key, raw: null };
      inner.set({ value: options.initial(), hydrated: true, diagnostic: null });
      return true;
    } catch {
      return false;
    }
  }

  return {
    key: options.key,
    area,
    crossTab: Boolean(options.crossTab && area === 'local'),
    subscribe: inner.subscribe,
    hydrate,
    set,
    setFromJsonValue,
    clear,
    read,
    readStored,
    latest,
  };
}

function safeJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false };
  }
}

const jsonCodec = <T>(
  validate: (value: unknown) => T | null,
  version = 0,
): Codec<T> => ({
  version,
  decode(raw) {
    const parsed = safeJson(raw);
    if (!parsed.ok)
      return {
        ok: false,
        problem: 'corrupt-json',
        detail: 'Stored value is not valid JSON',
      };
    if (
      isRecord(parsed.value) &&
      typeof parsed.value.version === 'number' &&
      Number.isFinite(parsed.value.version) &&
      Number.isInteger(parsed.value.version) &&
      parsed.value.version >= 0 &&
      parsed.value.version > version
    ) {
      return {
        ok: false,
        problem: 'unsupported-version',
        detail: `Stored version ${parsed.value.version} is newer than ${version}`,
      };
    }
    const value = validate(parsed.value);
    return value === null
      ? {
          ok: false,
          problem: 'invalid-shape',
          detail: 'Stored value has the wrong shape',
        }
      : { ok: true, value };
  },
  encode: JSON.stringify,
});

export function rawStringCodec(
  validate: (value: string) => boolean = () => true,
): Codec<string> {
  return {
    version: 0,
    decode: (raw) =>
      validate(raw)
        ? { ok: true, value: raw }
        : {
            ok: false,
            problem: 'invalid-shape',
            detail: 'Stored string is invalid',
          },
    encode: (value) => value,
  };
}

export type JsonRecord = Record<string, unknown>;
export type PinnedEntry = JsonRecord & {
  id64: Id64;
  name: string;
  pinned_at: string;
};
export type CompareEntry = JsonRecord & { id64: Id64; name: string };
/** A system looked at in Inspect: only what a link to it needs. */
export type RecentSystem = JsonRecord & { id64: Id64; name: string };

export interface SnapshotDistanceReference extends JsonRecord {
  kind: 'anchor' | 'sol';
  id64: Id64;
  name: string;
}

/** Sol's canonical id64 (`apps/api/src/edfinder_api/helpers.py` `SOL_ID64`). */
export const SNAPSHOT_SOL_ID64: Id64 = parseId64('10477373803');

/**
 * A `sol` reference is trusted only when it carries Sol's id64; an `anchor`
 * reference whose id64 is Sol normalizes to `sol`, exactly as the facade
 * normalizes a Sol anchor, so equal origins always compare equal.
 */
export function normaliseSnapshotDistanceReference(
  value: unknown,
): SnapshotDistanceReference | null {
  if (!isRecord(value)) return null;
  if (value.kind !== 'anchor' && value.kind !== 'sol') return null;
  const id64 = canonicaliseId(value.id64);
  if (id64 === INVALID_PERSISTED_VALUE || typeof value.name !== 'string')
    return null;
  if (id64 === SNAPSHOT_SOL_ID64)
    return { kind: 'sol', id64, name: value.name };
  if (value.kind === 'sol') return null;
  return { kind: 'anchor', id64, name: value.name };
}

/**
 * Where a pin's or a comparison's saved distance was measured from. A save
 * with no reference, or a damaged one, reads as null: its distance is then
 * not known, rather than guessed.
 */
export function snapshotDistanceReference(
  entry: JsonRecord,
): SnapshotDistanceReference | null {
  return normaliseSnapshotDistanceReference(entry.distance_reference);
}

/**
 * Codec step for pins/compare: a distance reference that is present is
 * checked (a damaged one becomes null, never trusted). Everything else in
 * the record is left as it was saved, including the old Find's scores, tier
 * and colony type in saves made before 5 December 2026: nothing reads them
 * now, and they are not rewritten.
 */
function normaliseSnapshotReference<T extends JsonRecord>(entry: T): T {
  if (!('distance_reference' in entry)) return entry;
  return { ...entry, distance_reference: snapshotDistanceReference(entry) };
}

/**
 * Recover an invalid nested distance reference locally, before the recursive
 * id64 canonicalization runs: a malformed `distance_reference.id64` would
 * otherwise poison its entry and make the whole collection decode as
 * `invalid-shape`, discarding every valid snapshot for one optional field.
 */
function recoverSnapshotReferences(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((entry) =>
    isRecord(entry) && 'distance_reference' in entry
      ? {
          ...entry,
          distance_reference: normaliseSnapshotDistanceReference(
            entry.distance_reference,
          ),
        }
      : entry,
  );
}

export const DEFAULT_FC_CONFIG = {
  jump_range_ly: 500,
  cargo_t: 25_000,
  tritium_per_jump: 50,
  tritium_price_cr: 50_000,
} as const;

export interface FcConfig extends JsonRecord {
  jump_range_ly: number;
  cargo_t: number;
  tritium_per_jump: number;
  tritium_price_cr: number;
}

export interface FcState extends JsonRecord {
  waypoints: Array<JsonRecord & { id64?: Id64 | null }>;
  config: FcConfig;
}

export interface VersionedCollection extends JsonRecord {
  state: JsonRecord;
  version: number;
}

export type SavedSystemLabel = 'considering' | 'favourite' | 'ready_to_plan';

export interface MyWorkSystemRecord extends JsonRecord {
  id64: Id64;
  name: string;
  x: number | null;
  y: number | null;
  z: number | null;
  population: number | null;
  is_colonised: boolean;
  labels: SavedSystemLabel[];
  explicit_colonised_at: string | null;
  updated_at: string;
}

export interface MyWorkCollection extends VersionedCollection {
  state: JsonRecord & { systems: Record<string, MyWorkSystemRecord> };
  version: 1;
}

export interface ColonyProjectRecord extends JsonRecord {
  id: string;
  system_id64: Id64;
  build_plan_placements: JsonRecord[];
  selected_body_assignments: JsonRecord;
  declared_roles: JsonRecord[];
  status: 'draft' | 'ready_to_build' | 'building' | 'established';
  archived_at: string | null;
}

export interface ColonyProjectCollection extends VersionedCollection {
  state: JsonRecord & { projects: Record<string, ColonyProjectRecord> };
  version: 3;
}

export interface ExpansionPlanSlot extends JsonRecord {
  slot_index: number;
  system_id64: Id64;
  colony_project_id: string | null;
}

export interface ExpansionPlanRecord extends JsonRecord {
  id: string;
  anchor_system_id64: Id64;
  slots: ExpansionPlanSlot[];
  archived_at: string | null;
}

export interface ExpansionPlanCollection extends VersionedCollection {
  state: JsonRecord & { plans: Record<string, ExpansionPlanRecord> };
  version: 1;
}

/**
 * The named copies of Plan's plans, by the copy's own id, and which copy each
 * system's plan was last opened from (copy ids by system id64). What is in a
 * copy is Plan's: it is kept here as it was saved and checked where it is
 * read (features/plan/copies.ts), so one damaged copy loses no other.
 */
export interface PlanCopiesCollection extends VersionedCollection {
  state: JsonRecord & {
    copies: Record<string, unknown>;
    opened: Record<string, string>;
    /** The copies deleted here that the member's account has yet to delete:
     * each one's system, by the copy's id. */
    gone?: Record<string, string>;
  };
  version: 1;
}

const INVALID_PERSISTED_VALUE = Symbol('invalid-persisted-value');

function canonicaliseId(value: unknown): Id64 | typeof INVALID_PERSISTED_VALUE {
  try {
    // Safe legacy React snapshots used numbers. Converting only safe integers
    // recovers those records without accepting already-rounded identifiers.
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value) || value < 0)
        return INVALID_PERSISTED_VALUE;
      return parseId64(String(value));
    }
    return parseId64(value as string | bigint);
  } catch {
    return INVALID_PERSISTED_VALUE;
  }
}

function canonicaliseIds(value: unknown, key = ''): unknown {
  if (key === 'id64' || key.endsWith('_id64')) {
    if (value === null) return null;
    return canonicaliseId(value);
  }
  if (key === 'id64s' || key.endsWith('_id64s')) {
    if (!Array.isArray(value)) return INVALID_PERSISTED_VALUE;
    const ids = value.map(canonicaliseId);
    return ids.includes(INVALID_PERSISTED_VALUE)
      ? INVALID_PERSISTED_VALUE
      : ids;
  }
  if (Array.isArray(value)) {
    const output = value.map((item) => canonicaliseIds(item));
    return output.includes(INVALID_PERSISTED_VALUE)
      ? INVALID_PERSISTED_VALUE
      : output;
  }
  if (!isRecord(value)) return value;
  const output: JsonRecord = {};
  for (const [childKey, child] of Object.entries(value)) {
    const normalised = canonicaliseIds(child, childKey);
    if (normalised === INVALID_PERSISTED_VALUE) return INVALID_PERSISTED_VALUE;
    output[childKey] = normalised;
  }
  return output;
}

function entryArray<T extends JsonRecord & { id64: Id64 }>(
  value: unknown,
  validate: (entry: JsonRecord & { id64: Id64 }) => entry is T,
): T[] | null {
  if (!Array.isArray(value)) return null;
  const result: T[] = [];
  for (const candidate of value) {
    const normalised = canonicaliseIds(candidate);
    if (
      !isRecord(normalised) ||
      typeof normalised.id64 !== 'string' ||
      !validate(normalised as JsonRecord & { id64: Id64 })
    )
      return null;
    result.push(normalised as T);
  }
  return result;
}

function collectionEnvelope(
  value: unknown,
  acceptedVersion: number,
): VersionedCollection | null {
  const normalised = canonicaliseIds(value);
  if (
    !isRecord(normalised) ||
    !isRecord(normalised.state) ||
    typeof normalised.version !== 'number' ||
    !Number.isFinite(normalised.version) ||
    !Number.isInteger(normalised.version) ||
    normalised.version < 0 ||
    normalised.version > acceptedVersion
  )
    return null;
  return normalised as VersionedCollection;
}

function isSupportedCollectionEnvelope(
  value: unknown,
  acceptedVersion: number,
): value is JsonRecord & { state: JsonRecord; version: number } {
  return (
    isRecord(value) &&
    isRecord(value.state) &&
    typeof value.version === 'number' &&
    Number.isFinite(value.version) &&
    Number.isInteger(value.version) &&
    value.version >= 0 &&
    value.version <= acceptedVersion
  );
}

function normaliseCollectionEnvelope<T extends VersionedCollection>(
  value: unknown,
  collectionKey: string,
  version: number,
  normaliseCollection: (collection: unknown) => JsonRecord,
): T | null {
  if (!isSupportedCollectionEnvelope(value, version)) return null;

  // Canonicalise every field outside the record collection as one unit. Bad
  // records are recovered independently below, while an unsafe identifier in
  // envelope metadata still fails closed.
  const canonical = canonicaliseIds({
    ...value,
    state: { ...value.state, [collectionKey]: {} },
  });
  if (!isRecord(canonical) || !isRecord(canonical.state)) return null;
  canonical.state[collectionKey] = normaliseCollection(
    value.state[collectionKey],
  );
  canonical.version = version;
  return canonical as T;
}

function normaliseLabels(value: unknown): SavedSystemLabel[] {
  if (!Array.isArray(value)) return [];
  const labels = new Set<SavedSystemLabel>();
  for (const candidate of value) {
    if (
      candidate === 'considering' ||
      candidate === 'favourite' ||
      candidate === 'ready_to_plan'
    )
      labels.add(candidate);
  }
  return [...labels];
}

function finiteNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function finiteNumberOrDefault(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normaliseFcConfig(value: unknown): FcConfig {
  const config = isRecord(value) ? value : {};
  return {
    ...config,
    jump_range_ly: finiteNumberOrDefault(
      config.jump_range_ly,
      DEFAULT_FC_CONFIG.jump_range_ly,
    ),
    cargo_t: finiteNumberOrDefault(config.cargo_t, DEFAULT_FC_CONFIG.cargo_t),
    tritium_per_jump: finiteNumberOrDefault(
      config.tritium_per_jump,
      DEFAULT_FC_CONFIG.tritium_per_jump,
    ),
    tritium_price_cr: finiteNumberOrDefault(
      config.tritium_price_cr,
      DEFAULT_FC_CONFIG.tritium_price_cr,
    ),
  };
}

/** React-compatible My Work recovery with the lossless Id64 policy applied. */
export function normaliseMyWorkRecord(
  value: unknown,
  fallbackUpdatedAt = new Date().toISOString(),
): Record<string, MyWorkSystemRecord> {
  const candidates = Array.isArray(value)
    ? value
    : isRecord(value)
      ? Object.values(value)
      : [];
  const systems: Record<string, MyWorkSystemRecord> = {};
  for (const candidate of candidates) {
    const normalised = canonicaliseIds(candidate);
    if (!isRecord(normalised) || typeof normalised.id64 !== 'string') continue;
    const id64 = normalised.id64 as Id64;
    systems[id64] = {
      ...normalised,
      id64,
      name:
        typeof normalised.name === 'string' && normalised.name.trim()
          ? normalised.name.trim()
          : `System ${id64}`,
      x: finiteNumberOrNull(normalised.x),
      y: finiteNumberOrNull(normalised.y),
      z: finiteNumberOrNull(normalised.z),
      population: finiteNumberOrNull(normalised.population),
      is_colonised: Boolean(normalised.is_colonised),
      labels: normaliseLabels(normalised.labels),
      explicit_colonised_at:
        typeof normalised.explicit_colonised_at === 'string'
          ? normalised.explicit_colonised_at
          : null,
      updated_at:
        typeof normalised.updated_at === 'string' && normalised.updated_at
          ? normalised.updated_at
          : fallbackUpdatedAt,
    };
  }
  return systems;
}

function normalisePlacements(value: unknown): JsonRecord[] {
  // Placements are versioned by their owning planner. V2 items are read-only
  // evidence and CPE items must survive hydration without legacy conversion.
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function normaliseColonyStatus(value: unknown): ColonyProjectRecord['status'] {
  return value === 'ready_to_build' ||
    value === 'building' ||
    value === 'established'
    ? value
    : 'draft';
}

export function normaliseColonyProjectRecord(
  value: unknown,
): Record<string, ColonyProjectRecord> {
  const candidates = Array.isArray(value)
    ? value
    : isRecord(value)
      ? Object.values(value)
      : [];
  const projects: Record<string, ColonyProjectRecord> = {};
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    // These opaque planner-owned values must remain byte-for-byte JSON values,
    // including unknown V2 fields and assignment namespaces owned elsewhere.
    const {
      build_plan_placements: placements,
      selected_body_assignments: assignments,
      ...projectFields
    } = candidate;
    const normalised = canonicaliseIds(projectFields);
    if (
      !isRecord(normalised) ||
      typeof normalised.id !== 'string' ||
      !normalised.id ||
      typeof normalised.system_id64 !== 'string'
    )
      continue;
    projects[normalised.id] = {
      ...normalised,
      id: normalised.id,
      system_id64: normalised.system_id64 as Id64,
      build_plan_placements: normalisePlacements(placements),
      selected_body_assignments: isRecord(assignments) ? assignments : {},
      declared_roles: Array.isArray(normalised.declared_roles)
        ? normalised.declared_roles.filter(isRecord)
        : [],
      objective: normalised.objective ?? null,
      start_approach: normalised.start_approach ?? null,
      created_from: normalised.created_from ?? null,
      status: normaliseColonyStatus(normalised.status),
      archived_at:
        typeof normalised.archived_at === 'string'
          ? normalised.archived_at
          : null,
    };
  }
  return projects;
}

function normalisePlanSlot(value: unknown): ExpansionPlanSlot | null {
  const normalised = canonicaliseIds(value);
  if (
    !isRecord(normalised) ||
    typeof normalised.slot_index !== 'number' ||
    !Number.isFinite(normalised.slot_index) ||
    !Number.isInteger(normalised.slot_index) ||
    typeof normalised.system_id64 !== 'string'
  )
    return null;
  return {
    ...normalised,
    slot_index: normalised.slot_index,
    system_id64: normalised.system_id64 as Id64,
    colony_project_id:
      typeof normalised.colony_project_id === 'string'
        ? normalised.colony_project_id
        : null,
  };
}

/**
 * Recover expansion plans record-by-record so malformed profile data cannot
 * make selectors call `.some`/`.find` on a non-array. Valid slots and unknown
 * forward-compatible fields survive migration.
 */
export function normalisePlanRecord(
  value: unknown,
): Record<string, ExpansionPlanRecord> {
  const candidates = Array.isArray(value)
    ? value
    : isRecord(value)
      ? Object.values(value)
      : [];
  const plans: Record<string, ExpansionPlanRecord> = {};
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    const { slots: candidateSlots, ...candidateWithoutSlots } = candidate;
    const normalised = canonicaliseIds(candidateWithoutSlots);
    if (
      !isRecord(normalised) ||
      typeof normalised.id !== 'string' ||
      !normalised.id ||
      typeof normalised.anchor_system_id64 !== 'string'
    )
      continue;
    const slots = Array.isArray(candidateSlots)
      ? candidateSlots
          .map(normalisePlanSlot)
          .filter((slot): slot is ExpansionPlanSlot => slot !== null)
      : [];
    plans[normalised.id] = {
      ...normalised,
      id: normalised.id,
      anchor_system_id64: normalised.anchor_system_id64 as Id64,
      slots,
      archived_at:
        typeof normalised.archived_at === 'string'
          ? normalised.archived_at
          : null,
    };
  }
  return plans;
}

export const pinnedCodec = jsonCodec<PinnedEntry[]>(
  (value) =>
    entryArray<PinnedEntry>(
      recoverSnapshotReferences(value),
      (entry): entry is PinnedEntry =>
        typeof entry.name === 'string' &&
        entry.name.trim().length > 0 &&
        typeof entry.pinned_at === 'string',
    )?.map(normaliseSnapshotReference) ?? null,
);
export const compareCodec = jsonCodec<CompareEntry[]>(
  (value) =>
    entryArray<CompareEntry>(
      recoverSnapshotReferences(value),
      (entry): entry is CompareEntry =>
        typeof entry.name === 'string' && entry.name.trim().length > 0,
    )?.map(normaliseSnapshotReference) ?? null,
);
/** The systems last looked at in Inspect, newest first. */
export const recentSystemsCodec = jsonCodec<RecentSystem[]>((value) =>
  entryArray<RecentSystem>(
    value,
    (entry): entry is RecentSystem =>
      typeof entry.name === 'string' && entry.name.trim().length > 0,
  ),
);
/** Systems saved in this browser whose move to the account was answered. */
/** What is folded open (true) or shut (false), by name. */
export const mapPanelCodec = jsonCodec<Record<string, boolean>>((value) =>
  isRecord(value) &&
  Object.values(value).every((one) => typeof one === 'boolean')
    ? (value as Record<string, boolean>)
    : null,
);
export const broughtOverCodec = jsonCodec<Id64[]>((value) =>
  Array.isArray(value)
    ? value.flatMap((entry) => {
        try {
          return [parseId64(entry)];
        } catch {
          return [];
        }
      })
    : null,
);
/** By a system's number: the body taken for each economy, '' for none. */
export const takenBodiesCodec = jsonCodec<
  Record<string, Record<string, string>>
>((value) =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).flatMap(([id64, chosen]) =>
          isRecord(chosen)
            ? [
                [
                  id64,
                  Object.fromEntries(
                    Object.entries(chosen).filter(
                      (one): one is [string, string] =>
                        typeof one[1] === 'string' &&
                        /^\d{0,20}$/u.test(one[1]),
                    ),
                  ),
                ],
              ]
            : [],
        ),
      )
    : null,
);
/** A day, "2026-12-20", for each system's number. */
export const savedFreeCodec = jsonCodec<Record<string, string>>((value) =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, string] =>
            /^\d{1,19}$/u.test(entry[0]) &&
            typeof entry[1] === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/u.test(entry[1]),
        ),
      )
    : null,
);
export const fcCodec = jsonCodec<FcState>((value) => {
  const normalised = canonicaliseIds(value);
  if (!isRecord(normalised)) return null;
  return {
    ...normalised,
    waypoints: Array.isArray(normalised.waypoints)
      ? normalised.waypoints.filter(isRecord)
      : [],
    config: normaliseFcConfig(normalised.config),
  };
});
export const collectionCodec = (version: number) =>
  jsonCodec<VersionedCollection>(
    (value) => collectionEnvelope(value, version),
    version,
  );

export const myWorkCodec = jsonCodec<MyWorkCollection>(
  (value) =>
    normaliseCollectionEnvelope<MyWorkCollection>(
      value,
      'systems',
      1,
      (systems) => normaliseMyWorkRecord(systems),
    ),
  1,
);

export const colonyProjectsCodec = jsonCodec<ColonyProjectCollection>(
  (value) =>
    normaliseCollectionEnvelope<ColonyProjectCollection>(
      value,
      'projects',
      3,
      (projects) => normaliseColonyProjectRecord(projects),
    ),
  3,
);

export const expansionPlansCodec = jsonCodec<ExpansionPlanCollection>(
  (value) =>
    normaliseCollectionEnvelope<ExpansionPlanCollection>(
      value,
      'plans',
      1,
      (plans) => normalisePlanRecord(plans),
    ),
  1,
);

export const planCopiesCodec = jsonCodec<PlanCopiesCollection>((value) => {
  if (!isSupportedCollectionEnvelope(value, 1) || !isRecord(value.state.copies))
    return null;
  return {
    ...value,
    state: {
      ...value.state,
      copies: value.state.copies,
      opened: textByKey(value.state.opened),
      ...('gone' in value.state ? { gone: textByKey(value.state.gone) } : {}),
    },
    version: 1,
  };
}, 1);

/** The entries of a record that are text; none of anything else. */
function textByKey(value: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(isRecord(value) ? value : {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** Which step of a plan the member has said a real construction site is: the
 * step's id, by the site's market number. */
export const planLinksCodec = jsonCodec<Record<string, string>>((value) =>
  isRecord(value) ? textByKey(value) : null,
);

/** What this browser and the member's account last had the same of one plan
 * or copy. */
export interface PlanKnown {
  /** The account's version; 0 when it is not known to have one. */
  version: number;
  /** The save that wrote it, by the number its browser gave it. */
  save: string;
  /** What was in it, in short (features/plan/account/plan-content.ts). */
  mark: string;
  /** How many builds it had. */
  builds: number;
  /** The browser's own record this is said of (a plan's `id`; empty for a
   * copy). It says nothing of a plan begun afresh after that one was gone. */
  record: string;
  /** The saves sent since and not answered: the account may have them. */
  sent: string[];
}

/** Something done with the member's plans that they should read once. */
export type PlanNotice = { id: string; at: string } & (
  | {
      /** `both`: changed here and elsewhere, and both kept. `emptied`:
       * abandoned elsewhere, and what was changed here kept as a copy. */
      kind: 'both' | 'emptied';
      system: string;
      name: string;
      copy: string;
    }
  | {
      kind: 'brought';
      plans: number;
      copies: number;
      stars: number;
      /** Systems the account had another plan for, with the copy's name. */
      both: { name: string; copy: string }[];
    }
);

/** How a member's plans in this browser stand to those on their account. */
export interface PlanAccountBook {
  /** By system and copy: "<system>/<copy's id, or nothing for the plan>". */
  known: Record<string, PlanKnown>;
  notices: PlanNotice[];
  /** Kept with what belongs to nobody: what each member chose to leave. */
  left: Record<string, string[]>;
}

function readKnown(value: unknown): PlanKnown | null {
  if (
    !isRecord(value) ||
    !Number.isSafeInteger(value.version) ||
    (value.version as number) < 0 ||
    typeof value.mark !== 'string' ||
    typeof value.builds !== 'number'
  )
    return null;
  return {
    version: value.version as number,
    save: typeof value.save === 'string' ? value.save : '',
    mark: value.mark,
    builds: value.builds,
    record: typeof value.record === 'string' ? value.record : '',
    sent: textList(value.sent),
  };
}
const textList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((one): one is string => typeof one === 'string')
    : [];

function readNotice(value: unknown): PlanNotice | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.at !== 'string'
  )
    return null;
  const { id, at } = value;
  const text = (one: unknown) => (typeof one === 'string' ? one : '');
  const count = (one: unknown) => (typeof one === 'number' ? one : 0);
  if (value.kind === 'both' || value.kind === 'emptied')
    return {
      id,
      at,
      kind: value.kind,
      system: text(value.system),
      name: text(value.name),
      copy: text(value.copy),
    };
  if (value.kind !== 'brought') return null;
  return {
    id,
    at,
    kind: 'brought',
    plans: count(value.plans),
    copies: count(value.copies),
    stars: count(value.stars),
    both: (Array.isArray(value.both) ? value.both : [])
      .filter(isRecord)
      .map((one) => ({ name: text(one.name), copy: text(one.copy) })),
  };
}

export const planAccountCodec = jsonCodec<PlanAccountBook>((value) => {
  if (!isRecord(value)) return null;
  const records = (one: unknown) => Object.entries(isRecord(one) ? one : {});
  return {
    known: Object.fromEntries(
      records(value.known).flatMap(([key, one]) => {
        const known = readKnown(one);
        return known ? [[key, known]] : [];
      }),
    ),
    notices: (Array.isArray(value.notices) ? value.notices : []).flatMap(
      (one) => readNotice(one) ?? [],
    ),
    left: Object.fromEntries(
      records(value.left).map(([account, keys]) => [account, textList(keys)]),
    ),
  };
});

export const opaqueJsonCodec: Codec<unknown> = {
  version: 0,
  decode(raw) {
    const parsed = safeJson(raw);
    if (!parsed.ok)
      return {
        ok: false,
        problem: 'corrupt-json',
        detail: 'Stored value is not valid JSON',
      };
    const normalised = canonicaliseIds(parsed.value);
    return normalised === INVALID_PERSISTED_VALUE
      ? {
          ok: false,
          problem: 'invalid-shape',
          detail: 'Stored value contains an unsafe identifier',
        }
      : { ok: true, value: normalised };
  },
  encode(value) {
    const raw = JSON.stringify(value);
    if (raw === undefined)
      throw new TypeError('Value is not JSON serialisable');
    return raw;
  },
};

export const SYNC_KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
export const profileSyncKeyCodec = rawStringCodec((value) =>
  SYNC_KEY_PATTERN.test(value),
);
export const selectedRouteCodec = jsonCodec<{
  state: { selectedRouteId: string | null };
  version: number;
}>((value) => {
  if (
    !isRecord(value) ||
    !isRecord(value.state) ||
    value.version !== 0 ||
    (value.state.selectedRouteId !== null &&
      typeof value.state.selectedRouteId !== 'string')
  )
    return null;
  return {
    ...value,
    state: { ...value.state, selectedRouteId: value.state.selectedRouteId },
    version: 0,
  } as { state: { selectedRouteId: string | null }; version: number };
});

export type ExobiologyMark = 'done' | 'skip';

/** What this browser remembers for the Exobiology page: the jump range and
 * distance typed last, and what they look for where it is not what the page does. The planets marked done or skipped, by number, are here
 * only until the member's account has them. */
export interface ExobiologyChoices {
  jumpRange: string;
  distance: number | null;
  lookFor?: string | null;
  /** Only what would be new in their codex. */
  onlyNew?: boolean;
  marks: Record<string, ExobiologyMark>;
}

export const exobiologyCodec = jsonCodec<ExobiologyChoices>((value) => {
  if (!isRecord(value)) return null;
  const marks: Record<string, ExobiologyMark> = {};
  for (const [body, mark] of Object.entries(
    isRecord(value.marks) ? value.marks : {},
  ))
    if (/^\d{1,19}$/u.test(body) && (mark === 'done' || mark === 'skip'))
      marks[body] = mark;
  return {
    jumpRange: typeof value.jumpRange === 'string' ? value.jumpRange : '',
    distance: finiteNumberOrNull(value.distance),
    lookFor: typeof value.lookFor === 'string' ? value.lookFor : null,
    onlyNew: value.onlyNew === true,
    marks,
  };
});

/** What the Mining page cannot know and asks once, for each commander. What was
 * typed stays as it was typed. */
export interface MiningShip {
  power: string;
  hold: string;
  pad: 'S' | 'M' | 'L';
  /** Empty: the longest jump their journals tell of. */
  range: string;
  /** Tons an hour; empty for the page's guess. */
  rate: string;
}
/** Merits for the member; or for their power: hold its systems, take a free one, or
 * weaken another power's. */
export const MINING_GOALS = ['me', 'hold', 'take', 'weaken'] as const;
export type MiningGoal = (typeof MINING_GOALS)[number];
export interface MiningChoices {
  /** By Frontier ID; '' while there is none. */
  ships: Record<string, MiningShip>;
  how: 'laser' | 'core' | 'all';
  within: 50 | 100;
  goal: MiningGoal;
}

export const miningCodec = jsonCodec<MiningChoices>((value) => {
  if (!isRecord(value)) return null;
  const ships: Record<string, MiningShip> = {};
  const text = (one: unknown): string => (typeof one === 'string' ? one : '');
  for (const [fid, ship] of Object.entries(
    isRecord(value.ships) ? value.ships : {},
  ))
    if (/^(F\d{1,20})?$/u.test(fid) && isRecord(ship))
      ships[fid] = {
        power: text(ship.power),
        hold: text(ship.hold),
        pad: ship.pad === 'S' || ship.pad === 'M' ? ship.pad : 'L',
        range: text(ship.range),
        rate: text(ship.rate),
      };
  return {
    ships,
    how: value.how === 'core' || value.how === 'all' ? value.how : 'laser',
    within: value.within === 100 ? 100 : 50,
    goal: MINING_GOALS.find((one) => one === value.goal) ?? 'me',
  };
});

/** What a member has marked, as this browser has it from their account, and
 * what the account does not have yet. */
export interface MarksBook {
  kept: Marks;
  /** The oldest first; one for each thing. */
  waiting: WaitingMark[];
}
export interface WaitingMark {
  kind: MarkKind;
  thing: string;
  /** Null for a mark taken off. */
  mark: Mark | null;
  /** When it was made, in milliseconds. */
  at: number;
}
/** What can be said of each kind of thing (MARKS in
 * apps/api/src/edfinder_api/member_marks.py). */
const MARKS_OF: Readonly<Record<MarkKind, readonly Mark[]>> = {
  planet: ['done', 'skip'],
  system: ['done', 'skip'],
  build: ['on', 'off'],
  planned: ['on'],
  finished: ['put_back'],
  faction: ['follow'],
  news: ['seen'],
  claim: ['gone'],
};
/** "2027-01-17". */
export const isDay = (text: unknown): text is MarkedDay =>
  typeof text === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/u.test(text) &&
  !Number.isNaN(Date.parse(text));

export const marksBookCodec = jsonCodec<MarksBook>((value) => {
  if (!isRecord(value)) return null;
  const known = (kind: unknown, mark: unknown): mark is Mark =>
    typeof kind === 'string' &&
    Object.hasOwn(MARKS_OF, kind) &&
    (MARKS_OF[kind as MarkKind].includes(mark as Mark) ||
      (kind === 'claim' && isDay(mark)));
  const kept = isRecord(value.kept) ? value.kept : {};
  return {
    kept: Object.fromEntries(
      Object.entries(kept).flatMap(([kind, things]) =>
        isRecord(things)
          ? [
              [
                kind,
                Object.fromEntries(
                  Object.entries(things).filter(([, mark]) =>
                    known(kind, mark),
                  ),
                ),
              ],
            ]
          : [],
      ),
    ) as Marks,
    waiting: (Array.isArray(value.waiting) ? value.waiting : []).flatMap(
      (one): WaitingMark[] =>
        isRecord(one) &&
        typeof one.thing === 'string' &&
        typeof one.at === 'number' &&
        Object.hasOwn(MARKS_OF, String(one.kind)) &&
        (one.mark === null || known(one.kind, one.mark))
          ? [
              {
                kind: one.kind as MarkKind,
                thing: one.thing,
                mark: one.mark as Mark | null,
                at: one.at,
              },
            ]
          : [],
    ),
  };
});

/** What the member said of a system they claimed. It goes with that claim: one
 * made later starts afresh. */
export interface ClaimMark {
  /** When the claim was made, as the site gave it. */
  claimed_at: string;
  /** The last day for the first port, as the game shows it: "2027-01-17". */
  due?: string;
  /** "No longer mine". */
  gone?: true;
}
/** By the system's number. */
export type ClaimMarks = Record<string, ClaimMark>;

export const claimMarksCodec = jsonCodec<ClaimMarks>((value) => {
  if (!isRecord(value)) return null;
  const marks: ClaimMarks = {};
  for (const [id64, mark] of Object.entries(value))
    if (
      /^\d{1,20}$/u.test(id64) &&
      isRecord(mark) &&
      typeof mark.claimed_at === 'string'
    )
      marks[id64] = {
        claimed_at: mark.claimed_at,
        ...(isDay(mark.due) ? { due: mark.due } : {}),
        ...(mark.gone === true ? { gone: true as const } : {}),
      };
  return marks;
});

/** The systems the last exobiology search found, best first, with only what
 * the front page says of one. */
export interface NextTargets {
  /** When it was searched, and around which system. */
  found_at: string;
  start: string;
  /** The jump range it was searched with. */
  range_ly?: number;
  /** The one species it was for; none for all the well paid ones. */
  species?: string;
  /** The commander it was for, by their Frontier ID. */
  whose?: string | null;
  /** When they last flew along it: something of it was pressed, or they came to one
   * of its systems. */
  used_at?: string;
  stops: NextTargetStop[];
}
export interface NextTargetStop {
  id64: string;
  name: string;
  jumps: number;
  distance_ly: number;
  /** Where it is, to say how far it is from wherever they are by then. */
  place?: { x: number; y: number; z: number } | null;
  /** The star its life goes by, where it goes by one. */
  star: string | null;
  /** The one they arrive at; none in a list kept from before the map asked for it. */
  main_star?: string | null;
  /** Whether what it is worth is known to be there, or only can be. */
  known: boolean;
  planets: {
    id: string;
    name: string;
    check: string;
    worth_cr: number;
    /** What all the life there pays with the bonus; none in one kept from before
     * that was said. */
    with_bonus_cr?: number;
    /** How likely it is there, from 0 to 1, where that was measured. */
    chance?: number;
    /** The kinds of life it is listed for; none in one kept from before the map
     * asked for it. */
    genera?: string[];
    /** To be landed on before any other target, for who is in its system
     * (poor-ones.ts); not there in one kept from before the map asked for it. */
    worth_landing?: true;
  }[];
}

const placeOrNone = (value: unknown): NextTargetStop['place'] =>
  isRecord(value) &&
  typeof value.x === 'number' &&
  typeof value.y === 'number' &&
  typeof value.z === 'number'
    ? { x: value.x, y: value.y, z: value.z }
    : null;

export const nextTargetsCodec = jsonCodec<NextTargets>((value) => {
  if (
    !isRecord(value) ||
    typeof value.found_at !== 'string' ||
    typeof value.start !== 'string' ||
    !Array.isArray(value.stops)
  )
    return null;
  const stops = value.stops.flatMap((stop): NextTargetStop[] =>
    isRecord(stop) &&
    typeof stop.id64 === 'string' &&
    typeof stop.name === 'string' &&
    typeof stop.jumps === 'number' &&
    typeof stop.distance_ly === 'number' &&
    Array.isArray(stop.planets)
      ? [
          {
            id64: stop.id64,
            name: stop.name,
            jumps: stop.jumps,
            distance_ly: stop.distance_ly,
            place: placeOrNone(stop.place),
            star: typeof stop.star === 'string' ? stop.star : null,
            ...(typeof stop.main_star === 'string'
              ? { main_star: stop.main_star }
              : {}),
            known: stop.known === true,
            planets: stop.planets.flatMap((planet) =>
              isRecord(planet) &&
              typeof planet.id === 'string' &&
              typeof planet.name === 'string' &&
              typeof planet.check === 'string' &&
              typeof planet.worth_cr === 'number'
                ? [
                    {
                      id: planet.id,
                      name: planet.name,
                      check: planet.check,
                      worth_cr: planet.worth_cr,
                      ...(typeof planet.with_bonus_cr === 'number'
                        ? { with_bonus_cr: planet.with_bonus_cr }
                        : {}),
                      ...(typeof planet.chance === 'number'
                        ? { chance: planet.chance }
                        : {}),
                      ...(Array.isArray(planet.genera) &&
                      planet.genera.every((one) => typeof one === 'string')
                        ? { genera: planet.genera }
                        : {}),
                      ...(planet.worth_landing === true
                        ? { worth_landing: true as const }
                        : {}),
                    },
                  ]
                : [],
            ),
          },
        ]
      : [],
  );
  return {
    found_at: value.found_at,
    start: value.start,
    ...(typeof value.range_ly === 'number' ? { range_ly: value.range_ly } : {}),
    ...(typeof value.species === 'string' ? { species: value.species } : {}),
    ...(typeof value.whose === 'string' ? { whose: value.whose } : {}),
    ...(typeof value.used_at === 'string' ? { used_at: value.used_at } : {}),
    stops,
  };
});

export const id64StringCodec: Codec<Id64> = {
  version: 0,
  decode(raw) {
    try {
      return { ok: true, value: parseId64(raw) };
    } catch {
      return {
        ok: false,
        problem: 'invalid-shape',
        detail: 'Stored identifier is not a canonical uint64',
      };
    }
  },
  encode: (value) => value,
};
export const densityCodec = rawStringCodec(
  (value) =>
    value === 'compact' || value === 'comfortable' || value === 'spacious',
);
/** Plan's chart under each port: main ports, all ports, market links or none. */
export const planChartsCodec = rawStringCodec(
  (value) =>
    value === 'main' ||
    value === 'all' ||
    value === 'links' ||
    value === 'none',
);
/** The site's two looks. app.html reads the same two words before anything is
 * drawn, so a third needs adding there too. */
export type Look = 'steel' | 'hud';
export const lookCodec = rawStringCodec(
  (value) => value === 'steel' || value === 'hud',
) as Codec<Look>;
/** Whose to show: "all", or one commander by their Frontier ID. */
export const commanderShownCodec = rawStringCodec(
  (value) => value === 'all' || /^F[0-9]{1,20}$/.test(value),
);
/** Whether the Account page's note about older journal files is shown. */
export const oldJournalsNoteCodec = rawStringCodec(
  (value) => value === 'shown' || value === 'hidden',
);
/** Plan's System layout shown as cards for the bodies, as planets on a
 * line, or as a table of builds. */
export const planSystemViewCodec = rawStringCodec(
  (value) => value === 'bodies' || value === 'line' || value === 'table',
);
/** Plan's Bodies laid out as a band for each planet, or as cards in columns. */
export const planTilingCodec = rawStringCodec(
  (value) => value === 'rows' || value === 'columns',
);
/** Whether Plan's body tree hides the bodies with no builds on them. */
export const planHideEmptyBodiesCodec = rawStringCodec(
  (value) => value === 'yes' || value === 'no',
);
/** The features ticked in Plan's "Filter bodies", and whether they pick the
 * bodies to show or the ones to leave out: "including:landable,rings". */
export const planBodyFilterCodec = rawStringCodec((value) =>
  /^(?:including|excluding):(?:[a-z_]+(?:,[a-z_]+)*)?$/u.test(value),
);
/** Whether the builds in Plan's System layout have their names on them. */
export const planShowNamesCodec = rawStringCodec(
  (value) => value === 'yes' || value === 'no',
);
/** Whether the drawing of the system in Plan's System layout is shown. */
export const planSchematicCodec = rawStringCodec(
  (value) => value === 'shown' || value === 'hidden',
);
/** Whether the screen is kept on while the site is in view. */
export const screenOnCodec = rawStringCodec(
  (value) => value === 'on' || value === 'off',
);
/** Whether Plan's Summary applies the experimental weighting of the stats. */
export const planStatsWeightingCodec = rawStringCodec(
  (value) => value === 'on' || value === 'off',
);
/** The systems starred on Plan's opening page, and whether it shows only
 * those. */
export interface PlanFavourites {
  systems: Id64[];
  only: boolean;
  /** The ones the member's account had when last heard; what is different has
   * been changed here since. */
  onAccount?: Id64[];
}
export const planFavouritesCodec = jsonCodec<PlanFavourites>((value) => {
  if (!isRecord(value) || !Array.isArray(value.systems)) return null;
  return {
    systems: systemNumbers(value.systems),
    only: value.only === true,
    ...(Array.isArray(value.onAccount)
      ? { onAccount: systemNumbers(value.onAccount) }
      : {}),
  };
});
/** The systems' numbers in a list, each once; anything else is left out. */
function systemNumbers(list: readonly unknown[]): Id64[] {
  const systems = new Set<Id64>();
  for (const id of list) {
    try {
      if (typeof id === 'string') systems.add(parseId64(id));
    } catch {
      // Not a system's number: the others are kept.
    }
  }
  return [...systems];
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
