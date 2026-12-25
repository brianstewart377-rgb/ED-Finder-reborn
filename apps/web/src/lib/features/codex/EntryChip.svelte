<script lang="ts">
  // One entry: a colour of a species with a swatch of it, or a thing without
  // colours by its name. How it stands with the member is more than its colour:
  // found is filled and has a tick; reported by others is a ring; neither is a
  // broken ring. A screen reader hears which.
  import { Check } from '@lucide/svelte';
  import { paintOfEntry, type Entry, type State } from './codex';

  let {
    entry,
    open = false,
    onpress,
  }: {
    entry: Entry;
    /** What is known of it is open beside the page. */
    open?: boolean;
    onpress: () => void;
  } = $props();
  const SAYS: Record<State, string> = {
    found: 'found',
    reported: 'reported by others',
    neither: 'not found',
  };
  const { colour, species, state: stands } = $derived(entry);
</script>

<button
  type="button"
  class={['chip', stands, { open }]}
  style:--paint={paintOfEntry(entry)}
  aria-label={colour
    ? `${colour.name}, ${SAYS[stands]}: ${species.name}`
    : `${species.name}, ${SAYS[stands]}`}
  aria-haspopup="dialog"
  title={colour?.because ? `${colour.name}: ${colour.because}` : undefined}
  onclick={onpress}
>
  <i aria-hidden="true"
    >{#if stands === 'found'}<Check size={13} strokeWidth={3.5} />{/if}</i
  >
  {colour?.name ?? species.name}
</button>

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    max-width: 100%;
    min-height: 2.25rem;
    padding: 0.2rem 0.75rem 0.2rem 0.3rem;
    border: 1px solid var(--line);
    border-radius: 1.2rem;
    background: var(--panel-sunken);
    box-shadow: none;
    color: var(--text-muted);
    font-size: 0.82rem;
    font-weight: 500;
    line-height: 1.15;
    text-align: left;
    transition:
      border-color 140ms var(--ease),
      background 140ms var(--ease);
  }
  .chip:hover,
  .chip.open {
    border-color: var(--paint);
    background: color-mix(in srgb, var(--paint) 18%, var(--panel-sunken));
  }
  .chip:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  i {
    display: grid;
    flex: none;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    border: 2.5px solid color-mix(in srgb, var(--paint) 85%, transparent);
    border-radius: 50%;
  }
  .found {
    border-color: color-mix(in srgb, var(--paint) 55%, transparent);
    background: linear-gradient(
      90deg,
      color-mix(in srgb, var(--paint) 30%, var(--panel-sunken)),
      var(--panel-sunken)
    );
    color: var(--name);
    font-weight: 650;
  }
  .found i {
    border: 0;
    background: radial-gradient(
      circle at 34% 28%,
      color-mix(in srgb, var(--paint) 35%, var(--text)),
      var(--paint) 48%,
      color-mix(in srgb, var(--paint) 62%, var(--bg-void))
    );
    box-shadow: 0 0 10px color-mix(in srgb, var(--paint) 60%, transparent);
    color: var(--bg-void);
  }
  .neither {
    border-style: dashed;
    background: none;
    color: var(--text-dim);
  }
  .neither i {
    border: 2px dashed color-mix(in srgb, var(--paint) 55%, transparent);
  }
</style>
