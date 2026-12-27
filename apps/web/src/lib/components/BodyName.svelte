<script lang="ts">
  // A body of the system the page is about: "body 1 a" for "LP 634-1 1 a", which
  // the eye takes for "LP 634-11 a". Read out, and copied, it is the whole name.
  // One with a name of its own, Earth say, has that.
  let { name, system }: { name: string; system: string } = $props();
  const start = $derived(`${system} `);
</script>

{#if name.startsWith(start)}<span class="sr-only">{start}</span><span
    class="own">{name.slice(start.length)}</span
  >{:else}{name}{/if}

<style>
  .own {
    color: inherit;
    font-size: inherit;
  }
  /* The name of a body in its system can be a bare number. */
  .own::before {
    content: 'body ';
  }
</style>
