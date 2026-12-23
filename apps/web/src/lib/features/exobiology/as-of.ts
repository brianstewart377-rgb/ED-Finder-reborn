// Whether a figure from the member's journals is today's. It says what they had
// on board at the newest line the site has: what they sold or lost after that
// is not in it. "If you die now you lose 1,643 M" stood on a page whose journals
// had ended the day before, and it was read as today's. So a figure that is not
// says when it is from, and what brings it up to date for this very member.
import type { ExobiologyHolding, ExobiologyMySamples } from '$lib/api/client';
import { LANGUAGE } from '$lib/words/figures';

const MINUTE = 60_000;
/** Journals that end longer ago than this say nothing of now. */
const FRESH_MS = 3 * 60 * MINUTE;
/** The plugin is noted every few minutes, and sends the newest lines as late. */
const ABOUT_THE_SAME_MS = 10 * MINUTE;
/** Two things the plugin did together, for one commander. */
const TOGETHER_MS = 60 * MINUTE;

/** What brings a member's journals up to date: the plugin runs and does not
 * send them; it sends them, and was not running; or they upload them. */
export type HowTo = 'tick' | 'plugin' | 'upload';

export interface AsOf {
  /** The figure is today's. */
  now: boolean;
  /** Where their journals end. Null where there are none. */
  at: string | null;
  /** Whose they are, when the figure is of several commanders. */
  whose: string | null;
  how: HowTo;
}

const time = (when: string | null | undefined): number =>
  when ? Date.parse(when) : Number.NEGATIVE_INFINITY;

/** When this commander was last seen at the game, journals apart. The plugin
 * alone does not say who was playing: it is taken for this one, unless another
 * of theirs was at that very time. */
function lastSeen(answer: ExobiologyMySamples, one: ExobiologyHolding): number {
  const heard = time(answer.plugin_heard_at);
  const another = answer.holdings.some(
    (other) =>
      other.journal_fid &&
      other.journal_fid !== one.journal_fid &&
      Math.max(
        time(other.seen_at),
        other.by_plugin ? time(other.read_to) : -Infinity,
      ) >=
        heard - TOGETHER_MS,
  );
  return Math.max(time(one.seen_at), another ? -Infinity : heard);
}

function ofOne(
  answer: ExobiologyMySamples,
  one: ExobiologyHolding,
  now: Date,
): AsOf {
  const end = time(one.read_to);
  const later = lastSeen(answer, one) - end;
  // Where the plugin sends their journals, that they are at the game and no
  // line has come says that nothing has happened.
  const without = later > (one.by_plugin ? FRESH_MS : ABOUT_THE_SAME_MS);
  return {
    now: now.valueOf() - end <= FRESH_MS && !without,
    at: one.read_to ?? null,
    whose: null,
    how: without ? 'tick' : one.by_plugin ? 'plugin' : 'upload',
  };
}

/** Of all commanders together, it is as old as the oldest of those who have
 * something on board. */
export function asOf(
  answer: ExobiologyMySamples,
  holding: ExobiologyHolding,
  now: Date,
): AsOf {
  if (holding.journal_fid || answer.holdings.length < 2)
    return ofOne(answer, holding, now);
  const each = answer.holdings.filter((one) => one.journal_fid && one.read_to);
  const loaded = each.filter(
    (one) => one.total_cr > 0 || (one.older ?? []).length > 0,
  );
  const [oldest] = (loaded.length > 0 ? loaded : each)
    .map((one) => ({
      ...ofOne(answer, one, now),
      whose: each.length > 1 ? (one.commander ?? null) : null,
    }))
    .toSorted(
      (one, other) =>
        Number(one.now) - Number(other.now) || time(one.at) - time(other.at),
    );
  return oldest ?? { now: true, at: null, whose: null, how: 'upload' };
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
