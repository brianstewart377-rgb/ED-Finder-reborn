<script lang="ts">
  // What the member said themselves, with the way to take it back.
  import { tick } from 'svelte';
  import type { ExobiologyHolding, ExobiologyMySamples } from '$lib/api/client';
  import { atTime } from './as-of';
  import { saidEmpty, type Saying } from './saying.svelte';

  let {
    answer,
    holding,
    saying,
    now,
  }: {
    answer: ExobiologyMySamples;
    holding: ExobiologyHolding;
    saying: Saying;
    now: Date;
  } = $props();

  async function undo({ journal_fid }: ExobiologyHolding): Promise<void> {
    if (!journal_fid || !(await saying.say(journal_fid, false))) return;
    await tick();
    document.querySelector<HTMLElement>('[data-nothing-key]')?.focus();
  }
</script>

{#each saidEmpty(answer, holding) as one (one.journal_fid)}
  <p data-said-empty tabindex="-1" data-testid="said-empty">
    You said on {atTime(one.said_empty_at!, now)} that {holding.journal_fid
      ? 'nothing was on board'
      : `${one.commander} had nothing on board`}.
    <button
      type="button"
      disabled={saying.busy}
      aria-label={holding.journal_fid ? undefined : `Undo for ${one.commander}`}
      onclick={() => void undo(one)}>Undo</button
    >
  </p>
{/each}

<style>
  p {
    margin: 0;
    font-size: 0.95rem;
    line-height: 1.5;
  }
  p:focus {
    outline: none;
  }
  button {
    min-height: 0;
    padding: 0;
    border: 0;
    background: none;
    box-shadow: none;
    color: var(--neon-hi);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
