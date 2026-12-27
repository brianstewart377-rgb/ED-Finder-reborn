// Whether a figure from the member's journals is today's. It says what they had
// on board at the newest line the site has: what they sold or lost after that
// is not in it. "If you die now you lose 1,643 M" stood on a page whose journals
// had ended the day before, and it was read as today's. So a figure that is not
// says when it is from, and what brings it up to date for this very member.
//
// They can also say themselves that nothing is on board any more. The figure is
// then of that moment, and their journals still end where they end.
//
// And a figure can be of today and still be too much. They sampled on one PC,
// sold on another that sends nothing, and played on at the first: its journals go
// to this minute, and nothing in them says that the samples are gone. The site
// knows up to when they played on a PC that did not send it. While that is after
// the oldest sample on board the figure stays as it is, and says so
// (``Elsewhere``, PlayedElsewhere.svelte; in EDMC exobiology/unsold_now.py).
import type {
  ExobiologyHolding,
  ExobiologyMySamples,
  PluginKey,
} from '$lib/api/client';
import {
  calledAll,
  sendingSince,
  silentAfter,
  type Silent,
} from '$lib/features/pcs/who-sends';
import { LANGUAGE } from '$lib/words/figures';
import { inARow } from '$lib/words/in-a-row';

const MINUTE = 60_000;
/** Journals that end longer ago than this say nothing of now. */
const FRESH_MS = 3 * 60 * MINUTE;
/** The plugin is noted every few minutes, and sends the newest lines as late. */
const ABOUT_THE_SAME_MS = 10 * MINUTE;
/** Two things the plugin did together, for one commander. */
const TOGETHER_MS = 60 * MINUTE;
/** So much of all that is on board is worth naming whose it is. */
const WORTHWHILE = 1 / 20;

/** What brings a member's journals up to date: the plugin runs and does not
 * send them; it sends them, and was not running; or they upload them. */
export type HowTo = 'tick' | 'plugin' | 'upload';

/** Where one commander's journals end. */
export interface End {
  whose: string;
  at: string;
}

/** What a commander did on these PCs, after the oldest of their samples was
 * taken, never came: they may have sold some. */
export interface Elsewhere extends Silent {
  /** Whose they are, for a member with more than one commander. */
  whose: string | null;
}

export interface AsOf {
  /** The figure is today's. */
  now: boolean;
  /** Their journals are: there is nothing newer to bring. */
  upToDate: boolean;
  /** Where their journals end. Null where there are none. */
  at: string | null;
  /** When the member said, later than that, that nothing was on board. */
  said: string | null;
  /** Whose they are, when the figure is of several commanders. */
  whose: string | null;
  /** What those commanders have is of different times: the figure is of no one
   * moment. */
  apart: boolean;
  /** Of the figure of several: where the journals end of each whose cargo is a
   * worthwhile part of it, and of an earlier day. The largest part first. */
  ends: readonly End[];
  how: HowTo;
  /** Known for certain, so that it is said and not asked: the plugin has
   * reached the site since, and has never sent any of their exploration; or it
   * is known of the PCs below. */
  notSent: boolean;
  /** The PCs that this commander has played on since, and that send none. Where
   * the site knows it (migration 063) it goes before the guess. */
  silent: readonly PluginKey[];
  /** Why the samples in the figure may be sold though the journals go on. Not
   * the PCs that `silent` names. */
  elsewhere: readonly Elsewhere[];
  /** What this was worked out from, for `knowing`. */
  from: { answer: ExobiologyMySamples; holding: ExobiologyHolding };
}

const time = (when: string | null | undefined): number =>
  when ? Date.parse(when) : Number.NEGATIVE_INFINITY;

/** When this commander was last seen at the game, journals apart. The plugin
 * alone does not say who was playing: it is taken for this one, unless another
 * of theirs was at that very time. Nor does it say that anybody was: EDMC asks
 * for stops every few minutes with the game shut too. So it says nothing where
 * it sends their exploration, which it does for every commander of theirs: had
 * they played, lines would have come. And an old time says nothing at all:
 * whoever flies a small ship may not have been seen for days. */
