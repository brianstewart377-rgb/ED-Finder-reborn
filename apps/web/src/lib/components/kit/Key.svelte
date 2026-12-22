<script lang="ts">
  // A key: the site's button, or a link that looks like one. It lifts or lights
  // under the pointer and sinks when it is pressed. A page has one main key.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    kind = 'quiet',
    href,
    type = 'button',
    disabled = false,
    icon,
    children,
    ...rest
  }: {
    kind?: 'main' | 'quiet' | 'danger';
    /** Makes it a link to there. The page resolves it. */
    href?: string;
    type?: 'button' | 'submit';
    disabled?: boolean;
    icon?: Snippet;
    children: Snippet;
  } & HTMLAttributes<HTMLElement> = $props();
</script>

{#if href !== undefined}
  <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved by the page -->
  <a {...rest} class={['kit-key', kind, rest.class]} {href}
    >{@render icon?.()}{@render children()}</a
  >
{:else}
  <button {...rest} class={['kit-key', kind, rest.class]} {type} {disabled}
    >{@render icon?.()}{@render children()}</button
  >
{/if}

<style>
  .kit-key {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.45rem;
    min-height: 2.25rem;
    padding: 0 0.9rem;
    font-size: 0.82rem;
    text-decoration: none;
    white-space: nowrap;
  }
  .kit-key.main {
    min-height: 2.65rem;
    padding: 0 1.25rem;
    font-size: 1rem;
  }
</style>
