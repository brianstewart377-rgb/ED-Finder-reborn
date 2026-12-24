<script lang="ts" generics="T extends string">
  // A choice of a few, side by side, one of them on: Plan | Haul, Built so far |
  // Whole plan built, Steel | HUD. With an address for each choice it is a way
  // from one page to another; without, each is a button that is pressed or not.
  type Option = { value: T; text: string; href?: string };

  let {
    label,
    options,
    value,
    onchange,
  }: {
    /** What is being chosen, for a screen reader. */
    label: string;
    options: ReadonlyArray<Option>;
    value: T | null;
    onchange?: (value: T) => void;
  } = $props();

  const links = $derived(options.every((option) => option.href !== undefined));
</script>

{#if links}
  <nav class="kit-switch-row" aria-label={label}>
    <!-- eslint-disable svelte/no-navigation-without-resolve -- the page that uses it resolves its addresses -->
    {#each options as option (option.value)}
      <a
        href={option.href}
        aria-current={option.value === value ? 'page' : undefined}
        >{option.text}</a
      >
    {/each}
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
  </nav>
{:else}
  <div class="kit-switch-row" role="group" aria-label={label}>
    {#each options as option (option.value)}
      <button
        type="button"
        aria-pressed={option.value === value}
        onclick={() => option.value !== value && onchange?.(option.value)}
        >{option.text}</button
      >
    {/each}
  </div>
{/if}

<style>
  .kit-switch-row {
    display: inline-flex;
    flex: none;
    flex-wrap: nowrap;
    gap: 0.15rem;
    margin: 0;
  }
  a,
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.1rem;
    padding: 0 0.85em;
    font-size: 1em;
    text-decoration: none;
    white-space: nowrap;
  }
  /* The narrowest phones, or larger letters: on two lines, and not off the
     page. */
  @media (max-width: 22rem) {
    .kit-switch-row {
      flex-shrink: 1;
      flex-wrap: wrap;
      max-width: 100%;
    }
  }
</style>
