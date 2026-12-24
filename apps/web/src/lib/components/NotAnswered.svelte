<script lang="ts">
  // One line over what a page read earlier, once the site does not answer any
  // more: a page left open would go on showing it as if it were now. Nothing is
  // said of a few minutes, which is what a new version of the site takes.
  import { signInEnded } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import Key from '$lib/components/kit/Key.svelte';
  import { clockAndDay } from '$lib/features/haul/haul';
  import { thisMinute } from '$lib/words/this-minute';

  let {
    trouble,
    since,
  }: {
    /** What the last question came back with; null when it was answered. */
    trouble: unknown;
    /** When the site answered last, in milliseconds; 0 for never. */
    since: number;
  } = $props();

  const QUIET_FOR_MS = 5 * 60_000;
  const ended = $derived(signInEnded(trouble));
  const long = $derived(
    Boolean(trouble) &&
      since > 0 &&
      thisMinute().valueOf() - since >= QUIET_FOR_MS,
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
