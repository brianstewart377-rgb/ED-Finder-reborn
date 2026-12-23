<script lang="ts">
  // On the first port's card: "This was not the first port". Its place, its
  // type and its body are locked once it is being built, as in the game, so a
  // plan that starts with the wrong port could not be put right. Here the
  // member says which of the plan's other ports it was, and the two change
  // places. One press, and one Undo takes it back.
  import { tick } from 'svelte';
  import type { PlannerSite } from './model';

  let {
    first,
    others,
    step,
    describe,
    status,
    now,
    onchoose,
  }: {
    /** Whether this card's build has the first place just now. */
    first: boolean;
    /** The builds it may have been instead, the likeliest first. */
    others: readonly PlannerSite[];
    /** A build's number in the build order. */
    step: (site: PlannerSite) => number;
    /** "Civilian outpost in orbit at body 2". */
    describe: (site: PlannerSite) => string;
    /** "Finished". */
    status: (site: PlannerSite) => string;
    /** The first port as the plan has it now, and this card's own step. */
    now: { name: string; step: number };
    /** Puts that build first. False when the plan could not be changed. */
    onchoose: (id: string) => boolean;
  } = $props();
  const id = $props.id();

  let asking = $state(false);
  /** Changed from this card, which stays open on what was the first port. */
  let changed = $state(false);
  let box = $state<HTMLElement | null>(null);

  async function focusFirst(): Promise<void> {
    await tick();
    box?.querySelector<HTMLElement>('[data-first]')?.focus();
  }
  function ask(open: boolean): void {
    asking = open;
    changed = false;
    void focusFirst();
  }
  function choose(site: PlannerSite): void {
    if (!onchoose(site.site_id)) return;
    asking = false;
    changed = true;
    void focusFirst();
  }
</script>

{#if first || changed}
  <!-- The listener only catches Escape from the controls inside the box. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="not-first"
    class:open={asking}
    role="group"
    aria-label="The first port"
    bind:this={box}
    onkeydown={(event) => {
      if (event.key !== 'Escape' || !asking) return;
      event.stopPropagation();
      ask(false);
    }}
    data-testid="plan-not-first-port"
  >
    {#if !first}
      <p role="status" tabindex="-1" data-first>
        <strong>{now.name} is the first port now.</strong> This one is step {now.step},
        and you can change it. Undo takes it back.
      </p>
    {:else if !asking}
      <button type="button" data-first onclick={() => ask(true)}
        >This was not the first port</button
      >
    {:else if others.length}
      <p id={`${id}-which`}><strong>Which one was?</strong></p>
      <p class="plan-muted">The two change places in the build order.</p>
      <ul aria-labelledby={`${id}-which`}>
        {#each others as site, index (site.site_id)}<li>
            <button
              type="button"
              data-first={index === 0 ? '' : undefined}
              data-first-port={site.site_id}
              onclick={() => choose(site)}
              ><span class="plan-sr-only">Step</span>
              <span class="step">{step(site)}</span>
              <span>{describe(site)}</span>
              <small>{status(site)}</small></button
            >
          </li>{/each}
      </ul>
      <button type="button" onclick={() => ask(false)}>Cancel</button>
    {:else}
      <p>
        <strong>The plan has no other port.</strong> Add the one that was first to
        the plan, then press this again.
      </p>
      <button type="button" data-first onclick={() => ask(false)}>OK</button>
    {/if}
  </div>
{/if}

<style>
  .not-first {
    display: grid;
    justify-items: start;
    gap: 0.4rem;
    font-size: 0.8rem;
    line-height: 1.35;
  }
  .not-first.open {
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-raised);
  }
  p,
  ul {
    margin: 0;
  }
  ul {
    display: grid;
    gap: 0.25rem;
    width: 100%;
    max-height: 18rem;
    overflow-y: auto;
    padding: 0;
    list-style: none;
  }
  li {
    margin: 0;
  }
  button {
    padding: 0.25rem 0.6rem;
    font-size: inherit;
  }
  li button {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: baseline;
    gap: 0.4rem;
    width: 100%;
    text-align: left;
    overflow-wrap: anywhere;
  }
  .step,
  small {
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
</style>
