/**
 * The galaxy map's layers: one plain list. The Map page draws its Layers
 * panel, keeps its saved switches and fills the map from this list and knows
 * nothing else about any one layer.
 *
 * To add a layer:
 *  1. Give `MapData` a field for what the layer draws from.
 *  2. Add the layer to `MAP_LAYERS`: its name, the group of the panel it goes
 *     in, whether it starts on, what it draws, and what it says of a system on
 *     the card.
 *  3. In `features/map/MapWorkspace.svelte`, fill that field in `mapData`
 *     (ask for the data only while the layer's switch is on).
 * Its switch, its colour key, its list of systems and its saved choice come
 * with it. A list can say something under each name (`notes`).
 *
 * The order matters twice: it is the order inside a group of the panel, and a
 * system that two layers hold is drawn in the colour of the first of them.
 */
import { figure } from '$lib/words/figures';
import {
  journeysDrawing,
  JOURNEYS_GROUP,
  resultsDrawing,
  RESULTS_GROUP,
  showingInWords,
  starsDrawing,
  visitsInWords,
  type Journey,
  type MapDrawing,
  type MapSystem,
  type Showing,
} from './map-content';
import {
  beenDrawing,
  beenInWords,
  beenOnCard,
  BOOKMARKS_GROUP,
  bookmarksDrawing,
  CARRIERS_GROUP,
  carriersDrawing,
  carriersNote,
  carriersPlaces,
  COLONIES_GROUP,
  coloniesDrawing,
  coloniesInWords,
  colonyNote,
  plannedDrawing,
  plannedNote,
  BEEN_ABOUT,
  stillToScan,
  stillToScanNote,
  type BeenHere,
  type Bookmark,
  type Carrier,
  type Colony,
  type PlannedSystem,
} from './my-systems';
import { noteInShort } from '$lib/features/notes/note-words';
import {
  ME_GROUP,
  myPlaceDrawing,
  myPlaceNote,
  myPlaceOnCard,
  myPlaces,
  type MyPlace,
} from './my-place';
import {
  targetNote,
  targetOnCard,
  targetsDrawing,
  targetsPlaces,
  type TargetsOnMap,
} from './exo-targets';
import {
  buyingOnCard,
  howMany,
  stopsOf,
  whereToBuyDrawing,
  type WhereToBuy,
} from './where-to-buy';

/** The results Find handed over, as the map needs them. */
export type ResultsOnMap = Readonly<{
  /** What was searched for: "Refinery near Sol". */
  title: string;
  /** In Find's order. */
  systems: readonly MapSystem[];
}>;

/** What the layers draw from. A part is null while there is none of it. */
export type MapData = Readonly<{
  results: ResultsOnMap | null;
  /** The chosen system and the real stars in range of it. */
  showing: Showing | null;
  /** Where the member's commanders are. */
  me: readonly MyPlace[] | null;
  journeys: readonly Journey[] | null;
  colonies: readonly Colony[] | null;
  carriers: readonly Carrier[] | null;
  /** The systems that have only a plan. */
  planned: readonly PlannedSystem[] | null;
  been: BeenHere | null;
  bookmarks: readonly Bookmark[] | null;
  /** Haul's answer to "Where to buy", once it was sent to the map. */
  buying: WhereToBuy | null;
  /** The Exobiology page's targets, once they were sent to the map. */
  targets: TargetsOnMap | null;
}>;

/** The panel's groups, in its order. */
export const MAP_LAYER_GROUPS = [
  { id: 'search', name: 'Search', startsOpen: true },
  { id: 'mine', name: 'Mine', startsOpen: true },
  // How the map itself looks: set once, so it starts folded.
  { id: 'galaxy', name: 'The galaxy', startsOpen: false },
] as const;

export type MapLayerGroupId = (typeof MAP_LAYER_GROUPS)[number]['id'];

export type MapLayer = Readonly<{
  id: string;
  name: string;
  /** The group of the panel it is in. */
  group: MapLayerGroupId;
  /** What it shows, in a sentence. */
  about: string;
  /** Whether it is on until the visitor says otherwise. */
  startsOn: boolean;
  /** About the member's own systems: not there at all when signed out. */
  signedInOnly?: boolean;
  /** For a layer that is only there while it has something: whether it has. */
  there?: (data: MapData) => boolean;
  /** What it puts on the map, or null when there is nothing to put. */
  draw: (data: MapData) => MapDrawing | null;
  /** How many it has, beside its name while it is on; null for none. */
  count: (data: MapData) => string | null;
  /** How it stands, in a few words, with its details. */
  says: (data: MapData) => string;
  /** Its systems in the order its list shows them, first the one most wanted. */
  list: (data: MapData) => readonly MapSystem[];
  /**
   * For a list that is worth reading by itself: its name, and what it says
   * under a system. Each name can be copied.
   */
  notes?: Readonly<{
    title: string;
    of: (data: MapData, id64: string) => string | null;
  }>;
  /** What it says of one system on that system's card, or null. */
  tells: (data: MapData, id64: string) => string | readonly string[] | null;
}>;

