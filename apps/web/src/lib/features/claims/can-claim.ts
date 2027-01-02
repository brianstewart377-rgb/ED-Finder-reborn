// "Can I claim it, and from where?" in words, for every page that shows a
// system: one short line, and what stands behind it, a sentence each. The
// facts are the site's (apps/api/src/edfinder_api/can_claim.py). Whoever claimed a system
// is never said.
import { figure, figureTo, LANGUAGE } from '$lib/words/figures';
import type {
  ClaimPlace,
  ClaimSeller,
  SystemClaimState,
} from '$lib/api/client';
import type { Id64 } from '$lib/domain/id64';
import { ago } from '$lib/words/ago';
import { inARow } from '$lib/words/in-a-row';
import { dayInYear } from '$lib/words/on-day';
import { ANYBODY, type MayClaim } from './who-may-claim';

/** How far a claim reaches from the place that sells it, for the words that
 *  come before any answer: an answer brings its own. */
export const CLAIM_REACH_LY = 15;

/** `yes`, `not-yet`, `no`, or `not-known`; `mine`, and `news`: it was free
 *  when it was saved. */
export type ClaimTone =
  'yes' | 'not-yet' | 'no' | 'not-known' | 'mine' | 'news';

export interface ClaimLine {
  tone: ClaimTone;
  /** What a card has room for. */
  words: string;
  /** The same with the place in it, where there is room for a sentence. */
  whole: string;
  /** "at least 8 colonies on the way first", where one claim does not reach: said
   *  with what that means before the rest that is behind it. */
  onTheWay?: string;
  /** Why not, where that is theirs and not the system's: said before the rest
   *  that is behind it. */
  why?: string;
  /** Behind it, one press away; nothing for a line that says it all. */
  behind: readonly string[];
  /** Where the claim is sold, shown with the rest that is behind it. */
  seller: ClaimSeller | null;
  /** The system, where that is in reach: who runs the stations a claim on it
   *  can be bought at is worth asking (ClaimPlaces.svelte). */
  inReach: Id64 | null;
  /** It has signals no colony has been made beside, or a site the game put
   *  there itself. */
  mayBeRefused?: true;
  /** Whose claim it would be, by their Frontier ID, where only one of the
   *  member's commanders may: the way there is theirs. */
  commander?: string;
}

/** "3 December", with the year when it is not this one, by the game's clock. */
export function dayOf(
  iso: string | null | undefined,
  nowMs: number,
): string | null {
  const when = iso ? new Date(iso) : null;
  if (!when || Number.isNaN(when.getTime())) return null;
  return dayInYear(when, new Date(nowMs), 'UTC');
}

/** "4.8 ly", "114 ly", "4,993 ly". */
export const lightYearsAway = (ly: number): string =>
  `${figureTo(ly, ly < 100 ? 1 : 0)} ly`;

/** How many colonies stand between: at least so many, one claim from the next. */
const coloniesFirst = (count: number): string =>
  count === 1 ? '1 colony or more first' : `${figure(count)}+ colonies first`;

/** The same beside how many claims it takes, one for each 15 ly: "just over 15
 * ly" for 15.0008, which is out of one claim's reach and would read "15.0 ly". */
function lightYearsToClaim(ly: number, reach = CLAIM_REACH_LY): string {
  const shown = Number(ly.toFixed(ly < 100 ? 1 : 0));
  return ly > shown && shown > 0 && shown % reach === 0
    ? `just over ${figure(shown)} ly`
    : lightYearsAway(ly);
}

/** The last of the claims is the system itself. */
const onTheWay = (claims: number): string =>
  `at least ${claims === 2 ? '1 colony' : `${figure(claims - 1)} colonies`} on the way first`;

const CHECK = 'Check it in the game before you fly.';

const MONTH: Intl.DateTimeFormatOptions = {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
};

/** ", last seen in October 2023", or nothing where that is not known. */
function lastSeen(iso: string | null | undefined): string {
  const when = iso ? new Date(iso) : null;
  return when && !Number.isNaN(when.getTime())
    ? `, last seen in ${when.toLocaleDateString(LANGUAGE, MONTH)}`
    : '';
}

/** What the game itself put in a system, in a few words. */
const PLACED: Record<NonNullable<SystemClaimState['placed_site']>, string> = {
  inra_base: 'an old base stands here',
  abandoned_settlement: 'an abandoned settlement stands here',
  generation_ship: 'a generation ship is here',
};

