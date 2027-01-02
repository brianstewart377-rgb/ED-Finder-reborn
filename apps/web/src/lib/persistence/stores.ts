import {
  DEFAULT_FC_CONFIG,
  PERSISTENCE_KEYS,
  claimMarksCodec,
  colonyProjectsCodec,
  compareCodec,
  createPersistedStore,
  densityCodec,
  planChartsCodec,
  commanderShownCodec,
  oldJournalsNoteCodec,
  mapPanelCodec,
  planFavouritesCodec,
  planAccountCodec,
  planCopiesCodec,
  planLinksCodec,
  planTilingCodec,
  planBodyFilterCodec,
  planHideEmptyBodiesCodec,
  planShowNamesCodec,
  planSchematicCodec,
  screenOnCodec,
  planStatsWeightingCodec,
  planSystemViewCodec,
  exobiologyCodec,
  expansionPlansCodec,
  fcCodec,
  id64StringCodec,
  lookCodec,
  marksBookCodec,
  miningCodec,
  myWorkCodec,
  nextTargetsCodec,
  nullableCodec,
  opaqueJsonCodec,
  pinnedCodec,
  profileSyncKeyCodec,
  rawStringCodec,
  selectedRouteCodec,
  type ClaimMarks,
  type ColonyProjectCollection,
  type CompareEntry,
  type ExobiologyChoices,
  type ExpansionPlanCollection,
  type FcState,
  type Look,
  type MarksBook,
  type MiningChoices,
  type MyWorkCollection,
  type NextTargets,
  type PinnedEntry,
  type PlanAccountBook,
  type PlanFavourites,
  type PlanCopiesCollection,
} from './storage';
import type { Id64 } from '../domain/id64';

/**
 * Active local stores use one native-storage-event listener per singleton.
 * Same-tab callers use `.set`; listeners only re-read and never write, so they
 * cannot form feedback loops.
 */
const CROSS_TAB = true;

