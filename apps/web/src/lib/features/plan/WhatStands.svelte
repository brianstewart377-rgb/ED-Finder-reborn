<script lang="ts">
  // "Start from what stands here": on a member's own colony, the builds that
  // stand there and are no step of the plan yet, offered in one press. On an
  // empty plan it is the first way to start; on any other it says how many
  // are missing. It asks what the game does not say, and puts nothing in the
  // plan until the member presses.
  import { createQuery } from '@tanstack/svelte-query';
  import type { PlanFacilityV1 } from '$lib/api';
  import {
    getHaulSites,
    getHaulStanding,
    getPlanCargoFigures,
  } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import type { Id64 } from '$lib/domain/id64';
  import { HAUL_SITES_KEY, type JoinedSites } from './haul-sites';
  import type { PlannerLocation } from './locations';
  import type { PlannerModel } from './model';
  import { leaveOut, sitesLeftOut, takeBackIn } from './new-site';
  import StandingList from './StandingList.svelte';
  import {
    countWords,
    goesIn,
    putIn,
    rowsFor,
    type Answer,
    type Became,
    type Put,
  } from './what-stands';

  let {
    systemId,
    systemName,
    model,
    joined,
    facilities,
    locations,
    onraven,
    onput,
  }: {
    systemId: Id64;
    systemName: string;
    model: PlannerModel;
    joined: JoinedSites;
    facilities: readonly PlanFacilityV1[];
    locations: readonly PlannerLocation[];
    /** Brings in the system as it is on Raven Colonial. */
    onraven: () => void;
    /** Puts the builds in the plan, as one change. False when it could not. */
    onput: (put: Put, label: string) => boolean;
  } = $props();

  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  let left = $state.raw(sitesLeftOut(storage));
  let open = $state(false);
  /** Which port a colonisation ship became, where the member said. */
  let became = $state.raw<Became>({});
  /** What was just put in, until the member has read it or undone it. */
  let done = $state.raw<{ words: string; ids: string[] } | null>(null);
  let offer = $state<HTMLElement>();

  // The same question "Your sites" asks, so it is asked once.
  const sites = createQuery(() => ({
    notifyOnChangeProps: 'all' as const,
    queryKey: HAUL_SITES_KEY,
    queryFn: ({ signal }) => getHaulSites(signal),
    staleTime: 60_000,
    retry: false,
  }));
  const own = $derived(
    [...(sites.data?.claims ?? []), ...(sites.data?.sites ?? [])].some(
      (one) => one.system_id64 === systemId,
    ),
  );
  const standing = createQuery(() => ({
    notifyOnChangeProps: 'all' as const,
    queryKey: [...HAUL_SITES_KEY, 'standing', systemId],
    queryFn: ({ signal }) => getHaulStanding(systemId, signal),
    enabled: own,
    staleTime: 300_000,
    retry: false,
  }));
  const builds = $derived(
    own && standing.data?.system_id64 === systemId ? standing.data.builds : [],
  );
  const figures = createQuery(() => ({
    notifyOnChangeProps: 'all' as const,
    queryKey: ['ed-finder', 'plan-cargo-figures'],
    queryFn: ({ signal }) => getPlanCargoFigures(signal),
    enabled: builds.length > 0,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  }));
  const rows = $derived(
    builds.length > 0 && !figures.isPending
      ? rowsFor({
          builds,
          model,
          joined,
          facilities,
          locations,
          figures: figures.data ?? null,
          became,
        })
      : [],
  );
  const empty = $derived(model.sites.length === 0);
  /** On a plan with builds in it, a site still being built that could be one
   * of its steps is asked about by itself (PlanNewSite). */
  const offered = $derived(
    empty
      ? rows
      : rows.filter(
          ({ build, steps }) =>
            !left.includes(build.site_id ?? build.port_id ?? 0) &&
            (build.finished || steps.length === 0),
        ),
  );
  const said = $derived(
    done && !rows.some(({ id }) => done?.ids.includes(id)) ? done.words : '',
  );
  const missing = $derived(countWords(offered.map(({ build }) => build)));

  function put(answers: Record<string, Answer>, first: string | null): void {
    const next = putIn(model, offered, answers, facilities, first);
    const count = next.added + next.matched;
    const words = `${count} ${count === 1 ? 'build' : 'builds'} from the game`;
    const ids = offered
      .filter((row) => goesIn(answers[row.id]))
      .map((row) => row.id);
    if (!onput(next, `${words} put in the plan`)) return;
    done = {
      words: `${words} ${count === 1 ? 'is' : 'are'} in the plan. Undo takes ${count === 1 ? 'it' : 'them'} out again.`,
      ids,
    };
    open = false;
  }
  /** What was just left out, until the member has read it or undone it. */
  let leftNow = $state.raw<{ words: string; markets: number[] } | null>(null);
  function notThese(): void {
    const markets = offered.map(
      ({ build }) => build.site_id ?? build.port_id ?? 0,
    );
    leftNow = { words: `${missing} left out of the plan.`, markets };
    for (const market of markets) left = leaveOut(storage, market);
  }
  function askAgain(): void {
    left = takeBackIn(storage, leftNow?.markets ?? []);
    leftNow = null;
  }