/** Signals that do not stop a claim, a sentence or two for each kind. */
function seenWords(state: SystemClaimState): string[] {
  return (state.seen_signals ?? []).map(({ signal, seen_at }) =>
    signal === 'Human'
      ? `It has a Human signal${lastSeen(seen_at)}. That is mostly a fleet carrier that was parked there, and such systems have been claimed. If the game put something there itself, it refuses the claim.`
      : `Thargoids were here in the war${lastSeen(seen_at)}. Such systems have been claimed since.`,
  );
}

/** The line for a system that is not taken, as far as anybody has reported. */
function open(state: SystemClaimState, may: MayClaim): ClaimLine {
  const { claims, reach_ly: reach } = state;
  const seller = state.seller ?? null;
  const inhabited = state.inhabited_ly ?? null;
  if (claims === 1 && seller) {
    const ly = lightYearsAway(seller.distance_ly);
    if (state.placed_site) {
      const stands = PLACED[state.placed_site];
      return {
        tone: 'not-yet',
        words: 'The game will most likely not let you claim it',
        whole: `The game will most likely not let you claim it: ${stands}`,
        behind: [
          `${stands.charAt(0).toUpperCase()}${stands.slice(1)}. The game put it there, and nobody has a colony in any system known to have such a site.`,
          CHECK,
        ],
        seller,
        inReach: state.system_id64,
        mayBeRefused: true,
      };
    }
    if (state.special_signals.length)
      return {
        tone: 'not-yet',
        words: 'The game may not let you claim it',
        whole: 'The game may not let you claim it: something is there already',
        behind: [
          `It has ${inARow(state.special_signals)} signals. Players report that the game refuses a claim on such systems.`,
          CHECK,
        ],
        seller,
        inReach: state.system_id64,
        mayBeRefused: true,
      };
    const one = may.who === 'all' ? null : may.who;
    const words = one
      ? `${one.commander_name} can claim it now`
      : may.who
        ? 'You can claim it now'
        : 'You can claim it after your first port';
    const waits = may.waits.length
      ? `${may.waits.join(' ')} A commander has one claim at a time.`
      : null;
    return {
      tone: may.who ? 'yes' : 'not-yet',
      words,
      whole: `${words}: ${ly} from ${seller.system_name ?? seller.station_name}`,
      ...(one ? { commander: one.journal_fid } : {}),
      ...(waits && !may.who ? { why: waits } : {}),
      behind: [
        ...(waits && may.who ? [waits] : []),
        ...seenWords(state),
        `A claim reaches ${reach} ly. The game can still refuse one, for a permit say. ${CHECK}`,
      ],
      seller,
      inReach: state.system_id64,
    };
  }
  if (claims != null)
    return {
      tone: 'not-yet',
      words: `Too far to claim: ${coloniesFirst(claims - 1)}`,
      onTheWay: onTheWay(claims),
      whole: `Too far to claim: ${coloniesFirst(claims - 1)}, ${seller ? 'nearest seller' : 'nearest people'} ${lightYearsToClaim(seller?.distance_ly ?? inhabited ?? 0, reach)} away`,
      behind: [
        'It takes more if there is no free system in the right place.',
        ...(seller
          ? []
          : [
              `Nobody near it is known to sell claims. The nearest inhabited system is ${lightYearsToClaim(inhabited ?? 0, reach)} away.`,
            ]),
      ],
      seller,
      inReach: null,
    };
  return {
    ...NOT_KNOWN,
    behind:
      inhabited === null
        ? NOT_KNOWN.behind
        : [
            `Somebody lives ${lightYearsAway(inhabited)} away, but no station near is known to sell claims.`,
            CHECK,
          ],
  };
}

const NOT_KNOWN: ClaimLine = {
  tone: 'not-known',
  words: 'Not known if it can be claimed',
  whole: 'Not known if it can be claimed',
  behind: [
    'The site could not tell. The galaxy map in the game shows what can be claimed.',
  ],
  seller: null,
  inReach: null,
};

const plain = (tone: ClaimTone, words: string): ClaimLine => ({
  tone,
  words,
  whole: words,
  behind: [],
  seller: null,
  inReach: null,
});

/**
 * The line for one system. `state` is the site's answer, null when there is
 * none; `mine` when the member has claimed it; `freeOn` the day it was last
 * seen free, for a system that was saved; `may` who of their commanders can
 * claim anything now.
 */
