/**
 * What a pressed star's card says of it, a line for each thing with its sign of the
 * map: what the open view has of the system, the life in it, and what the member
 * found there.
 *
 * Nothing here decides or works out anything: the life is in the words of the
 * System page's Life (../exobiology/system-life), who found what comes from the
 * member's journals as on that page (../../components/journal-firsts), and what a
 * map pays is the site's one sum. What asks for them is ./card-answers.svelte.ts.
 */
import type {
  ExobiologyPlanetLife,
  ExobiologySystemLife,
  JournalSystemFirsts,
} from '$lib/api/client';
import { shortBody } from '$lib/features/exobiology/exobiology';
import { credits } from '$lib/features/exobiology/my-samples';
import {
  isTheirs,
  lifeOnPlanet,
  lifePays,
  namesOf,
  notCounted,
  sampledBefore,
  withLife,
} from '$lib/features/exobiology/system-life';
import type { SignId } from '$lib/galaxy-map/marks/signs';
import { counted } from '$lib/words/figures';

export type CardLine = Readonly<{
  sign: SignId;
  /** In the sign: a target's place in the list. */
  number?: number;
  /** For a sign that fills. */
  share?: number;
  /** "Target 5: D 6", "D 4", or what it is about. */
  title: string;
  /** The planet it is about, by its short name; null for the whole system. */
  planet: string | null;
  says: readonly string[];
  pay?: string;
  /** What that is, under it. */
  means?: string;
}>;

/** So many planets with life are on a card, and as many that are worth a map. */
const LISTED = 6;

type WorthMapping = NonNullable<
  JournalSystemFirsts['bodies'][number]['worth_mapping']
>;

const said = (...parts: (string | false | null)[]): string[] =>
  parts.filter((one): one is string => Boolean(one));

/** One of several there that is sampled, in the words of the page's badge. */
const howFar = (one: ExobiologyPlanetLife): string | false =>
  !one.done &&
  one.sampled > 0 &&
  Boolean(one.biological_signals) &&
  `${one.sampled} of ${one.biological_signals} sampled`;

/** A planet of which the view has nothing: by what became of the samples of the one
 * the page goes by. What only their other commander has is no sample here. */
function signOf(one: ExobiologyPlanetLife, whose: string | null): SignId {
  const fates = new Set(
    (one.sampled_kinds ?? [])
      .filter((kind) => isTheirs(kind, whose))
      .map(({ fate }) => fate),
  );
  if (fates.has('lost')) return 'lost';
  if (fates.has('on_board')) return 'aboard';
  return one.done ? 'sold' : 'life';
}

/** "D 4" of My samples' "Planet D 4"; null where the journals name no planet. */
export const shortPlanet = (planet: string): string | null =>
  /^Planet (.+)$/u.exec(planet)?.[1] ?? null;

/** A line that is about what they sampled there. */
const isSample = ({ sign }: CardLine): boolean =>
  sign === 'aboard' || sign === 'lost';

/** The lines of the view, each with what lives on its planet, and after them the
 * other planets with life. Without an answer the view's own lines stand alone. */
export function lifeLines(
  ofView: readonly CardLine[],
  life: ExobiologySystemLife | null,
  /** The commander the page goes by, by their Frontier ID. */
  whose: string | null = null,
): { lines: readonly CardLine[]; more: number; open: string | null } {
  if (!life) return { lines: ofView, more: 0, open: null };
  const planets = withLife(life).map((one) => ({
    one,
    name: shortBody(one, life.system.name),
  }));
  const ours = ofView.map((line): CardLine => {
    const here = planets.find(({ name }) => name === line.planet)?.one;
    if (!here) return line;
    // What they sampled is named by the line itself; of the others, what is there.
    const sample = isSample(line);
    const toldBelow = ofView.some(
      (other) => isSample(other) && other.planet === line.planet,
    );
    return {
      ...line,
      says: sample
        ? said(...line.says, howFar(here))
        : said(
            lifeOnPlanet(here),
            ...line.says,
            !toldBelow && sampledBefore(here, whose),
          ),
    };
  });
  const soldHere = planets.some(({ one }) =>
    one.sampled_kinds?.some(
      (kind) => kind.fate === 'sold' && isTheirs(kind, whose),
    ),
  );
  const others = planets
    .filter(({ name }) => !ofView.some(({ planet }) => planet === name))
    .map(({ one, name }): CardLine => ({
      sign: signOf(one, whose),
      title: name,
      planet: name,
      says: said(
        lifeOnPlanet(one),
        !one.done && lifePays(one, life.lived_in),
        sampledBefore(one, whose),
        howFar(one),
      ),
    }))
    // What is still to be done there before what is done.
    .toSorted(
      (one, other) =>
        Number(one.sign === 'sold') - Number(other.sign === 'sold'),
    );
  // That they sampled and sold here is told planet by planet.
  const lines = [
    ...ours.filter((line) => !(line.sign === 'sold' && soldHere)),
    ...others,
  ];
  const most = Math.max(LISTED, ours.length);
  const nobody = notCounted(life);
  return {
    lines: lines.slice(0, most),
    more: Math.max(0, lines.length - most),
    open: nobody.length
      ? nobody.length > LISTED
        ? `Nobody has counted the life on ${nobody.length} planets here.`
        : `Nobody has counted the life on ${namesOf(life, nobody)}.`
      : null,
  };
}

