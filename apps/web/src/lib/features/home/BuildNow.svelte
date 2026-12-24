<script lang="ts">
  // The build in hand, the first thing on the front page: how far along it is,
  // the three goods it needs most, the trips left, and when it would be done.
  import { ShoppingCart } from '@lucide/svelte';
  import { asset, resolve } from '$app/paths';
  import type { HaulAnswer, HaulBuild } from '$lib/api/client';
  import BigNumber from '$lib/components/kit/BigNumber.svelte';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import { claimMarks } from '$lib/features/build/claim-marks';
  import { whoseText } from '$lib/features/build/commanders';
  import { clockOf } from '$lib/features/build/first-port';
  import FirstPortClock from '$lib/features/build/FirstPortClock.svelte';
  import BuildPace from '$lib/features/haul/BuildPace.svelte';
  import {
    asOf,
    buildNames,
    percentDone,
    tonnes,
  } from '$lib/features/haul/haul';
  import NowSystem from './NowSystem.svelte';
  import { mostNeeded, tripsLeft } from './now';

  let {
    build,
    answer,
    others,
    now,
  }: {
    build: HaulBuild;
    answer: HaulAnswer;
    /** How many more are being built. */
    others: number;
    now: Date;
  } = $props();

  const SKY = `url('${asset('/assets/home-hero-black-hole-1920.webp')}')`;
  const names = $derived(buildNames(build));
  const done = $derived(percentDone(build.progress));
  const needed = $derived(mostNeeded(build));
  const most = $derived(needed.goods[0]?.tonnes ?? 0);
  const more = $derived(build.needs.goods.length - needed.goods.length);
  const trips = $derived(tripsLeft(build, answer));
  const claim = $derived(
    answer.first_ports?.find((one) => one.system_id64 === build.system_id64) ??
      null,
  );
  const whose = $derived(
    whoseText(
      {
        fids: build.journal_fid ? [build.journal_fid] : [],
        claimed: answer.claims_known !== false,
      },
      answer.my_commanders ?? [],
    ),
  );
  const haul = $derived(
    build.system_id64 && /^[0-9]{1,20}$/.test(build.system_id64)
      ? `/build/haul?system=${build.system_id64}`
      : '/build/haul',
  );
  const buying = $derived(
    `${haul}${haul.includes('?') ? '&' : '?'}buy=${build.market_id}`,
  );
</script>

<section
  class="kit-panel build-now"
  aria-labelledby="build-now-site"
  data-testid="now-build"
