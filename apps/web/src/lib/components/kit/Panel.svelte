<script lang="ts">
  // A frame round a dark screen: metal with a lit inner edge in Steel, a lit
  // outline with two cut corners in HUD. Or, inside a frame, a screen sunk
  // into it. Its title is a real heading.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    title,
    level = 2,
    sunk = false,
    actions,
    children,
    ...rest
  }: {
    title?: string;
    level?: 2 | 3;
    /** A screen inside a frame, instead of a frame. */
    sunk?: boolean;
    /** What stands at the right of the title. */
    actions?: Snippet;
    children: Snippet;
  } & Omit<HTMLAttributes<HTMLElement>, 'title'> = $props();

  const id = $props.id();
</script>

<section
  aria-labelledby={title ? `${id}-title` : undefined}
  {...rest}
  class={[sunk ? 'kit-screen' : 'kit-panel', rest.class]}
>
  {#if title || actions}
    <header>
      {#if title}
        <svelte:element this={`h${level}`} id={`${id}-title`}
          >{title}</svelte:element
        >
      {/if}
      {@render actions?.()}
    </header>
  {/if}
  {@render children()}
</section>

<style>
  section {
    min-width: 0;
    padding: 0.9rem 1rem 1rem;
  }
  .kit-screen {
    padding: 0.6rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    margin-bottom: 0.65rem;
  }
  h2,
  h3 {
    margin: 0;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1.15;
  }
  h3 {
    font-size: 1.05rem;
  }
</style>