/** What a browser had pinned before there were bookmarks on the account. Only
 * read now, to be offered to the account (features/notes/SavedSystems.svelte). */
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
/** The features ticked in Plan's "Filter bodies" (body-filter.ts). */
export const planBodyFilter = createPersistedStore({
  key: PERSISTENCE_KEYS.planBodyFilter,
  initial: () => 'including:',
  codec: planBodyFilterCodec,
  crossTab: CROSS_TAB,
});
/** Whether the builds in Plan's System layout have their names on them. */
export const planShowNames = createPersistedStore({
  key: PERSISTENCE_KEYS.planShowNames,
  initial: () => 'yes',
  codec: planShowNamesCodec,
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
/** Whether the screen is kept on while the site is in view ("on"). A phone's own
 * choice: not synced. */
export const screenOn = createPersistedStore({
  key: PERSISTENCE_KEYS.screenOn,
  initial: () => 'off',
  codec: screenOnCodec,
  crossTab: CROSS_TAB,
});
/**
 * The Exobiology page's jump range and distance. This browser's own: not synced
 * with a profile. The planets marked done or skipped are here only until the
 * member's account has them (features/exobiology/planet-marks.ts).
 */
export const exobiology = createPersistedStore<ExobiologyChoices>({
  key: PERSISTENCE_KEYS.exobiology,
  initial: () => ({ jumpRange: '', distance: null, marks: {} }),
  codec: exobiologyCodec,
  crossTab: CROSS_TAB,
});
/** What the Mining page asks once: the power, the hold, the pad and how they mine.
 * Kept in this browser, apart for each account. */
export const createMiningChoices = (of: () => string | undefined) =>
  createPersistedStore<MiningChoices>({
    key: PERSISTENCE_KEYS.mining,
    initial: () => ({ ships: {}, how: 'laser', within: 50, goal: 'me' }),
    codec: miningCodec,
    crossTab: CROSS_TAB,
    of,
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
 * Whose plans the pages of this browser show and change: a member's, by their
 * account's id; null for nobody's in particular, which is what is made while
 * signed out; undefined while the page opens and it is not known who is there.
 * features/plan/account/plan-account.svelte.ts decides, and nothing else.
 */
export type PlansOf = string | null | undefined;

/** The account whose plans this browser showed last, until they sign out. */
const lastPlansOf = createPersistedStore<string | null>({
  key: PERSISTENCE_KEYS.plansOf,
  initial: () => null,
  codec: nullableCodec(rawStringCodec((value) => value.length > 0)),
});
export const rememberedPlansOf = (): string | null => lastPlansOf.read().value;

/** A member's plans and what goes with them, each kept in their own place. */
export function createPlanStores(of: () => PlansOf) {
  return {
    /** The plans, one for each system. */
    projects: createPersistedStore<ColonyProjectCollection>({
      key: PERSISTENCE_KEYS.colonyProjects,
      initial: () => ({ state: { projects: {} }, version: 3 }),
      codec: colonyProjectsCodec,
      crossTab: CROSS_TAB,
      migrateOnHydrate: true,
      of,
    }),
    /** The named copies of the plans. */
    copies: createPersistedStore<PlanCopiesCollection>({
      key: PERSISTENCE_KEYS.planCopies,
      initial: () => ({ state: { copies: {}, opened: {} }, version: 1 }),
      codec: planCopiesCodec,
      crossTab: CROSS_TAB,
      of,
    }),
    /** Which step each real construction site is. */
    links: createPersistedStore<Record<string, string>>({
      key: PERSISTENCE_KEYS.planLinks,
      initial: () => ({}),
      codec: planLinksCodec,
      crossTab: CROSS_TAB,
      of,
    }),
    /** The systems starred on Plan's opening page, and its "Favourites
     * only", which stays this browser's own. */
    favourites: createPersistedStore<PlanFavourites>({
      key: PERSISTENCE_KEYS.planFavourites,
      initial: () => ({ systems: [], only: false }),
      codec: planFavouritesCodec,
      crossTab: CROSS_TAB,
      of,
    }),
    /** What the account has of all this. */
    book: createPersistedStore<PlanAccountBook>({
      key: PERSISTENCE_KEYS.planAccount,
      initial: () => ({ known: {}, notices: [], left: {} }),
      codec: planAccountCodec,
      crossTab: CROSS_TAB,
      of,
    }),
  };
}
export type PlanStores = ReturnType<typeof createPlanStores>;

let plansOf: PlansOf;
let plansOfDecided = false;
/** Whose plans are shown. A browser that showed a member's last waits to be
 * told who is there now; any other starts with nobody's, as it always did. */
export function plansShownOf(): PlansOf {
  if (!plansOfDecided) {
    plansOf = rememberedPlansOf() === null ? null : undefined;
    plansOfDecided = true;
  }
  return plansOf;
}
export const planStores = createPlanStores(plansShownOf);
export function showPlansOf(whose: string | null): void {
  plansOf = whose;
  plansOfDecided = true;
  if (rememberedPlansOf() !== whose) lastPlansOf.set(whose);
  for (const store of Object.values(planStores)) store.hydrate();
}
/** For tests: as a page that has just been opened. */
export function forgetWhosePlansAreShown(): void {
  plansOfDecided = false;
}

export const colonyProjects = planStores.projects;
export const planCopies = planStores.copies;
export const planLinks = planStores.links;
export const planFavourites = planStores.favourites;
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
/** Whose systems, samples and flights are shown, for a member with more than
 * one commander: one choice wherever it is asked. */
export const commanderShown = createPersistedStore({
  key: PERSISTENCE_KEYS.commanderShown,
  initial: () => 'all',
  codec: commanderShownCodec,
  crossTab: CROSS_TAB,
});
/** Whether the Account page asks for older journal files, or the member has
 * hidden that. Kept in this browser, apart for each account: the site has no
 * table for what a member chose. */
export const createOldJournalsNote = (of: () => string | undefined) =>
  createPersistedStore({
    key: PERSISTENCE_KEYS.oldJournalsNote,
    initial: () => 'shown',
    codec: oldJournalsNoteCodec,
    of,
  });
/** What the member said of the systems they claimed: the day the game shows for
 * the first port, and "No longer mine". Apart for each account that uses this
 * browser, as the search below is. */
export const createClaimMarks = (of: () => string | undefined) =>
  createPersistedStore<ClaimMarks>({
    key: PERSISTENCE_KEYS.claimMarks,
    initial: () => ({}),
    codec: claimMarksCodec,
    crossTab: CROSS_TAB,
    of,
  });
/** What a member has marked, for each account that uses this browser apart: what
 * their account said it has, and what it does not have yet. */
export type MarksBookKey =
  | typeof PERSISTENCE_KEYS.planetMarks
  | typeof PERSISTENCE_KEYS.systemMarks
  | typeof PERSISTENCE_KEYS.buildMarks
  | typeof PERSISTENCE_KEYS.followedFactions
  | typeof PERSISTENCE_KEYS.newsMarks
  | typeof PERSISTENCE_KEYS.claimsMarked;
export const createMarksBook = (
  key: MarksBookKey,
  of: () => string | undefined,
) =>
  createPersistedStore<MarksBook>({
    key,
    initial: () => ({ kept: {}, waiting: [] }),
    codec: marksBookCodec,
    crossTab: CROSS_TAB,
    of,
  });
/** What the last exobiology search found, for the front page: the search is a
 * large one for the site, and is not made again just to show the next stop. */
export const createNextTargets = (of: () => string | undefined) =>
  createPersistedStore<NextTargets | null>({
    key: PERSISTENCE_KEYS.nextTargets,
    initial: () => null,
    codec: nullableCodec(nextTargetsCodec),
    crossTab: CROSS_TAB,
    of,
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
