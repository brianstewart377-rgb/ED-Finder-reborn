<script lang="ts">
  // How many people live in the system, and how safe it is, with the day.
  import type { SystemPorts } from '$lib/api/client';
  import { securityWords } from '$lib/domain/game-words';
  import { peopleWords } from '$lib/words/figures';
  import { dayWords } from './ports';

  let { system }: { system: SystemPorts } = $props();
</script>

{#if typeof system.population === 'number'}
  <p data-system-people>
    <strong
      >{system.population > 0
        ? `Population ${peopleWords(system.population)}`
        : 'Nobody lives here yet'}</strong
    >{#if system.security}, {securityWords(
        system.security,
        system.population > 0,
      ).toLowerCase()}{/if}
    {#if system.state_at}<small>{dayWords(system.state_at)}</small>{/if}
  </p>
{/if}

<style>
  p {
    margin: 0.35rem 0 0;
  }
  small {
    margin-left: 0.4rem;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
</style>
