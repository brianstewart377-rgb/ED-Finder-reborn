<script lang="ts">
  // One target, in the page's side panel: why it is on the list, and what to
  // check before landing on it.
  import { figure } from '$lib/words/figures';
  import { resolve } from '$app/paths';
  import type { ExobiologyStop, ExobiologyTarget } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import FigureRow from '$lib/features/explore/FigureRow.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import StarBall from '$lib/features/explore/StarBall.svelte';
  import { lightYears } from '$lib/features/haul/haul';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import type { ExobiologyMark } from '$lib/persistence/storage';
  import ChanceDial from './ChanceDial.svelte';
  import { newInWords, type Whose } from './codex-mark';
  import {
    bonusBadge,
    CAN_GROW,
    bonusReason,
    chanceReasons,
    chanceText,
    goodSignals,
    jumpsText,
    millions,
    onDay,
    percent,
    planetPay,
    STRATUM,
    payFigures,
    starReason,
    waterInTheAir,
  } from './exobiology';

  let {
    target,
    stop,
    start,
    now,
    mark,
    onmark,
    skipMeans,
    whose = null,
    onclose,
  }: {
    target: ExobiologyTarget;
    stop: ExobiologyStop;
    /** The system searched around. */
    start: string;
    now: Date;
    mark: ExobiologyMark | null;
    onmark: (as: ExobiologyMark | null) => void;
    /** What Skip does, in a few words. */
    skipMeans: string;
    /** Whose codex it goes by: the one who is picked, or all of theirs. */
    whose?: Whose | null;
    onclose: () => void;
  } = $props();

  const counted = $derived(target.finds.filter((find) => find.counted));
  /** One species of each kind of life that counts: a planet has no two. */
  const oneOfEach = $derived(
    target.kinds.map(({ genus }) =>
      counted.find((find) => find.genus === genus)!,
    ),
  );
  const reasons = $derived(chanceReasons(target));
  const oneOfSeveral = $derived(
    target.kinds.filter(({ species }) => species.length > 1),
  );
  const onVents = $derived(
    target.finds.find((find) => find.grows_on === 'fumaroles'),
  );
  const others = $derived(stop.targets.length - 1);
  const arrival = $derived(target.distance_to_arrival_ls ?? null);
  const [first, there] = $derived(
    payFigures({ ...stop, evidence: target.evidence }, [target]),
  );
  const figures = $derived([
    first,
    ...(there ? [there] : []),
    {
      label: 'gravity',
      text: `${target.gravity_g.toFixed(2)} g`,
      means: 'g' as const,
    },
    ...(arrival === null
      ? []
      : [
          {
            label: 'from the main star',
            text: `${figure(Math.round(arrival))} ls`,
            means: 'ls' as const,
          },
        ]),
  ]);
</script>

<SidePanel
  id="exo-panel"
  heading={target.body_name}
  subtitle={`${jumpsText(stop.jumps)}, ${lightYears(stop.distance_ly)} from ${start}`}
  label={`Why ${target.body_name}`}
  open
  {onclose}
