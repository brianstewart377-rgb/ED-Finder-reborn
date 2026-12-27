<script lang="ts">
  // The Factions tab of a system's page: who runs it and by how much, every
  // faction with its share and its states, and the last weeks of a system that
  // is the member's own. All but the last works signed out.
  import { createQuery } from '@tanstack/svelte-query';
  import { resolve } from '$app/paths';
  import { getFactionHistory, getSystemFactions } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { whileOpen } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import type { Id64 } from '$lib/domain/id64';
  import Term from '$lib/features/explore/Term.svelte';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import { thisMinute } from '$lib/words/this-minute';
  import {
    HELP,
    isOld,
    measuredFrom,
    percent,
    readAgo,
    signed,
    standing,
    stateChips,
  } from './factions';
  import FactionBar from './FactionBar.svelte';
  import { followedFactions, followMarks } from './followed';
  import InfluenceChart from './InfluenceChart.svelte';
  import ReasonLine from './ReasonLine.svelte';
  import { reasonsToMember } from './side';

  let {
    id64,
    active,
    now: given,
  }: {
    id64: Id64;
    /** The tab is the one that is open. */
    active: boolean;
    now?: Date;
  } = $props();
  const now = $derived(given ?? thisMinute());

  // Asked whichever tab is open: the Overview says who runs the system.
  const asked = createQuery(() => ({
    queryKey: queryKeys.systemFactions(id64),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getSystemFactions(id64, signal),
    // Nothing of the member's: the site cannot say when somebody has read it.
    ...whileOpen({}),
  }));
  const accountId = $derived(
    $auth.authenticated ? ($auth.user?.account_id ?? null) : null,
  );
  const kept = createQuery(() => ({
    queryKey: queryKeys.factionHistory(accountId ?? '', id64),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getFactionHistory(id64, signal),
    enabled: active && accountId !== null,
    retry: false,
  }));

  // What needs a look is judged from the side of a faction they follow.
  lookWhileOpen(followMarks);
  const factions = $derived(asked.data?.factions ?? []);
  const { controlling, next, lead } = $derived(standing(factions));
  const readAt = $derived(asked.data?.read_at ?? null);
  const old = $derived(isOld(readAt, now));
  const largest = $derived(
    Math.max(0, ...factions.map((one) => one.influence ?? 0)),
  );
  /** The needle is at the end of its scale at this many points. */
  const WIDE_LEAD = 0.4;

  /** What was kept, and the picture there is now when that is newer. */
  const readings = $derived.by(() => {
    const before = kept.data?.readings ?? [];
    if (!readAt || !controlling || before.length === 0) return before;
    if (Date.parse(before[before.length - 1].read_at) >= Date.parse(readAt))
      return before;
    return [
      ...before,
      {
        read_at: readAt,
        controlling: controlling.name,
        shares: Object.fromEntries(
          factions.flatMap((one) =>
            one.influence == null ? [] : [[one.name, one.influence]],
          ),
        ),
      },
    ];
  });
  const reasons = $derived(
    reasonsToMember(
      {
        factions,
        read_at: readAt,
        before: readAt ? measuredFrom(readings, readAt) : null,
      },
      $followedFactions,
      now,
    ),
  );
  /** In place of the chart, while there is none. */
  const noChart = $derived.by((): string | null => {
    if (!accountId) return 'Sign in and bookmark it to keep its history.';
    if (kept.isPending) return 'Reading its history…';
    if (kept.isError) return null;
    if (!kept.data.ready) return 'This site does not keep history yet.';
    if (!kept.data.mine) return 'Bookmark it to keep its history.';
    if (readings.length === 0) return 'History starts tonight.';
    return readings.length === 1
      ? 'One reading so far. The line starts with the next one.'
      : null;
  });
</script>

