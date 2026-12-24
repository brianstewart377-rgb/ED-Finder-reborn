<script lang="ts">
  // The builds other members share with this one. They stand apart from the
  // member's own list and are not in any sum until they are ticked (the
  // owner's decision of 14 December 2026: a friend's site is never in your own
  // list). The tick is kept by the site and not in the browser, because it
  // does one thing for the others too: those who see the build then see when
  // the member docks there. The line above the list says so.
  import { tickSharedHaulBuild, type HaulSharedBuild } from '$lib/api/client';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import { buildNames, isStale, percentDone, tonnes } from './haul';
  import { problemText, readText } from './sharing';

  let {
    builds,
    chosen,
    now,
    onpick,
    onticked,
  }: {
    builds: readonly HaulSharedBuild[];
    /** The market number of the build being looked at, or what else is. */
    chosen: number | string;
    now: Date;
    onpick: (marketId: number) => void;
    /** Called once a tick is kept, so that the page adds up again. */
    onticked: () => void | Promise<void>;
  } = $props();

  let busy = $state<number | null>(null);
  let problem = $state<string | null>(null);

  async function tick(
    build: HaulSharedBuild,
    box: HTMLInputElement,
  ): Promise<void> {
    const on = box.checked;
    busy = build.market_id;
    problem = null;
    try {
      await tickSharedHaulBuild(build.market_id, on);
      await onticked();
    } catch (cause) {
      box.checked = !on;
      problem = problemText(cause);
    } finally {
      busy = null;
    }
  }
</script>

<section class="shared" aria-labelledby="haul-shared-heading">
  <h3 id="haul-shared-heading">Shared with me</h3>
  <p>
    Tick a build to count it with yours. The others who see it then see when you
    dock there.
  </p>
  <ul>
    {#each builds as build (build.market_id)}
      {@const names = buildNames(build)}
      <li>
        <label>
          <input
            type="checkbox"
            checked={build.helping}
            disabled={busy === build.market_id}
            onchange={(event) => void tick(build, event.currentTarget)}
            data-testid={`haul-shared-tick-${build.market_id}`}
          />
          <span class="sr-only"
            >Count {names.site}, shared by {build.owner_name}, in the total</span
          >
        </label>
        <button
          type="button"
          aria-pressed={chosen === build.market_id}
          onclick={() => onpick(build.market_id)}
          data-testid={`haul-shared-${build.market_id}`}
        >
          <Gauge
            value={percentDone(build.progress)}
            max={100}
            text={`${percentDone(build.progress)}%`}
            label="done"
          />
          <span class="words">
            <strong>{names.site}</strong>
            <span>{names.system}</span>
            <span data-testid="haul-shared-owner"
              >{build.owner_name}'s build</span
            >
            <span class="left"
              >{tonnes(build.needs.left_t)} still to deliver</span
            >
            <small class:stale={isStale(build.read_at, now)}
              >{readText(build, now)}</small
            >
          </span>
        </button>
      </li>
    {/each}
  </ul>
  {#if problem}<p
      class="problem"
      role="alert"
      data-testid="haul-shared-problem"
    >
      {problem}
    </p>{/if}
</section>

<style>
  /* The same plate and cards as the member's own systems (BuildList's
     .haul-system and .haul-build), under a heading of its own. */
  .shared {
    --text-muted: var(--text-on-plate);
    display: grid;
    gap: 0.5rem;
    margin-top: 1rem;
    padding: 0.5rem;
    border: 1.5px solid var(--tile-line);
    border-radius: var(--radius-lg);
    background: var(--tile-face);
    background-origin: border-box;
    box-shadow: var(--shadow-tile);
  }
  h3 {
    margin: 0.2rem 0.4rem 0;
    color: var(--heading-on-plate);
    font-family: var(--font-hud);
    font-size: 1.1rem;
    line-height: 1.15;
  }
  .shared > p {
    margin: 0 0.4rem;
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.45;
  }
  .shared > .problem {
    color: var(--danger);
  }
  ul {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    position: relative;
  }
  label {
    position: absolute;
    z-index: 1;
    top: 0.75rem;
    right: 0.9rem;
    display: flex;
    cursor: pointer;
  }
  input {
    width: 1.15rem;
    height: 1.15rem;
    cursor: pointer;
  }
  button {
    --gauge-size: clamp(4.4rem, 6vw, 5.4rem);
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 0.8rem;
    width: 100%;
    padding: 0.6rem 2.6rem 0.6rem 0.7rem;
    border: 1.5px solid var(--field-line);
    border-radius: var(--radius);
    background: var(--well-face);
    background-origin: border-box;
    box-shadow: var(--shadow-well);
    color: var(--text);
    font: inherit;
    font-size: 0.85rem;
    text-align: left;
    cursor: pointer;
    transition:
      border-color 0.16s var(--ease),
      box-shadow 0.16s var(--ease),
      transform 0.16s var(--ease);
  }
  button:is(:hover, :focus-visible) {
    border-color: var(--key-line-lit);
  }
  button:active {
    transform: scale(0.985);
  }
  button[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--number-face);
    background-origin: border-box;
    box-shadow: var(--line-glow);
  }
  .words {
    display: grid;
    gap: 0.15rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .words span,
  .words small {
    color: var(--text-muted);
  }
  .words small {
    font-size: 0.75rem;
  }
  .words small.stale {
    color: var(--warn);
  }
  strong {
    font-family: var(--font-hud);
    font-size: 1.1rem;
    line-height: 1.15;
  }
  .words .left {
    color: var(--text);
    font-variant-numeric: tabular-nums;
    font-weight: 650;
  }
  @media (prefers-reduced-motion: reduce) {
    button {
      transition: none;
    }
  }
</style>
