<script lang="ts">
  // Whose place the page goes by: whoever plays, or one of the member's two
  // commanders, each with that they play or when they were last seen. Not there
  // with one. One of whom no system is known has no key: "Whoever is playing" is
  // theirs while they play, and the other one's name is how to take that place.
  import Switch from '$lib/components/kit/Switch.svelte';
  import { lastHeard } from './last-seen';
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
    where.each.flatMap((one) =>
      one.fid && one.commander
        ? [
            {
              value: one.fid,
              text: `${one.commander}, ${lastHeard(one, where.now, one.system.id64 === here)}`,
            },
          ]
        : [],
    ),
  );
</script>

{#if each.length > 1 || (each.length === 1 && where.without.length > 0)}
  <div class="whose-place" data-testid="whose-place">
    <Switch
      label="Whose place to start from"
      value={where.picked ?? LAST}
      options={[{ value: LAST, text: 'Whoever is playing' }, ...each]}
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
