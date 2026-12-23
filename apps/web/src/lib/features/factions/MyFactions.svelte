<script lang="ts">
  // The factions of the member's own systems: the ones that need a look first,
  // each on a card that says why, then a line for each of the others.
  import { figure } from '$lib/words/figures';
  import { createQuery } from '@tanstack/svelte-query';
  import { resolve } from '$app/paths';
  import { getMyFactions, type MySystemFactions } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { auth } from '$lib/auth/auth';
  import Key from '$lib/components/kit/Key.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import CommanderSwitch from '$lib/features/build/CommanderSwitch.svelte';
  import {
    isShown,
    pickedCommander,
    whoseText,
  } from '$lib/features/build/commanders';
  import Term from '$lib/features/explore/Term.svelte';
  import { commanderShown } from '$lib/persistence/stores';
  import {
    change,
    day,
    HELP,
    isOld,
    percent,
    readAgo,
    signed,
    sorted,
    standing,
    stateChips,
  } from './factions';
  import FactionBar from './FactionBar.svelte';
  import ReasonLine from './ReasonLine.svelte';
  import StateChips from './StateChips.svelte';
  import SystemSwitch from './SystemSwitch.svelte';

  let { now = new Date() }: { now?: Date } = $props();

  const accountId = $derived(
    $auth.authenticated ? ($auth.user?.account_id ?? null) : null,
  );
  const asked = createQuery(() => ({
    queryKey: queryKeys.myFactions(accountId ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) => getMyFactions(signal),
    enabled: accountId !== null,
    retry: false,
  }));
  const answer = $derived(accountId ? asked.data : undefined);

  commanderShown.hydrate();
  const commanders = $derived(answer?.my_commanders ?? []);
  const who = $derived(pickedCommander($commanderShown.value, commanders));
  const every = $derived(answer?.systems ?? []);
  const shown = $derived(
    every.filter(({ journal_fid }) =>
      isShown(journal_fid ? [journal_fid] : [], who),
    ),
  );
  const { look, rest } = $derived(sorted(shown, now));

  /** What makes it the member's, and which of their commanders claimed it. */
  function whose(one: MySystemFactions): string {
    if (!one.claimed) return one.planned ? 'Planned' : 'Bookmark';
    const name = whoseText(
      { fids: one.journal_fid ? [one.journal_fid] : [], claimed: true },
      commanders,
    );
    return name ? `Colony of ${name}` : 'Colony';
  }
  const under = $derived(
    [
      answer?.left_out
        ? `${figure(answer.left_out)} more of your systems do not fit here.`
        : '',
      answer?.without_factions
        ? `${figure(answer.without_factions)} more ${answer.without_factions === 1 ? 'has' : 'have'} no factions yet.`
        : '',
      answer && !answer.ready ? 'This site does not keep history yet.' : '',
    ].filter(Boolean),
  );
</script>

