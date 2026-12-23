// A build whose port has been seen standing leaves Haul's list by itself. A
// member who knows better puts it back in: kept in this browser by the site's
// number, until the site has something newer to say of it (they docked there
// again, or it is finished by the game's own word).
import type { HaulAnswer, HaulBuild } from '$lib/api/client';

const KEY = 'edfinder.haul.put-back';

export function loadPutBack(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): number[] {
  try {
    const kept: unknown = JSON.parse(storage?.getItem(KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter(Number.isSafeInteger) : [];
  } catch {
    return [];
  }
}

export function savePutBack(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  putBack: readonly number[],
): void {
  try {
    storage?.setItem(KEY, JSON.stringify(putBack));
  } catch {
    // Private windows and full storage: it lasts until the page closes.
  }
}

/** The answer with the builds put back listed among the others, the one read
 * last first, and no longer among the finished. */
export function withPutBack(
  answer: HaulAnswer,
  putBack: readonly number[],
): HaulAnswer {
  const finished = answer.finished ?? [];
  const back = finished.filter((one) => putBack.includes(one.market_id));
  if (back.length === 0) return answer;
  return {
    ...answer,
    builds: [...answer.builds, ...back].sort((a, b) =>
      b.read_at.localeCompare(a.read_at),
    ),
    finished: finished.filter((one) => !back.includes(one)),
  };
}

/** Whether these are the builds the site adds up when it is not told which. */
export function isEveryBuild(
  wanted: readonly number[],
  { builds }: { builds: readonly HaulBuild[] },
): boolean {
  return (
    wanted.length === builds.length &&
    builds.every((build) => wanted.includes(build.market_id))
  );
}
