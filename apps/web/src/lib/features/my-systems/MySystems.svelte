<script lang="ts">
  // The member's own systems under a name box that was pressed empty: the
  // box's listbox, in groups. The box keeps the focus and says which one is
  // marked (aria-activedescendant); nothing is chosen until it is pressed.
  // It is made only then, and asks for them itself: a box that nobody presses
  // asks nothing.
  import type { AutocompleteSystem } from '$lib/api/client';
  import { leavesFocus } from '$lib/components/kit/leaves-focus';
  import { createMySystems } from './my-systems.svelte';

  let {
    id,
    optionId,
    active,
    onlist,
    onchoose,
  }: {
    /** The listbox's own id, which the box names. */
    id: string;
    optionId: (index: number) => string;
    /** Which one is marked, counted over all the groups; -1 for none. */
    active: number;
    /** All it lists, in order, for the box's keys; nothing once it is gone. */
    onlist: (systems: readonly AutocompleteSystem[]) => void;
    onchoose: (system: AutocompleteSystem) => void;
  } = $props();

  const mine = createMySystems();
  $effect(() => {
    onlist(mine.systems);
    return () => onlist([]);
  });
  const groups = $derived(mine.groups);
  /** Each group with the number its first system has in the whole list. */
  const listed = $derived(
    groups.map((group, at) => ({
      ...group,
      from: groups
        .slice(0, at)
        .reduce((sum, before) => sum + before.systems.length, 0),
    })),
  );

  $effect(() => {
    if (active >= 0)
      document
        .getElementById(optionId(active))
        ?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
  });
</script>

{#if mine.waiting}
  <div class="suggestions" {@attach leavesFocus}>
    <p role="status">Looking up your systems…</p>
  </div>
{:else if groups.length}
  <div class="suggestions" {@attach leavesFocus}>
    <div {id} role="listbox" aria-label="Your systems" data-my-systems>
      {#each listed as group (group.title)}
        <div role="group" aria-label={group.title}>
          <p aria-hidden="true">{group.title}</p>
          {#each group.systems as { system, note }, at (system.id64)}
            {@const index = group.from + at}
            <button
              id={optionId(index)}
              type="button"
              role="option"
              tabindex="-1"
              aria-selected={index === active}
              class:active={index === active}
              onclick={() => onchoose(system)}
            >
              <span>{system.name}</span>
              {#if note}<small>{note}</small>{/if}
            </button>
          {/each}
        </div>
      {/each}
    </div>
  </div>
{/if}

<style>
  /* It scrolls itself, inside the frame the box draws round its lists. */
  [role='listbox'] {
    max-height: 17.6rem;
    overflow: auto;
    padding: 0.35rem 0;
  }
  [role='group'] + [role='group'] {
    margin-top: 0.3rem;
    padding-top: 0.3rem;
    border-top: 1px solid var(--line);
  }
  [role='group'] > p {
    margin: 0;
    padding: 0.3rem 0.9rem 0.1rem;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  button {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0 0.9rem;
    width: 100%;
    min-height: 2.4rem;
    padding: 0.45rem 0.9rem;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  button:is(:hover, .active) {
    background: var(--panel-raised);
  }
  button.active {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  small {
    color: var(--text-muted);
    font-size: 0.75rem;
  }
</style>
