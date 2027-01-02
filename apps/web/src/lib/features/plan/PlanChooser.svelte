<script lang="ts">
  // Plan's opening page: any system by name, then a card for every system the
  // member is colonising: the ones Haul has seen them dock at a construction
  // site in, and the ones they have a plan for.
  import { createQuery } from '@tanstack/svelte-query';
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import {
    getHaulSites,
    getMyPopulation,
    type AutocompleteSystem,
  } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { whileOpen } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import type { Id64 } from '$lib/domain/id64';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';
  import BuildSwitch from '$lib/features/build/BuildSwitch.svelte';
  import {
    claimMarks,
    claimsMarked,
    isGone,
    markClaim,
  } from '$lib/features/build/claim-marks';
  import CommanderSwitch from '$lib/features/build/CommanderSwitch.svelte';
  import {
    isShown,
    notKnownText,
    pickedCommander,
    whoseSystems,
    whoseText,
  } from '$lib/features/build/commanders';
  import { claimName, clocksOf } from '$lib/features/build/first-port';
  import { createCanClaim } from '$lib/features/claims/can-claim.svelte';
  import { findTheNextOne } from '$lib/features/claims/next-colony';
  import { mayClaim } from '$lib/features/claims/who-may-claim';
  import { findHome } from '$lib/features/explore/find-link';
  import { peopleOnCard } from '$lib/features/factions/people';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import SavedSystems from '$lib/features/notes/SavedSystems.svelte';
  import SignInKey from '$lib/components/SignInKey.svelte';
  import SiteAway from '$lib/components/SiteAway.svelte';
  import {
    colonyProjects,
    commanderShown,
    planFavourites,
    planLinks,
  } from '$lib/persistence/stores';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import { thisMinute } from '$lib/words/this-minute';
  import { HAUL_SITES_KEY, followsTheGame } from './haul-sites';
  import {
    favouritesFirst,
    goesOn,
    systemOverviews,
    toggleFavourite,
    totalCounts,
  } from './overview';
  import PlanAccountNotice from './account/PlanAccountNotice.svelte';
  import PlanKept from './account/PlanKept.svelte';
  import { planAccount } from './account/plan-account.svelte';
  import PlanIcon from './PlanIcon.svelte';
  import SystemCard from './SystemCard.svelte';
  import SystemLineCard from './SystemLineCard.svelte';

  let { problem = null }: { problem?: string | null } = $props();

  const all = createQuery(() => ({
    queryKey: HAUL_SITES_KEY,
    queryFn: ({ signal }) => getHaulSites(signal),
    enabled: $auth.authenticated,
    ...whileOpen({ haul: 30 }),
    retry: false,
  }));
  // How many people live in each of them: one question for the whole list. Until
  // it is answered, and if it is not, the cards are there without it.
  const accountId = $derived(
    $auth.authenticated ? ($auth.user?.account_id ?? null) : null,
  );
  const counted = createQuery(() => ({
    queryKey: queryKeys.myPopulation(accountId ?? ''),
    queryFn: ({ signal }) => getMyPopulation(signal),
    enabled: accountId !== null,
    ...whileOpen({}),
    retry: false,
  }));
  const people = $derived(
    new Map(
      (accountId ? (counted.data?.systems ?? []) : []).map((one) => [
        one.system_id64,
        peopleOnCard(one, thisMinute()),
      ]),
    ),
  );
  /** Haul has answered, or will not be asked. */
  const settled = $derived(
    !$auth.loading && (!$auth.authenticated || !all.isPending),
  );

  planFavourites.hydrate();
  const favourites = $derived($planFavourites.value);
  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  planLinks.hydrate();
  const follow = followsTheGame(storage);
  const haul = $derived($auth.authenticated ? all.data : undefined);
  // The claims whose first port is still due have a card at once. Those the
  // member has said are no longer theirs are gone with their sites; a plan for
  // one stays.
  const claims = $derived(haul?.claims ?? []);
  lookWhileOpen(claimsMarked);
  const marks = $derived($claimMarks.value);
  const given = $derived(claims.filter((claim) => isGone(marks, claim)));
  const clocks = $derived(clocksOf(claims, marks, thisMinute()));
  const due = $derived(clocks.map(({ claim }) => claim));
  const sites = $derived(
    (haul?.sites ?? []).filter(
      (site) => !given.some((claim) => claim.system_id64 === site.system_id64),
    ),
  );
  const systems = $derived(
    systemOverviews(
      $colonyProjects.value.state.projects,
      sites,
      $planLinks.value,
      follow,
      due,
    ),
  );
  const listed = $derived(favouritesFirst(systems, favourites));
  // Whose systems: everyone's, or one commander's. A plan for a system with no
  // claim and no site is no commander's, so it is only under All.
  const commanders = $derived(haul?.my_commanders ?? []);
  const who = $derived(pickedCommander($commanderShown.value, commanders));
  const whose = $derived(whoseSystems(sites, claims));
  const shown = $derived(
    listed.filter(({ id64 }) => isShown(whose.get(id64)?.fids ?? [], who)),
  );
  const notKnown = $derived(
    who
      ? listed.filter(({ id64 }) => whose.get(id64)?.fids.length === 0).length
      : 0,
  );
  const onlyPlanned = $derived(
    who ? listed.filter(({ id64 }) => !whose.has(id64)).length : 0,
  );
  // A system that is planned and that no claim or site of theirs is known in, nor
  // a finished build in the plan, which makes it a colony already:
  // whether they can claim it now is what comes next there. Not while they may
  // claim nothing, with a first port to finish.
  const may = $derived(
    haul ? mayClaim(clocks, haul.my_commanders ?? []) : null,
  );
  const noClaim = $derived(
    may?.who
      ? listed.filter(
          ({ id64, counts }) =>
            counts.planned > 0 && counts.complete === 0 && !whose.has(id64),
        )
      : [],
  );
  // On to the next system, for whoever may claim one: the game gives a
  // commander one claim at a time, and the next once its first port is
  // finished. What else is planned or being built does not keep them from it.
  const next = $derived(
    systems.length > 0 ? findTheNextOne(may, claims, commanders) : null,
  );
  const canClaim = createCanClaim(
    () => noClaim.map(({ id64 }) => id64 as Id64).toSorted(),
    { may: () => may },
  );
  const totals = $derived(totalCounts(shown));
  // A card for each where something goes on, and for each favourite; the others
  // are a line each under them.
  const starred = $derived(new Set<string>(favourites.systems));
  const cards = $derived(
    shown.filter((system) => goesOn(system) || starred.has(system.id64)),
  );
  const lines = $derived(shown.filter((system) => !cards.includes(system)));
  const whoseOf = (id64: string): string | null =>
    whoseText(whose.get(id64) ?? { fids: [], claimed: false }, commanders);

  // Where to claim next: the member's bookmarks, each with whether it can
  // be claimed now. Nothing of them is asked for before the panel is opened.
  let savedOpen = $state(false);
  let savedKey = $state<HTMLElement>();
  let grid = $state<HTMLElement>();
  let onlySwitch = $state<HTMLButtonElement>();
  /** Stars a system or takes the star off. The card may move, or go when only
   * favourites are shown: focus stays on its star, or goes to the switch. */
  async function star(id64: string): Promise<void> {
    planFavourites.set(toggleFavourite(favourites, id64));
    await tick();
    const card = [
      ...(grid?.querySelectorAll<HTMLElement>('[data-system-card]') ?? []),
    ].find((element) => element.dataset.systemCard === id64);
    (card?.querySelector<HTMLElement>('[data-card-star]') ?? onlySwitch)?.focus(
      { preventScroll: true },
    );
  }

  let picked = $state<AutocompleteSystem | null>(null);
  $effect(() => {
    if (picked) void goto(resolve(`/build/plan?system=${picked.id64}`));
  });
