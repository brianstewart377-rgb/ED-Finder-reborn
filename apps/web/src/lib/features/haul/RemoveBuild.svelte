<script lang="ts">
  // Taking a build off the member's list. Haul lists a site until the game's
  // own list says it is finished, and the game writes nothing when a site is
  // demolished: so a site put down by mistake would stay for good. Opening
  // this and pressing the button inside it are the two presses it takes, so
  // no build goes by one slip. Nothing is deleted on the site, and a build
  // removed by mistake comes back the next time the member docks there.
  import { ApiError } from '@ed-finder/api-client/core';
  import { removeHaulBuild } from '$lib/api/client';

  let {
    marketId,
    title,
    onremoved,
  }: {
    /** The build's market number. */
    marketId: number;
    /** The build as the page names it, to say which one is going. */
    title: string;
    /** Called once it is off the list, so the page asks again. */
    onremoved: () => void | Promise<void>;
  } = $props();

  let removing = $state(false);
  let problem = $state<string | null>(null);

  function explain(cause: unknown): string {
    if (cause instanceof ApiError) {
      const detail =
        cause.body && typeof cause.body === 'object' && 'detail' in cause.body
          ? (cause.body as { detail: unknown }).detail
          : null;
      if (typeof detail === 'string') return detail;
      return 'The site could not be reached. Try again in a minute.';
    }
    return cause instanceof Error ? cause.message : String(cause);
  }

  async function remove(): Promise<void> {
    removing = true;
    problem = null;
    try {
      await removeHaulBuild(marketId);
      await onremoved();
    } catch (cause) {
      problem = explain(cause);
    } finally {
      removing = false;
    }
  }
</script>

<details class="haul-remove" data-testid="haul-remove">
  <summary>Remove this build from my list</summary>
  <p class="state-copy">
    For a site you demolished in the game. The game does not tell Haul when a
    site is demolished, so it would stay here for good. Removing it takes
    {title} off your list and out of the totals. Nothing else changes, and if you
    dock at the site again it comes back by itself.
  </p>
  <button
    type="button"
    class="secondary-button"
    disabled={removing}
    onclick={() => void remove()}
    data-testid="haul-remove-yes"
    >{removing ? 'Removing…' : 'Yes, remove this build'}</button
  >
  {#if problem}<p role="alert" data-testid="haul-remove-problem">
      {problem}
    </p>{/if}
</details>

<style>
  .haul-remove {
    margin-block: 0.75rem;
  }
  .haul-remove summary {
    cursor: pointer;
  }
  .haul-remove button {
    margin-top: 0.5rem;
  }
</style>
