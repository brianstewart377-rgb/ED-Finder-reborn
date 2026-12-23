<script lang="ts">
  // "I no longer have this carrier", under each carrier in the panel's "Where
  // it is". The game writes no line when a carrier is sold, so Haul would go
  // on taking its goods off what is to buy. It asks before it does anything,
  // like the bin on a build (RemoveBuild.svelte), and nothing is deleted:
  // CarrierWhere offers to put it back.
  import { tick } from 'svelte';
  import { setCarrierMine } from '$lib/api/client';
  import { siteSaid } from './site-said';

  let {
    carrierId,
    name,
    ongone,
  }: {
    carrierId: string;
    /** "AAA-000, Test Pilot", to say which one it is. */
    name: string;
    /** Called once it no longer counts. */
    ongone: () => void;
  } = $props();

  let open = $state(false);
  let saving = $state(false);
  let problem = $state<string | null>(null);
  let button = $state<HTMLButtonElement | null>(null);
  let keep = $state<HTMLButtonElement | null>(null);

  async function ask(): Promise<void> {
    problem = null;
    open = true;
    await tick();
    // The safe answer is the one under the member's hand.
    keep?.focus();
  }
  async function shut(): Promise<void> {
    open = false;
    await tick();
    button?.focus();
  }
  async function gone(): Promise<void> {
    saving = true;
    problem = null;
    try {
      await setCarrierMine(carrierId, false);
      ongone();
    } catch (cause) {
      problem = siteSaid(cause);
    } finally {
      saving = false;
    }
  }
</script>

{#if !open}
  <button
    type="button"
    class="sold"
    bind:this={button}
    aria-label={`I no longer have this carrier: ${name}`}
    onclick={() => void ask()}
    data-testid={`haul-carrier-gone-${carrierId}`}
    >I no longer have this carrier</button
  >
{:else}
  <!-- The listener only catches Escape from the buttons inside. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="ask"
    role="group"
    aria-label={`Stop counting ${name}?`}
    onkeydown={(event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        void shut();
      }
    }}
  >
    <p><strong>Stop counting {name}?</strong></p>
    <p class="why">
      Use this if you sold it. What is on it will count as still to buy. Nothing
      is deleted, and you can put it back.
    </p>
    <div class="answers">
      <button
        type="button"
        class="secondary-button"
        bind:this={keep}
        disabled={saving}
        onclick={() => void shut()}
        data-testid="haul-carrier-gone-no">Keep it</button
      >
      <button
        type="button"
        class="kit-key danger"
        disabled={saving}
        onclick={() => void gone()}
        data-testid="haul-carrier-gone-yes"
        >{saving ? 'Saving…' : 'Yes, it is gone'}</button
      >
    </div>
    {#if problem}<p role="alert">{problem}</p>{/if}
  </div>
{/if}

<style>
  /* Pressed once in a carrier's life: words, not a key. */
  .sold {
    min-height: 1.9rem;
    margin-top: 0.15rem;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text-muted);
    font: inherit;
    font-size: 0.85rem;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .sold:hover,
  .sold:focus-visible {
    color: var(--text);
  }
  .ask {
    display: grid;
    gap: 0.5rem;
    margin-top: 0.35rem;
    padding: 0.7rem 0.9rem;
    border: 1px solid var(--danger-line);
    border-radius: var(--radius);
    background: var(--panel-sunken);
  }
  p {
    margin: 0;
    line-height: 1.5;
  }
  .why {
    color: var(--text-muted);
    font-size: 0.9rem;
  }
  .answers {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .answers .kit-key {
    min-height: 2.7rem;
    padding: 0.65rem 1rem;
  }
</style>
