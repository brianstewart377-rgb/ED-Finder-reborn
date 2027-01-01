// Where the member was last seen, in words, and whose place it is where they
// have two commanders. The places come from the site
// (apps/api/src/edfinder_api/routers/exobiology.py, last-seen).
import type {
  ExobiologyCommanderSeen,
  ExobiologyLastSeen,
  ExobiologyPlays,
  ExobiologyWhereSeen,
} from '$lib/api/client';
import { BOXES, SEND_EXPLORATION } from '$lib/components/plugin-sent';
import { ago } from '$lib/words/ago';
import { called } from '$lib/features/pcs/who-sends';
import type { Chosen } from './whose-place';
import type { Place } from '$lib/spatial/apart';

/** One commander, and the system they were last seen in. */
export type Seen = Readonly<{
  system: Readonly<{ id64: string; name: string }>;
  /** None where the galaxy data does not have it. */
  place: Place | null;
  seen_at: string;
  source: ExobiologyLastSeen['source'];
  longest_jump: ExobiologyLastSeen['longest_jump'];
  /** Whose place it is; none where it goes without saying. */
  commander: string | null;
  /** Their Frontier ID. */
  fid: string | null;
  /** Whether they are in the game now, and on which PC; none while it is not known. */
  plays: ExobiologyPlays | null;
  /** When they last mapped or sampled, in milliseconds. */
  explored: number;
}>;

/** One of the member's commanders of whom no system is known: they have not been
 * seen, or EDMC said a system that nobody can name. They are no less the one who
 * plays, and no page goes by another one's place in their stead. */
export type NoPlace = Readonly<
  Pick<Seen, 'commander' | 'fid' | 'plays' | 'explored'> & {
    /** When EDMC last said a system for them, one that nobody has reported: the box
     * for it is ticked. Empty where it has said none. */
    told: string;
  }
>;

/** What the rule goes by, of one with a place and of one without. */
type Theirs = Pick<Seen, 'fid' | 'plays' | 'explored'>;

export const hasPlace = (one: Seen | NoPlace): one is Seen => 'system' in one;

function seenOf(
  one: Omit<ExobiologyWhereSeen, 'commanders'> &
    Partial<ExobiologyCommanderSeen>,
): Seen[] {
  const { system, place, seen_at, source, longest_jump, plays } = one;
  return system
    ? [
        {
          system,
          place: place ?? null,
          seen_at: seen_at ?? '',
          source,
          longest_jump,
          commander: one.commander ?? null,
          fid: one.journal_fid ?? null,
          plays: plays ?? null,
          explored: Date.parse(one.explored_at ?? '') || 0,
        },
      ]
    : [];
}

/** Each of the member's commanders who was seen somewhere, the one seen last
 * first. With one commander it is that one, and nobody is named. */
export function everySeen(answer: ExobiologyWhereSeen | undefined): Seen[] {
  if (!answer) return [];
  const each = (answer.commanders ?? []).flatMap(seenOf);
  return each.length ? each : seenOf(answer);
}

/** Each of the member's commanders of whom no system is known. With one commander
 * it is that one, and nobody is named. */
export function everyNoPlace(
  answer: ExobiologyWhereSeen | undefined,
): NoPlace[] {
  if (!answer) return [];
  const one = (
    of: Omit<ExobiologyWhereSeen, 'commanders'> &
      Partial<ExobiologyCommanderSeen>,
  ): NoPlace[] =>
    of.system
      ? []
      : [
          {
            commander: of.commander ?? null,
            fid: of.journal_fid ?? null,
            plays: of.plays ?? null,
            explored: Date.parse(of.explored_at ?? '') || 0,
            told: of.told_at ?? '',
          },
        ];
  const each = answer.commanders ?? [];
  return each.length ? each.flatMap(one) : one(answer);
}

const MINUTE = 60_000;

/** Who plays, in a text of its own: another one with every start and stop. */
const stateOfPlay = (each: readonly Theirs[]): string =>
  each
    .map(({ fid, plays }) => `${fid} ${plays?.now} ${plays?.since}`)
    .toSorted()
    .join();

/** One of them is chosen: by name, or for a search, or by the page itself. */
export const chooses = (
  each: readonly Theirs[],
  fid: string | null,
): Chosen => ({
  fid,
  during: stateOfPlay(each),
});

/** It stays with the one who was chosen while that one plays, or nobody does, or it
 * is not known. Chosen after they had stopped, for a look at their place, it stays
 * until anybody starts or stops. */
export function staysWith<One extends Theirs>(
  each: readonly One[],
  chosen: Chosen | null,
): One | null {
  const one = each.find(({ fid }) => fid === chosen?.fid);
  const over =
    one?.plays?.now === false &&
    each.some(({ plays }) => plays?.now) &&
    chosen?.during !== stateOfPlay(each);
  return one && !over ? one : null;
}

