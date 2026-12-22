/**
 * The galaxy map's layers: one plain list. The Map page draws its Layers
 * panel, keeps its saved switches and fills the map from this list and knows
 * nothing else about any one layer.
 *
 * To add a layer:
 *  1. Give `MapData` a field for what the layer draws from.
 *  2. Add the layer to `MAP_LAYERS`: its name, whether it starts on, what it
 *     draws, and what it says of a system on the card.
 *  3. In `features/map/MapWorkspace.svelte`, fill that field in `mapData`
 *     (ask for the data only while the layer's switch is on).
 * Its switch, its colour key, its list of systems and its saved choice come
 * with it. A list can say something under each name (`notes`).
 *
 * The order matters twice: it is the order in the panel, and a system that
 * two layers hold is drawn in the colour of the first of them.
 */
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
  type Carrier,
  type Colony,
  type PlannedSystem,
} from './my-systems';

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
  journeys: readonly Journey[] | null;
  colonies: readonly Colony[] | null;
  carriers: readonly Carrier[] | null;
  /** The systems that have only a plan, kept in this browser. */
  planned: readonly PlannedSystem[] | null;
  been: BeenHere | null;
}>;

export type MapLayer = Readonly<{
  id: string;
  name: string;
  /** What it shows, in a sentence. */
  about: string;
  /** Whether it is on until the visitor says otherwise. */
  startsOn: boolean;
  /** About the member's own systems: not there at all when signed out. */
  signedInOnly?: boolean;
  /** What it puts on the map, or null when there is nothing to put. */
  draw: (data: MapData) => MapDrawing | null;
  /** How it stands, in a few words under its switch. */
  says: (data: MapData) => string;
  /** Its systems in the order its list shows them, first the one most wanted. */
  list: (data: MapData) => readonly MapSystem[];
  /**
   * For a list that is worth reading by itself: its name, and what it says
   * under a system. It starts open, and each name can be copied.
   */
  notes?: Readonly<{
    title: string;
    of: (data: MapData, id64: string) => string | null;
  }>;
  /** What it says of one system on that system's card, or null. */
  tells: (data: MapData, id64: string) => string | null;
}>;

export const MAP_LAYERS = [
  {
    id: 'colonies',
    name: COLONIES_GROUP,
    about: 'The systems you have claimed. Only you see them.',
    startsOn: true,
    signedInOnly: true,
    draw: ({ colonies }) => (colonies ? coloniesDrawing(colonies) : null),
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
    about: 'Where your fleet carriers were last seen. Only you see them.',
    startsOn: true,
    signedInOnly: true,
    draw: ({ carriers }) => (carriers ? carriersDrawing(carriers) : null),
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
    about: 'Systems with only a plan. Plans are kept in this browser.',
    startsOn: false,
    signedInOnly: true,
    draw: ({ planned }) => (planned ? plannedDrawing(planned) : null),
    says: ({ planned }) =>
      planned
        ? planned.length
          ? `${planned.length} ${planned.length === 1 ? 'system' : 'systems'}`
          : 'No other plans in this browser.'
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
    id: 'results',
    name: RESULTS_GROUP,
    about: 'The page of results you last had on screen in Find.',
    startsOn: true,
    draw: ({ results }) => (results ? resultsDrawing(results.systems) : null),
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
    id: 'stars',
    name: 'Stars within 15 ly',
    about:
      'The real stars around the chosen system, each in the colour of its star class. The shaded ball is 15 ly: how far a colony can be claimed from.',
    startsOn: true,
    draw: ({ showing }) => (showing ? starsDrawing(showing) : null),
    says: ({ showing }) => showingInWords(showing),
    list: ({ showing }) => showing?.stars ?? [],
    tells: ({ showing }, id64) =>
      showing?.chosen.id64 === id64 && showing.starsState === 'ready'
        ? `${showing.stars.length.toLocaleString('en-GB')}${showing.starsCutShort ? ' or more' : ''} real ${showing.stars.length === 1 ? 'star' : 'stars'} within 15 ly.`
        : null,
  },
  {
    id: 'journeys',
    name: JOURNEYS_GROUP,
    about:
      'Every system you have visited, all days at once, from your journals. Only you see them.',
    startsOn: false,
    draw: ({ journeys }) => (journeys ? journeysDrawing(journeys) : null),
    says: ({ journeys }) =>
      journeys ? `${journeys.length.toLocaleString('en-GB')} systems` : '',
    // The flight log is its list, a day at a time.
    list: () => [],
    tells: ({ journeys }, id64) => {
      const journey = journeys?.find((one) => one.id64 === id64);
      return journey ? visitsInWords(journey) : null;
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
