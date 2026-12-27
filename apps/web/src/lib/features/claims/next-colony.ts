// Where the member's next colony could be: the systems they have planned and not
// claimed yet, the ones they saved, and where a search for another one begins.
import type {
  HaulClaim,
  HaulColoniesAnswer,
  HaulCommander,
  SystemNote,
} from '$lib/api/client';
import { isId64, type Id64 } from '$lib/domain/id64';
import { findClaimable } from '$lib/features/explore/find-link';
import { systemOverviews } from '$lib/features/plan/overview';
import type { ColonyProjectRecord } from '$lib/persistence/storage';
import type { ClaimLine } from './can-claim';

type Colony = HaulColoniesAnswer['colonies'][number];

export interface Candidate {
  readonly id64: Id64;
  readonly name: string;
  /** How many builds are planned there; none for one that is only saved. */
  readonly planned: number;
}

/** The newest ones only: a long list of bookmarks is Find's to go through. */
const SAVED_AT_MOST = 50;

/**
 * Who may claim: the game gives a commander one claim at a time, and the next
 * once its first port is finished. Everybody (`all`), nobody (null), or the
 * first of them with none that is due.
 */
export function whoMayClaim(
  due: readonly Pick<HaulClaim, 'journal_fid'>[],
  commanders: readonly HaulCommander[],
): 'all' | HaulCommander | null {
  if (due.length === 0) return 'all';
  // Whose one of them is may not be known: then it could be anybody's.
  if (due.some((one) => !one.journal_fid)) return null;
  return (
    commanders.find(
      (one) => !due.some((claim) => claim.journal_fid === one.journal_fid),
    ) ?? null
  );
}

/** Planned first, then saved; not what is theirs, or has anything built. */
export function candidates(
  projects: Record<string, ColonyProjectRecord>,
  saved: readonly SystemNote[],
  colonies: readonly Pick<Colony, 'system_id64'>[],
): Candidate[] {
  const theirs = new Set<string>(colonies.map((one) => one.system_id64));
  const planned = systemOverviews(projects, []).flatMap((one): Candidate[] =>
    isId64(one.id64) &&
    one.name !== null &&
    !theirs.has(one.id64) &&
    one.counts.planned > 0 &&
    one.counts.building + one.counts.complete === 0
      ? [{ id64: one.id64, name: one.name, planned: one.counts.planned }]
      : [],
  );
  const known = new Set<string>([...theirs, ...planned.map((one) => one.id64)]);
  return [
    ...planned,
    ...saved
      .filter((one) => one.bookmarked && !known.has(one.system_id64))
      .toSorted((a, b) => b.changed_at.localeCompare(a.changed_at))
      .slice(0, SAVED_AT_MOST)
      .map((one) => ({
        id64: one.system_id64,
        name: one.system_name ?? `System ${one.system_id64}`,
        planned: 0,
      })),
  ];
}

/** The ones a claim can be bought for today: of those planned, if there are
 * any, and else of those saved. */
export function claimableNow(
  all: readonly Candidate[],
  line: (id64: Id64) => ClaimLine | null,
): Candidate[] {
  const now = all.filter((one) => line(one.id64)?.tone === 'yes');
  const planned = now.filter((one) => one.planned > 0);
  return planned.length ? planned : now;
}

/** Find, for what can be claimed now, nearest to the colony claimed last: the
 * next one is best close to it. */
export function nextToLast(
  colonies: readonly Pick<Colony, 'system_id64' | 'claimed_at'>[],
): `/find?${string}` {
  const last = colonies.reduce<(typeof colonies)[number] | null>(
    (newest, one) =>
      (one.claimed_at ?? '') > (newest?.claimed_at ?? '') ? one : newest,
    null,
  );
  return last ? `${findClaimable()}&near=${last.system_id64}` : findClaimable();
}
