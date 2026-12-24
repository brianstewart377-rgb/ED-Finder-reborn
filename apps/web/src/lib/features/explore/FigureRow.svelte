<script lang="ts">
  // A few figures side by side, each large with its name under it.
  let { figures }: { figures: ReadonlyArray<{ label: string; text: string }> } =
    $props();
</script>

{#if figures.length}
  <dl class="figures">
    {#each figures as figure (figure.label)}
      <div>
        <dt>{figure.label}</dt>
        <dd>{figure.text}</dd>
      </div>
    {/each}
  </dl>
{/if}

<style>
  .figures {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 1.4rem;
    margin: 0;
  }
  div {
    display: grid;
  }
  dt {
    order: 1;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  dd {
    margin: 0;
    color: var(--text);
    font-family: var(--font-hud);
    font-size: 1.7rem;
    font-weight: 700;
    line-height: 1.05;
  }
  @media (max-width: 30rem) {
    .figures {
      gap: 0.4rem 1rem;
    }
    dt {
      font-size: 0.74rem;
    }
    dd {
      font-size: 1.35rem;
    }
  }
</style>