/** The game's word for a kind of planet, as the site says it. */
export const kindOfPlanet = (planetClass: string): string =>
  planetClass
    .replace(/^Earthlike body$/iu, 'Earth-like world')
    .replace(/^(High metal content) body$/iu, '$1 world');

/** "Water world, can be terraformed". */
export const worthInWords = ({
  planet_class,
  terraformable,
}: Pick<WorthMapping, 'planet_class' | 'terraformable'>): string =>
  `${kindOfPlanet(planet_class)}${terraformable ? ', can be terraformed' : ''}`;

/** A sign of what they found or left, and not of life. */
export const isFound = (sign: SignId): boolean =>
  sign === 'first' || sign === 'unfinished' || sign === 'map-it';

/** What is not finished there and what is worth a map, and after them what they found
 * first. Of all but the first their journals know more than the view, which has only what
 * is of its days: its own lines stand while there is no other answer. */
export function foundLines(
  ofView: readonly CardLine[],
  history: JournalSystemFirsts | null,
  system: string,
): { lines: readonly CardLine[]; more: number } {
  if (!history) return { lines: ofView, more: 0 };
  const bodies = history.bodies.filter((one) => one.star_or_planet);
  const scanned = bodies.filter(({ done }) => done.scanned).length;
  const first = (fact: 'discovered' | 'mapped' | 'walked') =>
    bodies.filter((one) => one[fact]?.state === 'first').length;
  const found = first('discovered');
  const [mapped, walked] = [first('mapped'), first('walked')];
  const firsts = [
    found > 0 && {
      title: 'Found first by you',
      says:
        found === scanned
          ? `${found === 1 ? 'The body' : `All ${found} bodies`} you scanned`
          : `${found} of the ${scanned} bodies you scanned`,
    },
    mapped > 0 && {
      title: 'Mapped first by you',
      says: counted(mapped, 'planet'),
    },
    walked > 0 && {
      title: 'Walked on first by you',
      says: counted(walked, 'planet'),
    },
  ].filter((one) => one !== false);
  const worth = bodies
    .flatMap(({ body_name, frontier_body_id, worth_mapping }) =>
      worth_mapping
        ? [
            {
              ...worth_mapping,
              name: body_name
                ? shortBody({ body_name }, system)
                : `Body ${frontier_body_id}`,
            },
          ]
        : [],
    )
    .toSorted((one, other) => other.adds_cr - one.adds_cr);
  return {
    lines: [
      ...(history.every_body_scanned
        ? []
        : ofView.filter(({ sign }) => sign === 'unfinished')),
      ...worth.slice(0, LISTED).map((one) => ({
        sign: 'map-it' as const,
        title: one.name,
        planet: one.name,
        says: [worthInWords(one), 'Not mapped when you scanned it'],
        pay: credits(one.adds_cr),
        means: 'for the map',
      })),
      ...(firsts.length
        ? [
            {
              sign: 'first' as const,
              title: firsts[0].title,
              planet: null,
              says: [
                firsts[0].says,
                ...firsts
                  .slice(1)
                  .map(({ title, says }) => `${title}: ${says}`),
              ],
            },
          ]
        : []),
      ...(history.every_body_scanned
        ? [
            {
              sign: 'sold' as const,
              title: 'Every body scanned by you',
              planet: null,
              says: [],
            },
          ]
        : []),
    ],
    more: Math.max(0, worth.length - LISTED),
  };
}

/** "2 more planets with life". */
export const moreWith = (many: number, what: string): string =>
  `${counted(many, 'more planet')} ${what}`;
