<script lang="ts">
  // "New site here. Is it step 7, Refinery hub on body 2?": asked once for a
  // real construction site that no step of the plan is yet, on Haul and on the
  // plan itself, as a line of the news there. It links nothing without the
  // member's word (new-site.ts).
  import Key from '$lib/components/kit/Key.svelte';

  let {
    site,
    steps,
    likely,
    lead = null,
    onyes,
    onleave,
  }: {
    /** The site's name, with its system where the page is not about one. */
    site: string;
    /** The steps it could be, each in words: "step 7, Refinery hub on body 2". */
    steps: readonly { id: string; words: string }[];
    /** The one whose goods it has; null when none is near. */
    likely: string | null;
    /** What the box it is a line of begins with, where it is the first one. */
    lead?: string | null;
    onyes: (stepId: string) => void;
    /** It is not in the plan. */
    onleave: () => void;
  } = $props();

  const guess = $derived(steps.find((step) => step.id === likely) ?? null);
  const others = $derived(steps.filter((step) => step !== guess));
  let choosing = $state(false);
</script>

<section class="new-site" aria-label="New site" data-testid="new-site">
  <p role="status">
    {#if lead}<strong class="lead">{lead}</strong>{/if}
    <strong>New site: {site}.</strong>
    {guess ? `Is it ${guess.words}?` : 'Which step of your plan is it?'}
  </p>
  <div class="keys">
    {#if guess}
      <Key
        kind="main"
        onclick={() => onyes(guess.id)}
        data-testid="new-site-yes">Yes</Key
      >
    {/if}
    {#if guess && others.length > 0 && !choosing}
      <Key onclick={() => (choosing = true)} data-testid="new-site-other"
        >Another step</Key
      >
    {:else if others.length > 0}
      <select
        aria-label="Which step it is"
        onchange={(event) => {
          if (event.currentTarget.value) onyes(event.currentTarget.value);
        }}
        data-testid="new-site-step"
      >
        <option value="">Choose a step</option>
        {#each others as step (step.id)}
          <option value={step.id}
            >{step.words.replace(/^./u, (first) => first.toUpperCase())}</option
          >
        {/each}
      </select>
    {/if}
    <Key onclick={onleave} data-testid="new-site-leave">Not in my plan</Key>
  </div>
</section>

<style>
  .new-site {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem 1.25rem;
    padding-block: 0.5rem;
  }
  .lead {
    color: var(--heading);
  }
  p {
    flex: 1 1 20rem;
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    min-width: 0;
  }
  /* On a phone it shares its line with the key beside it. */
  select {
    flex: 1 1 11rem;
    min-width: 0;
    max-width: 100%;
    min-height: 2.25rem;
    padding: 0 0.7rem;
  }
</style>
