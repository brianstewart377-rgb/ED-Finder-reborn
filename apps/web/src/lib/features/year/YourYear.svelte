<script lang="ts">
  // "Your 2026": a year of the member's own, or a month of it, to look back on.
  // How far, what they were first at, the best day, the farthest place, the life
  // they sampled and what they built. The site works it out from their journals
  // (apps/api/src/edfinder_api/journal/year.py) and keeps it for the day.
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { ApiError } from '@ed-finder/api-client/core';
  import { createQuery } from '@tanstack/svelte-query';
  import { getYear } from '$lib/api/client';
  import { goesWith } from '$lib/api/pulse';
  import { queryKeys } from '$lib/api/query';
  import { signInEnded } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import CopyText from '$lib/components/CopyText.svelte';
  import BigNumber from '$lib/components/kit/BigNumber.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import Select from '$lib/components/kit/Select.svelte';
  import SiteAway from '$lib/components/SiteAway.svelte';
  import CommanderSwitch from '$lib/features/build/CommanderSwitch.svelte';
  import { pickedCommander } from '$lib/features/build/commanders';
  import { counted, credits } from '$lib/features/exobiology/my-samples';
  import { timeZone } from '$lib/features/map/flight-log.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import { commanderShown } from '$lib/persistence/stores';
  import { figure } from '$lib/words/figures';
  import KeepPicture from './KeepPicture.svelte';
  import { yearToLookBackOn } from './look-back';
  import {
    askedFor,
    factsLine,
    figuresOf,
    howFar,
    periodChoices,
    periodName,
    weekday,
  } from './year';
  import type { Mark } from './year-map';
  import YearBuilt from './YearBuilt.svelte';
  import YearLife from './YearLife.svelte';
  import YearMap from './YearMap.svelte';

  let { asked: address = null }: { asked?: string | null } = $props();

  commanderShown.hydrate();
  const account = $derived(
    $auth.authenticated ? ($auth.user?.account_id ?? null) : null,
  );
  const period = $derived(askedFor(address) ?? yearToLookBackOn(new Date()));
  /** The member's commanders are known from the first answer on. */
  let commanders = $state.raw<
    { commander_id: string; journal_fid: string; commander_name: string }[]
  >([]);
  const picked = $derived(pickedCommander($commanderShown.value, commanders));
  const whose = $derived(
    commanders.find((one) => one.journal_fid === picked?.journal_fid)
      ?.commander_id ?? null,
  );
  const answer = createQuery(() => {
    const [of, one] = [period, whose];
    return {
      queryKey: [...queryKeys.auth(), account, 'year', of, one] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getYear(of, one, timeZone(), signal),
      enabled: account !== null,
      // The site has it in memory, and knows when it has to be read again: so it
      // is asked at every visit, as after an upload on the Account page.
      staleTime: 0,
      ...goesWith({ flown: 120, haul: 600 }),
      refetchOnWindowFocus: false,
      retry: 0,
    };
  });
  /** After any trouble but a sign-in that ended, what there was stays. */
  const told = $derived(
    account && !signInEnded(answer.error) ? answer.data : undefined,
  );
  /** More lines than the site adds up: another try would not help. */
  const tooMuch = $derived(
    answer.error instanceof ApiError && answer.error.status === 422,
  );
  $effect(() => {
    if (told)
      commanders = told.commanders.flatMap(({ journal_fid: fid, ...one }) =>
        fid
          ? [
              {
                commander_id: one.commander_id,
                journal_fid: fid,
                commander_name: one.name,
              },
            ]
          : [],
      );
  });

  let keeping = $state(false);
  const something = $derived(Boolean(told?.first_day));
  const figures = $derived(told ? figuresOf(told) : []);
  const best = $derived(told?.best_day ?? null);
  const far = $derived(told?.farthest ?? null);
  const paid = $derived(told ? told.sold_samples_cr + told.sold_scans_cr : 0);
  /** "1,200 M for samples, 300 M for scans"; of one alone, what it was for. */
  const paidFor = $derived.by(() => {
    const parts = [
      [told?.sold_samples_cr ?? 0, 'for samples'],
      [told?.sold_scans_cr ?? 0, 'for scans'],
    ].filter(([amount]) => amount) as [number, string][];
    return parts.length === 1
      ? `F${parts[0][1].slice(1)}`
      : parts.map(([amount, what]) => `${credits(amount)} ${what}`).join(', ');
  });
  const marks = $derived<readonly Mark[]>(
    far ? [{ x: far.x, z: far.z, text: far.system_name }] : [],
  );
  function choose(value: string): void {
    keeping = false;
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved, with the period after it
    void goto(`${resolve('/year')}?of=${value}`, {
      keepFocus: true,
      noScroll: true,
    });
  }
</script>

<PageHeader
  title={`Your ${periodName(period)}`}
  facts={told ? factsLine(told) : ''}
