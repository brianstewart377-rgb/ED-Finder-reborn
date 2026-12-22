<script lang="ts">
  // The front page's search, for visitors and members alike: a system and an
  // economy, and off to Find.
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { AutocompleteSystem } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import Select from '$lib/components/kit/Select.svelte';
  import { ECONOMY_NAMES } from '$lib/features/explore/economy-state';
  import { economyLabel } from '$lib/features/explore/economy-words';
  import { findHome } from '$lib/features/explore/find-home';
  import ReferenceSystemCombobox from './ReferenceSystemCombobox.svelte';
  import { buildHomeSearchUrl } from './search-url';

  let {
    main = true,
  }: {
    /** Whether its key is the page's main one. */
    main?: boolean;
  } = $props();

  let selected = $state<AutocompleteSystem | null>(null);
  // Find opens on Find by economy: one economy, or none ("Any economy");
  // a second, to pair with it, is chosen on Find's page.
  let economy = $state<string>('');
  let attempted = $state(false);
  let referenceInput: ReferenceSystemCombobox;
  const invalid = $derived(attempted && selected === null);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const destination = buildHomeSearchUrl(selected, economy);
    if (!destination) {
      attempted = true;
      referenceInput.focus();
      return;
    }
    void goto(resolve(destination));
  }

  const economies = [
    { value: '', text: 'Any economy' },
    ...ECONOMY_NAMES.map((name) => ({ value: name, text: economyLabel(name) })),
  ];
</script>

<form
  class="home-find-form kit-plate cut-frame"
  aria-label="Find a system"
  method="get"
  action={resolve('/find')}
  onsubmit={submit}
>
  <ReferenceSystemCombobox
    bind:this={referenceInput}
    bind:selected
    {invalid}
    describedBy={invalid ? 'home-reference-error' : undefined}
  />
  <Select
    id="home-economy"
    label="Economy"
    options={economies}
    bind:value={economy}
  />
  <Key kind={main ? 'main' : 'quiet'} type="submit" class="home-find-key"
    >Find a system</Key
  >
  {#if invalid}
    <p id="home-reference-error" class="form-error" role="alert">
      Choose a system from the list
    </p>
  {/if}
  <a class="open-explore" href={resolve(findHome())}
    >Or open Find without a reference system</a
  >
</form>

<style>
  .home-find-form {
    display: grid;
    grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) auto;
    align-items: end;
    gap: 0.6rem 0.9rem;
    padding: 1rem 1.1rem 0.9rem;
    border-radius: var(--radius-frame);
  }
  .home-find-form :global(.home-find-key) {
    min-height: 2.65rem;
  }

  .form-error,
  .open-explore {
    grid-column: 1 / -1;
    justify-self: start;
    margin: 0;
    color: var(--text);
    font-size: 0.82rem;
    line-height: 1.5;
  }

  .open-explore {
    text-underline-offset: 0.2em;
  }

  .open-explore:hover {
    color: var(--neon-hi);
  }

  @media (max-width: 640px) {
    .home-find-form {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