/** THE RULE of whose place is gone by: a name that was pressed; else whose this was
 * begun for; else the one who plays, and of two the one who explored last; else
 * whoever was seen last. One who plays counts whether a system of theirs is known or
 * not (`without`): the page is then theirs, and has no place to go by, rather than
 * the place of one who does not play. Once they have stopped, and nobody else plays,
 * a page that stayed with them goes back to the other one's place by itself, as one
 * that is opened then does. A name that was pressed stays, and so does a list that
 * they fly along (`pressed`), which is not taken from under them. */
export const whoseItIs = (
  each: readonly Seen[],
  without: readonly NoPlace[],
  picked: Chosen | null,
  begun: (Chosen & { pressed?: boolean }) | null,
): Seen | NoPlace | null => {
  const all = [...each, ...without];
  const own = staysWith(all, begun);
  const left =
    own &&
    !begun?.pressed &&
    !hasPlace(own) &&
    own.plays?.now === false &&
    each.length > 0;
  return (
    staysWith(all, picked) ??
    (left ? null : own) ??
    all
      .filter(({ plays }) => plays?.now)
      .toSorted((one, other) => other.explored - one.explored)[0] ??
    each[0] ??
    without[0] ??
    null
  );
};

/** The same rule among those with a place. */
export const goneBy = (
  each: readonly Seen[],
  picked: Chosen | null,
  begun: Chosen | null,
): Seen | null => whoseItIs(each, [], picked, begun) as Seen | null;

/** From where a page measures that always has a distance to give. */
export type Measured = Readonly<{
  /** "you", "Test Commander One" or "Sol". */
  from: string;
  place: Place;
  /** Where that is not the place of the one the page goes by: why, from whose it is
   * instead, and what to do about it. */
  said: Readonly<{ what: string; todo: string | null }> | null;
}>;

/** From the one the page goes by; where no place of theirs is known, from another of
 * the member's commanders, by name; and from Sol only where no place is known of any
 * of them. The last two are said. `theirs`: none where it could not be read. */
export function measuredFrom(
  each: readonly Seen[],
  theirs: Seen | NoPlace | null,
  nowMs: number,
): Measured {
  const own = theirs && hasPlace(theirs) ? theirs : null;
  if (own?.place)
    return { from: own.commander ?? 'you', place: own.place, said: null };
  const other = goneBy(
    each.filter(({ place }) => place),
    null,
    null,
  );
  const from = other?.commander ?? (other ? 'you' : 'Sol');
  const [who, system, when] = own ? whereNow(own, nowMs) : [];
  const { what, todo } = own
    ? {
        what: `${who} ${system}${when}, and our galaxy data does not have it.`,
        todo: null,
      }
    : theirs && !hasPlace(theirs)
      ? whyNoPlace(theirs, nowMs)
      : { what: 'Where you are could not be read just now.', todo: null };
  const where = other
    ? `${from} instead, last seen in ${other.system.name} ${ago(other.seen_at, nowMs)}`
    : from;
  return {
    from,
    place: other?.place ?? { x: 0, y: 0, z: 0 },
    said: { what: `${what} Distances are from ${where}.`, todo },
  };
}

/** Seen no longer than a day ago: by then they may well be somewhere else, and
 * no journal has said so. */
export const isLately = ({ seen_at }: Seen, nowMs: number): boolean =>
  nowMs - Date.parse(seen_at) <= 24 * 60 * MINUTE;

/** So long a place that was heard of is where they are. */
const isThere = ({ seen_at }: Seen, nowMs: number): boolean =>
  nowMs - Date.parse(seen_at) <= 60 * MINUTE;

/** Another one of theirs who plays, or has been seen since something was found for
 * this one: that is said beside it, and nothing else moves. */
export const anotherOne = (
  each: readonly Seen[],
  own: Seen | null,
  foundAt: number,
  nowMs: number,
): Seen | null =>
  each.find(
    (one) =>
      one.fid !== own?.fid &&
      (one.plays?.now ||
        (Date.parse(one.seen_at) > foundAt && isThere(one, nowMs))),
  ) ?? null;

/** They play, and no place of theirs has come for a while: it may be an old one. */
export const placeIsOld = (seen: Seen, nowMs: number): boolean =>
  seen.plays?.now === true && !isThere(seen, nowMs);

/** "playing now", "9 minutes ago", or "playing now, seen 20 hours ago". `here`: their
 * system is the one that is spoken of, "here 9 minutes ago". */
