<script lang="ts">
  // A trip's name and its days: to name a new one, or to change one. With no
  // last day it is still going.
  import { onMount, untrack } from 'svelte';
  import {
    ApiError,
    type JournalTrip,
    type JournalTripDays,
  } from '$lib/api/client';
  import Field from '$lib/components/kit/Field.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Select from '$lib/components/kit/Select.svelte';
  import { TRIP_NAME_LENGTH } from '$lib/galaxy-map/trip';

  let {
    trip,
    action,
    whose = [],
    onsave,
    oncancel,
  }: {
    /** The trip as it is; a new one has only its first day. */
    trip: Pick<JournalTrip, 'first_day'> & Partial<JournalTrip>;
    /** What the main key says. */
    action: string;
    /** For a new one, the commanders whose trip it can be: asked only where
     *  there are two. */
    whose?: readonly { commander_id: string; commander_name: string }[];
    onsave: (trip: JournalTripDays, commander: string) => Promise<void>;
    oncancel: () => void;
  } = $props();

  let form = $state(
    untrack(() => ({
      name: trip.name ?? '',
      first: trip.first_day,
      last: trip.last_day ?? '',
      commander: trip.commander_id ?? whose[0]?.commander_id ?? '',
    })),
  );
  let saving = $state(false);
  let problem = $state<string | null>(null);
  let nameBox: HTMLInputElement;
  let whole: HTMLFormElement;

  onMount(() => {
    nameBox.focus({ preventScroll: true });
    // All of it, with its keys, not only the box that has the focus.
    whole.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
  });

  function explain(cause: unknown): string {
    const detail =
      cause instanceof ApiError &&
      cause.body &&
      typeof cause.body === 'object' &&
      'detail' in cause.body
        ? (cause.body as { detail: unknown }).detail
        : null;
    return typeof detail === 'string'
      ? detail
      : 'It could not be kept just now. Try again in a minute.';
  }

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (saving) return;
    const name = form.name.trim();
    if (!name) {
      problem = 'Give it a name.';
      nameBox.focus();
      return;
    }
    if (form.last && form.last < form.first) {
      problem = 'The last day is before the first.';
      return;
    }
    saving = true;
    problem = null;
    try {
      await onsave(
        {
          name,
          first_day: form.first,
          last_day: form.last || null,
        },
        form.commander,
      );
    } catch (cause) {
      problem = explain(cause);
    } finally {
      saving = false;
    }
  }
</script>

<form
  bind:this={whole}
  class="trip-form"
  onsubmit={(event) => void save(event)}
  data-trip-form
>
  <Field label="Name">
    <input
      bind:this={nameBox}
      bind:value={form.name}
      type="text"
      maxlength={TRIP_NAME_LENGTH}
      autocomplete="off"
    />
  </Field>
  {#if whose.length > 1}
    <Select
      label="Whose trip"
      options={whose.map((one) => ({
        value: one.commander_id,
        text: one.commander_name,
      }))}
      bind:value={form.commander}
    />
  {/if}
  <div class="days">
    <Field label="First day">
      <input bind:value={form.first} type="date" required min="2014-12-16" />
    </Field>
    <Field label="Last day" hint="Empty: still going">
      <input bind:value={form.last} type="date" />
    </Field>
  </div>
  {#if problem}<p role="alert">{problem}</p>{/if}
  <div class="keys">
    <Key kind="main" type="submit" disabled={saving}
      >{saving ? 'Saving…' : action}</Key
    >
    <Key onclick={oncancel}>Cancel</Key>
  </div>
</form>

<style>
  .trip-form {
    display: grid;
    gap: 0.8rem;
    padding: 0.8rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--row-face);
  }
  .days {
    display: grid;
    grid-template-columns: 1fr 1fr;
    align-items: start;
    gap: 0.6rem;
  }
  .keys {
    display: flex;
    gap: 0.5rem;
  }
  p {
    margin: 0;
    color: var(--warn);
    font-size: 0.85rem;
  }
</style>