>
  {#snippet switches()}
    {#if told}
      <CommanderSwitch {commanders} label="Whose year to show" />
      <div class="when">
        <Select
          label="Year or month"
          options={periodChoices(told.periods, period)}
          bind:value={() => period, choose}
        />
      </div>
    {/if}
  {/snippet}
  {#snippet actions()}
    {#if something}
      <Key kind="main" onclick={() => (keeping = true)}>A picture to keep</Key>
    {/if}
  {/snippet}
</PageHeader>

{#if !account && $auth.error}
  <SiteAway />
{:else if !$auth.loading && !account}
  <Nothing title="Sign in to see your year">
    It is made from your own journals and your builds, and only you see it. Use
    the sign-in button above to continue with Frontier.
  </Nothing>
{:else if answer.isError && !told}
  {#snippet again()}<Key kind="main" onclick={() => void answer.refetch()}
      >Try again</Key
    >{/snippet}
  <Nothing
    trouble
    title="Your year could not be read"
    keys={signInEnded(answer.error) || tooMuch ? undefined : again}
  >
    {signInEnded(answer.error)
      ? 'Sign in again to see it.'
      : tooMuch
        ? 'One of its months has more lines than ED-Finder adds up at once.'
        : 'ED-Finder could not add it up right now.'}
  </Nothing>
{:else if !told}
  <Panel>
    <p role="status">
      Adding up your {periodName(period)}. The first time each day this can take
      half a minute.
    </p>
  </Panel>
{:else if !something}
  <Nothing title={`Nothing of ${periodName(period)} here`}>
    Your journals on ED-Finder have no flying in it. You can upload older ones
    on your Account page.
    {#snippet keys()}<Key href={resolve('/account')}>Account</Key>{/snippet}
  </Nothing>
{:else}
  <div class="top">
    <Panel class="map" data-testid="year-map"><YearMap {told} {marks} /></Panel>
    <div class="figures" data-testid="year-figures">
      <div class="lead">
        <BigNumber
          label="Light years"
          value={told.light_years}
          format={(value) => figure(value)}
          note={howFar(told.light_years) ?? undefined}
        />
      </div>
      {#each figures as one (one.label)}
        <BigNumber
          label={one.label}
          value={one.value}
          format={(value) => figure(value)}
          note={one.note}
        />
      {/each}
    </div>
  </div>

  <div class="cards">
    {#if best}
      <Panel title="Your best day" data-testid="year-best">
        <p class="lead-line">{weekday(best.day)}</p>
        <p>
          {best.samples
            ? `${counted(best.samples, 'sample')} worth ${credits(best.worth_cr)}`
            : `${figure(best.light_years)} light years in ${counted(best.jumps, 'jump')}`}
        </p>
        <Key href={mapHref(null, best.day)}>See that day</Key>
      </Panel>
    {/if}
    {#if far}
      <Panel title="The farthest place" data-testid="year-far">
        <p class="lead-line">
          {far.system_name}<CopyText text={far.system_name} />
        </p>
        <p>{figure(far.light_years)} ly from Sol, on {weekday(far.day)}</p>
        <Key href={mapHref(far.system_id64)}>Show on map</Key>
      </Panel>
    {/if}
    {#if paid}
      <Panel title="What it paid" data-testid="year-paid">
        <p class="lead-line">{credits(paid)}</p>
        <p>
          {paidFor}. Only you see this.
        </p>
      </Panel>
    {/if}
  </div>

  <div class={['below', { both: told.life.length && told.built?.builds }]}>
    {#if told.life.length}<YearLife life={told.life} />{/if}
    {#if told.built?.builds}<YearBuilt
        built={told.built}
        period={periodName(told.period)}
      />{/if}
  </div>

  <p class="from">
    From the journals ED-Finder has of these days. Flights whose journals never
    reached it are missing. You can add them on your <a
      href={resolve('/account')}>Account</a
    > page.
  </p>
  <KeepPicture
    {told}
    {marks}
    open={keeping}
    onclose={() => (keeping = false)}
  />
{/if}

<style>
  .when {
    min-width: 11rem;
  }
  /* What it is stands before the box, where there is room: the box is in line
     with the keys. */
  @media (width > 62.5rem) {
    .when :global(.kit-field) {
      grid-template-columns: auto minmax(9rem, 1fr);
      align-items: center;
      gap: 0.6rem;
    }
  }
  .top {
    display: grid;
    grid-template-columns: minmax(0, 1.75fr) minmax(19rem, 1fr);
    gap: 1rem;
  }
  .top :global(.map) {
    display: flex;
    flex-direction: column;
    padding: 0.7rem;
  }
  .top :global(.map > figure) {
    flex: 1 1 auto;
  }
  .figures {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-content: stretch;
    gap: 0.8rem;
    --big-number-size: clamp(2rem, 2.7vw, 2.8rem);
  }
  .figures :global(.kit-big-number) {
    align-content: center;
  }
  /* An odd one out has the whole row, and leaves no hole. */
  .figures > :global(.kit-big-number:last-child:nth-child(even)) {
    grid-column: 1 / -1;
  }
  .lead {
    display: grid;
    grid-column: 1 / -1;
    --big-number-size: clamp(3.2rem, 5vw, 5rem);
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr));
    gap: 1rem;
    margin-top: 1rem;
  }
  .cards p {
    margin: 0 0 0.8rem;
  }
  .cards .lead-line {
    margin-bottom: 0.3rem;
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.6rem;
    font-weight: 700;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }
  .below {
    display: grid;
    gap: 1rem;
    align-items: start;
    margin-top: 1rem;
  }
  .both {
    grid-template-columns: minmax(0, 1.75fr) minmax(19rem, 1fr);
  }
  .from {
    margin: 1rem 0.35rem 0;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  @media (max-width: 60rem) {
    .top,
    .both {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
