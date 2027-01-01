<script lang="ts">
  // The factions of the member's own systems: the ones that need a look first,
  // each on a card that says why, then a line for each of the others.
  //
  // For who follows a faction of the game the page opens on that one instead:
  // every system it is in, and what needs a look from its side.
  import { figure } from '$lib/words/figures';
  import { createQuery } from '@tanstack/svelte-query';
  import { resolve } from '$app/paths';
  import { getMyFactions, type MySystemFactions } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { whileOpen } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import SignInKey from '$lib/components/SignInKey.svelte';
  import SiteAway from '$lib/components/SiteAway.svelte';
  import CommanderSwitch from '$lib/features/build/CommanderSwitch.svelte';
  import {
    isShown,
    pickedCommander,
    whoseText,
  } from '$lib/features/build/commanders';
  import Term from '$lib/features/explore/Term.svelte';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import { thisMinute } from '$lib/words/this-minute';
  import MarksUnreachable from '$lib/marks/MarksUnreachable.svelte';
  import { commanderShown } from '$lib/persistence/stores';
  import {
    change,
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
  import { followMarks } from './followed';
  import FollowPanel from './FollowPanel.svelte';
  import ReasonLine from './ReasonLine.svelte';
  import {
    gapChange,
    placeText,
    reasonsFor,
    reasonsToMember,
    SIDE_HELP,
    sideOf,
    standsText,
  } from './side';
  import SystemRows, { type SystemRow } from './SystemRows.svelte';
  import { GLOSSARY } from '$lib/words/glossary';
  import SystemSwitch from './SystemSwitch.svelte';

  let { now: given }: { now?: Date } = $props();
  const now = $derived(given ?? thisMinute());

  const accountId = $derived(
    $auth.authenticated ? ($auth.user?.account_id ?? null) : null,
  );
  const asked = createQuery(() => ({
    queryKey: queryKeys.myFactions(accountId ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) => getMyFactions(signal),
    enabled: accountId !== null,
    ...whileOpen({ marks: 60, notes: 60, haul: 600, plans: 600 }),
    retry: false,
  }));
  const answer = $derived(accountId ? asked.data : undefined);

  // One followed or no longer followed while the account was out of reach is
  // sent from here.
  lookWhileOpen(followMarks);
  const followed = $derived(answer?.followed ?? []);
  const names = $derived(followed.map(({ name }) => name));
  /** Whose side the page is on, as chosen here: a faction, or null for none of
   * them. Until the member has chosen, the first one they follow. */
  let picked = $state<string | null | undefined>(undefined);
  const side = $derived(
    picked === undefined || (picked !== null && !names.includes(picked))
      ? (names[0] ?? null)
      : picked,
  );
  const about = $derived(followed.find(({ name }) => name === side) ?? null);
  let choosing = $state(false);
  let chooser = $state<HTMLElement | null>(null);

  commanderShown.hydrate();
  const commanders = $derived(answer?.my_commanders ?? []);
  const who = $derived(pickedCommander($commanderShown.value, commanders));
  const every = $derived(answer?.systems ?? []);
  const own = $derived(
    every.filter(
      ({ claimed, planned, bookmarked }) => claimed || planned || bookmarked,
    ),
  );
  const shown = $derived(
    side === null
      ? own.filter(({ journal_fid }) =>
          isShown(journal_fid ? [journal_fid] : [], who),
        )
      : every.filter(({ factions }) => sideOf(factions, side) !== null),
  );
  const { look, rest } = $derived(
    side === null
      ? sorted(shown, now, (one) => ({
          reasons: reasonsToMember(one, names, now),
          gap: standing(one.factions).lead,
        }))
      : sorted(shown, now, (one) => ({
          reasons: reasonsFor(side, one, now),
          gap: Math.abs(sideOf(one.factions, side)?.gap ?? Infinity),
        })),
  );

  /** What makes it the member's, and which of their commanders claimed it. */
  function whose(one: MySystemFactions): string {
    if (!one.claimed)
      return one.planned
        ? 'Planned'
        : one.bookmarked
          ? 'Bookmark'
          : 'Not claimed by you';
    const name = whoseText(
      { fids: one.journal_fid ? [one.journal_fid] : [], claimed: true },
      commanders,
    );
    return name ? `Colony of ${name}` : 'Colony';
  }
  /** Reasons that say how far apart they are: the card says it once. */
  const SAYS_THE_GAP: ReadonlySet<string> = new Set([
    'behind',
    'shrinking',
    'ahead',
    'closing',
    'losing',
  ]);
  /** The bars on a card: who runs it, and the strongest other or, from a
   * faction's side, that one. */
  function bars(one: MySystemFactions) {
    const { controlling, next } = standing(one.factions);
    const mine = side === null ? null : sideOf(one.factions, side);
    const both = [controlling, mine && !mine.runs ? mine.faction : next].filter(
      (each) => each !== null,
    );
    return both.map((faction) => ({
      faction,
      max: Math.max(...both.map(({ influence }) => influence ?? 0)),
      kind: faction === controlling ? ('control' as const) : ('next' as const),
    }));
  }
  function row(one: MySystemFactions): SystemRow {
    const { controlling, lead } = standing(one.factions);
    const mine = side === null ? null : sideOf(one.factions, side);
    const faction = mine?.faction ?? controlling;
    const gap = mine ? mine.gap : lead;
    return {
      id64: one.system_id64,
      name: one.system_name,
      whose: whose(one),
      who: mine
        ? placeText(mine) +
          (mine.runs || !controlling ? '' : `, ${controlling.name} runs it`)
        : (controlling?.name ?? 'Not known'),
      share: percent(faction?.influence),
      lead: gap === null ? 'No other' : signed(gap),
      change: side === null ? change(one) : gapChange(one, side),
      chips: faction ? stateChips(faction, isOld(one.read_at, now)) : [],
      read: readAgo(one.read_at, now),
    };
  }
  const columns = $derived(
    side === null
      ? {
          who: 'Run by',
          lead: 'Lead',
          leadHelp: GLOSSARY.lead.says,
          changeHelp: HELP.change,
        }
      : {
          who: 'Its place',
          lead: 'Gap',
          leadHelp: SIDE_HELP.gap,
          changeHelp: SIDE_HELP.change,
        },
  );
  const tables = $derived(
    side === null
      ? [
          {
            id: 'the-others',
            title: 'The others, closest first',
            rows: rest.map(row),
          },
        ]
      : [
          {
            id: 'its-others',
            title: 'In your other colonies, closest first',
            rows: rest.filter(({ claimed }) => claimed).map(row),
          },
          {
            id: 'not-claimed',
            title: 'Where you have no claim, closest first',
            rows: rest.filter(({ claimed }) => !claimed).map(row),
          },
        ],
  );
  const missing = $derived(about ? about.systems - shown.length : 0);
  const under = $derived(
    [
      missing > 0
        ? `${figure(missing)} more of its systems ${missing === 1 ? 'does' : 'do'} not fit here.`
        : '',
      side === null && answer?.left_out
        ? `${figure(answer.left_out)} more of your systems ${answer.left_out === 1 ? 'does' : 'do'} not fit here.`
        : '',
      side === null && answer?.without_factions
        ? `${figure(answer.without_factions)} more ${answer.without_factions === 1 ? 'has' : 'have'} no factions yet.`
        : '',
      answer && !answer.ready ? 'This site does not keep history yet.' : '',
    ].filter(Boolean),
  );

  /** The page takes the side of one just followed at once. */
  async function followedNow(name: string | null): Promise<void> {
    await asked.refetch();
    picked = name ?? undefined;
    if (name !== null) choosing = false;
  }
</script>

{#snippet facts()}
  {#if every.length > 0}
    <p class="facts" data-testid="my-factions-facts">
      {#if about}
        <span
          >In <strong>{figure(about.systems)}</strong>
          {about.systems === 1 ? 'system' : 'systems'}</span
        >
        <span>Runs <strong>{figure(about.runs)}</strong></span>
      {:else}
        <span
          ><strong>{shown.length}</strong>
          {shown.length === 1 ? 'system' : 'systems'}</span
        >
      {/if}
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
  {:else if !accountId && $auth.error}
    <SiteAway />
  {:else if !accountId}
    <Nothing
      title="Sign in to see your systems"
      data-testid="my-factions-sign-in"
    >
      Factions shows who runs your colonies, your plans and your bookmarks.
      {#snippet keys()}<SignInKey />{/snippet}
    </Nothing>
  {:else if asked.isError && !answer}
    <Nothing trouble title="Your systems could not be read">
      Try again in a minute.
      {#snippet keys()}<Key kind="main" onclick={() => void asked.refetch()}
          >Try again</Key
        >{/snippet}
    </Nothing>
  {:else if every.length === 0}
    <Nothing title="No systems yet" data-testid="my-factions-none">
      A system is here once you have claimed, planned or bookmarked it and
      somebody lives there.
    </Nothing>
  {:else}
    <MarksUnreachable marks={followMarks} what="The factions you follow" />
    {#if names.length > 0}
      <div class="sides" role="group" aria-label="Whose side the page is on">
        {#each [...names, null] as name (name)}
          <Key aria-pressed={name === side} onclick={() => (picked = name)}
            >{name ?? 'All your systems'}</Key
          >
        {/each}
      </div>
    {/if}
    <div class="bar">
      <h2 id="needs-a-look">
        {#if side === null}<Term
            of="needs-a-look"
            label="Needs a look"
            help={HELP.look}
          />{:else}<Term label="Needs a look" help={SIDE_HELP.look} />{/if}
      </h2>
      {#if side === null}<CommanderSwitch {commanders} />{/if}
      {#if own.length > 0 || names.length > 0}
        <button
          type="button"
          class="choose"
          aria-expanded={choosing}
          bind:this={chooser}
          onclick={() => (choosing = !choosing)}
          data-testid="follow-a-faction"
          >{names.length > 0
            ? 'Factions you follow'
            : 'Follow a faction'}</button
        >
      {/if}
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
            {#if side !== null && !reasons.some( ({ key }) => SAYS_THE_GAP.has(key) )}
              <p class="stands">{standsText(system, side)}</p>
            {/if}
            {#each bars(system) as { faction, max, kind } (faction.name)}
              <FactionBar
                {faction}
                {max}
                {kind}
                followed={side === null && names.includes(faction.name)}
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

    {#each tables as { id, title, rows } (id)}
      {#if rows.length > 0}
        <SystemRows
          {id}
          {title}
          {rows}
          {...columns}
          ready={answer?.ready ?? false}
        />
      {/if}
    {/each}
    {#if under.length > 0}
      <p class="state-copy under" data-testid="my-factions-under">
        {under.join(' ')}
      </p>
    {/if}
  {/if}
  {#if answer}
    <FollowPanel
      systems={own}
      {followed}
      open={choosing}
      trigger={() => chooser}
      onfollowed={followedNow}
      onclose={() => (choosing = false)}
    />
  {/if}
</main>

<style>
  h2,
  h3,
  p {
    margin: 0;
  }
  h2 {
    font-size: 1.25rem;
  }
  .facts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1.25rem;
    font-variant-numeric: tabular-nums;
  }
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
  /* The names may be long: they go on as many lines as they need. */
  .sides {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin: 0 0.35rem 0.9rem;
  }
  .sides :global(.kit-key) {
    min-width: 0;
    padding-block: 0.3rem;
    overflow-wrap: anywhere;
    white-space: normal;
  }
  .choose {
    margin-left: auto;
    padding: 0.3rem 0;
    border: 0;
    background: none;
    box-shadow: none;
    color: var(--text-muted);
    font: inherit;
    font-size: 0.85rem;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .choose:hover {
    color: var(--neon-hi);
  }
  .stands {
    font-size: 0.95rem;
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
</style>
