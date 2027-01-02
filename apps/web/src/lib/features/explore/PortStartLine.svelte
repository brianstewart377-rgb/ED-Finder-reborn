<script lang="ts">
  // What a port at that body is from day one: green where it is what was asked
  // for, amber where it starts as something else, and from which build on it is.
  import { Check, TriangleAlert } from '@lucide/svelte';
  import type { PortStart } from './port-from-day-one';
  import Term from './Term.svelte';

  let {
    start,
    other = null,
    explain = false,
  }: {
    start: PortStart;
    /** What the body has that the system's own page names first. */
    other?: string | null;
    /** "A clean market" says what it means. */
    explain?: boolean;
  } = $props();
  const COMMA = ', ';
</script>

<p
  class={['port-start', start.good ? 'good' : 'care']}
  data-port-start={start.good ? 'good' : 'care'}
>
  {#if start.good}<Check size={15} aria-hidden="true" />{:else}<TriangleAlert
      size={15}
      aria-hidden="true"
    />{/if}<span
    >{start.words}{#if start.clean}{COMMA}{#if explain}<Term
          of="pure"
          label="a clean market"
        />{:else}a clean market{/if}{/if}</span
  >
</p>
{#if other}<p class="other" data-other-body>{other}</p>{/if}

<style>
  .other {
    margin: 0;
    color: var(--muted);
    font-size: 0.88rem;
    line-height: 1.45;
  }
  .port-start {
    display: flex;
    gap: 0.4rem;
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.45;
  }
  .port-start > :global(svg) {
    flex: none;
    margin-top: 0.18rem;
  }
  .good > :global(svg),
  .good {
    color: var(--ok);
  }
  .care > :global(svg),
  .care {
    color: var(--warn);
  }
</style>
