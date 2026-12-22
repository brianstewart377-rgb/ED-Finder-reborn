<script lang="ts">
  // The Haul page ("Haul — design", step 4): the member's unfinished builds,
  // what each still needs, and the ones they count added up together. Every
  // figure is the game's own list from the member's newest docking at the
  // site, sent by ED-Finder's EDMC plugin. The game says nothing when a site
  // is finished unless the member is docked there, so builds not read for a
  // fortnight start unticked, and the member ticks what counts.
  import { onDestroy, onMount, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import { ApiError } from '@ed-finder/api-client/core';
  import {
    Check,
    Container,
    PackageCheck,
    ShoppingCart,
    Split,
  } from '@lucide/svelte';
  import {
    getHaul,
    type CarrierLinkAnswer,
    type HaulAnswer,
    type HaulTable,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import CopyText from '$lib/components/CopyText.svelte';
  import PluginKeysPanel from '$lib/components/PluginKeysPanel.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import CarrierFitPanel from './CarrierFitPanel.svelte';
  import { carrierRoom } from './carrier-fit';
  import { carrierState } from './carrier-link';
  import CarrierPanel from './CarrierPanel.svelte';
  import { fitToWindow } from './pane-height';
  import RemoveBuild from './RemoveBuild.svelte';
  import WhereToBuy from './WhereToBuy.svelte';
  import {
    asOf,
    buildNames,
    carrierNote,
    countedIds,
    groupTick,
    carrierColumns,
    carrierLabel,
    commanderHolds,
    commanderName,
    HAULER_HOLD_T,
    holdLine,
    isCovered,
    isHauler,
    isSplit,
    onCarrier,
    isStale,
    loadChoices,
    loadSystemKey,
    newestGroup,
    percentDone,
    pluginLine,
    saveChoices,
    saveSystemKey,
    showsCarrier,
    siteType,
    STALE_AFTER_DAYS,
    systemGroups,
    togetherTable,
    tonnes,
    tripsAtHold,
    tripsText,
    type CountChoices,
  } from './haul';
  import type { HaulBuild } from '$lib/api/client';

  /** "Site, System" once both are known; otherwise whichever is. */
  function buildTitle(build: HaulBuild): string {
    if (build.site_name && build.system_name)
      return `${build.site_name}, ${build.system_name}`;
    return build.site_name ?? build.system_name ?? 'A construction site';
  }

  let {
    system = null,
    onpick,
  }: {
    /** The system number from the address (?system=), when there is one: the
     * system the page opens on instead of the one chosen last time. */
    system?: string | null;
    /** Called when the member chooses another system. */
    onpick?: (system: string) => void;
  } = $props();

  let answer = $state<HaulAnswer | null>(null);
  let loading = $state(false);
  // True from a tick (or showing other sites) until the site has added the
  // builds up again, so a table that is still the old one is not read as the
  // new total.
  let adding = $state(false);
  let notReady = $state(false);
  let problem = $state<string | null>(null);
  let chosen = $state<number | 'all'>('all');
  let wasAuthenticated = false;
  let generation = 0;
  // What the member has ticked or unticked, kept in this browser.
  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  let choices = $state<CountChoices>(loadChoices(storage));
  // When the builds were read from the site, for "not read for a fortnight".
  let now = $state(new Date());
  // The side panel that is open, if any. Where to buy is about the build being
  // looked at, or the builds being counted when none is chosen. The other two
  // stay open as builds are ticked or another is chosen.
  let panel = $state<'where' | 'fit' | 'carrier' | null>(null);
  // The sites of a carrier load, by market number, when Where to buy was
  // opened from Fill a carrier for them; null when it is about what is being
  // looked at.
  let loadMarkets = $state<number[] | null>(null);
  // What the carrier panel has been told about the Frontier links, for the
  // Carrier button, which the panel gives the focus back to.
  let link = $state<CarrierLinkAnswer | null>(null);
  let linkFailed = $state(false);
  let carrierButton = $state<HTMLButtonElement>();
  // The system being looked at: the one chosen last time, kept in this
  // browser, otherwise the one docked at most recently.
  // A system named in the address (Plan's "Open Haul" link) comes first.
  let systemKey = $state<string | null>(
    untrack(() => system) || loadSystemKey(storage),
  );

  // Once any of the member's claims is known, the site lists only the builds
  // in systems they have claimed, so everything here is theirs to list.
  const builds = $derived(answer?.builds ?? []);
  const shown = $derived(builds);
  const counted = $derived(countedIds(shown, choices, now));
  const groups = $derived(systemGroups(shown));
  const active = $derived(
    groups.find((group) => group.key === systemKey) ?? newestGroup(groups),
  );
  // The system's number, for the link to its plan: a site whose system the
  // game has not told us is grouped by name, and has no plan to open.
  const planKey = $derived(
    active && /^[0-9]{1,20}$/.test(active.key) ? active.key : null,
  );
  const note = $derived(
    answer
      ? carrierNote(
          answer.carrier_total_t,
          answer.carrier_counted_t,
          answer.carrier_total_at,
          now,
          answer.carrier_at,
        )
      : null,
  );
  const chosenBuild = $derived(
    chosen === 'all'
      ? null
      : (active?.builds.find((build) => build.market_id === chosen) ?? null),
  );
  const table = $derived<HaulTable | null>(
    chosenBuild ? chosenBuild.needs : (answer?.together ?? null),
  );
  const carrierColumn = $derived(table ? showsCarrier(table) : false);
  // Two or more carriers: a column each, headed by the commander's name.
  const splitCarriers = $derived(carrierColumns(answer?.carriers));
  // With one carrier the column has one heading, and its room goes there.
  const onlyCarrierRoom = $derived(
    answer?.carriers?.length === 1 ? carrierRoom(answer.carriers[0]) : null,
  );
  const carrierSpan = $derived(
    carrierColumn ? Math.max(1, splitCarriers.length) : 0,
  );
  // One empty cell for each carrier column, for the rows with no figures.
  const carrierSlots = $derived(
    Array.from({ length: carrierSpan }, (_, slot) => slot),
  );
  // Two or more commanders with a hold size of their own: trips are counted
  // at each one's hold instead of at the one the account has.
  const ownHolds = $derived(commanderHolds(answer?.commanders));
  // Until a carrier is known, still to buy is still needed: one column says
  // it.
  const buyColumn = $derived(carrierColumn);
  // Whether anything is left to buy of what is being looked at.
  const somethingToBuy = $derived(
    table ? table.goods.some((good) => good.to_buy > 0) : false,
  );
  // The builds Fill a carrier offers: the ones being counted in the system
  // being looked at, because a carrier is in one system.
  const fitBuilds = $derived(
    active
      ? active.builds.filter((build) => counted.includes(build.market_id))
      : [],
  );
  // The load's sites that are still listed, and what they need together.
  const loadBuilds = $derived(
    loadMarkets
      ? builds.filter((build) => loadMarkets?.includes(build.market_id))
      : [],
  );
  const loadTable = $derived(
    loadBuilds.length > 0 ? togetherTable(loadBuilds) : null,
  );
  const whereTitle = $derived(
    chosenBuild ? buildTitle(chosenBuild) : 'the builds you are counting',
  );
  // What the Where to buy panel is about.
  const whereAbout = $derived(
    loadTable
      ? loadBuilds.length === 1
        ? `A carrier load: ${buildTitle(loadBuilds[0])}`
        : `A carrier load: ${loadBuilds.length} sites`
      : chosenBuild
        ? buildTitle(chosenBuild)
        : 'Builds you are counting',
  );
  // When the plugin last reached the site, amber once it has been quiet a while.
  const plugin = $derived(pluginLine(answer?.plugin_seen_at, now));
  const hold = $derived(
    holdLine(answer?.hold_size_t, answer?.hold_size_at, ownHolds, now),
  );
  const carrier = $derived(
    carrierState(
      link,
      answer?.carrier_counted_t === null ||
        answer?.carrier_counted_t === undefined
        ? null
        : answer.carrier_at,
      linkFailed,
      now.valueOf(),
    ),
  );

  function shut(which: typeof panel): void {
    if (panel === which) panel = null;
  }

  /** The member is back from Frontier: show the carrier panel, once. The
   * words Frontier's answer left in the address go, so that loading the page
   * again does not open it again. */
  function backFromFrontier(): void {
    panel = 'carrier';
    const address = new URL(location.href);
    address.searchParams.delete('carrier');
    address.searchParams.delete('auth');
    history.replaceState(history.state, '', address);
  }

  function explain(cause: unknown): string {
    if (cause instanceof ApiError) {
      const detail =
        cause.body && typeof cause.body === 'object' && 'detail' in cause.body
          ? (cause.body as { detail: unknown }).detail
          : null;
      if (typeof detail === 'string') return detail;
      // A page in place of an answer (Cloudflare's, when the site is down):
      // say so plainly rather than show the page's text.
      return 'The site could not be reached. Try again in a minute.';
    }
    return cause instanceof Error ? cause.message : String(cause);
  }

  /** Asks the site again. A quiet one (the page doing it by itself) shows
   * nothing while it waits and says nothing when it fails: what is on screen
   * stays. */
  async function refresh(quiet = false): Promise<void> {
    const mine = ++generation;
    if (!quiet) {
      loading = true;
      problem = null;
    }
    try {
      let next = await getHaul();
      if (mine !== generation) return;
      const when = new Date();
      // Every open build is listed, but the total adds up only those that
      // count: ask again when that is fewer than all of them.
      const wanted = countedIds(next.builds, choices, when);
      if (wanted.length !== next.builds.length) {
        next = await getHaul(undefined, wanted);
        if (mine !== generation) return;
      }
      now = when;
      answer = next;
      notReady = false;
      if (
        chosen !== 'all' &&
        !next.builds.some((build) => build.market_id === chosen)
      )
        chosen = 'all';
    } catch (cause) {
      if (mine !== generation || quiet) return;
      if (cause instanceof ApiError && cause.status === 503) notReady = true;
      else problem = explain(cause);
    } finally {
      if (mine === generation) {
        // The newest question has been answered, whatever it was: an older
        // Refresh it overtook is not coming back to clear its own flag.
        adding = false;
        loading = false;
      }
    }
  }

  // While the page is open and in view it asks again every half minute, and
  // when the member comes back to it, so what the plugin has just sent shows
  // without pressing Refresh. Not while they are typing in a box.
  const AGAIN_EVERY_MS = 30_000;
  // The boxes a member types into. A tick box or a drop-down keeps the focus
  // once it has been clicked, but nothing is being typed in it: counting those
  // would stop the page asking again until the member clicked somewhere else.
  const TEXT_BOXES = new Set([
    'text',
    'search',
    'number',
    'email',
    'url',
    'tel',
    'password',
  ]);
  function typing(): boolean {
    const active = document.activeElement;
    return (
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement && TEXT_BOXES.has(active.type))
    );
  }
  function askAgain(): void {
    if (
      answer === null ||
      loading ||
      document.visibilityState !== 'visible' ||
      typing()
    )
      return;
    void refresh(true);
  }
  onMount(() => {
    const timer = setInterval(askAgain, AGAIN_EVERY_MS);
    document.addEventListener('visibilitychange', askAgain);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', askAgain);
    };
  });

  /** Ticks or unticks builds (one, or all of a system's), keeps the choice,
   * and adds up again once. */
  async function count(marketIds: number[], on: boolean): Promise<void> {
    choices = {
      ...choices,
      ...Object.fromEntries(marketIds.map((id) => [String(id), on])),
    };
    saveChoices(storage, choices);
    const mine = ++generation;
    adding = true;
    try {
      const next = await getHaul(undefined, countedIds(shown, choices, now));
      if (mine !== generation) return;
      answer = next;
      problem = null;
    } catch (cause) {
      if (mine !== generation) return;
      problem = explain(cause);
    } finally {
      if (mine === generation) {
        adding = false;
        loading = false;
      }
    }
  }

  // The panel belongs to what was being looked at: choosing another build, or
  // all of them, shuts it.
  $effect(() => {
    void chosen;
    untrack(() => shut('where'));
    loadMarkets = null;
  });

  /** Shows one system's builds, and remembers which. */
  function pickSystem(key: string): void {
    systemKey = key;
    saveSystemKey(storage, key);
    onpick?.(key);
    chosen = 'all';
  }

  $effect(() => {
    const authenticated = $auth.authenticated;
    if (!authenticated) {
      wasAuthenticated = false;
      answer = null;
      return;
    }
    if (!wasAuthenticated) {
      wasAuthenticated = true;
      void refresh();
    }
  });

  onDestroy(() => {
    generation += 1;
  });
