<script lang="ts">
  // What can be done with a system besides going there: set it beside others,
  // send it to a friend, or look it up elsewhere.
  import { onDestroy } from 'svelte';
  import { createQuery } from '@tanstack/svelte-query';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { Check, Columns3, Copy } from '@lucide/svelte';
  import { getSystemEconomies, type SystemDetail } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import Key from '$lib/components/kit/Key.svelte';
  import { createCanClaim } from '$lib/features/claims/can-claim.svelte';
  import { compare } from '$lib/persistence/stores';
  import { COMPARE_MAX } from './compare-metrics';
  import { compareHref } from './find-link';
  import { forAFriend } from './for-a-friend';
  import { lookedFor, pickFor } from './looked-for';
  import { snapshotFromDetail, toggleComparison } from './shortlist';

  let { detail }: { detail: SystemDetail } = $props();
  const id64 = $derived(detail.id64);
  const name = $derived(detail.name);

  const SHOWN_MS = 1600;
  compare.hydrate();
  const compared = $derived($compare.value.some((one) => one.id64 === id64));
  // Both are asked by the page already: the same answers.
  const economies = createQuery(() => ({
    queryKey: queryKeys.systemEconomies(id64),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getSystemEconomies(id64, signal),
    enabled: false,
  }));
  const claims = createCanClaim(() => [id64], { mine: true });

  let copied = $state<'yes' | 'no' | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(timer));
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(
        forAFriend({
          name,
          pick: pickFor(
            economies.data?.card.picks ?? [],
            lookedFor(page.url.searchParams.get('from')),
          ),
          claim: claims.mine(id64) ? null : claims.ofIt(id64),
          page: `${location.origin}${resolve(`/system?system=${id64}`)}`,
        }),
      );
      copied = 'yes';
    } catch {
      copied = 'no';
    }
    clearTimeout(timer);
    timer = setTimeout(() => (copied = null), SHOWN_MS);
  }
</script>

<div class="pass-on" role="group" aria-label={`Pass on ${name}`}>
  <Key
    aria-pressed={compared}
    disabled={!$compare.hydrated ||
      (!compared && $compare.value.length >= COMPARE_MAX)}
    onclick={() => void toggleComparison(compare, snapshotFromDetail(detail))}
    >{#snippet icon()}<Columns3
        aria-hidden="true"
        size={15}
      />{/snippet}{compared ? 'Comparing' : 'Compare'}</Key
  >
  {#if compared}<Key href={resolve(compareHref() as '/find')}
      >{$compare.value.length > 1
        ? `See the ${$compare.value.length} side by side`
        : 'Open Compare'}</Key
    >{/if}
  <Key
    title="What it is good for, where to claim it, and its page: three lines to paste into a chat"
    onclick={() => void copy()}
    >{#snippet icon()}{#if copied === 'yes'}<Check
          aria-hidden="true"
          size={15}
        />{:else}<Copy aria-hidden="true" size={15} />{/if}{/snippet}Copy for a
    friend</Key
  >
  <a
    href={`https://spansh.co.uk/system/${id64}`}
    target="_blank"
    rel="noopener noreferrer">Spansh</a
  >
  <a
    href={`https://inara.cz/starsystem/?search=${encodeURIComponent(name)}`}
    target="_blank"
    rel="noopener noreferrer">Inara</a
  >
  <span class="said" role="status"
    >{copied === 'yes'
      ? 'Copied: paste it into your chat.'
      : copied === 'no'
        ? 'Copying did not work here.'
        : ''}</span
  >
</div>

<style>
  .pass-on {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.7rem;
    margin-top: 0.9rem;
  }
  a {
    color: var(--neon-hi);
    font-size: 0.85rem;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  .said {
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .said:empty {
    display: none;
  }
</style>
