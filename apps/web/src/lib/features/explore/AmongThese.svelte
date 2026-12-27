<script lang="ts">
  // The ones to look at first: each says what a system leads the rest in, and
  // opens it. Not on a phone, where the list itself is the next thing down.
  import Panel from '$lib/components/kit/Panel.svelte';

  let {
    count,
    picks,
    onpick,
  }: {
    /** How many are being compared. */
    count: number;
    picks: ReadonlyArray<{
      what: string;
      name: string;
      figure: string;
      id: string;
    }>;
    onpick: (id: string, event: MouseEvent) => void;
  } = $props();
</script>

{#if picks.length > 0}
  <div class="among" data-testid="among-these">
    <Panel title={`Among these ${count}`} level={2}>
      <ul>
        {#each picks as pick (pick.what + pick.id)}
          <li>
            <button
              type="button"
              class="kit-pill"
              onclick={(event) => onpick(pick.id, event)}
            >
              <span class="what">{pick.what}</span>
              <!-- Each part of a long name stays whole, as in SystemName. -->
              <span class="name"
                >{#each pick.name.split(' ') as part, at (at)}{at
                    ? ' '
                    : ''}<span>{part}</span>{/each}</span
              >
              <strong>{pick.figure}</strong>
            </button>
          </li>
        {/each}
      </ul>
    </Panel>
  </div>
{/if}

<style>
  ul {
    display: grid;
    gap: 0.45rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  button {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: baseline;
    column-gap: 0.6rem;
    width: 100%;
    padding: 0.4rem 0.7rem 0.45rem;
    text-align: left;
  }
  .what {
    grid-column: 1 / -1;
    font-size: 0.74rem;
    font-weight: 500;
  }
  .name {
    font-size: 0.84rem;
    font-weight: 650;
    overflow-wrap: anywhere;
  }
  .name span {
    white-space: nowrap;
  }
  strong {
    color: var(--heading-on-plate);
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 700;
    white-space: nowrap;
  }
  button:active strong {
    color: inherit;
  }
  @media (max-width: 56.25rem) {
    .among {
      display: none;
    }
  }
</style>