</script>

{#snippet facts()}
  {#if systems.length > 0}
    <div data-testid="plan-choose-totals">
      <ul aria-label="Totals of the systems shown">
        <li>
          <strong>{shown.length}</strong>
          {shown.length === 1 ? 'system' : 'systems'}
        </li>
        <li>
          <PlanIcon kind="complete" /> <strong>{totals.complete}</strong> finished
        </li>
        <li>
          <PlanIcon kind="building" /> <strong>{totals.building}</strong> being built
        </li>
        <li>
          <PlanIcon kind="planned" /> <strong>{totals.planned}</strong> planned
        </li>
      </ul>
    </div>
  {/if}
{/snippet}
{#snippet switches()}
  <div class="plan-choose-search">
    <ReferenceSystemCombobox
      bind:selected={picked}
      inputId="plan-choose-system"
      label="Plan any system"
    />
  </div>
  <BuildSwitch on="plan" />
{/snippet}

<main class="product-page plan-chooser">
  <PageHeader title="Build" {facts} {switches} />
  <PlanAccountNotice />
  {#if problem}<p role="alert">{problem}</p>{/if}

  <section aria-labelledby="plan-choose-yours">
    <div class="plan-choose-bar">
      <h2 id="plan-choose-yours">Your systems</h2>
      {#if systems.some((system) => system.plan)}<span class="plan-choose-kept"
          >Plans: <PlanKept /></span
        >{/if}
      {#if systems.length > 0}<CommanderSwitch {commanders} />{/if}
      {#if $auth.authenticated}
        <div class="plan-choose-ways">
          <Key
            aria-haspopup="dialog"
            aria-expanded={savedOpen}
            aria-controls={savedOpen ? 'build-saved-systems' : undefined}
            title="The systems you saved, and which can be claimed now"
            onclick={({ currentTarget }) => {
              savedKey = currentTarget;
              savedOpen = !savedOpen;
            }}
            data-testid="build-saved">Bookmarks</Key
          >
          <Key href={resolve('/system/factions')}>Factions</Key>
          {#if next}
            <Key
              kind="main"
              href={resolve(next.href as '/find')}
              title={next.title}
              data-testid="build-find-next">{next.label}</Key
            >
          {/if}
        </div>
      {/if}
      {#if systems.length > 0}
        <div class="plan-choose-only">
          <span id="plan-choose-only-label">Favourites only</span>
          <button
            type="button"
            class="kit-switch"
            role="switch"
            aria-checked={favourites.only}
            aria-labelledby="plan-choose-only-label"
            onclick={() =>
              planFavourites.set({ ...favourites, only: !favourites.only })}
            bind:this={onlySwitch}
          ></button>
        </div>
      {/if}
    </div>
    {#if planAccount.waiting}
      <p role="status">Reading your plans…</p>
    {:else if $auth.loading}
      <p role="status">Loading your account…</p>
    {:else if !$auth.authenticated && $auth.error}
      <SiteAway />
    {:else if !$auth.authenticated}
      <div class="plan-choose-nothing">
        <Nothing
          title="Sign in to see your systems"
          data-testid="plan-choose-sign-in"
        >
          Here are the plans on your account and the systems Haul knows you are
          building in.{planAccount.onAccount
            ? ''
            : ' Until you sign in, plans are kept in this browser.'}
          {#snippet keys()}<SignInKey />{/snippet}
        </Nothing>
      </div>
    {:else if all.isPending}
      <p role="status">Loading your systems…</p>
    {:else if !all.data}
      <div class="plan-choose-failed" data-testid="plan-choose-no-haul">
        <p class="state-copy">
          Your construction sites could not be read just now.
          {systems.length
            ? 'Only the systems you have a plan for are shown.'
            : 'You can still open a system by its name above.'}
        </p>
        <button
          type="button"
          class="quiet-button"
          onclick={() => void all.refetch()}>Try again</button
        >
      </div>
    {:else if due.length === 0 && !all.data.sites.some((site) => site.system_id64)}
      {#if systems.length}
        <p class="state-copy plan-choose-none" data-testid="plan-choose-none">
          Haul has no construction sites of yours yet. It learns of one when you
          dock there with the ED-Finder plugin running in EDMC.
        </p>
      {:else}
        <Nothing title="No systems yet" data-testid="plan-choose-none">
          Find a system to build in, or type the name of one above to plan it.
          One you build in is here by itself, with the ED-Finder plugin running
          in EDMC.
          {#snippet keys()}
            <Key kind="main" href={resolve(findHome())}>Find a system</Key>
          {/snippet}
        </Nothing>
      {/if}
    {/if}
    {#if settled && !planAccount.waiting && $auth.authenticated && systems.every(({ plan }) => !plan)}
      <p class="state-copy plan-choose-raven" data-testid="plan-choose-raven">
        Planned on Raven Colonial already? Open the system and press Import from
        Raven.
      </p>
    {/if}

    {#if systems.length > 0}
      {#if shown.length > 0}
        <div bind:this={grid}>
          {#if cards.length > 0}
            <ul
              class="plan-choose-grid"
              aria-label="Your systems"
              data-testid="plan-choose-systems"
            >
              {#each cards as system (system.id64)}
                <li class:with-plan={system.plan !== null}>
                  <SystemCard
                    {system}
                    favourite={starred.has(system.id64)}
                    onfavourite={() => void star(system.id64)}
                    whose={whoseOf(system.id64)}
                    people={people.get(system.id64)}
                    claimable={noClaim.includes(system)
                      ? canClaim.line(system.id64)
                      : null}
                    ready={settled}
                  />
                </li>
              {/each}
            </ul>
          {/if}
          {#if lines.length > 0}
            <h3 class="plan-choose-lines">Nothing going on ({lines.length})</h3>
            <ul
              class="kit-panel"
              aria-label="Systems with nothing going on"
              data-testid="plan-choose-lines"
            >
              {#each lines as system (system.id64)}
                <li>
                  <SystemLineCard
                    {system}
                    onfavourite={() => void star(system.id64)}
                    whose={whoseOf(system.id64)}
                    people={people.get(system.id64)}
                  />
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      {:else if who && listed.length > 0}
        <p class="state-copy" data-testid="plan-choose-none-picked">
          None of these systems is {who.commander_name}'s.
        </p>
      {:else}
        <p class="state-copy" data-testid="plan-choose-no-favourites">
          No favourites yet. Turn off “Favourites only” to see every system, and
          press the star on a card to make it one.
        </p>
      {/if}
      {#if notKnown > 0 || onlyPlanned > 0}
        <p
          class="state-copy plan-choose-under-all"
          data-testid="plan-under-all"
        >
          {#if notKnown > 0}{notKnownText(notKnown)}{/if}
          {#if onlyPlanned > 0}
            {onlyPlanned === 1
              ? '1 plan is only under All: no claim of yours there is known.'
              : `${onlyPlanned} plans are only under All: no claim of yours there is known.`}
          {/if}
        </p>
      {/if}
    {/if}
    {#if given.length > 0}
      <ul class="plan-choose-given" data-testid="plan-no-longer-mine">
        {#each given as claim (claim.system_id64)}
          <li>
            {claimName(claim)}: no longer yours.
            <button
              type="button"
              class="quiet-button"
              onclick={() => markClaim(claim, { gone: undefined })}
              >Put back</button
            >
          </li>
        {/each}
      </ul>
    {/if}
  </section>
  <SidePanel
    id="build-saved-systems"
    heading="Bookmarks and notes"
    width="wide"
    open={savedOpen}
    trigger={savedKey}
    onclose={() => (savedOpen = false)}
  >
    <SavedSystems />
  </SidePanel>
</main>

<style>
  h2 {
    margin: 0;
    font-size: 1.25rem;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .plan-choose-given {
    display: grid;
    gap: 0.4rem;
    margin-top: 0.9rem;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .plan-choose-given button {
    min-height: 2.25rem;
    margin-left: 0.4rem;
    padding: 0.3rem 0.8rem;
  }
  .plan-chooser [data-testid='plan-choose-totals'] ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1.25rem;
    font-variant-numeric: tabular-nums;
  }
  /* Beside Plan and Haul, which keep the place they have on every page. */
  .plan-choose-search {
    flex: 0 1 18rem;
    width: 18rem;
    max-width: 100%;
  }
  @media (max-width: 40rem) {
    .plan-choose-search {
      flex: 1 1 100%;
    }
  }
  /* What it is for stands before the box, where there is room: the box is in
     line with Plan and Haul. */
  @media (width > 62.5rem) {
    .plan-choose-search {
      flex-basis: 25rem;
      width: 25rem;
    }
    .plan-choose-search > :global(.reference-system) {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      align-items: center;
      gap: 0.6rem;
    }
    .plan-choose-search :global(label) {
      margin: 0;
    }
  }
  .plan-choose-lines {
    margin: 1.5rem 0.35rem 0.6rem;
    font-size: 1.1rem;
  }
  .plan-choose-failed {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    margin-bottom: 1rem;
    /* In line with the heading above it. */
    padding-inline: 0.35rem;
  }
  .plan-choose-failed p {
    margin: 0;
  }
  .plan-choose-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.5rem;
    margin: 0 0.35rem 0.75rem;
  }
  .plan-choose-under-all {
    margin: 1rem 0.35rem 0;
    font-size: 0.85rem;
  }
  .plan-choose-raven,
  .plan-choose-none {
    margin: 0 0.35rem 0.75rem;
  }
  .plan-choose-nothing {
    margin-bottom: 1rem;
  }
  .plan-choose-kept {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    color: var(--text-muted);
    font-size: 0.9rem;
  }
  .plan-choose-ways {
    display: flex;
    /* The key to the next system can name a commander: on a phone it goes
       under the other two, and a long name goes over two lines. */
    flex-wrap: wrap;
    min-width: 0;
    gap: 0.5rem;
  }
  .plan-choose-ways :global(.kit-key.main) {
    max-width: 100%;
    overflow-wrap: anywhere;
    text-align: center;
    white-space: normal;
  }
  .plan-choose-only {
    display: flex;
    margin-left: auto;
    align-items: center;
    gap: 0.6rem;
    font-size: 0.9rem;
  }
  .plan-choose-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(23rem, 100%), 1fr));
    /* A system with a plan has much more to show. Its card is as tall as two
       of the others, which close up beside it. */
    grid-auto-flow: dense;
    gap: 1rem;
  }
  .plan-choose-grid .with-plan {
    grid-row: span 2;
  }
</style>