function lastSeen(answer: ExobiologyMySamples, one: ExobiologyHolding): number {
  if (one.by_plugin || answer.plugin_sends) return time(one.seen_at);
  const heard = time(answer.plugin_heard_at);
  const another = answer.holdings.some(
    (other) =>
      other.journal_fid &&
      other.journal_fid !== one.journal_fid &&
      time(other.seen_at) >= heard - TOGETHER_MS,
  );
  return Math.max(time(one.seen_at), another ? -Infinity : heard);
}

/** The same of one commander, but for the PCs that are named already. */
function elsewhere(
  one: ExobiologyHolding,
  pcs: readonly PluginKey[],
  named: readonly PluginKey[],
  several: boolean,
): Elsewhere[] {
  const found = one.samples_since
    ? silentAfter(
        pcs.filter((key) => !named.includes(key)),
        one.commander,
        one.samples_since,
      )
    : null;
  return found
    ? [{ ...found, whose: several ? (one.commander ?? null) : null }]
    : [];
}

function ofOne(
  answer: ExobiologyMySamples,
  one: ExobiologyHolding,
  now: Date,
  pcs: readonly PluginKey[],
): AsOf {
  const seen = lastSeen(answer, one);
  // Where the plugin sends their journals, that they are at the game and no
  // line has come says that nothing has happened.
  const playedOn = (since: number) => {
    const { silent, all } = sendingSince(pcs, one.commander, since);
    return (
      silent.length > 0 ||
      (!all && seen - since > (one.by_plugin ? FRESH_MS : ABOUT_THE_SAME_MS))
    );
  };
  const todays = (since: number) =>
    now.valueOf() - since <= FRESH_MS && !playedOn(since);
  const end = time(one.read_to);
  const said = time(one.said_empty_at) > end ? one.said_empty_at! : null;
  const without = playedOn(end);
  const { silent, all } = sendingSince(pcs, one.commander, end);
  return {
    now: todays(said ? time(said) : end),
    upToDate: todays(end),
    at: one.read_to ?? null,
    said,
    whose: null,
    apart: false,
    ends: [],
    how: without ? 'tick' : one.by_plugin || all ? 'plugin' : 'upload',
    notSent:
      silent.length > 0 || (without && !one.by_plugin && !answer.plugin_sends),
    silent,
    elsewhere: elsewhere(one, pcs, silent, false),
    from: { answer, holding: one },
  };
}

/** The moment a commander's figure is of. */
const moment = (one: AsOf): number => time(one.said ?? one.at);

/** What a commander has on board, what may be gone too. */
const cargo = (one: ExobiologyHolding): number =>
  (one.older ?? []).reduce((sum, { worth_cr }) => sum + worth_cr, one.total_cr);

/** Of all commanders together it goes by those whose cargo is a worthwhile part
 * of it: a few scans of another one's from last month make it no older. With
 * nothing on board it is as old as what is known of the one known least. */
export function asOf(
  answer: ExobiologyMySamples,
  holding: ExobiologyHolding,
  now: Date,
  /** What is known of the member's PCs, once it is. */
  pcs: readonly PluginKey[] = [],
): AsOf {
  if (holding.journal_fid || answer.holdings.length < 2)
    return ofOne(answer, holding, now, pcs);
  const each = answer.holdings
    .filter((one) => one.journal_fid && one.read_to)
    .map((one) => ({
      ...ofOne(answer, one, now, pcs),
      whose: one.commander ?? null,
      cargo: cargo(one),
      one,
    }));
  const all = each.reduce((sum, one) => sum + one.cargo, 0);
  const loaded = each.filter((one) => one.cargo > 0);
  const counting = (loaded.length > 0 ? loaded : each)
    .filter((one) => one.cargo >= all * WORTHWHILE)
    .toSorted(
      (one, other) =>
        Number(one.now) - Number(other.now) ||
        other.cargo - one.cargo ||
        moment(one) - moment(other),
    );
  const times = (loaded.length > 0 ? loaded : each).map(moment);
  const apart = Math.max(...times) - Math.min(...times) > TOGETHER_MS;
  const [first] = counting;
  const from = { answer, holding };
  if (!first)
    return {
      now: true,
      upToDate: true,
      at: null,
      said: null,
      whose: null,
      apart: false,
      ends: [],
      how: 'upload',
      notSent: false,
      silent: [],
      elsewhere: [],
      from,
    };
  const { now: todays, upToDate, at, said, how, notSent, silent } = first;
  return {
    now: todays,
    upToDate,
    at,
    said,
    how,
    notSent,
    silent,
    // The line about journals that end names the PCs of the first alone.
    elsewhere: counting.flatMap(({ one }) =>
      elsewhere(one, pcs, one === first.one ? silent : [], true),
    ),
    from,
    whose: each.length > 1 ? first.whose : null,
    apart,
    ends: (loaded.length > 0 ? counting : [first]).flatMap((one) =>
      one.whose && one.at && !one.now ? [{ whose: one.whose, at: one.at }] : [],
    ),
  };
}

