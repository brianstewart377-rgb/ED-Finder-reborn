// Which of a member's PCs do not send a commander's exploration, for the pages
// that show what the journals say: with this they can name the PC. Before the
// site had noted anything of each PC it could only guess from the plugin as a
// whole (exobiology/as-of.ts).
import type { PluginKey } from '$lib/api/plugin';
import { inARow } from '$lib/words/in-a-row';

/** The site hears of the game some minutes after it happened. */
const ABOUT_THE_SAME_MS = 10 * 60_000;

const time = (when: string | null | undefined): number =>
  when ? Date.parse(when) : Number.NEGATIVE_INFINITY;

export interface Sending {
  /** The PCs they have played on since, whose exploration does not come. */
  silent: readonly PluginKey[];
  /** It comes from every PC they play on: the box is not what is missing. */
  all: boolean;
}

/** What is known of the PCs of one commander, by the name the site has for
 * them, since a moment: where their journals end, mostly. */
export function sendingSince(
  keys: readonly PluginKey[],
  commander: string | null | undefined,
  since: number,
): Sending {
  const later = (when: string | null | undefined) =>
    time(when) - since > ABOUT_THE_SAME_MS;
  const live = keys.filter((key) => !key.revoked_at);
  const there = live
    .flatMap((key) =>
      (key.commanders ?? [])
        .filter((one) => one.name === commander)
        .map((one) => ({ key, one })),
    )
    // Whatever a PC did not send before that has come another way since.
    .filter(({ one }) => !one.sends_no_exploration || later(one.game_at));
  // In touch since, and it is not known who plays there.
  const unknown = live.some(
    (key) => later(key.last_used_at) && (key.commanders ?? []).length === 0,
  );
  return {
    silent: there
      .filter(({ one }) => one.sends_no_exploration)
      .map(({ key }) => key),
    all:
      !unknown &&
      there.length > 0 &&
      there.every(({ one }) => one.explored_at && !one.sends_no_exploration),
  };
}

export interface Silent {
  pcs: readonly PluginKey[];
  /** The last that is known of them there. */
  until: string;
}

/** The PCs a commander has played on after a moment, and what they did there
 * has not come. The site keeps that until it does, also while they play on at a
 * PC that sends. Null where there is none. */
export function silentAfter(
  keys: readonly PluginKey[],
  commander: string | null | undefined,
  since: string,
): Silent | null {
  const found = keys
    .filter((key) => !key.revoked_at)
    .flatMap((key) =>
      (key.commanders ?? []).flatMap(({ name, silent_until: until }) =>
        name === commander && until && time(until) > time(since)
          ? [{ key, until }]
          : [],
      ),
    )
    .toSorted((one, other) => time(other.until) - time(one.until));
  return found.length > 0
    ? { pcs: found.map(({ key }) => key), until: found[0].until }
    : null;
}

const words = (text: string): string =>
  text.trim().replace(/\s+/gu, ' ').toLowerCase();

/** A PC in a sentence, by the name of its key: "the laptop", "Test PC". Where
 * the key is named after one of the member's commanders, or how that name
 * begins, "the PC called Test Commander One": else it would read as if the
 * commander were meant. */
export function called(
  label: string,
  commanders: readonly string[] = [],
): string {
  const name = `${words(label)} `;
  if (commanders.some((one) => `${words(one)} `.startsWith(name)))
    return `the PC called ${label}`;
  return /^(?!(?:the|an?|my|our)\s)\p{Ll}/u.test(label)
    ? `the ${label}`
    : label;
}

/** "the laptop and the gaming PC". `commanders`: all of the member's, by name. */
export const calledAll = (
  keys: readonly PluginKey[],
  commanders?: readonly string[],
): string => inARow(keys.map(({ label }) => called(label, commanders)));

/** "The laptop sends no exploration." */
export function silentLine(
  keys: readonly PluginKey[],
  commanders?: readonly string[],
): string {
  const names = calledAll(keys, commanders);
  return `${names.charAt(0).toUpperCase()}${names.slice(1)} ${keys.length === 1 ? 'sends' : 'send'} no exploration.`;
}
