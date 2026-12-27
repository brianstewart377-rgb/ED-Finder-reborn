<script lang="ts">
  // A body of the system the page is about: "body 1 a" for "LP 634-1 1 a", which
  // the eye takes for "LP 634-11 a", and "star B" for one of its stars, which the
  // game names by letters alone. A screen reader says the whole name. One with a
  // name of its own, Earth say, has that.
  import { shortBodyName } from '$lib/features/plan/locations';

  let { name, system }: { name: string; system: string } = $props();
  const short = $derived(shortBodyName(name, system));
  const kind = $derived(/^[A-Z]+$/u.test(short) ? 'star' : 'body');
</script>

{#if short !== name}
  <span class="whole">{name}</span>
  <span class="short" aria-hidden="true">{kind} {short}</span>
{:else}{name}{/if}

<style>
  .whole {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* In a list whose spans are the small print, it is still the name. */
  .short {
    color: inherit;
    font: inherit;
    white-space: nowrap;
  }
</style>
