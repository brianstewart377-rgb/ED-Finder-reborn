<script lang="ts">
  // At the foot of Haul's list: the builds that have left it because their
  // port has been seen standing, with the way back for one that is not
  // finished after all.
  import { LANGUAGE } from '$lib/words/figures';
  import type { HaulAnswer } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import { buildNames } from './haul';

  let {
    builds,
    onputback,
  }: {
    builds: NonNullable<HaulAnswer['finished']>;
    onputback: (marketIds: number[]) => void;
  } = $props();

  const on = (when: string): string =>
    new Intl.DateTimeFormat(LANGUAGE, {
      day: 'numeric',
      month: 'long',
    }).format(new Date(when));
</script>

{#if builds.length > 0}
  <details data-testid="haul-finished-builds">
    <summary>Show finished ({builds.length})</summary>
    <ul>
      {#each builds as build (build.market_id)}
        {@const { site, system } = buildNames(build)}
        <li>
          <span>
            <strong>{site}</strong>
            <small
              >{system}. Its port was seen on {on(build.standing_at)}.</small
            >
          </span>
          <Key
            aria-label={`Put ${site} back in the list`}
            title="Still being built? Put it back in the list"
            onclick={() => onputback([build.market_id])}
            data-testid={`haul-put-back-${build.market_id}`}>Put back</Key
          >
        </li>
      {/each}
    </ul>
  </details>
{/if}

<style>
  details {
    margin-top: 0.75rem;
  }
  summary {
    width: fit-content;
    padding: 0.35rem 0;
    color: var(--text-muted);
    cursor: pointer;
  }
  summary:hover {
    color: var(--text);
  }
  ul {
    display: grid;
    gap: 0.6rem;
    margin: 0.4rem 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 1rem;
  }
  li > span {
    display: grid;
    flex: 1 1 10rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  small {
    color: var(--text-muted);
  }
</style>