export function lastHeard(seen: Seen, nowMs: number, here = false): string {
  const when = ago(seen.seen_at, nowMs);
  if (!seen.plays?.now) return here ? `here ${when}` : when;
  return placeIsOld(seen, nowMs)
    ? `playing now, ${here ? 'here' : 'seen'} ${when}`
    : `${here ? 'here ' : ''}playing now`;
}

/** What to do where `placeIsOld`. */
export const whyOld = ({ plays, commander }: Seen): string =>
  `No newer place has come from EDMC${plays?.pc ? ` on ${called(plays.pc, commander ? [commander] : [])}` : ''}. If you have jumped since, tick "Tell ED-Finder which system I'm in" there: in EDMC's Settings, on the ED-Finder tab.`;

/** "Test Commander One is playing on the gaming PC". */
function isPlaying({
  commander,
  plays,
}: Pick<Seen, 'commander' | 'plays'>): string {
  const on = plays?.pc
    ? ` on ${called(plays.pc, commander ? [commander] : [])}`
    : '';
  return `${commander ? `${commander} is` : 'You are'} playing${on}`;
}

/** "You are in Sol now", "Test Commander One is playing on the gaming PC, in Sol",
 * or "Test Commander One was in Sol 20 hours ago": before the system, and after it. */
export function whereNow(seen: Seen, nowMs: number): [string, string, string] {
  const { commander, system, seen_at, plays } = seen;
  const there = isThere(seen, nowMs);
  const was = `${commander ? `${commander} was` : 'You were'} in`;
  if (plays?.now && commander)
    return there
      ? [`${isPlaying(seen)}, in`, system.name, '']
      : [
          `${isPlaying(seen)}, and was in`,
          system.name,
          ` ${ago(seen_at, nowMs)}`,
        ];
  return there && plays?.now !== false
    ? [`${commander ? `${commander} is` : 'You are'} in`, system.name, ' now']
    : [was, system.name, ` ${ago(seen_at, nowMs)}`];
}

/** Of the system that was just named: "You were seen there 9 minutes ago". It is named
 * again where they play and may be somewhere else by now. */
export const seenThere = (seen: Seen, nowMs: number): string => {
  if (!seen.plays?.now || !seen.commander)
    return `${seen.commander ? `${seen.commander} was` : 'You were'} seen there ${ago(seen.seen_at, nowMs)}`;
  if (!placeIsOld(seen, nowMs)) return `${isPlaying(seen)}, and is there now`;
  const [who, place, when] = whereNow(seen, nowMs);
  return `${who} ${place}${when}`;
};

/** The box's own words in EDMC's settings. */
const TELL = BOXES[0].name;
const IN_EDMC = "in EDMC's Settings, on the ED-Finder tab";

/** In a list of names: "playing now, place not known". */
export const noPlaceHeard = ({ plays }: NoPlace): string =>
  plays?.now ? 'playing now, place not known' : 'place not known';

/** Of one whose system is not known: what is so, and what to do about it. Never a
 * box to tick that is ticked: where EDMC has said a system the box is, and what is
 * missing is that system's name. Where it has said none, the page cannot know
 * whether the box is ticked, and says both. */
export function whyNoPlace(
  one: NoPlace,
  nowMs: number,
): { what: string; todo: string } {
  const { commander, plays, told } = one;
  const pc = plays?.pc ? called(plays.pc, commander ? [commander] : []) : null;
  const what = plays?.now
    ? `${isPlaying(one)}, and ED-Finder does not know in which system.`
    : `ED-Finder does not know where ${commander ? `${commander} is` : 'you are'}.`;
  // While they play, a system said before they began says nothing of the PC they
  // play on now: EDMC says one at each start of the game too, and none has come.
  const before =
    plays?.now === true && Date.parse(told) < Date.parse(plays.since);
  if (told && !before)
    return {
      what,
      todo: `EDMC said a system ${ago(told, nowMs)} that nobody has reported yet, so ED-Finder has no name or place for it. "${TELL}" is ticked and working. Fly one jump with EDMC running: a known system shows here at once. This one shows only where "${SEND_EXPLORATION.name}" is ticked${pc ? ` on ${pc}` : ''} too, about two minutes after the jump.`,
    };
  if (plays?.now)
    return {
      what,
      todo: `No system has come from EDMC${pc ? ` on ${pc}` : ''} since you began to play. Look ${pc ? 'there' : 'on the PC you play on'}, ${IN_EDMC}. If "${TELL}" is not ticked, tick it and press OK. If it is ticked, fly one jump with EDMC running.`,
    };
  return {
    what,
    todo: `It comes from EDMC after each jump, on a PC where "${TELL}" is ticked ${IN_EDMC}. If it is ticked, fly one jump with EDMC running. Or upload ${commander ? 'their' : 'your'} journals on the Account page.`,
  };
}