{#if asked.isPending}
  <Panel title="Factions">
    <p class="state-copy" role="status">Reading its factions…</p>
  </Panel>
{:else if asked.isError && !asked.data}
  <Nothing trouble title="Its factions could not be read">
    ED-Finder did not answer just now.
    {#snippet keys()}<Key kind="main" onclick={() => void asked.refetch()}
        >Try again</Key
      >{/snippet}
  </Nothing>
{:else if factions.length === 0}
  <Nothing title="No factions" data-factions-none>
    Nobody lives here yet, so there are no factions.
  </Nothing>
{:else}
  <div class="factions-tab" data-factions>
    <Panel title="Factions">
      {#snippet actions()}
        <span class={['read', { old }]}
          ><Term
            label={`Read ${readAgo(readAt, now)}`}
            help={HELP.read}
          /></span
        >
      {/snippet}
      {#if controlling}
        <div class="in-control" data-faction-control>
          <div>
            <p class="run-by">Run by</p>
            <p class="ruler">{controlling.name}</p>
            <p class="by">
              <strong>{percent(controlling.influence)}</strong> of the
              <Term of="influence" label="influence" />
            </p>
            {#if reasons.length > 0}<ReasonLine {reasons} />{/if}
          </div>
          {#if lead !== null}
            <div class="lead">
              <Gauge
                kind="balance"
                value={lead}
                max={WIDE_LEAD}
                text={signed(lead)}
              />
              <Term of="lead" label="Lead, in points" />
            </div>
          {/if}
        </div>
      {/if}
      <ul class="list" aria-label="Factions, the largest share first">
        {#each factions as faction (faction.name)}
          <li data-faction={faction.name}>
            <FactionBar
              {faction}
              full
              max={largest}
              kind={faction === controlling
                ? 'control'
                : faction === next
                  ? 'next'
                  : 'other'}
              chips={stateChips(faction, old)}
              followed={$followedFactions.includes(faction.name)}
            />
          </li>
        {/each}
      </ul>
    </Panel>
    <Panel title="The last weeks" data-testid="faction-history">
      {#snippet actions()}
        {#if accountId}
          <Key href={resolve('/system/factions')}>All your systems</Key>
        {/if}
      {/snippet}
      {#if noChart}
        <p class="state-copy" role={kept.isPending ? 'status' : undefined}>
          {noChart}
        </p>
      {:else if kept.isError}
        <div class="failed" role="alert">
          <p class="state-copy">Its history could not be read just now.</p>
          <Key onclick={() => void kept.refetch()}>Try again</Key>
        </div>
      {:else}
        <InfluenceChart
          {readings}
          controlling={controlling?.name ?? null}
          next={next?.name ?? null}
        />
      {/if}
    </Panel>
  </div>
{/if}

<style>
  .factions-tab {
    display: grid;
    gap: 1rem;
    align-items: start;
  }
  p {
    margin: 0;
  }
  .failed {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
  }
  .read {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .read.old {
    color: var(--warn);
  }
  .in-control {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 0.4rem;
    padding: 0.2rem 0.4rem 0.9rem;
    border-bottom: 1px solid var(--line);
  }
  .in-control > :first-child {
    min-width: 0;
  }
  .run-by {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .ruler {
    color: var(--name);
    font-family: var(--font-hud);
    font-size: clamp(1.35rem, 2.2vw, 1.85rem);
    font-weight: 700;
    line-height: 1.1;
    overflow-wrap: anywhere;
  }
  .by {
    margin: 0.25rem 0 0.7rem;
    color: var(--text-muted);
    font-size: 0.9rem;
  }
  .by strong {
    color: var(--text);
    font-family: var(--font-hud);
    font-size: 1.35rem;
    font-variant-numeric: tabular-nums;
  }
  .lead {
    --gauge-size: 8.5rem;
    display: grid;
    flex: none;
    justify-items: center;
    gap: 0.2rem;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .list {
    container-type: inline-size;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .list li {
    padding: 0.7rem 0.4rem;
    border-bottom: 1px solid var(--line);
  }
  .list li:last-child {
    border-bottom: 0;
  }
  @media (width > 75rem) {
    .factions-tab {
      grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
    }
  }
  @media (max-width: 30rem) {
    .lead {
      --gauge-size: 6.5rem;
    }
  }
</style>
