<script lang="ts">
  // A PC's name, which is that of its key, and the way to another one. Enter
  // keeps it, Escape leaves it as it was, and the keyboard comes back to where
  // it was. The key does not change, so EDMC goes on with it.
  import { tick } from 'svelte';
  import Field from '$lib/components/kit/Field.svelte';
  import Key from '$lib/components/kit/Key.svelte';

  let {
    name,
    disabled,
    onrename,
  }: {
    name: string;
    /** Something else is under way. */
    disabled: boolean;
    /** Resolves to what is wrong with the name, or to null once it is kept. */
    onrename: (name: string) => Promise<string | null>;
  } = $props();

  let typed = $state<string | null>(null);
  let saving = $state(false);
  let problem = $state<string | null>(null);
  let box = $state<HTMLInputElement>();
  let top = $state<HTMLElement>();
  const wanted = $derived((typed ?? '').trim());

  async function begin(): Promise<void> {
    typed = name;
    problem = null;
    await tick();
    box?.select();
    box?.focus();
  }
  async function end(): Promise<void> {
    typed = null;
    await tick();
    top?.querySelector<HTMLElement>('button')?.focus();
  }
  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (saving || !wanted) return;
    if (wanted === name) return end();
    saving = true;
    problem = await onrename(wanted);
    saving = false;
    if (problem === null) await end();
    else box?.focus();
  }
  function key(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || saving) return;
    event.stopPropagation();
    void end();
  }
</script>

{#if typed === null}
  <span class="name" bind:this={top}>
    <strong>{name}</strong>
    <button
      type="button"
      aria-label={`Rename ${name}`}
      {disabled}
      onclick={() => void begin()}>Rename</button
    >
  </span>
{:else}
  <form onsubmit={(event) => void save(event)} data-testid="rename-pc">
    <Field
      label="Name of this PC"
      hint="The key stays the same: nothing to paste again."
    >
      <input
        type="text"
        maxlength="60"
        autocomplete="off"
        bind:this={box}
        bind:value={typed}
        readonly={saving}
        aria-invalid={problem !== null}
        onkeydown={key}
      />
    </Field>
    <Key type="submit" disabled={saving || !wanted} onkeydown={key}
      >{saving ? 'Saving…' : 'Save'}</Key
    >
    <Key disabled={saving} onclick={() => void end()} onkeydown={key}
      >Leave it</Key
    >
    {#if problem}<p role="alert">{problem}</p>{/if}
  </form>
{/if}

<style>
  .name {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.6rem;
    min-width: 0;
  }
  strong {
    overflow-wrap: anywhere;
  }
  .name button {
    min-height: 0;
    padding: 0;
    border: 0;
    background: none;
    box-shadow: none;
    color: var(--neon-hi);
    font: inherit;
    font-size: 0.85rem;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  .name button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  form {
    display: grid;
    grid-template-columns: minmax(0, 20rem) auto auto;
    gap: 0.4rem 0.5rem;
    flex: 1 1 100%;
    justify-content: start;
  }
  /* In line with the box, which has its name above it. */
  form > :global(.kit-key) {
    align-self: start;
    min-height: 2.6rem;
    margin-top: 1.45rem;
  }
  p {
    grid-column: 1 / -1;
    margin: 0;
    color: var(--danger);
    font-size: 0.9rem;
  }
  @media (max-width: 34rem) {
    form {
      grid-template-columns: auto auto;
    }
    form > :global(.kit-field) {
      grid-column: 1 / -1;
    }
    form > :global(.kit-key) {
      margin-top: 0;
    }
  }
</style>
