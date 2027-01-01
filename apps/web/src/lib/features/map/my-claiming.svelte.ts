// What the Map's Colonies view asks the site, and when (./colonies-view.ts makes the
// view of it). Only while the view is open, one question after the other: their
// colonies with the places of their plans (./my-colonies.svelte.ts), how their first
// ports stand, and then, once for all of them, whether what they planned, saved or last
// found in Find can be claimed. With a card open: what a port there would open.
//
// Each is asked as the other pages ask it, under the same key, so that what Now, Build
// or Find have read is not asked again. A visitor has only Find's results: whether those
// can be claimed is nobody's secret.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import {
  CAN_CLAIM_AT_ONCE,
  getHaulSites,
  type ClaimOpens,
  type HaulSitesAnswer,
} from '$lib/api/client';
import { signInEnded, whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import { isId64, parseId64 } from '$lib/domain/id64';
import { claimMarks } from '$lib/features/build/claim-marks';
import { clocksOf } from '$lib/features/build/first-port';
import { claimLine, type ClaimLine } from '$lib/features/claims/can-claim';
import { createCanClaim } from '$lib/features/claims/can-claim.svelte';
import { candidates } from '$lib/features/claims/next-colony';
import { ANYBODY, mayClaim } from '$lib/features/claims/who-may-claim';
import type { createMyNotes } from '$lib/features/notes/my-notes.svelte';
import { asksWhatItOpens } from '$lib/features/opens/opens';
import { createOpens } from '$lib/features/opens/opens.svelte';
import { HAUL_SITES_KEY } from '$lib/features/plan/haul-sites';
import { chosenFromFind, type MapSystem } from '$lib/galaxy-map/map-content';
import { colonyProjects } from '$lib/persistence/stores';
import { thisMinute } from '$lib/words/this-minute';
import type { Wanted } from './colonies-view';
import type { createMyColonies } from './my-colonies.svelte';

/** How a question of the view stands. */
type Asked = 'waiting' | 'there' | 'failed';
const HOUR_MS = 3_600_000;
const NONE: HaulSitesAnswer = { sites: [], claims: [], my_commanders: [] };

export function createMyClaiming(
  open: () => boolean,
  colonies: ReturnType<typeof createMyColonies>,
  notes: ReturnType<typeof createMyNotes>,
  /** Find's last page of results. */
  results: () => readonly MapSystem[],
  /** The system whose card is open. */
  picked: () => string | null,
) {
  const session = fromStore(auth);
  colonyProjects.hydrate();
  const projects = fromStore(colonyProjects);
  const marks = fromStore(claimMarks);
  const account = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const visitor = $derived(!session.current.loading && account === null);
  const coloniesDone = $derived(
    visitor || (account !== null && colonies.state !== 'loading'),
  );

  const sites = createQuery(() => ({
    queryKey: HAUL_SITES_KEY,
    queryFn: ({ signal }: { signal: AbortSignal }) => getHaulSites(signal),
    enabled: open() && account !== null && coloniesDone,
    ...whileOpen({ haul: 30 }),
    retry: false,
  }));
  const haul = $derived(
    account === null || signInEnded(sites.error) ? null : (sites.data ?? null),
  );
  /** By the hour: nothing here is said finer than a day, and the map is not to be
   * drawn again with every half minute. */
  const now = $derived(Math.floor(thisMinute().valueOf() / HOUR_MS) * HOUR_MS);
  const clocks = $derived(
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew, never changed
    clocksOf(haul?.claims ?? [], marks.current.value, new Date(now)),
  );
  const sitesDone = $derived(visitor || haul !== null || sites.isError);
  /** What the site cannot tell keeps nobody from anything (who-may-claim.svelte.ts). */
  const may = $derived(
    visitor
      ? ANYBODY
      : sitesDone && coloniesDone
        ? mayClaim(clocks, haul?.my_commanders ?? [])
        : null,
  );

  const settled = $derived(
    open() &&
      !session.current.loading &&
      coloniesDone &&
      (visitor || notes.state !== 'loading'),
  );
  const wanted = $derived.by((): readonly Wanted[] => {
    if (!settled || visitor) return [];
    // Every system they claimed, whoever is picked, and one given up too.
    const answer = colonies.answer;
    return candidates(
      projects.current.value.state.projects,
      notes.notes,
      answer?.colonies ?? [],
    ).map((one) => {
      const noted = notes.of(one.id64);
      const coords =
        answer?.planned.find(({ system_id64 }) => system_id64 === one.id64)
          ?.place ??
        noted?.place ??
        null;
      return { ...one, place: chosenFromFind({ ...one, coords }) };
    });
  });
  const own = $derived(
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew from the answer, never changed
    new Set<string>(
      (colonies.answer?.colonies ?? []).map((one) => one.system_id64),
    ),
  );
  /** Planned first, then saved, then found: as many as one question may have. */
  const asked = $derived(
    settled && sitesDone
      ? [
          // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew each time, never changed
          ...new Set([
            ...wanted.map(({ id64 }) => id64),
            ...results().flatMap(({ id64 }) =>
              isId64(id64) && !own.has(id64) ? [id64] : [],
            ),
          ]),
        ]
          .slice(0, CAN_CLAIM_AT_ONCE)
          .toSorted()
      : [],
  );
  const claims = createCanClaim(() => asked, {
    may: () => may,
    now: () => now,
  });

  /** More than one question may have: of the last of them nothing is known. */
  const leftOut = (id64: string): boolean =>
    asked.length === CAN_CLAIM_AT_ONCE && !asked.some((one) => one === id64);

  function line(id64: string): ClaimLine | null {
    if (own.has(id64)) return claimLine(null, now, { mine: true });
    if (leftOut(id64)) return claimLine(null, now);
    return claims.failed ? null : claims.line(id64);
  }
  const ofIt = (id64: string): ClaimLine | null =>
    claims.failed ? null : claims.ofIt(id64);

  /** Asked where it is worth it, by the rule of the system's own page. */
  const opening = $derived.by((): string | null => {
    const that = open() ? picked() : null;
    return that &&
      asked.includes(parseId64(that)) &&
      asksWhatItOpens(ofIt(that))
      ? that
      : null;
  });
  const opens = createOpens(() => (opening ? [parseId64(opening)] : []));

  const stands = (one: { data: unknown; isError: boolean }): Asked =>
    one.data ? 'there' : one.isError ? 'failed' : 'waiting';

  return {
    get visitor(): 'checking' | 'not-checked' | 'signed-out' | null {
      if (account !== null) return null;
      if (session.current.loading) return 'checking';
      return session.current.error ? 'not-checked' : 'signed-out';
    },
    get settled(): boolean {
      return settled;
    },
    /** A visitor has none; null while they are not known. */
    get sites(): HaulSitesAnswer | null {
      return visitor && !session.current.error ? NONE : haul;
    },
    get now(): number {
      return now;
    },
    get clocks() {
      return clocks;
    },
    get may() {
      return may;
    },
    get commanders() {
      return haul?.my_commanders ?? [];
    },
    get wanted() {
      return wanted;
    },
    line,
    ofIt,
    /** One of those the view asked about: its card has the answer already. */
    has: (id64: string): boolean =>
      own.has(id64) || asked.some((one) => one === id64),
    /** What a port in the system on the card would open; undefined on its way, null
     * where that is not asked or cannot be said. */
    get opens(): ClaimOpens | null | undefined {
      return opening ? opens(opening) : null;
    },
    /** How each question stands, for what the panel says. */
    get asked(): Readonly<Record<'colonies' | 'sites' | 'claims', Asked>> {
      return {
        colonies:
          visitor || colonies.state === 'ready'
            ? 'there'
            : colonies.state === 'error'
              ? 'failed'
              : 'waiting',
        sites: visitor ? 'there' : stands(sites),
        claims: claims.failed
          ? 'failed'
          : asked.every((one) => claims.state(one) !== undefined) &&
              settled &&
              sitesDone
            ? 'there'
            : 'waiting',
      };
    },
    /** Asks again what could not be read. */
    again(): void {
      if (colonies.state === 'error') void colonies.retry();
      if (sites.isError) void sites.refetch();
      if (claims.failed) claims.again();
    },
  };
}
