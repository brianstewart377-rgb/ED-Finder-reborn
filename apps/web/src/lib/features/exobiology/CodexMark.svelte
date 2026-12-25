<script lang="ts">
  // "Codex: new species": what lives there would be new in the member's own
  // codex, in the region the planet is in.
  import type { ExobiologyTarget } from '$lib/api/client';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { codexMark, type Whose } from './codex-mark';

  let {
    target,
    whose = null,
  }: {
    target: ExobiologyTarget;
    /** The commander who is picked; without one it goes by all of theirs. */
    whose?: Whose | null;
  } = $props();

  const mark = $derived(codexMark(target, whose));
</script>

{#if mark}
  <span data-testid="codex-mark"
    ><Badge><Term label={mark.text} help={mark.help} /></Badge></span
  >
{/if}
