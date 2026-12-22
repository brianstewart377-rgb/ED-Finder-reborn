<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { getGalaxyImpact, type GalaxyImpactSummary } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import Term from '$lib/features/explore/Term.svelte';

  let { accountId }: { accountId: string | undefined } = $props();
  const componentId = $props.id();
  const headingId = `${componentId}-impact-title`;
  const numbers = new Intl.NumberFormat('en-GB');
  const notableFinds = [
    ['earth_like_worlds', 'Earth-Like Worlds'],
    ['water_worlds', 'Water Worlds'],
    ['ammonia_worlds', 'Ammonia Worlds'],
    ['terraformable_candidates', 'Terraformable candidates'],
    ['gas_giants', 'Gas giants'],
  ] as const satisfies ReadonlyArray<
    readonly [keyof GalaxyImpactSummary, string]
  >;

  const impact = createQuery(() => ({
    queryKey: queryKeys.galaxyImpact(accountId ?? ''),
    queryFn: ({ signal }) => getGalaxyImpact(signal),
    enabled: Boolean(accountId),
    // Personal totals should leave memory when their account panel is removed.
    gcTime: 0,
  }));
</script>

<section class="identity-panel" aria-labelledby={headingId}>
  <h2 id={headingId}>Your Galaxy Impact</h2>
  {#if !accountId}
    <p>Sign in to see your exploration totals.</p>
  {:else if impact.isPending}
    <p role="status">Loading your impact…</p>
  {:else if impact.isError}
    <p role="alert">Your impact could not be loaded. Please try again.</p>
    <button
      class="quiet-button"
      type="button"
      onclick={() => void impact.refetch()}>Try again</button
    >
  {:else}
    <p class="identity-panel-copy">
      Across your imported journals, you've recorded:
    </p>
    {#if impact.data.bodies_scanned === 0}
      <p>
        Import your journals to start your exploration record. Sharing is
        optional.
      </p>
    {/if}
    <dl class="impact-totals">
      <div>
        <dt>
          <Term
            label="Systems discovered"
            help="Every system in your imported journals that you scanned, not only the ones you were first to find."
          />
        </dt>
        <dd>{numbers.format(impact.data.systems_discovered)}</dd>
      </div>
      <div>
        <dt>Bodies scanned</dt>
        <dd>{numbers.format(impact.data.bodies_scanned)}</dd>
      </div>
    </dl>
    <h3>Notable finds</h3>
    <dl class="impact-finds">
      {#each notableFinds as [key, label] (key)}
        <div>
          <dt>
            {#if key === 'terraformable_candidates'}
              <Term
                {label}
                help="Some of these are counted in the other finds too."
              />
            {:else}{label}{/if}
          </dt>
          <dd>{numbers.format(impact.data[key])}</dd>
        </div>
      {/each}
    </dl>
  {/if}
</section>

<style>
  .impact-totals,
  .impact-finds {
    display: grid;
    margin: 0.75rem 0;
  }
  .impact-totals {
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
  }
  .impact-totals div {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 0.6rem 0.8rem 0.7rem;
    border: 1px solid var(--number-line);
    border-radius: var(--radius);
    background: var(--number-face);
    box-shadow: var(--shadow-well);
  }
  .impact-finds div {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.45rem 0;
    border-bottom: 1px solid var(--line);
  }
  .impact-finds div:last-child {
    border-bottom: 0;
  }
  p {
    margin: 0.5rem 0;
  }
  dt {
    color: var(--muted);
    font-size: 0.85rem;
  }
  dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
    font-weight: 700;
  }
  .impact-totals dd {
    margin-top: 0.3rem;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 2.1rem;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
  h3 {
    margin: 1rem 0 0;
    font-size: 1.05rem;
  }
</style>