</script>

{#if $auth.loading}
  <p role="status">Loading your account…</p>
{:else if !$auth.authenticated}
  <section class="identity-panel">
    <h2>Sign in to see your builds</h2>
    <p class="state-copy">
      Haul lists the construction sites you are working on. Use the sign-in
      button above to continue with Frontier.
    </p>
  </section>
{:else if notReady}
  <p role="status" data-testid="haul-not-ready">
    Haul is not ready on this site yet.
  </p>
{:else if answer === null}
  {#if problem}
    <p role="alert" data-testid="haul-problem">{problem}</p>
  {:else}
    <p aria-live="polite">Loading your builds…</p>
  {/if}
{:else}
  <div class="haul-bar">
    <div class="haul-status">
      <p class="state-copy">
        <span
          class="haul-plugin"
          class:haul-plugin-quiet={plugin.quiet}
          data-testid="haul-plugin-line"
          ><Term
            label="Plugin"
            help="When ED-Finder's plugin for EDMC last sent something. Haul only learns what happens while the game and EDMC are running."
          />: {plugin.text}</span
        >
        <span data-testid="haul-hold"
          ><Term label="Hold" help={hold.help} />: {hold.text}</span
        >
      </p>
      {#if builds.length > 0 && answer.claims_known === false}
        <p class="state-copy" data-testid="haul-claims-unknown">
          This list may include other commanders' sites. To fix it, press Send
          past journals in the plugin once.
        </p>
      {/if}
    </div>
    <div class="haul-bar-actions">
      {#if builds.length > 0}
        <button
          type="button"
          class="primary-button haul-bar-button"
          aria-expanded={panel === 'where'}
          aria-label={`Where to buy for ${whereTitle}`}
          title={somethingToBuy
            ? `Where to buy what ${chosenBuild ? 'this build' : 'the builds you are counting'} still need${chosenBuild ? 's' : ''}`
            : 'Nothing is left to buy'}
          disabled={!somethingToBuy}
          onclick={() => {
            loadMarkets = null;
            panel = 'where';
          }}
          data-testid="haul-where-open"
        >
          <ShoppingCart size={18} aria-hidden="true" />
          Where to buy
        </button>
        <button
          type="button"
          class="secondary-button haul-bar-button"
          aria-expanded={panel === 'fit'}
          title="Which whole sites one load of a carrier could finish"
          onclick={() => (panel = 'fit')}
          data-testid="haul-fit-open"
        >
          <PackageCheck size={18} aria-hidden="true" />
          Fill a carrier
        </button>
        <button
          type="button"
          class="secondary-button haul-bar-button"
          class:haul-carrier-needs-you={carrier.needsYou}
          aria-expanded={panel === 'carrier'}
          bind:this={carrierButton}
          onclick={() => (panel = 'carrier')}
          data-testid="haul-carrier-open"
        >
          <Container size={18} aria-hidden="true" />
          Carrier: {carrier.text}
        </button>
      {/if}
      <button
        type="button"
        class="secondary-button"
        onclick={() => void refresh()}
        disabled={loading}
        data-testid="haul-refresh">{loading ? 'Refreshing…' : 'Refresh'}</button
      >
    </div>
  </div>
  {#if problem}
    <p role="alert" data-testid="haul-problem">{problem}</p>
  {/if}
  {#if builds.length === 0}
    <section class="identity-panel" data-testid="haul-empty">
      {#if answer?.claims_known}
        <h2>No builds in your systems</h2>
        <p class="state-copy" data-testid="haul-empty-claimed">
          Haul lists the construction sites in the systems you have claimed, and
          it has read none there that is still being built. Dock at one of your
          sites while ED-Finder's plugin for EDMC is running and it will be
          listed. Sites in other commanders' systems are not.
        </p>
      {:else}
        <h2>No builds yet</h2>
        <p class="state-copy">
          Haul lists the construction sites you dock at while ED-Finder's plugin
          for EDMC is running. Set it up below, then dock at a site, or press
          Send past journals in the plugin's settings.
        </p>
      {/if}
    </section>
    <PluginKeysPanel />
  {:else}
    <div class="haul-layout" {@attach fitToWindow}>
      <nav class="haul-builds" aria-label="Your builds">
        {#if groups.length > 1}
          <label class="haul-system-pick">
            <span>System</span>
            <select
              onchange={(event) => pickSystem(event.currentTarget.value)}
              data-testid="haul-system-select"
            >
              {#each groups as group (group.key)}
                {@const on = group.builds.filter((build) =>
                  counted.includes(build.market_id),
                ).length}
                <!-- Says which systems have builds in the total, so nobody
                     has to open each one to find a tick. -->
                <option value={group.key} selected={group.key === active?.key}
                  >{group.name}{on > 0 ? ` (${on} counted)` : ''}</option
                >
              {/each}
            </select>
          </label>
        {/if}
        {#if planKey}
          <a
            class="haul-plan-link"
            href={resolve(`/build/plan?system=${planKey}`)}
            data-testid="haul-open-plan">Open the plan for this system</a
          >
        {/if}
        <ul>
          <li>
            <button
              type="button"
              class="haul-build"
              aria-pressed={chosen === 'all'}
              onclick={() => (chosen = 'all')}
              data-testid="haul-all"
            >
              <strong>Builds you are counting</strong>
              <span
                >{counted.length} of {shown.length === 1
                  ? '1 build'
                  : `${shown.length} builds`}
                · {tonnes(answer.together.left_t)} still to deliver</span
              >
            </button>
          </li>
          {#each active ? [active] : [] as group (group.key)}
            {@const tick = groupTick(group, counted)}
            {@const on = group.builds.filter((build) =>
              counted.includes(build.market_id),
            ).length}
            {@const systemName = group.builds[0]?.system_name ?? null}
            <li class="haul-system" data-testid={`haul-system-${group.key}`}>
              <label class="haul-system-count">
                <span>
                  <!-- One press copies the name for the galaxy map; it does
                       not tick the box this label belongs to. -->
                  <strong>{group.name}</strong>{#if systemName}<CopyText
                      text={systemName}
                    />{/if}
                  <small
                    >{on} of {group.builds.length === 1
                      ? '1 build'
                      : `${group.builds.length} builds`} counted</small
                  >
                </span>
                <input
                  type="checkbox"
                  checked={tick === 'all'}
                  indeterminate={tick === 'some'}
                  onchange={(event) =>
                    void count(
                      group.builds.map((build) => build.market_id),
                      event.currentTarget.checked,
                    )}
                  data-testid={`haul-count-system-${group.key}`}
                />
                <span class="sr-only"
                  >Count all {group.builds.length === 1
                    ? '1 build'
                    : `${group.builds.length} builds`} in {group.name} in the total</span
                >
              </label>
              <ul class="haul-system-builds">
                {#each group.builds as build (build.market_id)}
                  {@const names = buildNames(build)}
                  <li class="haul-row">
                    <label class="haul-count">
                      <input
                        type="checkbox"
                        checked={counted.includes(build.market_id)}
                        onchange={(event) =>
                          void count(
                            [build.market_id],
                            event.currentTarget.checked,
                          )}
                        data-testid={`haul-count-${build.market_id}`}
                      />
                      <span class="sr-only"
                        >Count {names.site} in the total</span
                      >
                    </label>
                    <button
                      type="button"
                      class="haul-build"
                      aria-pressed={chosen === build.market_id}
                      onclick={() => (chosen = build.market_id)}
                      data-testid={`haul-build-${build.market_id}`}
                    >
                      <strong>{names.site}</strong>
                      {#if siteType(build.site_type)}<span
                          >{siteType(build.site_type)}</span
                        >{/if}
                      <span class="haul-progress">
                        <meter
                          min="0"
                          max="100"
                          value={percentDone(build.progress)}
                          aria-label={`${names.site}: share done`}
                        ></meter>
                        {percentDone(build.progress)}% done · {tonnes(
                          build.needs.left_t,
                        )} still to deliver
                      </span>
                      <small>{asOf(build.read_at)}</small>
                      {#if isStale(build.read_at, now)}
                        <small class="haul-stale" data-testid="haul-stale"
                          >Not read for over {STALE_AFTER_DAYS} days: it may be finished.</small
                        >
                      {/if}
                    </button>
                    <!-- For a site demolished in the game: on its own card,
                         where the member sees it, and not inside the card's
                         button. -->
                    <RemoveBuild
                      marketId={build.market_id}
                      title={names.site}
                      onremoved={() => refresh()}
                    />
                  </li>
                {/each}
              </ul>
            </li>
          {/each}
        </ul>
      </nav>
      {#if table}
        <section class="haul-needs" aria-labelledby="haul-needs-heading">
          <h2 id="haul-needs-heading">
            {chosenBuild
              ? buildTitle(chosenBuild)
              : 'Builds you are counting'}{#if chosenBuild?.system_name}<CopyText
                text={chosenBuild.system_name}
              />{/if}
          </h2>
          <p class="state-copy">
            {#if chosenBuild}
              The game's own list from your last docking there, {asOf(
                chosenBuild.read_at,
              )}.
            {:else}
              The builds you have ticked on the left, added up. What is on your
              carrier is counted once.
            {/if}
          </p>
          {#if table.goods.length === 0}
            <p class="state-copy" data-testid="haul-nothing-to-add">
              {#if !chosenBuild && counted.length === 0}
                No build is ticked. Tick the builds on the left to add them up.
              {:else if adding && !chosenBuild}
                Adding up…
              {:else}
                Nothing more is needed.
              {/if}
            </p>
          {:else}
            <div class="haul-table-scroll">
              <table class="haul-table" data-testid="haul-table">
                <thead>
                  <tr>
                    <th scope="col" class="haul-head-plain">Good</th>
                    <th scope="col" class="haul-head-plain">Still to deliver</th
                    >
                    {#if carrierColumn && splitCarriers.length > 0}
                      {#each splitCarriers as one, index (one.carrier_id)}
                        {@const room = carrierRoom(one)}
                        <th
                          scope="col"
                          class="haul-carrier-head"
                          data-testid="haul-carrier-head"
                          >{carrierLabel(
                            one,
                            index,
                          )}{#if one.commander_name && one.callsign}<span
                              class="haul-carrier-sub">{one.callsign}</span
                            >{/if}{#if room !== null}<span
                              class="haul-carrier-room"
                              data-testid="haul-carrier-room"
                              >{tonnes(room)} free</span
                            >{/if}</th
                        >
                      {/each}
                    {:else if carrierColumn}<th
                        scope="col"
                        class:haul-head-plain={onlyCarrierRoom === null}
                        class:haul-carrier-head={onlyCarrierRoom !== null}
                        >On your carrier{#if onlyCarrierRoom !== null}<span
                            class="haul-carrier-room"
                            data-testid="haul-carrier-room"
                            >{tonnes(onlyCarrierRoom)} free</span
                          >{/if}</th
                      >{/if}
                    {#if buyColumn}<th scope="col" class="haul-head-plain"
                        >Still to buy</th
                      >{/if}
                  </tr>
                </thead>
                <tbody>
                  {#each table.goods as good (good.symbol)}
                    <tr
                      class:haul-row-covered={isCovered(good) &&
                        !isSplit(good, splitCarriers)}
                      class:haul-row-split={isSplit(good, splitCarriers)}
                    >
                      <th scope="row"
                        >{good.name ??
                          good.symbol}{#if isSplit(good, splitCarriers)}<span
                            class="haul-mark haul-mark-split"
                            data-testid="haul-split-mark"
                            ><Split size={14} aria-hidden="true" />Split</span
                          >{:else if isCovered(good)}<span
                            class="haul-mark haul-mark-covered"
                            ><Check size={14} aria-hidden="true" />Covered</span
                          >{/if}</th
                      >
                      <td class="haul-cell-needed" data-label="Still to deliver"
                        >{tonnes(good.left)}</td
                      >
                      {#if carrierColumn && splitCarriers.length > 0}
                        {#each splitCarriers as one, index (one.carrier_id)}
                          <td
                            class="haul-cell-carrier"
                            class:haul-cell-none={onCarrier(good, one) === 0}
                            data-label={carrierLabel(one, index)}
                            data-testid="haul-carrier-cell"
                            >{tonnes(onCarrier(good, one))}</td
                          >
                        {/each}
                      {:else if carrierColumn}<td
                          class="haul-cell-carrier"
                          class:haul-cell-none={(good.carrier ?? 0) === 0}
                          data-label="On your carrier"
                          >{tonnes(good.carrier ?? 0)}</td
                        >{/if}
                      {#if buyColumn}<td
                          class="haul-cell-buy"
                          data-label="Still to buy">{tonnes(good.to_buy)}</td
                        >{/if}
                    </tr>
                  {/each}
                  {#each table.delivered ?? [] as good (good.symbol)}
                    <tr
                      class="haul-row-delivered"
                      data-testid="haul-delivered-row"
                    >
                      <th scope="row"
                        >{good.name ?? good.symbol}<span
                          class="haul-mark haul-mark-delivered"
                          ><Check size={14} aria-hidden="true" />Delivered</span
                        ></th
                      >
                      <td class="haul-cell-needed" data-label="Still to deliver"
                        >{tonnes(0)}</td
                      >
                      {#each carrierSlots as slot (slot)}<td></td>{/each}
                      {#if buyColumn}<td></td>{/if}
                    </tr>
                  {/each}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Total</th>
                    <td
                      class="haul-cell-needed"
                      data-label="Still to deliver"
                      data-testid="haul-left-total">{tonnes(table.left_t)}</td
                    >
                    {#each carrierSlots as slot (slot)}<td></td>{/each}
                    {#if buyColumn}<td
                        class="haul-cell-buy"
                        data-label="Still to buy"
                        data-testid="haul-buy-total"
                        >{tonnes(table.to_buy_t)}</td
                      >{/if}
                  </tr>
                </tfoot>
              </table>
            </div>
            {#if table.goods.some(isCovered) || (table.delivered?.length ?? 0) > 0}
              <p class="state-copy haul-legend" data-testid="haul-legend">
                {#if table.goods.some((good) => isCovered(good) && !isSplit(good, splitCarriers))}<span
                    class="haul-mark haul-mark-covered">Covered</span
                  >
                  your carrier already holds all that is left.{/if}
                {#if table.goods.some( (good) => isSplit(good, splitCarriers) )}<span
                    class="haul-mark haul-mark-split">Split</span
                  >
                  no one carrier holds all of it, but your carriers together do.{/if}
                {#if (table.delivered?.length ?? 0) > 0}<span
                    class="haul-mark haul-mark-delivered">Delivered</span
                  >
                  the site has all of it, so the row is struck through.{/if}
              </p>
            {/if}
            <p class="state-copy" data-testid="haul-trips">
              {#if ownHolds.length > 0}
                {#each ownHolds as one, index (index)}
                  {@const count = tripsAtHold(table.left_t, one.hold_size_t)}
                  {#if !isHauler(one.hold_size_t)}<span
                      class="haul-own-trips"
                      data-testid="haul-own-trips"
                      >{commanderName(one)}: no trips counted yet, as only a {tonnes(
                        one.hold_size_t,
                      )} ship has been seen. Press Send past journals in the plugin,
                      or fly a ship with a hold of {tonnes(HAULER_HOLD_T)} or more.{index <
                      ownHolds.length - 1
                        ? ' '
                        : ''}</span
                    >{:else if count !== null}<span
                      class="haul-own-trips"
                      data-testid="haul-own-trips"
                      >Carried by {commanderName(one)} alone: about {tripsText(
                        count,
                      )} (hold {tonnes(one.hold_size_t)}).{index <
                      ownHolds.length - 1
                        ? ' '
                        : ''}</span
                    >{/if}
                {/each}
              {:else if table.trips !== null && table.trips !== undefined && answer.hold_size_t}
                About {tripsText(table.trips)} at your hold of {tonnes(
                  answer.hold_size_t,
                )}.
              {:else}
                To see trips, fly a cargo ship with EDMC running.
              {/if}
            </p>
          {/if}
          {#if note || (!carrierColumn && table.goods.length > 0)}
            <p class="state-copy" data-testid="haul-carrier-note">
              {note ?? "Your carrier's goods are not counted yet."}
              {#if !carrierColumn}
                <button
                  type="button"
                  class="haul-text-button"
                  onclick={() => (panel = 'carrier')}
                  data-testid="haul-carrier-set-up">Set up your carrier</button
                >
              {/if}
            </p>
          {/if}
        </section>
      {/if}
    </div>
    <SidePanel
      id="haul-where-panel"
      heading="Where to buy"
      subtitle={whereAbout}
      label={`Where to buy for ${whereAbout}`}
      width="wide"
      open={panel === 'where'}
      onclose={() => shut('where')}
    >
      {#if loadTable}
        <!-- Opened from Fill a carrier: the sites of the load alone. -->
        {#if loadTable.to_buy_t === 0}
          <p class="state-copy" data-testid="haul-where-load-nothing">
            Nothing to buy for this load: your carriers already have what {loadBuilds.length ===
            1
              ? 'this site still needs'
              : 'these sites still need'}.
          </p>
        {:else}
          <p class="state-copy" data-testid="haul-where-load-note">
            For {loadBuilds.length === 1
              ? 'the site'
              : `the ${loadBuilds.length} sites`} in the load: {loadBuilds
              .map((build) => buildNames(build).site)
              .join(', ')}. What all your carriers already have is taken off.
          </p>
          {#key loadBuilds.map((build) => build.market_id).join(',')}
            <WhereToBuy
              marketId={null}
              needs={loadTable}
              counted={loadBuilds.map((build) => build.market_id)}
              memory="load"
            />
          {/key}
        {/if}
      {:else if table && somethingToBuy}
        {#key chosenBuild ? chosenBuild.market_id : 'together'}
          <WhereToBuy
            marketId={chosenBuild ? chosenBuild.market_id : null}
            needs={table}
            {counted}
          />
        {/key}
      {:else}
        <p class="state-copy">Nothing is left to buy.</p>
      {/if}
    </SidePanel>
    <SidePanel
      id="haul-fit-panel"
      heading="Fill a carrier"
      subtitle={active
        ? `${active.name}: the builds you are counting`
        : 'The builds you are counting'}
      width="wide"
      open={panel === 'fit'}
      onclose={() => shut('fit')}
    >
      <CarrierFitPanel
        builds={fitBuilds}
        carriers={answer.carriers ?? []}
        carrierAt={answer.carrier_at}
        systemName={active?.name ?? 'this system'}
        onwhere={(markets) => {
          loadMarkets = markets;
          panel = 'where';
        }}
      />
    </SidePanel>
    <!-- Made before it is opened: what the Carrier button says is asked for
         in it. -->
    <SidePanel
      id="haul-carrier-panel"
      heading="Your carrier"
      subtitle="Tell Haul what is on it. Any one of these is enough."
      early
      trigger={carrierButton}
      open={panel === 'carrier'}
      onclose={() => shut('carrier')}
    >
      <CarrierPanel
        goods={table?.goods ?? []}
        seen={answer.carrier_total_t !== null &&
          answer.carrier_total_t !== undefined}
        bind:link
        bind:failed={linkFailed}
        onreturned={backFromFrontier}
        onsaved={() => refresh()}
      />
    </SidePanel>
    <details class="haul-setup" data-testid="haul-setup">
      <summary>The EDMC plugin: download it, and your keys</summary>
      <PluginKeysPanel />
    </details>
  {/if}
{/if}

<style>
  .haul-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 1rem;
  }
  .haul-bar-actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .haul-bar-button {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
  }
  /* One commander's trips: side by side when there is room, and one under
     the other when there is not. */
  .haul-own-trips {
    display: inline-block;
    margin-right: 0.75rem;
  }
  /* The buttons have the room they need first: the words can wrap. */
  .haul-status {
    display: grid;
    flex: 1 1 20rem;
    gap: 0.35rem;
    font-size: 0.9rem;
  }
  .haul-status p {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem 1.5rem;
    margin: 0;
  }
  /* More than the edge: it says "needs you" too. */
  .haul-bar .haul-carrier-needs-you {
    border-color: var(--warn);
    color: var(--warn);
  }
  .haul-text-button {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .haul-text-button:hover,
  .haul-text-button:focus-visible {
    color: var(--neon-hi);
  }
  .haul-setup {
    margin-block: 1.5rem 1rem;
  }
  .haul-setup summary {
    cursor: pointer;
    color: var(--accent);
    margin-bottom: 0.5rem;
  }
  .haul-system-pick {
    display: grid;
    gap: 0.25rem;
    margin-bottom: 0.6rem;
  }
  .haul-system-pick span {
    color: var(--text-dim);
    font-size: 0.8rem;
    text-transform: uppercase;
  }
  .haul-system-pick select {
    width: 100%;
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel);
    color: var(--text);
    font: inherit;
  }
  /* The navigation's own link colour is dim grey; this one has to read as a link. */
  .haul-plan-link {
    display: block;
    margin: 0.2rem 0 0.9rem;
    color: var(--neon);
    font-size: 0.9rem;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .haul-plan-link:hover,
  .haul-plan-link:focus-visible {
    color: var(--neon-hi);
  }
  .haul-layout {
    display: grid;
    grid-template-columns: minmax(15rem, 19rem) minmax(0, 1fr);
    gap: 1.5rem;
    align-items: start;
  }
  /* At a desk the list of builds keeps its place while the goods table
     scrolls with the page, and scrolls on its own when it is longer than the
     part of the window it is in (pane-height.ts sets that height). Before,
     the two could only be scrolled together: the builds at the foot of a long
     list and the goods at the foot of a long table were never on the screen
     at once. The padding is room for a card's focus ring, which a scrolling
     box would cut off. */
  @media (min-width: 761px) {
    .haul-builds {
      position: sticky;
      top: 12px;
      max-height: var(--haul-pane-h, calc(100vh - 24px));
      overflow-y: auto;
      scrollbar-gutter: stable;
      scrollbar-width: thin;
      scrollbar-color: var(--line-strong) transparent;
      margin: -0.3rem 0 0 -0.3rem;
      padding: 0.3rem 0.45rem 0.3rem 0.3rem;
    }
  }
  .haul-builds ul {
    display: grid;
    gap: 0.6rem;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .haul-row {
    position: relative;
  }
  .haul-row .haul-build {
    padding-right: 2.75rem;
  }
  .haul-system {
    display: grid;
    gap: 0.5rem;
    padding: 0.5rem;
    border: 1px solid var(--line);
    border-radius: 0.5rem;
  }
  .haul-system-builds {
    display: grid;
    gap: 0.5rem;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .haul-system-count {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.2rem 0.4rem;
    cursor: pointer;
  }
  .haul-system-count small {
    display: block;
    color: var(--text-muted);
  }
  .haul-system-count input {
    width: 1.1rem;
    height: 1.1rem;
    cursor: pointer;
  }
  .haul-count {
    position: absolute;
    top: 0.75rem;
    right: 0.9rem;
    display: flex;
    cursor: pointer;
  }
  .haul-count input {
    width: 1.1rem;
    height: 1.1rem;
    cursor: pointer;
  }
  .haul-stale {
    color: var(--warn, var(--text-muted));
  }
  .haul-plugin-quiet {
    color: var(--warn, var(--text-muted));
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  .haul-build {
    display: grid;
    gap: 0.25rem;
    width: 100%;
    padding: 0.8rem 1rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel);
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .haul-build[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--panel-raised);
  }
  .haul-build span,
  .haul-build small {
    color: var(--text-muted);
  }
  .haul-progress {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .haul-progress meter {
    width: 5rem;
  }
  .haul-needs h2 {
    margin: 0 0 0.25rem;
    font-size: clamp(1.2rem, 2.2vw, 1.8rem);
  }
  .haul-table-scroll {
    overflow-x: auto;
  }
  .haul-table {
    width: 100%;
    border-collapse: collapse;
  }
  .haul-table th,
  .haul-table td {
    padding: 0.45rem 0.6rem;
    border-bottom: 1px solid var(--line);
    text-align: right;
    white-space: nowrap;
  }
  .haul-table th[scope='row'],
  .haul-table thead th:first-child {
    text-align: left;
  }
  .haul-table thead th {
    color: var(--text-dim);
    font-size: 0.8rem;
    text-transform: uppercase;
    /* A heading may wrap (a commander's name, "Still to deliver") so that a table
       with a column for each carrier fits beside the list of builds. */
    white-space: normal;
    vertical-align: bottom;
  }
  .haul-mark {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    margin-inline: 0.5rem 0;
    padding: 0.05rem 0.5rem;
    border-radius: 6px;
    font-size: 0.75rem;
    font-weight: 600;
    text-decoration: none;
  }
  .haul-legend .haul-mark {
    margin-inline: 0 0.25rem;
  }
  .haul-mark-covered {
    color: var(--ok);
    background: color-mix(in srgb, var(--ok) 14%, transparent);
  }
  .haul-mark-delivered {
    color: var(--text-muted);
    background: color-mix(in srgb, var(--text-muted) 16%, transparent);
  }
  .haul-mark-split {
    color: var(--warn, var(--text-muted));
    background: color-mix(
      in srgb,
      var(--warn, var(--text-muted)) 14%,
      transparent
    );
  }
  .haul-row-split th[scope='row'] {
    box-shadow: inset 3px 0 0 var(--warn, var(--text-muted));
  }
  .haul-carrier-sub {
    display: block;
    font-weight: 400;
    font-size: 0.8em;
    color: var(--text-muted);
  }
  /* The room a carrier has left: a figure with a unit, so it keeps its
     lower-case "t" instead of the heading's capitals. */
  .haul-carrier-room {
    display: block;
    font-weight: 600;
    font-size: 0.9em;
    text-transform: none;
    color: var(--text-muted);
  }
  .haul-row-covered th[scope='row'] {
    box-shadow: inset 3px 0 0 var(--ok);
  }
  .haul-row-delivered th,
  .haul-row-delivered td {
    color: var(--text-muted);
    text-decoration: line-through;
  }
  .haul-table tfoot th,
  .haul-table tfoot td {
    font-weight: 700;
    border-bottom: none;
  }
  /* On a phone six columns do not fit, and "Still to buy" was the one pushed
     off the side. So each good becomes a card: its name, then its figures
     three to a line, each under its column's name (the cell's data-label),
     with "Still to buy" second instead of last. A carrier or a hold with
     none of the good is left out of its card, so most cards are two lines.
     The table's own headings are put away, except the carriers', which say
     whose each is and its room. */
  @media (max-width: 640px) {
    .haul-table,
    .haul-table thead,
    .haul-table tbody,
    .haul-table tfoot {
      display: block;
    }
    .haul-table thead tr {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
      padding-bottom: 0.5rem;
    }
    .haul-table thead th.haul-head-plain {
      display: none;
    }
    .haul-table thead th {
      flex: 1 1 8rem;
      padding: 0.4rem 0.6rem;
      border: 1px solid var(--line);
      border-radius: var(--radius-sm);
      text-align: left;
    }
    .haul-table tbody tr,
    .haul-table tfoot tr {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.3rem 0.6rem;
      padding: 0.6rem 0 0.6rem 0.6rem;
      border-bottom: 1px solid var(--line);
    }
    .haul-table tfoot tr {
      border-bottom: none;
    }
    .haul-table tbody th,
    .haul-table tbody td,
    .haul-table tfoot th,
    .haul-table tfoot td {
      padding: 0;
      border-bottom: none;
      text-align: left;
      white-space: normal;
    }
    .haul-table th[scope='row'] {
      grid-column: 1 / -1;
    }
    .haul-table td[data-label]::before {
      content: attr(data-label);
      display: block;
      color: var(--text-dim);
      font-size: 0.72rem;
      font-weight: 400;
      line-height: 1.25;
      overflow-wrap: anywhere;
    }
    /* The name on top and the figure at the foot, so figures line up when
       one name takes two lines. */
    .haul-table tbody td,
    .haul-table tfoot td {
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .haul-table td:empty,
    .haul-table td.haul-cell-none,
    .haul-table .haul-row-delivered td {
      display: none;
    }
    .haul-cell-needed {
      order: 1;
    }
    .haul-cell-buy {
      order: 2;
      font-weight: 700;
    }
    .haul-cell-carrier {
      order: 4;
    }
    /* The mark down the side belongs to the whole card now. */
    .haul-row-covered th[scope='row'],
    .haul-row-split th[scope='row'] {
      box-shadow: none;
    }
    .haul-table tr.haul-row-covered {
      box-shadow: inset 3px 0 0 var(--ok);
    }
    .haul-table tr.haul-row-split {
      box-shadow: inset 3px 0 0 var(--warn, var(--text-muted));
    }
  }
  @media (max-width: 760px) {
    .haul-table th,
    .haul-table td {
      padding: 0.45rem 0.35rem;
    }
    .haul-table th[scope='row'] {
      white-space: normal;
    }
    .haul-layout {
      grid-template-columns: minmax(0, 1fr);
    }
    .haul-bar {
      flex-direction: column;
      align-items: flex-start;
    }
    .haul-status {
      flex: none;
    }
  }
</style>