</script>

<div bind:this={offer}>
  {#if said}
    <p class="kit-panel done" role="status" data-testid="plan-standing-done">
      <span>{said}</span>
      <Key onclick={() => (done = null)}>Got it</Key>
    </p>
  {:else if leftNow && offered.length === 0 && !empty}
    <p class="kit-panel done" role="status" data-testid="plan-standing-left">
      <span>{leftNow.words}</span>
      <Key onclick={askAgain}>Undo</Key>
      <Key onclick={() => (leftNow = null)}>Got it</Key>
    </p>
  {:else if offered.length > 0}
    <section
      class="kit-panel stands"
      aria-labelledby="plan-standing-offer"
      data-testid="plan-standing"
    >
      <div>
        <h2 id="plan-standing-offer">
          {empty ? 'Your colony already stands here' : 'From the game'}
        </h2>
        <p>
          {#if empty}{missing}. You only say what the game does not.{:else}{missing}
            here {offered.length === 1 ? 'is' : 'are'} not in the plan yet.{/if}
        </p>
      </div>
      <div class="keys">
        <Key
          kind={empty ? 'main' : 'quiet'}
          aria-expanded={open}
          aria-controls="plan-panel-standing"
          onclick={() => (open = !open)}
          data-testid="plan-standing-open"
          >{empty
            ? 'Start from what stands here'
            : offered.length === 1
              ? 'Add it'
              : 'Add them'}</Key
        >
        {#if !empty}<Key onclick={notThese}>Leave out</Key>{/if}
      </div>
    </section>
  {/if}
</div>

<SidePanel
  id="plan-panel-standing"
  heading="What stands here"
  subtitle={systemName}
  {open}
  trigger={() => offer?.querySelector('button')}
  onclose={() => (open = false)}
>
  {#if offered.length > 0}
    <StandingList
      rows={offered}
      {model}
      {facilities}
      {locations}
      {systemName}
      onraven={() => {
        open = false;
        onraven();
      }}
      onbecame={(ship, port) => (became = { ...became, [ship]: port })}
      onput={put}
    />
  {/if}
</SidePanel>

<style>
  .stands,
  .done {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1.25rem;
    margin: 0 0 1rem;
    padding: 0.9rem 1.1rem;
  }
  .stands > div:first-child {
    flex: 1 1 18rem;
    min-width: 0;
  }
  .done > span {
    flex: 1 1 18rem;
  }
  h2,
  p {
    margin: 0;
  }
  h2 {
    font-size: 1.1rem;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
  }
</style>