>
  <div class="head">
    <StarBall star={target.star?.star_class} />
    <FigureRow {figures} />
    {#if !target.sampled_at}<ChanceDial planets={[target]} />{/if}
  </div>
  <p class="exo-links">
    <span>{stop.system.name}<CopyText text={stop.system.name} /></span>
    <a href={resolve(`/system?system=${stop.system.id64}`)}>System page</a>
  </p>

  <section aria-labelledby="exo-why">
    <h3 id="exo-why">Why this one</h3>
    <dl>
      {#each target.finds as find, place (find.species_id)}
        <dt>{find.name}</dt>
        <dd>
          <strong
            >{#if chanceText(find) === CAN_GROW}<Term
                of="can-grow"
              />{:else}{chanceText(find)}{/if}</strong
          >
          {reasons[place]} It pays {millions(find.value_cr)}, or {millions(
            find.value_with_bonus_cr,
          )} with the bonus{find.counted ? '' : '; not in the worth below'}.
          {#if find.sampled_at}You sampled it here on {onDay(
              find.sampled_at,
            )}.{/if}
          {#if newInWords(find, whose)}<span data-testid="codex-new"
              >{newInWords(find, whose)}.</span
            >{/if}
        </dd>
      {/each}
      <dt>First-time bonus</dt>
      <dd>
        <strong>{bonusBadge(target, now).text}.</strong>
        {bonusReason(target)}
      </dd>
      {#if target.star}
        <dt><Term of="star-class" label="Star" /></dt>
        <dd>{starReason(target)}</dd>
      {/if}
      <dt>Planet</dt>
      <dd>
        {target.gravity_g.toFixed(2)} g, {Math.round(target.temperature_k)} K, {target.atmosphere.toLowerCase()}
        atmosphere{#if arrival !== null}, {figure(Math.round(arrival))} ls from the
          main star{/if}
      </dd>
      <dt>Worth</dt>
      <dd>
        <strong>{planetPay(target)}.</strong>
        {target.all_life
          ? 'That is all the life here that you have not sampled. The list goes by the well paid species alone.'
          : 'Nobody has counted the life here: that is the well paid species alone.'}
        {#if there}
          About {first.text} on average: how likely it is to be there, and the odds
          of the bonus, counted.
        {:else}
          About {millions(target.pay_cr, 0)}, the odds of the bonus counted{target.evidence ===
          'known'
            ? ''
            : `, if ${counted[0].name} is there`}.
        {/if}
        {#each oneOfSeveral as { genus, chance } (genus)}
          A planet has one {genus} at most, so one is counted: some {genus} is here
          {percent(chance)} of the time.
        {/each}
        {#if target.finds.length > counted.length}
          {target.evidence === 'known'
            ? 'What only can grow here adds nothing.'
            : 'Where several can grow, only the best paid counts.'}
        {/if}
      </dd>
      <dt>The trip</dt>
      <dd>
        {#if others > 0}
          {others === 1 ? '1 more planet' : `${others} more planets`} in this system,
          on the same trip.
        {/if}
        About {Math.round(stop.minutes)} minutes{stop.evidence === 'known'
          ? ' on average'
          : ', if you land'}, the way there included{#if target.far_minutes},
          with
          {target.far_minutes} more for a planet this far from the star{/if}{#if stop.evidence === 'known'}:
          roughly
          {millions(stop.cr_per_hour, 0)} an hour. That is a rough guide and on the
          high side, as pauses and the way to sell are not in it; use it to compare{/if}.
      </dd>
      {#if target.record_at}
        <dt>Last reported</dt>
        <dd>
          {onDay(target.record_at)}{#if target.record_before_odyssey}, before
            anyone could land on planets with an atmosphere{/if}.
        </dd>
      {/if}
    </dl>
  </section>

  {#if !target.sampled_at}<section aria-labelledby="exo-before-landing">
      <h3 id="exo-before-landing">Before you land</h3>
      <ol data-testid="exo-checklist">
        <li>Jump in and scan the whole system.</li>
        {#if target.landing === 'old_record'}
          <li>
            Check the system map says you can land. This record is too old to
            know.
          </li>
        {/if}
        {#if target.finds[0].species_id === STRATUM && typeof target.finds[0].chance === 'number' && !waterInTheAir(target)}
          <li>
            Look at the planet's biological signals.
            {#if goodSignals(target) === 3}
              Three or more is a very good sign, and fewer on a planet as light
              as this usually are not.
            {:else}
              Two or more is a very good sign, one {target.temperature_k < 200
                ? 'is about even on a planet as cold as this'
                : 'usually is not'}, and none means move on.
            {/if}
          </li>
        {:else}
          <li>
            Look at the planet's biological signals. With none, move on.
            Otherwise map it: the map lists what grows there.
          </li>
        {/if}
        {#if onVents}
          <li data-testid="exo-vents">
            {#if target.geological_signals === 0}
              No geological signals were counted here, and {onVents.genus} grows on
              fumaroles, the vents at such a site. So do not expect it.
            {:else}
              {onVents.genus} grows on fumaroles: land at one of the planet's geological
              sites, where the vents are. Not every vent has it.
            {/if}
          </li>
        {/if}
        <li>
          Land, and take three samples{oneOfEach.length > 1 ? ' of each' : ''} at
          least
          {oneOfEach
            .map((find) =>
              oneOfEach.length > 1
                ? `${find.sample_spacing_m} m (${find.genus})`
                : `${find.sample_spacing_m} m`,
            )
            .join(', ')}
          apart. The Nomad has a biological scanner of its own, which finds life from
          its cockpit.
        </li>
        <li>
          Sell them soon. Players report that the bonus goes to the first to
          sell, not the first to land.
        </li>
      </ol>
    </section>{/if}

  <div class="exo-actions">
    {#if target.sampled_at}
      <p class="exo-done">
        Nothing is left for you to sample here, by your journals.
      </p>
    {:else if mark}
      <Key onclick={() => onmark(null)}>Put back on the list</Key>
    {:else}
      <Key kind="main" onclick={() => onmark('done')}>Done</Key>
      <Key title={skipMeans} onclick={() => onmark('skip')}>Skip</Key>
    {/if}
  </div>
</SidePanel>

<style>
  .head {
    --ball: 3.6rem;
    --gauge-size: 6.2rem;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.5rem 1rem;
    margin-bottom: 1rem;
  }
  .exo-links {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.5rem 1.5rem;
    margin: 0 0 1rem;
  }
  .exo-links a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  h3 {
    margin: 1.4rem 0 0.6rem;
    color: var(--heading);
    font-size: 1.25rem;
  }
  dl {
    display: grid;
    grid-template-columns: 7.5rem 1fr;
    gap: 0.6rem 1rem;
    margin: 0;
    font-size: 0.9rem;
  }
  dt {
    color: var(--text-muted);
  }
  dd {
    margin: 0;
    line-height: 1.5;
  }
  dd strong {
    margin-right: 0.35rem;
    color: var(--text);
  }
  ol {
    margin: 0;
    padding-left: 1.25rem;
    list-style: decimal;
    line-height: 1.6;
  }
  li + li {
    margin-top: 0.4rem;
  }
  .exo-actions {
    display: flex;
    gap: 0.75rem;
    margin-top: 1.5rem;
  }
  .exo-done {
    margin: 0;
    color: var(--text-muted);
  }
  @media (max-width: 37.5rem) {
    .head {
      --ball: 2.4rem;
      --gauge-size: 5.4rem;
      gap: 0.5rem 0.7rem;
    }
    dl {
      grid-template-columns: 1fr;
      gap: 0.15rem;
    }
    dd + dt {
      margin-top: 0.6rem;
    }
  }
</style>
