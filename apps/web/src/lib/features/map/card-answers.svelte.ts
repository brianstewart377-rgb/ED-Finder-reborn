// What a system's card asks the site, for the member who is signed in: what lives
// there, and after that what their own journals say of it. Only for the system whose
// card is open, and as the System page asks it, so that page and card share the answer.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { getSystemFirsts, type JournalSystemFirsts } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { signInEnded, whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import { createSystemLife } from '$lib/features/exobiology/system-life.svelte';

export type CardAnswers = ReturnType<typeof createCardAnswers>;

export function createCardAnswers(id64: () => string | null) {
  const session = fromStore(auth);
  const account = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const life = createSystemLife(id64);
  const firsts = createQuery(() => ({
    queryKey: queryKeys.journalFirsts(account ?? '', parseId64(id64() ?? '0')),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getSystemFirsts(id64()!, signal),
    enabled: account !== null && id64() !== null && !life.asking,
    ...whileOpen({ flown: 60 }),
    retry: false,
  }));

  return {
    life,
    /** Null while it is not there: signed out, on its way, or not to be had. */
    get history(): JournalSystemFirsts | null {
      return account !== null &&
        !signInEnded(firsts.error) &&
        firsts.data?.system_id64 === id64()
        ? firsts.data
        : null;
    },
    get asking(): boolean {
      return (
        account !== null && id64() !== null && (life.asking || firsts.isPending)
      );
    },
    /** What could not be read, by name. A system the site does not have has no
     * life to speak of: that is an answer. */
    get failed(): readonly ('the life here' | 'your journals')[] {
      if (account === null) return [];
      return [
        ...(life.failed && !life.unknown ? (['the life here'] as const) : []),
        ...(firsts.isError && !firsts.data && !signInEnded(firsts.error)
          ? (['your journals'] as const)
          : []),
      ];
    },
    again(): void {
      if (life.failed) void life.retry();
      if (firsts.isError) void firsts.refetch();
    },
  };
}
