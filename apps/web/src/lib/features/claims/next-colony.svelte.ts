// What Now says of the next colony, worked out before its tile is there: the page
// gives it a place only where it has something to say.
import { fromStore } from 'svelte/store';
import type { HaulClaim, HaulCommander } from '$lib/api/client';
import { createMyNotes } from '$lib/features/notes/my-notes.svelte';
import { colonyProjects } from '$lib/persistence/stores';
import type { ClaimLine } from './can-claim';
import { createCanClaim, createMyColoniesAnswer } from './can-claim.svelte';
import {
  candidates,
  claimableNow,
  nextToLast,
  whoMayClaim,
  type Candidate,
} from './next-colony';

export interface NextColonySays {
  /** What a claim can be bought for now; none: how to look for one. */
  readonly now: readonly (Candidate & { readonly line: ClaimLine })[];
  /** Find, for what can be claimed near the last one. */
  readonly look: `/find?${string}`;
  /** Who may claim, where another of the member's commanders may not. */
  readonly who: string | null;
}

export function createNextColony(
  /** Undefined while the builds are on their way: nothing is asked for. */
  mine: () =>
    | {
        /** The claims whose first port is due. */
        due: readonly HaulClaim[];
        commanders: readonly HaulCommander[];
        /** Something of theirs is being built. */
        building: boolean;
      }
    | undefined,
) {
  colonyProjects.hydrate();
  const projects = fromStore(colonyProjects);
  // While a commander has a first port to finish they can claim nothing else:
  // it is only for one who may.
  const may = $derived.by(() => {
    const one = mine();
    return one ? whoMayClaim(one.due, one.commanders) : null;
  });
  const idle = $derived(may === 'all' && mine()?.building === false);
  const answer = createMyColoniesAnswer(() => may !== null);
  /** Null while it is not known what is theirs. */
  const colonies = $derived(
    may !== null && answer.data?.claims_known ? answer.data.colonies : null,
  );
  const notes = createMyNotes(() => idle);
  const all = $derived(
    colonies
      ? candidates(
          projects.current.value.state.projects,
          idle ? notes.notes : [],
          colonies,
        )
      : [],
  );
  const claims = createCanClaim(() => all.map((one) => one.id64).toSorted());
  const now = $derived(
    claimableNow(all, (id64) => claims.line(id64)).flatMap((one) => {
      const line = claims.line(one.id64);
      return line ? [{ ...one, line }] : [];
    }),
  );
  /** Not before it is known that there is none. */
  const none = $derived(
    now.length === 0 &&
      notes.state !== 'loading' &&
      all.every((one) => claims.line(one.id64) !== null),
  );
  return {
    /** Null: nothing, and no place is kept for it. */
    get says(): NextColonySays | null {
      if (!colonies || (now.length === 0 && !(idle && none && colonies.length)))
        return null;
      return {
        now,
        look: nextToLast(colonies),
        who: may === null || may === 'all' ? null : may.commander_name,
      };
    },
  };
}