/** The same, once more is known: what each of the member's PCs sends. */
export const knowing = (
  { from: { answer, holding } }: AsOf,
  pcs: readonly PluginKey[],
  now: Date,
): AsOf => asOf(answer, holding, now, pcs);

/** "You played on the laptop until 21 December, 21:30, and it sent none of your
 * exploration. What you sampled before that may be sold." `commanders`: all of
 * the member's, by name. */
export function elsewhereLine(
  { whose, pcs, until }: Elsewhere,
  now: Date,
  commanders?: readonly string[],
): string {
  return `${whose ?? 'You'} played on ${calledAll(pcs, commanders)} until ${atTime(until, now)}, and ${pcs.length === 1 ? 'it' : 'they'} sent no exploration. What ${whose ? 'they' : 'you'} sampled before that may be sold.`;
}

/** Until when it is known what the member sampled, for the lists that leave
 * that out: null while it is known to this day. Of all their commanders it is
 * the one known least of those who are out sampling: they have something on
 * board, or said that they had. */
export function sampledUpTo(
  answer: ExobiologyMySamples,
  now: Date,
  pcs: readonly PluginKey[] = [],
): { at: string; whose: string | null } | null {
  const each = answer.holdings.filter((one) => one.journal_fid && one.read_to);
  const out = each.filter((one) => cargo(one) > 0 || one.said_empty_at);
  const those = (out.length > 0 ? out : each)
    .filter((one) => !ofOne(answer, one, now, pcs).upToDate)
    .toSorted((one, other) => time(one.read_to) - time(other.read_to));
  const [first] = those;
  if (!first?.read_to) return null;
  const apart = (out.length > 0 ? out : each).some(
    (one) => time(one.read_to) - time(first.read_to) > TOGETHER_MS,
  );
  return { at: first.read_to, whose: apart ? (first.commander ?? null) : null };
}

/** What stands after "on board": the moment it was so, or that it is of no one
 * moment. Null while it is today's. */
export function onBoard(asOf: AsOf | null, now: Date): string | null {
  if (!asOf?.at || asOf.now) return null;
  return asOf.apart
    ? ', as far as is known'
    : ` on ${atTime(asOf.said ?? asOf.at, now)}`;
}

/** The same where "On board" stands above it: "On 21 December, 20:00". */
export const asItWas = (old: string): string =>
  old.replace(/^,? (.)/u, (_, first: string) => first.toUpperCase());

/** Under a figure of several commanders: where the journals end of those whose
 * cargo it is. Not where they all ended together: the figure says when. */
export function whoseEnd(asOf: AsOf | null, now: Date): string | null {
  if (!asOf || asOf.now || asOf.ends.length === 0) return null;
  if (!asOf.apart && asOf.ends.length > 1) return null;
  const each = asOf.ends.map(
    ({ whose, at }, place) =>
      `${whose}’s ${place === 0 ? 'journals end ' : ''}on ${atTime(at, now)}`,
  );
  return `${inARow(each)}.`;
}

/** "22 December, 15:03", on the member's own clock; with the year when it is
 * not this one. */
export function atTime(when: string, now: Date, timeZone?: string): string {
  const date = new Date(when);
  const part = (options: Intl.DateTimeFormatOptions, of = date) =>
    new Intl.DateTimeFormat(LANGUAGE, { ...options, timeZone }).format(of);
  const year = { year: 'numeric' } as const;
  return `${part({
    day: 'numeric',
    month: 'long',
    ...(part(year) === part(year, now) ? {} : year),
  })}, ${part({ hour: '2-digit', minute: '2-digit' })}`;
}
