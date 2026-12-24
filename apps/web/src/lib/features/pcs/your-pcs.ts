// "Your PCs", in words: which of a member's PCs is in touch, who is played there,
// and which sends no exploration (apps/api/src/edfinder_api/haul/heard.py). A
// member with EDMC on two PCs had no way to tell which of them was silent.
//
// The site says only what it knows. That no exploration has come from a PC is not
// that its box is not ticked, until the commander has been seen to jump; and what
// happened before the site began to note any of this is not known.
import type { PluginCommander, PluginKey } from '$lib/api/plugin';
import { clockAndDay, heardAgo } from '$lib/features/haul/haul';
import { LANGUAGE } from '$lib/words/figures';

const MINUTE = 60_000;
/** The plugin asks for stops every five minutes with the game shut, and the site
 * notes that at most every five. */
const IN_TOUCH_MS = 15 * MINUTE;
/** A game that is on says something more often than this, mostly. */
const GAME_QUIET_MS = 15 * MINUTE;

const time = (when: string | null | undefined): number =>
  when ? Date.parse(when) : Number.NEGATIVE_INFINITY;

export interface Exploration {
  words: string;
  /** Its box is not ticked there: they have jumped, and nothing came of it. */
  off: boolean;
}

export interface CommanderThere {
  name: string;
  game: string;
  exploration: Exploration;
}

export interface Pc {
  key: PluginKey;
  /** How it stands, in a word or two. */
  badge: string;
  inTouch: boolean;
  /** When it was last in touch, and what is odd about it. */
  touch: string;
  /** The plugin there. Null while it has not said. */
  version: string | null;
  /** The one to put in its place. */
  newer: string | null;
  commanders: readonly CommanderThere[];
  /** Why there are none. */
  nobody: string | null;
}

function exploration(one: PluginCommander, now: Date): Exploration {
  const last = one.explored_at ? clockAndDay(one.explored_at, now) : null;
  if (one.sends_no_exploration)
    return { words: last ? `none since ${last}` : 'not sent', off: true };
  return { words: last ?? 'not yet known', off: false };
}

function touchOf(
  { last_used_at, commanders = [] }: PluginKey,
  inTouch: boolean,
  now: Date,
): string {
  if (!last_used_at)
    return 'Paste its key into EDMC on that PC. Is the key gone? Cancel it and make a new one.';
  const ago = heardAgo(new Date(last_used_at), now);
  if (!inTouch) return `Last in touch ${ago}.`;
  const [newest] = commanders
    .map((one) => one.game_at)
    .toSorted((one, other) => time(other) - time(one));
  return newest && time(last_used_at) - time(newest) > GAME_QUIET_MS
    ? `EDMC is open there, no game heard since ${clockAndDay(newest, now)}.`
    : `Heard ${ago}.`;
}

/** Its plugin is from before one could send exploration. */
export const tooOld = (key: PluginKey): boolean =>
  Boolean(key.newer_version) && /^0\.[0-5]\./u.test(key.plugin_version ?? '');

export function pcOf(key: PluginKey, now: Date): Pc {
  const commanders = (key.commanders ?? []).map((one) => ({
    name: one.name,
    game: clockAndDay(one.game_at, now),
    exploration: exploration(one, now),
  }));
  const inTouch = now.valueOf() - time(key.last_used_at) < IN_TOUCH_MS;
  const used = Boolean(key.last_used_at);
  const playing = key.playing ?? [];
  return {
    key,
    inTouch,
    badge: playing.length
      ? 'Playing now'
      : inTouch
        ? 'In touch'
        : used
          ? 'Silent'
          : 'Not used yet',
    touch: playing.length
      ? `${new Intl.ListFormat(LANGUAGE).format(playing)} ${playing.length > 1 ? 'are' : 'is'} playing there now.`
      : touchOf(key, inTouch, now),
    version: key.plugin_version ?? null,
    newer: key.newer_version ?? null,
    commanders,
    nobody:
      commanders.length > 0 || !used
        ? null
        : 'Who plays there is not yet known. It shows once the game has run there.',
  };
}
