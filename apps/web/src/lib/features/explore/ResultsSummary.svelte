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
  const first = $derived(page.count === 0 ? 0 : page.offset + 1);
  const last = $derived(page.count === 0 ? 0 : page.offset + page.count);
  const number = (value: number) => value.toLocaleString('en-US');
  const shown = $derived.by(() => {
    const here = `Showing ${number(first)} to ${number(last)}`;
    if (uncounted) return here;
    const all = `${here} of ${number(page.total)}`;
    return page.truncation.source === 'local-search' &&
      page.truncation.total_is_capped
      ? `${all}+, the first ${number(page.navigation_limit)} listed`
      : all;
  });
</script>

<p class="ranking-summary" data-matches-counted={!uncounted}>
  <span>{shown}</span>
  {#if uncounted}
    <span>
      {#if counting}
        Counting the matches…
      {:else}
        At least {number(page.total)}
        {page.total === 1 ? 'match' : 'matches'}; they could not be counted in
        time.
      {/if}
    </span>
  {/if}
</p>

<style>
  .ranking-summary {
    margin: 0;
  }
  span:first-child {
    color: var(--text);
    font-weight: 600;
  }
</style>
