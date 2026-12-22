import {
  DEFAULT_FC_CONFIG,
  PERSISTENCE_KEYS,
  colonyProjectsCodec,
  compareCodec,
  createPersistedStore,
  densityCodec,
  planChartsCodec,
  commanderShownCodec,
  mapPanelCodec,
  planFavouritesCodec,
  planCopiesCodec,
  planTilingCodec,
  planHideEmptyBodiesCodec,
  planSchematicCodec,
  planStatsWeightingCodec,
  planSystemViewCodec,
  exobiologyCodec,
  expansionPlansCodec,
  fcCodec,
  generateSyncKey,
  id64StringCodec,
  lookCodec,
  myWorkCodec,
  nullableCodec,
  opaqueJsonCodec,
  pinnedCodec,
  profileSyncKeyCodec,
  rawStringCodec,
  selectedRouteCodec,
  syncKeyCodec,
  type ColonyProjectCollection,
  type CompareEntry,
  type ExobiologyChoices,
  type ExpansionPlanCollection,
  type FcState,
  type Look,
  type MyWorkCollection,
  type PinnedEntry,
  type PlanFavourites,
  type PlanCopiesCollection,
} from './storage';
import type { Id64 } from '../domain/id64';

/**
 * Active local stores use one native-storage-event listener per singleton.
 * Same-tab callers use `.set`; listeners only re-read and never write, so
 * profile imports do not need synthetic events and cannot form feedback loops.
 */
export const CROSS_TAB_POLICY = 'guarded-native-storage-event' as const;
const CROSS_TAB = true;
const initialSyncKey = generateSyncKey();

export const pins = createPersistedStore<PinnedEntry[]>({
  key: PERSISTENCE_KEYS.pins,
  initial: () => [],
  codec: pinnedCodec,
  crossTab: CROSS_TAB,
  migrateOnHydrate: true,
});
export const compare = createPersistedStore<CompareEntry[]>({
  key: PERSISTENCE_KEYS.compare,
  initial: () => [],
  codec: compareCodec,
  crossTab: CROSS_TAB,
  migrateOnHydrate: true,
});
export const syncKey = createPersistedStore({
  key: PERSISTENCE_KEYS.syncKey,
  initial: () => ({ state: { syncKey: initialSyncKey }, version: 0 }),
  codec: syncKeyCodec,
  crossTab: CROSS_TAB,
  persistInitial: true,
});
export const selectedRoute = createPersistedStore({
  key: PERSISTENCE_KEYS.selectedRoute,
  initial: () => ({ state: { selectedRouteId: null }, version: 0 }),
  codec: selectedRouteCodec,
  crossTab: CROSS_TAB,
});
export const myWork = createPersistedStore<MyWorkCollection>({
  key: PERSISTENCE_KEYS.myWork,
  initial: () => ({ state: { systems: {} }, version: 1 }),
  codec: myWorkCodec,
  crossTab: CROSS_TAB,
  migrateOnHydrate: true,
});
export const colonyProjects = createPersistedStore<ColonyProjectCollection>({
  key: PERSISTENCE_KEYS.colonyProjects,
  initial: () => ({ state: { projects: {} }, version: 3 }),
  codec: colonyProjectsCodec,
  crossTab: CROSS_TAB,
  migrateOnHydrate: true,
});
export const expansionPlans = createPersistedStore<ExpansionPlanCollection>({
  key: PERSISTENCE_KEYS.expansionPlans,
  initial: () => ({ state: { plans: {} }, version: 1 }),
  codec: expansionPlansCodec,
  crossTab: CROSS_TAB,
  migrateOnHydrate: true,
});
export const fcRoute = createPersistedStore<FcState>({
  key: PERSISTENCE_KEYS.fcRoute,
  initial: () => ({ waypoints: [], config: { ...DEFAULT_FC_CONFIG } }),
  codec: fcCodec,
  crossTab: CROSS_TAB,
  migrateOnHydrate: true,
});
export const profileSyncKey = createPersistedStore({
  key: PERSISTENCE_KEYS.profileSyncKey,
  initial: () => '',
  codec: profileSyncKeyCodec,
  crossTab: CROSS_TAB,
});
export const profileSyncLast = createPersistedStore({
  key: PERSISTENCE_KEYS.profileSyncLast,
  initial: () => '',
  codec: rawStringCodec(),
  crossTab: CROSS_TAB,
});
export const selectedSystem = createPersistedStore<Id64 | null>({
  key: PERSISTENCE_KEYS.selectedSystem,
  initial: () => null,
  codec: nullableCodec(id64StringCodec),
  crossTab: CROSS_TAB,
});
export const density = createPersistedStore({
  key: PERSISTENCE_KEYS.density,
  initial: () => 'comfortable',
  codec: densityCodec,
  crossTab: CROSS_TAB,
  persistInitial: true,
});
/**
 * What the thin bar under each port in Plan's System layout shows. It is
 * this browser's own choice: not synced with a profile.
 */