/** A count for a layer's row: nothing at all for none. */
const number = (count: number | undefined): string | null =>
  count ? figure(count) : null;

export const MAP_LAYERS = [
  {
    id: 'me',
    name: ME_GROUP,
    group: 'mine',
    about: 'Where you were last seen. Only you see it.',
    startsOn: true,
    signedInOnly: true,
    draw: ({ me }) => (me ? myPlaceDrawing(me) : null),
    count: ({ me }) => (me && me.length > 1 ? number(me.length) : null),
    // The list under it has all there is to say.
    says: () => '',
    list: ({ me }) => (me ? myPlaces(me) : []),
    notes: {
      title: 'Last seen',
      of: ({ me }, id64) => (me ? myPlaceNote(me, id64) : null),
    },
    tells: ({ me }, id64) => (me ? myPlaceOnCard(me, id64) : null),
  },
  {
    id: 'colonies',
    name: COLONIES_GROUP,
    group: 'mine',
    about: 'The systems you have claimed. Only you see them.',
    startsOn: true,
    signedInOnly: true,
    draw: ({ colonies }) => (colonies ? coloniesDrawing(colonies) : null),
    count: ({ colonies }) => number(colonies?.length),
    says: ({ colonies }) => (colonies ? coloniesInWords(colonies) : ''),
    list: ({ colonies }) =>
      colonies?.flatMap(({ place }) => (place ? [place] : [])) ?? [],
    notes: {
      title: 'Your colonies',
      of: ({ colonies }, id64) => {
        const colony = colonies?.find((one) => one.id64 === id64);
        return colony ? colonyNote(colony) : null;
      },
    },
    tells: ({ colonies }, id64) => {
      const colony = colonies?.find((one) => one.id64 === id64);
      return colony ? `Your colony · ${colonyNote(colony)}` : null;
    },
  },
  {
    id: 'carriers',
    name: CARRIERS_GROUP,
    group: 'mine',
    about: 'Where your fleet carriers were last seen. Only you see them.',
    startsOn: true,
    signedInOnly: true,
    draw: ({ carriers }) => (carriers ? carriersDrawing(carriers) : null),
    count: ({ carriers }) => number(carriers?.length),
    // The list under it has all there is to say.
    says: () => '',
    list: ({ carriers }) => (carriers ? carriersPlaces(carriers) : []),
    notes: {
      title: 'Your carriers',
      of: ({ carriers }, id64) =>
        carriers ? carriersNote(carriers, id64) : null,
    },
    tells: ({ carriers }, id64) => {
      const note = carriers && carriersNote(carriers, id64);
      return note ? `Your carrier · ${note}` : null;
    },
  },
  {
    id: 'planned',
    name: 'Planned too',
    group: 'mine',
    about: 'Systems with only a plan. Only you see them.',
    startsOn: false,
    signedInOnly: true,
    draw: ({ planned }) => (planned ? plannedDrawing(planned) : null),
    count: ({ planned }) => number(planned?.length),
    says: ({ planned }) =>
      planned
        ? planned.length
          ? `${planned.length} ${planned.length === 1 ? 'system' : 'systems'}`
          : 'No other plans.'
        : '',
    list: ({ planned }) => planned ?? [],
    tells: ({ planned }, id64) => {
      const plan = planned?.find((one) => one.id64 === id64);
      return plan ? plannedNote(plan) : null;
    },
  },
  {
    id: 'been',
    name: "Where I've been",
    group: 'mine',
    about: BEEN_ABOUT,
    startsOn: false,
    signedInOnly: true,
    draw: ({ been, results, showing }) =>
      been
        ? beenDrawing(been, [
            ...(results?.systems ?? []),
            ...(showing ? [showing.chosen, ...showing.stars] : []),
          ])
        : null,
    count: ({ been }) => number(been?.been.size),
    says: ({ been, showing }) => (been ? beenInWords(been, showing) : ''),
    list: ({ been, showing }) => (been ? stillToScan(been, showing) : []),
    notes: {
      title: 'Still to scan',
      of: ({ been, showing }, id64) =>
        been ? stillToScanNote(been, showing, id64) : null,
    },
    // My journeys says the visits too, when it is on.
    tells: ({ been, journeys }, id64) =>
      been ? beenOnCard(been, id64, journeys === null) : null,
  },
  {
    id: 'buying',
    name: 'Where to buy',
    group: 'search',
    about:
      'Where Haul found what you still need: the fewest stops, numbered, and the other stations.',
    startsOn: true,
    signedInOnly: true,
    there: ({ buying }) => buying !== null,
    draw: ({ buying }) => (buying ? whereToBuyDrawing(buying) : null),
    count: ({ buying }) =>
      buying && stopsOf(buying).length
        ? howMany(stopsOf(buying).length, 'stop', 'stops')
        : null,
    // Its list is of stations, not of systems, and says all there is to say.
    says: () => '',
    list: () => [],
    tells: ({ buying }, id64) => (buying ? buyingOnCard(buying, id64) : null),
  },
  {
    id: 'targets',
    name: 'Exobiology targets',
    group: 'search',
    about:
      'The targets you last had on screen in Exobiology. The first ten have their numbers.',
    startsOn: true,
    signedInOnly: true,
    there: ({ targets }) => targets !== null,
    draw: ({ targets }) => (targets ? targetsDrawing(targets) : null),
    count: ({ targets }) => number(targets?.targets.length),
    says: ({ targets }) =>
      targets
        ? `${targets.lookingFor} near ${targets.start.name}, ${targets.ordered ? 'in a good order' : 'best first'}`
        : '',
    list: ({ targets }) => (targets ? targetsPlaces(targets) : []),
    notes: {
      title: 'Your targets',
      of: ({ targets }, id64) => (targets ? targetNote(targets, id64) : null),
    },
    tells: ({ targets }, id64) =>
      targets ? targetOnCard(targets, id64) : null,
  },
  {
    id: 'results',
    name: RESULTS_GROUP,
    group: 'search',
    about: 'The page of results you last had on screen in Find.',
    startsOn: true,
    draw: ({ results }) => (results ? resultsDrawing(results.systems) : null),
    count: ({ results }) => number(results?.systems.length),
    says: ({ results }) =>
      results
        ? `${results.systems.length} ${results.systems.length === 1 ? 'system' : 'systems'} · ${results.title}`
        : 'Search in Find first, then press Show on map.',
    list: ({ results }) => results?.systems ?? [],
    tells: ({ results }, id64) => {
      const place = results?.systems.findIndex((one) => one.id64 === id64);
      return results && place !== undefined && place >= 0
        ? `Number ${place + 1} on the page of results from Find.`
        : null;
    },
  },
  {
    id: 'bookmarks',
    name: BOOKMARKS_GROUP,
    group: 'mine',
    about: 'The systems you bookmarked or wrote a note about.',
    startsOn: false,
    signedInOnly: true,
    draw: ({ bookmarks }) => (bookmarks ? bookmarksDrawing(bookmarks) : null),
    count: ({ bookmarks }) => number(bookmarks?.length),
    says: () => '',
    list: ({ bookmarks }) =>
      bookmarks?.flatMap(({ place }) => (place ? [place] : [])) ?? [],
    notes: {
      title: 'Your bookmarks and notes',
      of: ({ bookmarks }, id64) => {
        const one = bookmarks?.find((each) => each.id64 === id64);
        return one?.note ? noteInShort(one.note, 120) : null;
      },
    },
    // The card has the ribbon and the note on it, whatever is switched on.
    tells: () => null,
  },
  {
    id: 'stars',
    name: 'Stars within 15 ly',
    group: 'search',
    about:
      'The real stars around the chosen system, each in the colour of its star class. The shaded ball is 15 ly: how far a colony can be claimed from.',
    startsOn: true,
    draw: ({ showing }) => (showing ? starsDrawing(showing) : null),
    count: ({ showing }) => number(showing?.stars.length),
    says: ({ showing }) => showingInWords(showing),
    list: ({ showing }) => showing?.stars ?? [],
    tells: ({ showing }, id64) =>
      showing?.chosen.id64 === id64 && showing.starsState === 'ready'
        ? `${figure(showing.stars.length)}${showing.starsCutShort ? ' or more' : ''} real ${showing.stars.length === 1 ? 'star' : 'stars'} within 15 ly.`
        : null,
  },
  {
    id: 'journeys',
    name: JOURNEYS_GROUP,
    group: 'mine',
    about:
      'Every system you have visited, all days at once, from your journals. Only you see them.',
    startsOn: false,
    draw: ({ journeys }) => (journeys ? journeysDrawing(journeys) : null),
    count: ({ journeys }) => number(journeys?.length),
    says: ({ journeys }) =>
      journeys ? `${figure(journeys.length)} systems` : '',
    // The flight log is its list, a day at a time.
    list: () => [],
    tells: ({ journeys }, id64) => {
      const journey = journeys?.find((one) => one.id64 === id64);
      return journey ? visitsInWords(journey, true) : null;
    },
  },
] as const satisfies readonly MapLayer[];

export type MapLayerId = (typeof MAP_LAYERS)[number]['id'];

/** How the map itself looks: switches of the map library's own. */
export const MAP_LOOKS = [
  { id: 'names', name: 'System names', startsOn: true },
  { id: 'regions', name: 'Region borders', startsOn: true },
  { id: 'nebulae', name: 'Nebulae', startsOn: true },
  { id: 'grid', name: 'Grid', startsOn: false },
] as const;

export type MapLookId = (typeof MAP_LOOKS)[number]['id'];
export type MapLooks = Readonly<Record<MapLookId, boolean>>;

/** Every switch of the Map page, in one list: what is kept in the browser. */
export const MAP_SWITCHES: readonly Readonly<{
  id: MapLayerId | MapLookId;
  startsOn: boolean;
}>[] = [...MAP_LAYERS, ...MAP_LOOKS];
