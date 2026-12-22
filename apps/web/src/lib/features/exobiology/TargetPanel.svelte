<script lang="ts">
  // One target, in the page's side panel: why it is on the list, and what to
  // check before landing on it.
  import { resolve } from '$app/paths';
  import type { ExobiologyTarget, ExobiologyTargets } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import HaulSidePanel from '$lib/features/haul/HaulSidePanel.svelte';
  import type { ExobiologyMark } from '$lib/persistence/storage';
  import {
    bonusBadge,
    bonusReason,
    chanceReason,
    jumpsText,
    millions,
    onDay,
    percent,
    starReason,
  } from './exobiology';

  let {
    target,
    answer,
    mark,
    onmark,
    onclose,
  }: {
    target: ExobiologyTarget;
    answer: ExobiologyTargets;
    mark: ExobiologyMark | null;
    onmark: (as: ExobiologyMark | null) => void;
    onclose: () => void;
  } = $props();

  const genus = $derived(answer.species.name.split(' ')[0]);
  const arrival = $derived(target.distance_to_arrival_ls ?? null);
</script>

<HaulSidePanel
  heading={target.body_name}
  subtitle={`${jumpsText(target.jumps)}, ${target.distance_ly} ly from ${answer.start.name}`}
  label={`Why ${target.body_name}`}
  closeLabel="Close"
  testid="exo-panel"
  closeTestid="exo-panel-close"
  {onclose}
>
  <p class="exo-links">
    <span>{target.system.name}<CopyText text={target.system.name} /></span>
    <a href={resolve(`/inspect?system=${target.system.id64}`)}
      >Open the system's page</a
    >
  </p>

  <section aria-labelledby="exo-why">
    <h3 id="exo-why">Why this one</h3>
    <dl>
      <dt>{answer.species.name}</dt>
      <dd>
        <strong>{percent(target.species.chance)}</strong>
        {chanceReason(target, genus)}
      </dd>
      <dt>First-time bonus</dt>
      <dd>
        <strong>{bonusBadge(target).text}</strong>
        {bonusReason(target)}
      </dd>
      <dt>Star</dt>
      <dd>{starReason(target)}</dd>
      <dt>Planet</dt>
      <dd>
        {target.gravity_g.toFixed(2)} g, {Math.round(target.temperature_k)} K, {target.atmosphere.toLowerCase()}
        atmosphere{#if arrival !== null}, {Math.round(arrival).toLocaleString(
            'en-GB',
          )} ls from the arrival star{/if}
      </dd>
      <dt>Pay and time</dt>
      <dd>
        {millions(answer.species.value_cr)}, or {millions(
          answer.species.value_with_bonus_cr,
        )} with the bonus. About {Math.round(target.minutes)} minutes on average,
        the trip there included: roughly {millions(target.cr_per_hour, 0)} an hour.
        That is a rough guide and on the high side; use it to compare targets.
      </dd>
      {#if target.also_here > 0}
        <dt>Same system</dt>
        <dd>
          {target.also_here === 1
            ? '1 more target'
            : `${target.also_here} more targets`} on the same trip.
        </dd>
      {/if}
      {#if target.record_at}
        <dt>Last reported</dt>
        <dd>
          {onDay(target.record_at)}{#if target.record_before_odyssey}, before
            anyone could land on planets with an atmosphere{/if}. This does not
          change its place on the list.
        </dd>
      {/if}
    </dl>
  </section>

  <section aria-labelledby="exo-before-landing">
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
        Look at the planet's biological signals. Two or more is a very good
        sign, one usually is not, and none means move on.
      </li>
      <li>
        Land, and take three samples at least {answer.species.sample_spacing_m}
        m apart.
      </li>
      <li>
        Sell them soon. Players report that the bonus goes to the first to sell,
        not the first to land.
      </li>
    </ol>
  </section>

  <div class="exo-actions">
    {#if mark}
      <button
        type="button"
        class="secondary-button"
        onclick={() => onmark(null)}>Put back on the list</button
      >
    {:else}
      <button
        type="button"
        class="primary-button"
        onclick={() => onmark('done')}>Done</button
      >
      <button
        type="button"
        class="secondary-button"
        onclick={() => onmark('skip')}>Skip</button
      >
    {/if}
  </div>
</HaulSidePanel>

<style>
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
    margin: 1.25rem 0 0.5rem;
    font-size: 1.05rem;
  }
  dl {
    display: grid;
    grid-template-columns: 9rem 1fr;
    gap: 0.6rem 1rem;
    margin: 0;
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
  @media (max-width: 600px) {
    dl {
      grid-template-columns: 1fr;
      gap: 0.15rem;
    }
    dd + dt {
      margin-top: 0.6rem;
    }
  }
</style>
