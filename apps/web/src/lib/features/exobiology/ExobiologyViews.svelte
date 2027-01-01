<script lang="ts">
  // The Exobiology page's five views: where to go, what the member has, all they
  // ever found, what they left behind, and the systems near them that nobody has
  // reported.
  import { onDestroy, tick, untrack } from 'svelte';
  import { Route } from '@lucide/svelte';
  import { auth } from '$lib/auth/auth';
  import { signInEnded } from '$lib/api/while-open';
  import NotAnswered from '$lib/components/NotAnswered.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import { createOnPhone } from '$lib/components/kit/on-phone.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import { createYourPcs } from '$lib/features/pcs/your-pcs.svelte';
  import { createTripsAhead } from '$lib/features/trips-ahead/trips-ahead.svelte';
  import { plannedHref } from '$lib/galaxy-map/trip-ahead';
  import AtRiskLine from './AtRiskLine.svelte';
  import { asOf, atTime, sampledUpTo } from './as-of';
  import { stillMissing, type MissingPart } from './my-samples';
  import { createCarried } from './carried.svelte';
  import ExobiologyBoard from './ExobiologyBoard.svelte';
  import FlownPast from './FlownPast.svelte';
  import MyCodex from '$lib/features/codex/MyCodex.svelte';
  import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import MySamples from './MySamples.svelte';
  import { carriedBy } from './selling';
  import Unreported from './Unreported.svelte';
  import UpToDatePanel from './UpToDatePanel.svelte';

  const VIEWS = [
    { id: 'targets', label: 'Targets' },
    { id: 'mine', label: 'My samples' },
    { id: 'codex', label: 'My codex' },
    { id: 'flown', label: 'Flown past' },
    { id: 'unreported', label: 'Not reported' },
  ] as const;
  type View = (typeof VIEWS)[number]['id'];

  /** The view the address asks for (?view=mine, ?view=codex and so on). */
  let {
    first = 'targets',
    at,
    onview,
  }: {
    first?: string | null;
    /** The address itself: another object each time somebody comes here, to
     * the address the page has already too. */
    at?: URL;
    /** They have pressed another view. */
    onview?: (view: string) => void;
  } = $props();
  const named = (): View | undefined =>
    VIEWS.find((one) => one.id === first)?.id;
  const asked = untrack(() => named() ?? 'targets');

  const phone = createOnPhone();
  let view = $state<View>(asked);
  let board = $state<ExobiologyBoard>();
  let opened = $state<readonly View[]>([asked]);
  const member = $derived(!$auth.loading && $auth.authenticated);
  const where = createLastSeen();
  // What is not sold is said above the targets too.
  const carried = createCarried(() => where.whose);
  const pcs = createYourPcs(() => Boolean(carried.answer?.plugin_heard_at));
  /** The planned trip that "Add to trip" adds to: the one changed last. */
  const trips = createTripsAhead(() => member);
  const trip = $derived(trips.current);

  /** How old what is known of the member's commanders is, all together. */
  const everybody = $derived(carried.answer?.holdings[0] ?? null);
  const seller = $derived(
    carried.answer && everybody ? carriedBy(carried.answer, everybody) : null,
  );
  const whereToSell = $derived(
    carried.answer && everybody ? carried.places(seller) : null,
  );
  const together = $derived(
    carried.answer && everybody
      ? asOf(carried.answer, everybody, carried.now, pcs.keys)
      : null,
  );
  // From where each of them is now: the nearest place to sell goes along, and
  // Flown past says when they have moved.
  const places = $derived(
    where.each.map(({ fid, system }) => `${fid} ${system.id64}`).sort(),
  );
  /** Before that is known the site itself goes by whoever was seen last. One who
   * plays is the one, with a known system or without. */
  const ofWhom = $derived(where.whose ?? where.each[0]?.fid ?? '');
  let from = '';
  $effect(() => {
    if (!where.settled) return;
    const now = [ofWhom, ...places].join();
    if (from ? now !== from : ofWhom !== (where.each[0]?.fid ?? ''))
      untrack(carried.lookAgain);
    from = now;
  });
  const upTo = $derived(
    carried.answer && sampledUpTo(carried.answer, carried.now, pcs.keys),
  );
  // The one panel that says how to bring it up to date: whose, and whether it
  // is about a part that is missing.
  let bringing = $state(false);
  let whose = $state<string | null>(null);
  let missing = $state.raw<MissingPart | null>(null);
  const theirs = $derived.by(() => {
    const { answer, now } = carried;
    const one =
      answer?.holdings.find((each) => whose && each.journal_fid === whose) ??
      answer?.holdings[0];
    return answer && one ? { one, asOf: asOf(answer, one, now) } : null;
  });
  /** Gone from the answer once it is filled in. */
  const notFilled = $derived(missing && stillMissing(missing, theirs?.one));
  function bring(fid: string | null, part?: MissingPart): void {
    whose = fid;
    missing = part ?? null;
    bringing = true;
  }

  $effect(() => {
    if (member) void untrack(carried.ask);
    else if (!$auth.loading) {
      view = 'targets';
      opened = [];
      untrack(carried.forget);
    }
  });
  onDestroy(carried.forget);

  // "Go to" names a view while the page is open.
  $effect(() => {
    void at;
    untrack(() => show(named() ?? 'targets'));
  });

  function show(next: View): void {
    view = next;
    if (!opened.includes(next)) opened = [...opened, next];
  }

  function press(next: View): void {
    show(next);
    onview?.(next);
  }

  async function navigate(event: KeyboardEvent): Promise<void> {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const at = VIEWS.findIndex((one) => one.id === view);
    const step = event.key === 'ArrowLeft' ? VIEWS.length - 1 : 1;
    const to =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? VIEWS.length - 1
          : (at + step) % VIEWS.length;
    await go(VIEWS[to].id);
  }

  /** Opens a view and puts the keyboard on its tab. */
  async function go(next: View): Promise<void> {
    press(next);
    await tick();
    document.getElementById(`exo-tab-${view}`)?.focus();
  }
