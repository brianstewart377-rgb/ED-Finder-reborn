// The member's own systems, for every box that asks for a system's name: where
// they are, their carriers, their colonies and plans, their bookmarks, and
// what they looked at lately. Asked for only once a box is pressed empty.
//
// Signed out, it is what this browser keeps: its plans and the systems looked
// at. What the account says is keyed by the account, so a
// sign-out or a switch of account never shows another's.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import {
  getHaulCarriers,
  getHaulColonies,
  getSystemNotes,
  type AutocompleteSystem,
} from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { isId64 } from '$lib/domain/id64';
import {
  claimMarks,
  claimsMarked,
  isGone,
} from '$lib/features/build/claim-marks';
import { lookWhileOpen } from '$lib/marks/account-marks';
import { ago } from '$lib/words/ago';
import { carrierSystem } from '$lib/features/haul/carrier-where';
import { systemOverviews } from '$lib/features/plan/overview';
import { recentSystems } from '$lib/persistence/recent-systems';
import { lastHeard } from '$lib/features/last-seen/last-seen';
import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
import { colonyProjects } from '$lib/persistence/stores';

export interface MySystem {
  readonly system: AutocompleteSystem;
  /** What it is to the member, in a word or two, where that helps. */
  readonly note: string | null;
}
export interface MySystemsGroup {
  readonly title: string;
  readonly systems: readonly MySystem[];
}

/** The most of one kind: the list is short, and typing finds the rest. */
export const MOST_OF_A_KIND = 4;

type Named = Readonly<{
  id64: string | null | undefined;
  name: string | null | undefined;
  note?: string | null;
  place?: { x: number; y: number; z: number } | null;
}>;

/** Each system once, where it is named first; none without its name, and no
 * kind with nothing in it. */
export function groupsOf(
  kinds: readonly Readonly<{ title: string; systems: readonly Named[] }>[],
): MySystemsGroup[] {
  const seen: string[] = [];
  return kinds.flatMap(({ title, systems }) => {
    const kept: MySystem[] = [];
    for (const { id64, name, note = null, place } of systems) {
      if (kept.length === MOST_OF_A_KIND) break;
      if (!isId64(id64) || !name?.trim() || seen.includes(id64)) continue;
      seen.push(id64);
      kept.push({ system: { id64, name, ...(place ?? {}) }, note });
    }
    return kept.length ? [{ title, systems: kept }] : [];
  });
}

export function createMySystems(now: () => number = Date.now) {
  const session = fromStore(auth);
  const projects = fromStore(colonyProjects);
  const recent = fromStore(recentSystems);
  lookWhileOpen(claimsMarked);
  const marks = fromStore(claimMarks);
  recentSystems.hydrate();
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const own = <Answer>(
    queryKey: (account: string) => readonly unknown[],
    ask: (signal: AbortSignal) => Promise<Answer>,
  ) =>
    createQuery(() => ({
      queryKey: queryKey(accountId ?? ''),
      queryFn: ({ signal }: { signal: AbortSignal }) => ask(signal),
      enabled: accountId !== null,
      staleTime: 60_000,
      retry: 0,
    }));
  const where = createLastSeen();
  const carriers = own(queryKeys.carriers, (signal) =>
    getHaulCarriers(null, signal),
  );
  const colonies = own(
    (account) => queryKeys.colonies(account, []),
    (signal) => getHaulColonies([], signal),
  );
  const notes = own(queryKeys.systemNotes, (signal) => getSystemNotes(signal));
  // Shown all at once: a list that grew would move under the pointer.
  const waiting = $derived(
    session.current.loading ||
      (accountId !== null &&
        (!where.settled ||
          [carriers, colonies, notes].some((one) => one.isPending))),
  );
  /** Never what was read before, once a question is failing. */
  const said = <Answer>(answer: { isError: boolean; data?: Answer }) =>
    accountId === null || answer.isError ? undefined : answer.data;

  const groups = $derived.by((): MySystemsGroup[] => {
    if (waiting) return [];
    const at = now();
    return groupsOf([
      {
        title: 'Where you are',
        // With two commanders each is somewhere, and it says who: first the one
        // whose place is gone by.
        systems: where.each
          .toSorted(
            (one, other) =>
              Number(other === where.chosen) - Number(one === where.chosen),
          )
          .map((one) => ({
            ...one.system,
            note:
              [
                one.commander,
                one.plays?.now
                  ? lastHeard(one, at)
                  : one.seen_at && `seen ${ago(one.seen_at, at)}`,
              ]
                .filter(Boolean)
                .join(', ') || null,
          })),
      },
      {
        title: 'Your carriers',
        systems: (said(carriers)?.carriers ?? []).map((one) => ({
          id64: one.system_id64,
          name: carrierSystem(one),
          note: one.callsign,
          place: one.place,
        })),
      },
      {
        title: 'Your colonies and plans',
        systems: [
          ...(said(colonies)?.colonies ?? [])
            // Not one the member has said is no longer theirs.
            .filter((one) => !isGone(marks.current.value, one))
            // Those being built come first: they are what is flown to.
            .toSorted((a, b) => Number(b.building > 0) - Number(a.building > 0))
            .map((one) => ({
              id64: one.system_id64,
              name: one.system_name,
              note: one.building ? `${one.building} being built` : null,
              place: one.place,
            })),
          ...systemOverviews(projects.current.value.state.projects, []).map(
            (one) => ({ id64: one.id64, name: one.name, note: 'plan' }),
          ),
        ],
      },
      {
        title: 'Your bookmarks',
        systems: (said(notes) ?? [])
          .filter((one) => one.bookmarked)
          .map((one) => ({ id64: one.system_id64, name: one.system_name })),
      },
      { title: 'Looked at lately', systems: recent.current.value },
    ]);
  });

  return {
    /** Still asking: nothing is shown yet. */
    get waiting() {
      return waiting;
    },
    get groups() {
      return groups;
    },
    /** All of them, in the order they are listed. */
    get systems(): AutocompleteSystem[] {
      return groups.flatMap((group) => group.systems.map((one) => one.system));
    },
  };
}
