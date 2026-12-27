// The next targets of who explores, looked for by itself from where they are now: as
// the Exobiology page does it, by the same rule (last-search.ts), so that the front
// page does not go by when that page was opened last in this browser. What it finds
// is there for that page too, and nothing is asked twice.
import { onDestroy, untrack } from 'svelte';
import { get } from 'svelte/store';
import { getExobiologyTargets } from '$lib/api/client';
import { auth } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import { pickedOne } from '$lib/features/exobiology/codex-mark';
import {
  DISTANCES,
  jumpRange,
  SPECIES,
} from '$lib/features/exobiology/exobiology';
import {
  lastSearch,
  lookedFrom,
  looksByItself,
  rememberSearch,
} from '$lib/features/exobiology/last-search';
import {
  keepBestFirst,
  nextTargets,
  useTargets,
} from '$lib/features/exobiology/next-targets';
import { markedPlanets } from '$lib/features/exobiology/planet-marks';
import type { Seen } from '$lib/features/last-seen/last-seen';
import {
  LATELY_MS,
  type LastSeen,
} from '$lib/features/last-seen/last-seen.svelte';
import type { NextTargets } from '$lib/persistence/storage';
import { exobiology } from '$lib/persistence/stores';
import { isOfNow } from './doing';
import { nextFrom } from './now';

/** What the member looks for, as they chose it on the Exobiology page last. */
export function lookFor() {
  const kept = exobiology.read().value;
  return {
    range: kept.jumpRange,
    distance: DISTANCES.find((one) => one === kept.distance) ?? 50,
    species: SPECIES.find(({ id }) => id === kept.lookFor)?.id ?? SPECIES[0].id,
    onlyNew: kept.onlyNew ?? false,
  };
}

const clock = () => new Date();

export function createFromWhereTheyAre(
  /** Who explores, and has no trip to go by. */
  who: () => Seen | null,
  where: LastSeen,
) {
  exobiology.hydrate();
  const account = () => get(auth).user?.account_id;
  let asking = $state(false);
  let on: AbortController | null = null;
  let neverMind = () => {};

  /** They are in one of its systems, and not in the one it was looked for from. */
  const isAtOne = ({ start, stops }: NextTargets, { system }: Seen): boolean =>
    start !== system.name && stops.some(({ id64 }) => id64 === system.id64);
  /** Theirs, and they fly along it: it is not taken from under them. */
  const isUsed = (kept: NextTargets, seen: Seen, now: Date): boolean =>
    (isOfNow(kept.used_at ?? 0, now) || isAtOne(kept, seen)) &&
    nextFrom(kept, get(markedPlanets), now, seen.place) !== null;
  /** What was found last is still what a search from here would say. */
  function isGood(kept: NextTargets | null, seen: Seen, now: Date): boolean {
    if (!kept || (kept.whose && seen.fid && kept.whose !== seen.fid))
      return false;
    return (
      isUsed(kept, seen, now) ||
      (kept.start === seen.system.name && isOfNow(kept.found_at, now))
    );
  }

  async function look(seen: Seen): Promise<void> {
    const { range: typed, distance, species, onlyNew } = lookFor();
    const range =
      jumpRange(typed) ??
      (typed.trim() === '' ? (seen.longest_jump?.ly ?? null) : null);
    const mine = account();
    if (!mine || !looksByItself(mine, seen, range, false)) return;
    const codex = pickedOne(where);
    asking = true;
    on = new AbortController();
    const { signal } = on;
    neverMind = lookedFrom(mine, seen.system.id64);
    try {
      const answer = await getExobiologyTargets(
        {
          system: seen.system.id64,
          radiusLy: distance,
          jumpRangeLy: range!,
          species,
          ...(onlyNew ? { onlyNew } : {}),
          codexOf: codex?.fid,
        },
        signal,
      );
      if (signal.aborted || account() !== mine) return;
      const now = clock();
      const kept = nextTargets.read().value;
      // They have begun to fly along what there was, or the other one plays.
      if (who()?.fid !== seen.fid || (kept && isGood(kept, seen, now))) return;
      keepBestFirst(answer, get(markedPlanets), now, seen.fid);
      const held = lastSearch(mine);
      // One around a system that they typed themself stays on that page.
      if (held && !held.follows) return;
      const { id64, name } = answer.start;
      const others = held && held.begun.fid !== seen.fid ? held : null;
      rememberSearch({
        account: mine,
        answer,
        now,
        start: { id64: parseId64(id64), name },
        filled: id64,
        follows: true,
        begun: { fid: seen.fid, during: '', pressed: false },
        species,
        onlyNew,
        codexOf: codex,
        order: null,
        aside: others?.begun.pressed
          ? others
          : held?.aside?.begun.fid === seen.fid
            ? null
            : (held?.aside ?? null),
      });
    } catch {
      // What there was stays, and says how old it is.
    } finally {
      asking = false;
    }
  }

  $effect(() => {
    const seen = who();
    const { lookedAt } = where;
    untrack(() => {
      const kept = nextTargets.read().value;
      if (!seen || asking || Date.now() - lookedAt >= LATELY_MS) return;
      if (kept?.whose === seen.fid && isAtOne(kept, seen)) useTargets();
      if (!isGood(nextTargets.read().value, seen, clock())) void look(seen);
    });
  });
  onDestroy(() => {
    if (asking) neverMind();
    on?.abort();
  });

  return {
    /** The site is looking for them. */
    get asking(): boolean {
      return asking;
    },
    /** Whether what was found last holds from where this one is now. */
    isGood,
  };
}
