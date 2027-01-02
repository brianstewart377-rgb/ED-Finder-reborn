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
  import SidePanel from '$lib/components/SidePanel.svelte';
  import type { ExobiologyMark } from '$lib/persistence/storage';
  import ChanceDial from './ChanceDial.svelte';
  import { newInWords, type Whose } from './codex-mark';
  import { aboutHowLong } from './selling';
  import {
    bonusBadge,
    CAN_GROW,
    bonusReasonParts,
    chanceReasons,
    chanceText,
    millions,
    onDay,
    percent,
    planetPay,
    stopPays,
    starReason,
    whatSignalsSay,
  } from './exobiology';

  let {
    target,
    stop,
    way,
    now,
    mark,
    onmark,
    skipMeans,
    whose = null,
    onclose,
  }: {
    target: ExobiologyTarget;
    stop: ExobiologyStop;
    /** How far it is, and from where. */
    way: string;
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
  const bonus = $derived(bonusReasonParts(target));
  /** "About 5 hours": as the way to where the samples sell is written. */
  const howLong = $derived(aboutHowLong(stop.minutes).replace(/^a/u, 'A'));
  const arrival = $derived(target.distance_to_arrival_ls ?? null);
  const [first, there] = $derived(
    stopPays({ ...stop, evidence: target.evidence }, [target]).sums,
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
  subtitle={way}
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
        {bonus.short}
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
        {#if there}
          About {first.text} on average.
        {:else}
          About {millions(target.pay_cr, 0)}, the odds of the bonus counted{target.evidence ===
          'known'
            ? ''
            : `, if ${counted[0].name} is there`}.
        {/if}
      </dd>
      <dt>The trip</dt>
      <dd>
        {#if others > 0}
          {others === 1 ? '1 more planet' : `${others} more planets`} in this system,
          on the same trip.
        {/if}
        {howLong}{stop.evidence === 'known' ? ' on average' : ', if you land'},
        the way there included{#if target.far_minutes}, with
          {target.far_minutes} minutes more for a planet this far from the star{/if}{#if stop.evidence === 'known'}:
          roughly
          {millions(stop.cr_per_hour, 0)} an hour{/if}.
      </dd>
      {#if target.record_at}
        <dt>Last reported</dt>
        <dd>
          {onDay(target.record_at)}{#if target.record_before_odyssey}, before
            anyone could land on planets with an atmosphere{/if}.
        </dd>
      {/if}
    </dl>
    <!-- What he needs beside the game stands above. How each figure comes
         about is here, for when he wants it. -->
    <details class="worked" data-testid="exo-worked-out">
      <summary>How this is worked out</summary>
      <dl>
        <dt>First-time bonus</dt>
        <dd>{bonus.alone}</dd>
        <dt>Worth</dt>
        <dd>
          {target.all_life
            ? 'The worth is all the life here that you have not sampled. The list goes by the well paid species alone.'
            : 'Nobody has counted the life here: the worth is the well paid species alone.'}
          {#if there}
            The average counts in how likely the life is to be there, and the
            odds of the bonus.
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
        {#if stop.evidence === 'known'}
          <dt>The trip</dt>
          <dd>
            The time and the pay an hour are a rough guide, and on the high
            side: pauses and the way to sell are not in them. Use them to
            compare.
          </dd>
        {/if}
      </dl>
    </details>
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
        <li>
          Look at the planet's biological signals.
          {whatSignalsSay(target) ??
            'With none, move on. Otherwise map it: the map lists what grows there.'}
        </li>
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
  .worked {
    margin-top: 0.9rem;
  }
  .worked summary {
    width: fit-content;
    margin-bottom: 0.6rem;
    color: var(--neon);
    font-size: 0.9rem;
    cursor: pointer;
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
