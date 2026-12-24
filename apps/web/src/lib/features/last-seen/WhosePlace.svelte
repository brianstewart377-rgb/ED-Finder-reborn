<script lang="ts">
  // Whose place the page goes by: whoever flew last, or one of the member's two
  // commanders, each with when they were last seen. Not there with one.
  import Switch from '$lib/components/kit/Switch.svelte';
  import { ago } from '$lib/features/haul/carrier-link';
  import type { LastSeen } from './last-seen.svelte';

  let {
    where,
    here,
    onpick,
  }: {
    where: LastSeen;
    /** The system the page starts from, by its number. */
    here: string | null;
    /** Called once a name has been pressed and kept. */
    onpick: () => void;
  } = $props();

  const LAST = 'last';
  const each = $derived(
    where.each.flatMap(({ fid, commander, system, seen_at }) =>
      fid && commander
        ? [
            {
              value: fid,
              text: `${commander}, ${system.id64 === here ? 'here ' : ''}${ago(seen_at, where.now)}`,
            },
          ]
        : [],
    ),
  );
</script>

{#if each.length > 1}
  <div class="whose-place" data-testid="whose-place">
    <Switch
      label="Whose place to start from"
      value={where.picked ?? LAST}
      options={[{ value: LAST, text: 'Whoever flew last' }, ...each]}
      onchange={(value) => {
        where.pick(value === LAST ? null : value);
        onpick();
      }}
    />
  </div>
{/if}

<style>
  .whose-place {
    max-width: 100%;
    margin-top: 0.4rem;
    font-size: 0.8rem;
  }
  /* One under the other: a name and a time are long for a switch. */
  .whose-place :global(.kit-switch-row) {
    display: flex;
    flex-direction: column;
  }
  .whose-place :global(button) {
    padding: 0.3rem 0.5rem;
    line-height: 1.25;
    overflow-wrap: anywhere;
    text-wrap: balance;
    white-space: normal;
  }
</style>