export function claimLine(
  state: SystemClaimState | null,
  nowMs: number,
  {
    mine = false,
    freeOn = null,
    may = ANYBODY,
  }: { mine?: boolean; freeOn?: string | null; may?: MayClaim } = {},
): ClaimLine {
  if (mine) return plain('mine', 'Your colony');
  if (!state) return NOT_KNOWN;
  const seen = state.station_seen_at
    ? `seen ${ago(state.station_seen_at, nowMs)}`
    : null;
  if (state.status === 'inhabited' || state.status === 'being_claimed') {
    const settled = state.status === 'inhabited';
    const since = dayOf(freeOn, nowMs);
    if (since)
      return plain(
        'news',
        `${settled ? 'Settled' : 'Claimed'} since you saved it (free on ${since})`,
      );
    return plain(
      'no',
      settled
        ? 'Somebody lives here'
        : [state.building ? 'Being claimed' : 'A station stands here', seen]
            .filter(Boolean)
            .join(', '),
    );
  }
  const line = open(state, may);
  if (state.status !== 'claim_ended_unknown') return line;
  // Claimed once. The data cannot tell a finished colony from a lapsed claim.
  const last = dayOf(state.station_seen_at, nowMs);
  return {
    tone: 'not-yet',
    words: 'Claim ended?',
    whole: last
      ? `Claim ended? A station was last seen here on ${last}`
      : 'Claim ended? A station was seen here more than 30 days ago',
    behind: [
      `${last ? `A station was last seen here on ${last}.` : 'A station was seen here more than 30 days ago.'} Somebody claimed this system and either finished or gave up. ${CHECK}`,
    ],
    seller: line.seller,
    inReach: line.inReach,
    ...(line.mayBeRefused ? { mayBeRefused: true } : {}),
  };
}

/** What is said of where the claim is sold, under the station's name. */
export function sellerWords(
  seller: ClaimSeller,
  nowMs: number,
): { station: string; where: string; seen: string } {
  const arrival = seller.distance_to_arrival_ls;
  const seen = dayOf(seller.seen_at, nowMs);
  return {
    station: [
      seller.station_type,
      arrival == null
        ? null
        : `${figure(Math.round(arrival))} ls from its star`,
    ]
      .filter(Boolean)
      .join(', '),
    where: `${lightYearsToClaim(seller.distance_ly)} away`,
    seen: seen
      ? `Last seen selling claims on ${seen}.`
      : 'Not known when it was last seen.',
  };
}

/** Behind "The colony will be theirs": how sure the rule is. */
export const WHOSE_HELP =
  "Players report that a colony belongs to the faction that runs the station where its claim was bought. Frontier's own guide does not say.";

/** Who runs a station changes seldom: said without its day for this long. */
const FRESH_DAYS = 7;

export interface RunBy {
  /** `station`: the station's own faction. `system`: only its system's, which
   *  need not run the station. */
  of: 'station' | 'system' | 'nobody known';
  words: string;
  /** It was seen too long ago to be sure that it is still so. */
  old: boolean;
  /** The station's own faction is one the member follows. */
  yours: boolean;
  /** The station's own faction, with its day when that was long ago. */
  who: string | null;
}

/** Who runs a place that sells claims: the station itself as somebody docking
 *  there saw it, or else its system, and never the one for the other. So a
 *  station is only called theirs by its own faction. `followed` are the ones
 *  the member follows. */
export function runBy(
  place: Partial<ClaimPlace> | null,
  nowMs: number,
  followed: readonly string[] = [],
): RunBy {
  if (place?.run_by) {
    const seen = dayOf(place.run_by_seen_at, nowMs);
    const old =
      seen === null ||
      nowMs - Date.parse(place.run_by_seen_at!) > FRESH_DAYS * 86_400_000;
    const yours = followed.includes(place.run_by);
    const who = `${place.run_by}${old && seen ? `, seen on ${seen}` : ''}`;
    return {
      of: 'station',
      words: `Run by ${yours ? 'yours, ' : ''}${who}`,
      old,
      yours,
      who,
    };
  }
  if (place?.system_run_by)
    return {
      of: 'system',
      words: `In a system run by ${place.system_run_by}`,
      old: false,
      yours: false,
      who: null,
    };
  return {
    of: 'nobody known',
    words: 'Not known who runs it',
    old: false,
    yours: false,
    who: null,
  };
}
