<script lang="ts">
  // In "Why here?": what the slots the member counted there make of what Find
  // says, which goes by the predicted ones. All that stands under it goes by
  // their count.
  import type { EconomyCard, EconomySystem } from '$lib/api/client';
  import {
    countChangesWords,
    countedSlots,
    countedSystemWords,
  } from '$lib/features/plan/counted-slots';
  import YouCounted from '$lib/features/plan/YouCounted.svelte';
  import { colonyProjects } from '$lib/persistence/stores';
  import { summaryWords } from './economy-words';

  let {
    system,
    card,
    failed,
  }: {
    /** As the list has it. */
    system: EconomySystem;
    /** The same by their counts; null while it is on its way, or failed. */
    card: EconomyCard | null;
    failed: boolean;
  } = $props();

  const words = $derived(
    countedSystemWords(
      countedSlots($colonyProjects.value.state.projects, system.id64),
      ['ground'],
    ),
  );
  const picks = $derived(system.card?.picks ?? []);
  const changes = $derived.by(() => {
    if (failed)
      return 'What that changes could not be worked out just now: the numbers here go by our own guess.';
    const change = card && countChangesWords(picks, card.picks, system.name);
    return change
      ? `That makes it ${change}. In the list it goes by our own guess: ${summaryWords(picks, system.name)}.`
      : null;
  });
</script>

{#if words && changes}<YouCounted {words} {changes} />{/if}
