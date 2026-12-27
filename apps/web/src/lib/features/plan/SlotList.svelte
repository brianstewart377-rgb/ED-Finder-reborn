<script lang="ts">
  // Every body's slot counts in one list, to be typed from top to bottom
  // while Architect Mode is open in the game: Tab or Enter goes to the next
  // number. What is typed is kept as each number is left, and one Undo takes
  // one number back, as with the counts on the bodies.
  import { SvelteSet } from 'svelte/reactivity';
  import type { PlanBodiesV1 } from '$lib/api';
  import { buildBodyTree, flattenBodyTree, placeName } from './locations';
  import {
    locationAliases,
    surfaceSlotPrediction,
    type PlannerModel,
  } from './model';

  let {
    model,
    bodies,
    systemName,
    onslot,
  }: {
    model: PlannerModel;
    bodies: PlanBodiesV1;
    systemName: string;
    onslot: (
      ref: string,
      kind: 'orbital' | 'surface',
      value: number | null,
    ) => void;
  } = $props();

  const id = $props.id();
  /** The most the site takes for a body. */
  const MOST = 64;
  const KINDS = ['orbital', 'surface'] as const;
  type Kind = (typeof KINDS)[number];

  const rows = $derived(
    flattenBodyTree(buildBodyTree(bodies)).map((place) => {
      const entered = locationAliases(bodies, place.body_ref)
        .map((ref) => model.slots[ref])
        .find(Boolean);
      return {
        ref: place.body_ref,
        name: placeName(place, systemName),
        depth: place.depth,
        orbital: entered?.orbital_slots ?? null,
        surface: entered?.surface_slots ?? null,
        guess: surfaceSlotPrediction(place.body),
        // Nothing goes on a belt, or on a body known not to be landable.
        ground: place.kind !== 'belt' && place.is_landable !== false,
      };
    }),
  );
  const missing = $derived(rows.filter((row) => row.orbital === null).length);
  /** The boxes whose words are no number the site takes. */
  const wrong = new SvelteSet<string>();
  let list = $state<HTMLElement>();

  function keep(ref: string, kind: Kind, input: HTMLInputElement): void {
    const text = input.value.trim();
    const value = text === '' ? null : Number(text);
    if (value !== null && !(/^\d+$/u.test(text) && value <= MOST)) {
      wrong.add(`${ref} ${kind}`);
      return;
    }
    wrong.delete(`${ref} ${kind}`);
    onslot(ref, kind, value);
  }

  /** Enter goes on as Tab does; up and down stay in the column. */
  function keydown(event: KeyboardEvent, kind: Kind): void {
    const step = { Enter: 1, ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || !(event.currentTarget instanceof HTMLInputElement)) return;
    event.preventDefault();
    const boxes = [
      ...(list?.querySelectorAll<HTMLInputElement>(
        event.key === 'Enter' ? 'input' : `input[data-kind="${kind}"]`,
      ) ?? []),
    ];
    // After the last there is none: leaving it keeps its number.
    const next = boxes[boxes.indexOf(event.currentTarget) + step];
    if (next) next.focus();
    else if (event.key === 'Enter') event.currentTarget.blur();
  }
</script>

{#snippet box(row: (typeof rows)[number], kind: Kind)}
  {@const key = `${row.ref} ${kind}`}
  <input
    type="text"
    inputmode="numeric"
    autocomplete="off"
    maxlength="3"
    value={row[kind] ?? ''}
    placeholder={kind === 'surface' && row.guess !== null
      ? `~${row.guess}`
      : '?'}
    aria-label={`${row.name}, ${kind === 'orbital' ? 'in orbit' : 'on the ground'}`}
    aria-invalid={wrong.has(key)}
    aria-describedby={wrong.has(key) ? `${id}-${row.ref}-${kind}` : undefined}
    data-kind={kind}
    data-slot-box={key}
    onfocus={(event) => event.currentTarget.select()}
    onkeydown={(event) => keydown(event, kind)}
    onchange={(event) => keep(row.ref, kind, event.currentTarget)}
  />
{/snippet}

<p class="plan-muted">
  Architect Mode in the game shows them. Tab or Enter goes to the next.
</p>
<p role="status" data-testid="plan-slots-missing">
  {missing === 0
    ? 'Every orbital count is in.'
    : `${missing} ${missing === 1 ? 'body has' : 'bodies have'} no orbital count yet.`}
</p>
<div class="slot-list" bind:this={list} data-testid="plan-slot-list">
  <div class="row head" aria-hidden="true">
    <span>Body</span><span>In orbit</span><span>On the ground</span>
  </div>
  {#each rows as row (row.ref)}
    <div class="row" class:missing={row.orbital === null}>
      <span class="name" style:--depth={row.depth}>{row.name}</span>
      {@render box(row, 'orbital')}
      {#if row.ground}{@render box(row, 'surface')}{/if}
      {#each KINDS as kind (kind)}{#if wrong.has(`${row.ref} ${kind}`)}<p
            id={`${id}-${row.ref}-${kind}`}
            class="not-kept"
            role="alert"
          >
            A number from 0 to {MOST}, or nothing.
          </p>{/if}{/each}
    </div>
  {/each}
</div>

<style>
  .slot-list {
    font-variant-numeric: tabular-nums;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 6.5rem 6.5rem;
    align-items: center;
    gap: 0.6rem;
    padding: 0.2rem 0.4rem;
    border-bottom: 1px solid var(--line);
  }
  .head {
    position: sticky;
    z-index: 1;
    top: 0;
    background: var(--well-face);
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .not-kept {
    grid-column: 1 / -1;
    margin: 0;
    color: var(--danger);
    font-size: 0.82rem;
    text-align: right;
  }
  .name {
    padding-left: calc(var(--depth, 0) * 0.9rem);
    overflow-wrap: anywhere;
    font-weight: 600;
  }
  .missing .name {
    color: var(--warn);
  }
  input {
    width: 100%;
    min-height: 2.25rem;
    padding: 0 0.6rem;
    text-align: right;
  }
  input[aria-invalid='true'] {
    border-color: var(--danger);
  }
</style>
