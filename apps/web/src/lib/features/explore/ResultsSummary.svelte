<script lang="ts">
  // How many of Find's results are shown, and of how many: the summary
  // above the list. Taken from FinderResultRanking, the colony types' Find's
  // card, when that Find was retired (ratings rebuild, step 8).
  import type { FinderPageEnvelope } from '$lib/api/client';

  let {
    page,
    counting = false,
  }: {
    page: FinderPageEnvelope;
    /** The page's matches were not counted, and the count is on its way. */
    counting?: boolean;
  } = $props();
  // The API answered this page before its matches were counted: its total
  // is only how many matches the page shows there to be.
  const uncounted = $derived(
    page.truncation.source === 'local-search' &&
      page.truncation.total_is_counted === false,
  );
  const number = (value: number) => value.toLocaleString('en-US');
</script>

{#if uncounted}
  <span class="ranking-summary" data-matches-counted="false">
    <span>
      Showing results {number(page.count === 0 ? 0 : page.offset + 1)}–{number(
        page.count === 0 ? 0 : page.offset + page.count,
      )}
    </span>
    <span>
      {#if counting}
        Counting the matches…
      {:else}
        At least {number(page.total)}
        {page.total === 1 ? 'match' : 'matches'}; they could not be counted in
        time.
      {/if}
    </span>
  </span>
{:else}
  <span class="ranking-summary">
    <span>
      Showing {number(page.count)} of {number(page.total)} (results {number(
        page.count === 0 ? 0 : page.offset + 1,
      )}–{number(page.count === 0 ? 0 : page.offset + page.count)})
    </span>
    {#if page.truncation.source === 'local-search'}
      <span>
        {#if page.truncation.total_is_capped}
          {number(page.navigation_limit)}+ matches; navigation is limited to the
          first {number(page.navigation_limit)} results.
        {:else}
          {number(page.total)} {page.total === 1 ? 'match' : 'matches'}
        {/if}
      </span>
    {/if}
  </span>
{/if}

<style>
  .ranking-summary {
    display: grid;
    min-width: 0;
    gap: 0.5rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
</style>
