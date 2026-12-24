<script lang="ts">
  // One line over what a page read earlier, once the site does not answer any
  // more: a page left open would go on showing it as if it were now. Nothing is
  // said of a few minutes, which is what a new version of the site takes; nor of
  // the first question after the computer slept or the tab was hidden, when the
  // last answer is hours old and the network is only coming back.
  import { untrack } from 'svelte';
  import { heard } from '$lib/api/pulse';
  import { signInEnded } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import Key from '$lib/components/kit/Key.svelte';
  import { clockAndDay } from '$lib/features/haul/haul';

  // The site is asked four times a minute whatever is on the page. A page can
  // have a question of its own that is not answered though the site is there.
  let {
    trouble: its = null,
    at: itsAt = 0,
    since: itsSince = 0,
  }: {
    /** What that came back with; null when it was answered. */
    trouble?: unknown;
    /** When that was, in milliseconds. */
    at?: number;
    /** When it was answered last; 0 for never. */
    since?: number;
  } = $props();
  const { trouble, at, since } = $derived(
    its && (signInEnded(its) || !$heard.trouble)
      ? { trouble: its, at: itsAt, since: itsSince }
      : $heard,
  );

  const MINUTE = 60_000;
  const QUIET_FOR_MS = 5 * MINUTE;
  /** It was asked in vain for as long as this, time after time. */
  const IN_VAIN_FOR_MS = 1.5 * MINUTE;
  /** It is asked every minute at least. After a longer pause (the computer
   * slept, the tab was hidden) it is counted anew. */
  const PAUSE_MS = 5 * MINUTE;
  /** The first of those times, and the last. */
  let inVain = $state.raw<{ from: number; to: number } | null>(null);
  $effect(() => {
    const to = trouble ? at : null;
    untrack(() => {
      const from =
        to !== null && inVain && to - inVain.to <= PAUSE_MS ? inVain.from : to;
      inVain = to === null || from === null ? null : { from, to };
    });
  });
  const ended = $derived(signInEnded(trouble));
  const long = $derived(
    trouble &&
      since > 0 &&
      inVain &&
      inVain.to - inVain.from >= IN_VAIN_FOR_MS &&
      inVain.to - since >= QUIET_FOR_MS,
  );
</script>

{#if ended || long}
  <p class="not-answered" role="alert" data-testid="not-answered">
    {#if ended}
      Your sign-in has ended, so nothing here changes any more.
      <Key onclick={() => void auth.signIn()}>Sign in again</Key>
    {:else}
      ED-Finder has not answered since {clockAndDay(
        new Date(since).toISOString(),
      )}. What you see here is from then.
    {/if}
  </p>
{/if}

<style>
  .not-answered {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.9rem;
    margin: 0 0 0.8rem;
    padding-inline: 0.35rem;
    font-size: 0.9rem;
    line-height: 1.5;
  }
</style>