>
  <span class="sky cut-frame" aria-hidden="true" style:--sky={SKY}></span>
  <div class="about">
    <p class="eyebrow">Building now{whose ? ` · ${whose}` : ''}</p>
    <h2 id="build-now-site">{names.site}</h2>
    {#if build.system_name}<NowSystem name={build.system_name} />{/if}
    <p class="read">{asOf(build.read_at, now)}</p>
  </div>
  <div class="dial">
    <Gauge value={done} max={100} text={`${done}%`} label="done" />
  </div>
  {#if needed.goods.length > 0}
    <div class="needs">
      <h3>{needed.what}</h3>
      <ol data-testid="now-goods">
        {#each needed.goods as { good, tonnes: amount } (good.symbol)}
          <li style:--v={most > 0 ? amount / most : 0}>
            <span>{good.name ?? good.symbol}</span>
            <strong>{tonnes(amount)}</strong>
            <i aria-hidden="true"><b></b></i>
          </li>
        {/each}
      </ol>
      {#if more > 0}<p class="read">
          and {more === 1 ? '1 more good' : `${more} more goods`}
        </p>{/if}
    </div>
    <div class="numbers">
      <BigNumber
        label="Still to deliver"
        value={build.needs.left_t}
        format={(figure) => tonnes(figure)}
      />
      {#if trips}
        <BigNumber
          label="Trips left"
          value={trips.trips}
          note={`${trips.whose ? `${trips.whose}, ` : ''}hold ${tonnes(trips.hold)}`}
        />
      {/if}
    </div>
  {:else}
    <p class="needs">Everything is delivered. Dock there to finish it.</p>
  {/if}
  <div class="when">
    <BuildPace
      {build}
      dueOn={clockOf(claim, $claimMarks.value, now)?.day}
      {now}
    />
    <FirstPortClock {claim} {now} />
  </div>
  <div class="acts">
    {#if needed.what === 'Still to buy' && needed.goods.length > 0}
      <Key kind="main" href={resolve(buying as '/build/haul')}>
        {#snippet icon()}<ShoppingCart size={19} aria-hidden="true" />{/snippet}
        Where to buy
      </Key>
    {/if}
    <Key href={resolve(haul as '/build/haul')}
      >{others > 0
        ? `Haul, and ${others === 1 ? '1 more build' : `${others} more builds`}`
        : 'Open Haul'}</Key
    >
  </div>
</section>

<style>
  .build-now {
    position: relative;
    isolation: isolate;
    display: grid;
    grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr) auto;
    grid-template-rows: auto auto 1fr auto;
    gap: 0.9rem 2rem;
    height: 100%;
    padding: 1.6rem 1.9rem 1.6rem;
  }
  /* The black hole from the front door, dark where the words stand. */
  .sky {
    position: absolute;
    z-index: -1;
    inset: 0;
    border-radius: var(--radius-screen);
    background:
      linear-gradient(
        90deg,
        color-mix(in srgb, var(--bg-void) 92%, transparent),
        color-mix(in srgb, var(--bg-void) 82%, transparent) 60%,
        color-mix(in srgb, var(--bg-void) 58%, transparent)
      ),
      var(--sky) 60% 42% / cover;
    box-shadow: var(--shadow-screen);
  }
  .about {
    display: grid;
    grid-column: 1 / 3;
    align-content: center;
    gap: 0.25rem;
    min-width: 0;
  }
  .eyebrow {
    margin: 0;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 700;
  }
  h2 {
    margin: 0;
    color: var(--name);
    font-size: clamp(1.9rem, 3.4vw, 3.3rem);
    line-height: 1;
    overflow-wrap: anywhere;
  }
  .read {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .dial {
    --gauge-size: clamp(9.5rem, 15vw, 14.5rem);
    grid-row: 1 / 3;
    grid-column: 3;
    align-self: center;
  }
  .needs {
    grid-column: 1;
    margin: 0;
    font-size: 1.05rem;
  }
  h3 {
    margin: 0 0 0.35rem;
    color: var(--heading);
    font-size: 1.05rem;
  }
  ol {
    display: grid;
    gap: 0.6rem;
    margin: 0 0 0.45rem;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: baseline;
    gap: 0.15rem 1rem;
  }
  li span {
    font-weight: 600;
  }
  li strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.75rem;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
  li i {
    grid-column: 1 / -1;
    height: 0.4rem;
    overflow: hidden;
    border-radius: var(--bar-radius);
    background: var(--bar-rest);
    mask-image: var(--bar-cut);
  }
  li b {
    display: block;
    height: 100%;
    background: var(--bar-face);
    transform: scaleX(var(--v));
    transform-origin: 0 0;
    transition: transform 0.45s var(--ease);
  }
  .numbers {
    display: grid;
    grid-column: 2;
    align-content: start;
    gap: 0.7rem;
  }
  .when {
    display: flex;
    flex-wrap: wrap;
    grid-column: 1 / -1;
    align-items: center;
    gap: 0.6rem 1.5rem;
  }
  .when:empty {
    display: none;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    grid-column: 1 / -1;
    align-self: end;
    align-items: center;
    gap: 0.6rem;
  }
  .acts :global(.kit-key) {
    min-height: 2.65rem;
  }
  /* Between a phone and a desk: the same places, with smaller figures. */
  @container first (max-width: 50rem) {
    .build-now {
      gap: 0.9rem 1.3rem;
      padding-inline: 1.5rem;
    }
    .dial {
      --gauge-size: 8.5rem;
    }
    .numbers {
      --big-number-size: 2.3rem;
    }
    li {
      column-gap: 0.6rem;
    }
    li strong {
      font-size: 1.45rem;
    }
  }
  @media (max-width: 47.5rem) {
    .build-now {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-rows: none;
      gap: 0.8rem 0.6rem;
      padding: 1rem 0.95rem 1.05rem;
    }
    .sky {
      background:
        linear-gradient(
          color-mix(in srgb, var(--bg-void) 74%, transparent),
          color-mix(in srgb, var(--bg-void) 90%, transparent) 45%
        ),
        var(--sky) 62% 30% / cover;
    }
    .about {
      grid-column: 1;
    }
    .dial {
      --gauge-size: 7.4rem;
      grid-row: 1;
      grid-column: 2;
    }
    .needs,
    .numbers {
      grid-column: 1 / -1;
    }
    .numbers {
      --big-number-size: 2.3rem;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .acts > :global(*) {
      flex: 1 1 auto;
    }
  }
  /* The narrowest phones, or larger letters: everything under one another. */
  @media (max-width: 22rem) {
    .about,
    .dial {
      grid-column: 1 / -1;
    }
    .dial {
      grid-row: auto;
      justify-self: start;
    }
    .numbers {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    li b {
      transition: none;
    }
  }
</style>
