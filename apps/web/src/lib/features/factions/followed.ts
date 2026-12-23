// The factions of the game a member follows: whose side the pages take. Chosen
// on the Factions page, two at most, and kept on their account.
//
// For another page: `followedFactions` are the names, in no order that means
// anything; `lookWhileOpen(followMarks)` asks for them while the page is open.
import { derived } from 'svelte/store';
import type { MarkKind } from '$lib/api/client';
import { createAccountMarks } from '$lib/marks/account-marks';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';

const FACTION: MarkKind = 'faction';
/** As the site has it (MAX_FACTIONS in edfinder_api/member_marks.py). */
export const MOST_FOLLOWED = 2;

export const followMarks = createAccountMarks({
  kinds: [FACTION],
  key: PERSISTENCE_KEYS.followedFactions,
  // Only a member can follow one: there is nothing to keep without an account.
  before: { read: () => ({}), write: () => {} },
});

/** The names of the factions the member follows. None while signed out. */
export const followedFactions = derived(
  followMarks,
  ({ marks }): readonly string[] => Object.keys(marks[FACTION] ?? {}),
);

/** Follows a faction, or stops. Resolves once the account has it, or could not
 * be reached: then it is sent later. */
export const follow = (name: string, on = true): Promise<void> =>
  followMarks.mark([
    { kind: FACTION, thing: name, mark: on ? 'follow' : null },
  ]);