export const planCharts = createPersistedStore({
  key: PERSISTENCE_KEYS.planCharts,
  initial: () => 'main',
  codec: planChartsCodec,
  crossTab: CROSS_TAB,
});
/** Whether Plan's System layout shows the bodies or a table of the builds. */
export const planSystemView = createPersistedStore({
  key: PERSISTENCE_KEYS.planSystemView,
  initial: () => 'bodies',
  codec: planSystemViewCodec,
  crossTab: CROSS_TAB,
});
/** Whether Plan's Bodies are bands across the page or cards in columns. */
export const planTiling = createPersistedStore({
  key: PERSISTENCE_KEYS.planTiling,
  initial: () => 'columns',
  codec: planTilingCodec,
  crossTab: CROSS_TAB,
});
/** Whether Plan's body tree leaves out the bodies with no builds. */
export const planHideEmptyBodies = createPersistedStore({
  key: PERSISTENCE_KEYS.planHideEmptyBodies,
  initial: () => 'no',
  codec: planHideEmptyBodiesCodec,
  crossTab: CROSS_TAB,
});
/**
 * Whether the drawing of the system above Plan's body list is shown or
 * folded away. Empty until this browser chooses: the drawing is then shown on
 * a wide screen and folded on a phone, where it would push the bodies down.
 */
export const planSchematic = createPersistedStore({
  key: PERSISTENCE_KEYS.planSchematic,
  initial: () => '',
  codec: planSchematicCodec,
  crossTab: CROSS_TAB,
});
/**
 * The Exobiology page's jump range and distance, and the planets marked done
 * or skipped. This browser's own: not synced with a profile.
 */
export const exobiology = createPersistedStore<ExobiologyChoices>({
  key: PERSISTENCE_KEYS.exobiology,
  initial: () => ({ jumpRange: '', distance: null, marks: {} }),
  codec: exobiologyCodec,
  crossTab: CROSS_TAB,
});
/**
 * Whether Plan's Summary shows the system's stats with the experimental
 * weighting of the first port and of later builds. On until this browser
 * turns it off, as on Raven Colonial.
 */
export const planStatsWeighting = createPersistedStore({
  key: PERSISTENCE_KEYS.planStatsWeighting,
  initial: () => 'on',
  codec: planStatsWeightingCodec,
  crossTab: CROSS_TAB,
});
/**
/** The systems starred on Plan's opening page, and its "Favourites only". */
export const planFavourites = createPersistedStore<PlanFavourites>({
  key: PERSISTENCE_KEYS.planFavourites,
  initial: () => ({ systems: [], only: false }),
  codec: planFavouritesCodec,
  crossTab: CROSS_TAB,
});
/** The named copies of Plan's plans: in this browser only, never synced. */
export const planCopies = createPersistedStore<PlanCopiesCollection>({
  key: PERSISTENCE_KEYS.planCopies,
  initial: () => ({ state: { copies: {}, opened: {} }, version: 1 }),
  codec: planCopiesCodec,
  crossTab: CROSS_TAB,
});
/**
 * Which look the site wears: Steel or HUD. This browser's own, not synced with
 * a profile; every open tab follows it.
 */
export const look = createPersistedStore<Look>({
  key: PERSISTENCE_KEYS.look,
  initial: () => 'steel',
  codec: lookCodec,
  crossTab: CROSS_TAB,
});
/** Whose systems the Build cards, Haul and the map's colonies show, for a
 * member with more than one commander: one choice for all three. */
export const commanderShown = createPersistedStore({
  key: PERSISTENCE_KEYS.commanderShown,
  initial: () => 'all',
  codec: commanderShownCodec,
  crossTab: CROSS_TAB,
});
/** What the member opened and shut in the Map page's panel. */
export const mapPanel = createPersistedStore<Record<string, boolean>>({
  key: PERSISTENCE_KEYS.mapPanel,
  initial: () => ({}),
  codec: mapPanelCodec,
});
export const adminToken = createPersistedStore({
  key: PERSISTENCE_KEYS.adminToken,
  area: 'session',
  initial: () => '',
  codec: rawStringCodec(),
});

/** Opaque legacy profile payload; there is deliberately no active feature store. */
export const legacyColonyPassthrough = createPersistedStore<unknown | null>({
  key: PERSISTENCE_KEYS.legacyColony,
  initial: () => null,
  codec: nullableCodec(opaqueJsonCodec),
});

export const applicationStores = {
  pins,
  compare,
  syncKey,
  selectedRoute,
  myWork,
  colonyProjects,
  expansionPlans,
  fcRoute,
  profileSyncKey,
  profileSyncLast,
  selectedSystem,
  density,
};

let applicationStoresHydrated = false;

export function hydrateApplicationStores(): void {
  if (applicationStoresHydrated) return;
  applicationStoresHydrated = true;
  // The credential is hydrated for its dedicated control but is never exposed
  // through the application/profile-sync service inventory.
  adminToken.hydrate();
  for (const store of Object.values(applicationStores)) store.hydrate();
}

export type MyWorkState = MyWorkCollection;
