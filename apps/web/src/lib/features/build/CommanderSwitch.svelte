<script lang="ts">
  // All | one commander | the other: whose systems, samples or flights to
  // show. The same choice wherever it is asked: the Build cards, Haul, My
  // factions, My samples, whose place Exobiology starts from, and the map's
  // colonies and flight log. Not there at all with one commander, or while the
  // site does not keep whose each is.
  import type { HaulCommander } from '$lib/api/client';
  import Switch from '$lib/components/kit/Switch.svelte';
  import { commanderShown } from '$lib/persistence/stores';
  import { pickedCommander } from './commanders';

  let {
    commanders,
    label = 'Whose systems to show',
    all = 'All',
    about = () => '',
    onpick,
  }: {
    commanders: readonly HaulCommander[];
    /** What is being chosen, for a screen reader. */
    label?: string;
    /** What all of them together are called, where that is not a list. */
    all?: string;
    /** What is said of one of them, after the name. */
    about?: (one: HaulCommander) => string;
    /** Called once the choice has been made and kept. */
    onpick?: () => void;
  } = $props();

  commanderShown.hydrate();
  const picked = $derived(pickedCommander($commanderShown.value, commanders));
</script>

{#if commanders.length > 1}
  <div class="commander-switch" data-testid="commander-switch">
    <Switch
      {label}
      value={picked?.journal_fid ?? 'all'}
      options={[
        { value: 'all', text: all },
        ...commanders.map((one) => ({
          value: one.journal_fid,
          text: `${one.commander_name}${about(one)}`,
        })),
      ]}
      onchange={(value) => {
        commanderShown.set(value);
        onpick?.();
      }}
    />
  </div>
{/if}

<style>
  .commander-switch {
    max-width: 100%;
    font-size: 0.9rem;
  }
  /* Two long names go on two lines, each filled, rather than off the side. */
  .commander-switch :global(.kit-switch-row) {
    flex-wrap: wrap;
  }
  .commander-switch :global(button) {
    flex: 1 1 auto;
    max-width: 100%;
    overflow-wrap: anywhere;
    white-space: normal;
  }
</style>
