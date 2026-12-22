<script lang="ts">
  // All | one commander | the other: whose systems to show. The same choice
  // on the Build cards, in Haul and on the map. Not there at all with one
  // commander, or while the site does not keep whose each system is.
  import type { HaulCommander } from '$lib/api/client';
  import Switch from '$lib/components/kit/Switch.svelte';
  import { commanderShown } from '$lib/persistence/stores';
  import { pickedCommander } from './commanders';

  let {
    commanders,
    onpick,
  }: {
    commanders: readonly HaulCommander[];
    /** Called once the choice has been made and kept. */
    onpick?: () => void;
  } = $props();

  commanderShown.hydrate();
  const picked = $derived(pickedCommander($commanderShown.value, commanders));
</script>

{#if commanders.length > 1}
  <div class="commander-switch" data-testid="commander-switch">
    <Switch
      label="Whose systems to show"
      value={picked?.journal_fid ?? 'all'}
      options={[
        { value: 'all', text: 'All' },
        ...commanders.map((one) => ({
          value: one.journal_fid,
          text: one.commander_name,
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