{#snippet facts()}
  {#if every.length > 0}
    <p class="facts" data-testid="my-factions-facts">
      <span
        ><strong>{shown.length}</strong>
        {shown.length === 1 ? 'system' : 'systems'}</span
      >
      <span
        ><strong>{look.length}</strong>
        {look.length === 1 ? 'needs' : 'need'} a look</span
      >
    </p>
  {/if}
{/snippet}
{#snippet switches()}<SystemSwitch on="factions" />{/snippet}

<main class="product-page my-factions">
  <PageHeader title="Factions" {facts} {switches} />

  {#if $auth.loading || (accountId && asked.isPending)}
    <p class="state-copy" role="status">Reading your systems…</p>
  {:else if !accountId}
    <p class="state-copy" data-testid="my-factions-sign-in">
      Sign in, with the button above, to see who runs your colonies, your plans
      and your bookmarks.
    </p>
  {:else if asked.isError}
    <div class="failed" role="alert">
      <p class="state-copy">Your systems could not be read just now.</p>
      <Key onclick={() => void asked.refetch()}>Retry</Key>
    </div>
  {:else if every.length === 0}
    <p class="state-copy" data-testid="my-factions-none">
      Nothing here yet. A system is, once you have claimed, planned or
      bookmarked it and somebody lives there.
    </p>
  {:else}
    <div class="bar">
      <h2 id="needs-a-look"><Term label="Needs a look" help={HELP.look} /></h2>
      <CommanderSwitch {commanders} />
    </div>
    {#if look.length === 0}
      <p class="state-copy all-well" data-testid="nothing-to-look-at">
        {shown.length === 0 && who
          ? `None of these systems is ${who.commander_name}'s.`
          : 'Nothing just now.'}
      </p>
    {:else}
      <ul class="cards" aria-labelledby="needs-a-look">
        {#each look as { system, reasons } (system.system_id64)}
          {@const { controlling, next } = standing(system.factions)}
          {@const both = [controlling, next].filter((one) => one !== null)}
          <li
            class="kit-panel"
            data-needs-look={system.system_id64}
            data-why={reasons.map(({ key }) => key).join(' ')}
          >
            <h3>
              <a
                href={resolve(
                  `/system?system=${system.system_id64}&tab=factions`,
                )}>{system.system_name}</a
              >
            </h3>
            <ReasonLine {reasons} />
            {#each both as faction (faction.name)}
              <FactionBar
                {faction}
                max={Math.max(...both.map((one) => one.influence ?? 0))}
                kind={faction === controlling ? 'control' : 'next'}
              />
            {/each}
            <p class="foot">
              <span>{whose(system)}</span>
              <span>Read {readAgo(system.read_at, now)}</span>
            </p>
          </li>
        {/each}
      </ul>
    {/if}

    {#if rest.length > 0}
      <section class="kit-panel others" aria-labelledby="the-others">
        <h2 id="the-others">The others, closest first</h2>
        <div class="rows" role="table" aria-labelledby="the-others">
          <div class="row heads" role="row">
            <span role="columnheader">System</span>
            <span role="columnheader">Run by</span>
            <span role="columnheader" class="figure">Share</span>
            <span role="columnheader" class="figure"
              ><Term label="Lead" help={HELP.lead} /></span
            >
            <span role="columnheader" class="figure"
              ><Term label="Change" help={HELP.change} /></span
            >
            <span role="columnheader" class="states">States</span>
            <span role="columnheader"
              ><Term label="Read" help={HELP.read} /></span
            >
          </div>
          {#each rest as system (system.system_id64)}
            {@const { controlling, lead } = standing(system.factions)}
            {@const changed = change(system)}
            <div class="row" role="row" data-faction-row={system.system_id64}>
              <span role="cell" class="system">
                <a
                  href={resolve(
                    `/system?system=${system.system_id64}&tab=factions`,
                  )}>{system.system_name}</a
                >
                <small>{whose(system)}</small>
              </span>
              <span role="cell" class="ruler"
                >{controlling?.name ?? 'Not known'}</span
              >
              <span role="cell" class="figure" data-head="Share"
                >{percent(controlling?.influence)}</span
              >
              <span role="cell" class="figure" data-head="Lead"
                >{lead === null ? 'No other' : signed(lead)}</span
              >
              <span role="cell" class="figure change" data-head="Change">
                {#if changed}
                  <b
                    class:up={changed.lead > 0}
                    class:down={changed.lead < 0 &&
                      signed(changed.lead) !== '0.0'}>{signed(changed.lead)}</b
                  >
                  <small>since {day(changed.since)}</small>
                {:else}
                  <small>{answer?.ready ? 'not yet' : ''}</small>
                {/if}
              </span>
              <span role="cell" class="states">
                {#if controlling}
                  <StateChips
                    chips={stateChips(controlling, isOld(system.read_at, now))}
                  />
                {/if}
              </span>
              <span role="cell" class="read"
                >{readAgo(system.read_at, now)}</span
              >
            </div>
          {/each}
        </div>
      </section>
    {/if}
    {#if under.length > 0}
      <p class="state-copy under" data-testid="my-factions-under">
        {under.join(' ')}
      </p>
    {/if}
  {/if}
</main>

<style>
  h2,
  h3,
  p {
    margin: 0;
  }
  h2 {
    font-size: 1.35rem;
  }
  .facts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1.25rem;
    font-variant-numeric: tabular-nums;
  }
  .failed,
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.5rem;
    margin: 0 0.35rem 0.75rem;
  }
  .bar h2 {
    color: var(--heading);
    font-family: var(--font-hud);
    font-weight: 700;
  }
  .all-well {
    margin: 0 0.35rem 1rem;
  }
  .under {
    margin: 0.75rem 0.35rem 0;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(23rem, 100%), 1fr));
    gap: 1rem;
    margin: 0 0 1rem;
    padding: 0;
    list-style: none;
  }
  .cards li {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 0.9rem 1rem;
  }
  h3 {
    font-family: var(--font-hud);
    font-size: 1.35rem;
    font-weight: 700;
    line-height: 1.1;
    overflow-wrap: anywhere;
  }
  .my-factions a:not(:global(.kit-key)) {
    color: var(--name);
    text-decoration: none;
  }
  .my-factions a:not(:global(.kit-key)):is(:hover, :focus-visible) {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.25rem 1rem;
    margin-top: auto;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .others {
    container: others / inline-size;
    padding: 0.9rem 1rem 0.5rem;
  }
  .others h2 {
    margin-bottom: 0.6rem;
    font-size: 1.25rem;
  }
  .row {
    display: grid;
    grid-template-columns:
      minmax(10rem, 1.3fr) minmax(10rem, 1.5fr) 4.5rem 4.5rem 6.5rem minmax(
        9.5rem,
        1.4fr
      )
      6rem;
    align-items: center;
    gap: 0.25rem 1rem;
    padding: 0.6rem 0.4rem;
    border-bottom: 1px solid var(--line);
  }
  .row:last-child {
    border-bottom: 0;
  }
  .heads {
    padding-block: 0.3rem;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .system {
    font-family: var(--font-hud);
    font-size: 1.1rem;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  small {
    display: block;
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: 0.75rem;
    font-weight: 400;
  }
  .ruler {
    overflow-wrap: anywhere;
  }
  .figure {
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .row:not(.heads) .figure {
    font-family: var(--font-hud);
    font-size: 1.1rem;
    font-weight: 700;
  }
  .change b {
    font-weight: inherit;
  }
  .states {
    padding-left: 1rem;
  }
  .up {
    color: var(--ok);
  }
  .down {
    color: var(--danger);
  }
  .read {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  /* Where the seven columns do not fit, each system is a small block: its name
     and when it was read, who runs it, and the three figures with their names
     over them. */
  @container others (max-width: 58rem) {
    .heads {
      display: none;
    }
    .row {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      grid-template-areas: 'system system read' 'ruler ruler ruler' 'share lead change' 'states states states';
      padding-block: 0.8rem;
    }
    .system {
      grid-area: system;
    }
    .ruler {
      grid-area: ruler;
    }
    .read {
      grid-area: read;
      align-self: start;
      text-align: right;
    }
    .states {
      grid-area: states;
      padding-left: 0;
    }
    .states:not(:has(ul)) {
      display: none;
    }
    .figure {
      align-self: start;
      text-align: left;
    }
    .figure::before {
      content: attr(data-head);
      display: block;
      color: var(--text-muted);
      font-family: var(--font-sans);
      font-size: 0.75rem;
      font-weight: 400;
    }
  }
</style>