</script>

{#snippet views()}
  <div role="tablist" aria-label="Exobiology">
    {#each VIEWS as one (one.id)}
      <button
        id={`exo-tab-${one.id}`}
        type="button"
        role="tab"
        aria-selected={view === one.id}
        aria-controls={`exo-view-${one.id}`}
        tabindex={view === one.id ? 0 : -1}
        onclick={() => press(one.id)}
        onkeydown={(event) => void navigate(event)}>{one.label}</button
      >
    {/each}
  </div>
{/snippet}
{#snippet toTheTrip()}
  {#if trip}
    <Key
      href={mapHref(null, plannedHref(trip.trip_id))}
      class="exo-trip"
      title={trip.name}
      data-testid="exo-planned"
    >
      {#snippet icon()}<Route aria-hidden="true" size={15} />{/snippet}
      <span>Your trip: {trip.name}</span>
    </Key>
  {/if}
{/snippet}
{#snippet aboard()}
  <AtRiskLine
    holding={carried.answer?.holdings[0] ?? null}
    where={whereToSell === 'not read' ? null : whereToSell}
    asOf={together}
    now={carried.now}
    rangeLy={(seller ? where.of(seller) : where.chosen)?.longest_jump?.ly}
    onshow={() => void go('mine')}
    onbring={() => bring(null)}
  />
{/snippet}
{#snippet underNext()}
  {@render aboard()}
  {@render toTheTrip()}
{/snippet}
<PageHeader
  title="Exobiology"
  facts={member ? undefined : 'The best planets to sample near you.'}
  switches={member ? views : undefined}
  actions={trip && !(phone.current && view === 'targets')
    ? toTheTrip
    : undefined}
/>
{#if member}
  <NotAnswered
    trouble={signInEnded(carried.trouble) ? carried.trouble : where.trouble}
    at={where.troubleAt}
    since={where.answeredAt}
  />
{/if}
<!-- A search stays as it is while the member looks at their samples. -->
<div
  id="exo-view-targets"
  role={member ? 'tabpanel' : undefined}
  aria-labelledby={member ? 'exo-tab-targets' : undefined}
  hidden={view !== 'targets'}
>
  {#if member && !phone.current}{@render aboard()}{/if}
  <ExobiologyBoard
    bind:this={board}
    under={member && phone.current ? underNext : undefined}
    shown={view === 'targets'}
    sampledUpTo={upTo && atTime(upTo.at, carried.now)}
    sampledBy={upTo?.whose ?? null}
    samples={everybody?.samples}
    onunreported={member ? () => void go('unreported') : undefined}
  />
</div>
{#if member}
  <div
    id="exo-view-mine"
    role="tabpanel"
    aria-labelledby="exo-tab-mine"
    hidden={view !== 'mine'}
  >
    {#if opened.includes('mine')}<MySamples
        {carried}
        pcs={pcs.keys}
        onbring={bring}
      />{/if}
  </div>
  <div
    id="exo-view-codex"
    role="tabpanel"
    aria-labelledby="exo-tab-codex"
    hidden={view !== 'codex'}
  >
    {#if opened.includes('codex')}<MyCodex
        {where}
        shown={view === 'codex'}
        onnearme={(whose) => {
          board?.newNearMe(whose);
          void go('targets');
        }}
      />{/if}
  </div>
  <div
    id="exo-view-flown"
    role="tabpanel"
    aria-labelledby="exo-tab-flown"
    hidden={view !== 'flown'}
  >
    {#if opened.includes('flown')}<FlownPast
        {where}
        upTo={upTo &&
          atTime(upTo.at, carried.now) +
            (upTo.whose ? ` for ${upTo.whose}` : '')}
        onbring={upTo ? () => bring(null) : null}
      />{/if}
  </div>
  <div
    id="exo-view-unreported"
    role="tabpanel"
    aria-labelledby="exo-tab-unreported"
    hidden={view !== 'unreported'}
  >
    {#if opened.includes('unreported')}<Unreported
        {where}
        shown={view === 'unreported'}
      />{/if}
  </div>
  {#if theirs}
    <UpToDatePanel
      open={bringing}
      asOf={theirs.asOf}
      missing={notFilled ?? null}
      now={carried.now}
      onagain={carried.ask}
      onclose={() => (bringing = false)}
    />
  {/if}
{/if}

<style>
  /* Painted by the kit, as the tabs of a system's page are. */
  [role='tablist'] {
    display: flex;
    flex-wrap: wrap;
    gap: 0.15rem;
    width: fit-content;
    max-width: 100%;
  }
  /* A trip can be called anything, 80 letters long. */
  :global(.exo-trip) span {
    max-width: min(16rem, 60vw);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  [role='tab'] {
    min-height: 2.5rem;
    padding: 0 1rem;
  }
</style>
