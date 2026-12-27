<script lang="ts">
  // What the member wants: which of the system's stats should be better and by
  // how much, what market a port should have, and what may happen to the
  // builds they have planned already. One question after another, each shown
  // only once it matters; the rest is folded away.
  import type { PlanStatsV1 } from '$lib/api/client';
  import { ratingEconomyLabel } from '$lib/components/system-detail-format';
  import Term from '$lib/features/explore/Term.svelte';
  import { ECONOMY_NAMES } from '$lib/features/explore/economy-state';
  import {
    DEMOLISH_HELP,
    STEPS_UP,
    emptyAsk,
    statLabel,
    stepUp,
    type Ask,
    type ChosenSwitches,
    type Goal,
    type ProposeSwitches,
    type StatName,
  } from './propose';
  import { STAT_MEANS, STAT_ROWS, signedStat } from './stats-presentation';

  let {
    goals = $bindable(),
    asks = $bindable(),
    markets = $bindable(),
    chosen = $bindable(),
    switches,
    stats,
    places,
    planned,
    noOrbitalCount,
    onslots,
    keptEmpty,
  }: {
    goals: Goal[];
    asks: Ask[];
    /** Whether the markets are part of the request. */
    markets: boolean;
    /** The switches the member has set, and as they are. */
    chosen: ChosenSwitches;
    switches: ProposeSwitches;
    /** The stats with the whole plan built, as the Summary shows them; null
     * while they are not known. */
    stats: PlanStatsV1 | null;
    /** Where a market can be asked for: a body, and what port it has. */
    places: { body_ref: string; ground?: true; label: string }[];
    /** Builds only planned, the first port left out. */
    planned: number;
    /** Bodies whose orbital slots are not counted. */
    noOrbitalCount: number;
    /** Opens the list of all slot counts. */
    onslots?: () => void;
    /** The free slots the member leaves empty. */
    keptEmpty: { slots: number; bodies: number };
  } = $props();
  const id = $props.id();

  function toggle(stat: StatName): void {
    goals = goals.some((goal) => goal.stat === stat)
      ? goals.filter((goal) => goal.stat !== stat)
      : // In the order of the tiles, whichever was pressed first.
        STAT_ROWS.flatMap(([key]) =>
          key === stat
            ? [
                {
                  stat,
                  at_least: stats ? stepUp(stats[stat], STEPS_UP[0]) : null,
                },
              ]
            : goals.filter((goal) => goal.stat === key),
        );
  }
</script>

<fieldset class="propose-want">
  <legend>What should get better?</legend>
  <div class="tiles">
    {#each STAT_ROWS as [stat, label] (stat)}
      <button
        type="button"
        class="tile"
        aria-pressed={goals.some((goal) => goal.stat === stat)}
        disabled={!stats}
        data-propose-stat={stat}
        onclick={() => toggle(stat)}
      >
        <span>{label}</span>
        <strong>{stats ? signedStat(stats[stat]) : '…'}</strong>
      </button>
    {/each}
    <button
      type="button"
      class="tile"
      aria-pressed={markets}
      data-testid="plan-propose-markets"
      onclick={() => (markets = !markets)}
    >
      <span>A port's economy</span>
      <strong>{markets ? 'Chosen' : 'Choose'}</strong>
    </button>
  </div>
  <p class="under">
    <Term
      label="What the figures are"
      help="Your system's stats with the whole plan built, as the Summary counts them. Data by DaftMav."
    />
  </p>
</fieldset>

{#each goals as goal (goal.stat)}
  {@const now = stats?.[goal.stat] ?? 0}
  <fieldset class="goal" data-propose-goal={goal.stat}>
    <legend
      ><Term of={STAT_MEANS[goal.stat]} label={statLabel(goal.stat)} /></legend
    >
    <div class="how-much">
      <div
        class="kit-switch-row"
        role="group"
        aria-label={`${statLabel(goal.stat)}: how much more`}
      >
        {#each STEPS_UP as step (step)}
          <button
            type="button"
            aria-pressed={goal.at_least === stepUp(now, step)}
            onclick={() => (goal.at_least = stepUp(now, step))}>+{step}</button
          >
        {/each}
      </div>
      <label
        ><span>At least</span>
        <input
          type="number"
          step="any"
          inputmode="numeric"
          min="-10000"
          max="10000"
          bind:value={goal.at_least}
          aria-label={`${statLabel(goal.stat)}: at least`}
        /></label
      >
    </div>
  </fieldset>
{/each}

{#if markets}
  <fieldset class="plan-propose-asks">
    <legend>Which economy, at which port?</legend>
    {#each asks as ask, index (index)}
      <div class="plan-propose-ask" data-testid="plan-propose-ask">
        <label class="wide">
          <span>Port</span>
          <select
            bind:value={
              () => (ask.ground ? `${ask.body_ref} ground` : ask.body_ref),
              (value) => {
                const [ref, ground] = value.split(' ');
                ask.body_ref = ref;
                ask.ground = ground ? true : undefined;
              }
            }
            aria-label={`Market ${index + 1}: the port`}
          >
            <option value="">Choose a body…</option>
            {#each places as place (`${place.body_ref} ${place.ground}`)}
              <option
                value={place.ground
                  ? `${place.body_ref} ground`
                  : place.body_ref}>{place.label}</option
              >
            {/each}
          </select>
        </label>
        <label>
          <span>Main economy</span>
          <select
            bind:value={ask.first}
            onchange={() => {
              if (ask.second === ask.first) ask.second = '';
            }}
            aria-label={`Market ${index + 1}: first economy`}
          >
            <option value="">Choose…</option>
            {#each ECONOMY_NAMES as name (name)}
              <option value={name}>{ratingEconomyLabel(name)}</option>
            {/each}
          </select>
        </label>
        <label>
          <span>Second</span>
          <select
            bind:value={ask.second}
            aria-label={`Market ${index + 1}: second economy`}
          >
            <option value="">Any</option>
            {#each ECONOMY_NAMES.filter((name) => name !== ask.first) as name (name)}
              <option value={name}>{ratingEconomyLabel(name)}</option>
            {/each}
          </select>
        </label>
        {#if asks.length > 1}
          <button
            type="button"
            class="small"
            aria-label={`Remove market ${index + 1}`}
            onclick={() => (asks = asks.filter((_, at) => at !== index))}
            >Remove</button
          >
        {/if}
      </div>
    {/each}
    <button
      type="button"
      class="small"
      data-testid="plan-propose-add-ask"
      disabled={asks.length >= 16}
      onclick={() => (asks = [...asks, emptyAsk()])}
      ><span aria-hidden="true">+</span> Another port</button
    >
  </fieldset>
{/if}

{#if planned > 0 && (goals.length > 0 || markets)}
  <fieldset class="planned" data-testid="plan-propose-planned">
    <legend>And your {planned} planned build{planned === 1 ? '' : 's'}?</legend>
    <div class="two">
      {#each [[true, 'Keep and add to them', 'Your plan stays as it is'], [false, 'Plan them again', 'Only what is built or being built stays']] as const as [keep, words, note] (words)}
        <label class="tile" class:on={switches.keepPlanned === keep}>
          <input
            type="radio"
            name={`${id}-planned`}
            checked={switches.keepPlanned === keep}
            onchange={() => (chosen.keepPlanned = keep)}
          />
          <span
            ><strong>{words}</strong>
            <small>{note}</small></span
          >
        </label>
      {/each}
    </div>
  </fieldset>
{/if}

<details class="more">
  <summary>More choices</summary>
  <label
    ><input
      type="checkbox"
      checked={switches.fill}
      onchange={(event) => (chosen.fill = event.currentTarget.checked)}
    /> Fill every free slot</label
  >
  <label
    ><input
      type="checkbox"
      checked={switches.usePredicted}
      onchange={(event) => (chosen.usePredicted = event.currentTarget.checked)}
    /> Build on predicted ground slots, marked as guesses</label
  >
  <label
    ><input
      type="checkbox"
      checked={switches.mayDemolish}
      onchange={(event) => (chosen.mayDemolish = event.currentTarget.checked)}
    />
    <span
      ><Term
        label="May demolish builds that stand"
        help={`Each one is named first, with what you lose, and only where it wins enough. ${DEMOLISH_HELP}`}
      /></span
    ></label
  >
</details>

{#if keptEmpty.slots > 0}
  <p class="under" data-testid="plan-propose-kept-empty">
    {keptEmpty.slots}
    {keptEmpty.slots === 1 ? 'slot stays' : 'slots stay'} empty on {keptEmpty.bodies}
    {keptEmpty.bodies === 1 ? 'body' : 'bodies'}, as you
    <Term
      label="marked them"
      help="Press a body's slot figures in System layout to change how many of its slots stay empty."
    />.
  </p>
{/if}
{#if noOrbitalCount > 0}
  <p class="under" data-testid="plan-propose-no-orbital">
    Nothing will go in orbit at {noOrbitalCount}
    {noOrbitalCount === 1 ? 'body' : 'bodies'}:
    <Term
      label="no orbital count yet"
      help="Orbital slots are never guessed. Enter the counts, and they will be used."
    />.
    {#if onslots}<button
        type="button"
        class="slots"
        onclick={onslots}
        data-testid="plan-propose-slots">Type them in</button
      >{/if}
  </p>
{/if}

<style>
  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    float: left;
    width: 100%;
    margin-bottom: 0.6rem;
    padding: 0;
    color: var(--text);
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 700;
  }
  legend + * {
    clear: both;
  }
  .propose-want legend {
    font-size: 1.25rem;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.6rem;
  }
  .two {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.6rem;
  }
  button.tile {
    display: grid;
    align-content: space-between;
    justify-items: start;
    gap: 0.5rem;
    min-height: 5.2rem;
    padding: 0.7rem 0.8rem;
    font-size: 0.85rem;
    line-height: 1.2;
    text-align: left;
    white-space: normal;
  }
  button.tile strong {
    font-family: var(--font-hud);
    font-size: 1.6rem;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  button.tile:last-child strong {
    font-size: 1.1rem;
  }
  label.tile {
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
    padding: 0.8rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--well-face);
    cursor: pointer;
  }
  label.tile:hover {
    border-color: var(--neon);
  }
  label.tile.on {
    border-color: var(--accent);
    background: var(--neon-soft);
  }
  label.tile:has(input:focus-visible) {
    outline: 3px solid var(--focus);
    outline-offset: 2px;
  }
  label.tile span {
    display: grid;
    gap: 0.2rem;
  }
  label.tile small {
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  input:is([type='radio'], [type='checkbox']) {
    flex: none;
    width: 1.1rem;
    height: 1.1rem;
    min-height: 0;
    margin: 0.1rem 0 0;
    accent-color: var(--accent);
  }
  .goal,
  .plan-propose-asks {
    padding: 0.8rem 0.9rem 0.9rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
  }
  .how-much {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem 1rem;
  }
  .kit-switch-row {
    display: inline-flex;
    gap: 0.15rem;
  }
  .kit-switch-row button {
    min-width: 3.6rem;
    min-height: 2.4rem;
    font-variant-numeric: tabular-nums;
  }
  .how-much label {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .how-much input {
    width: 6.5rem;
    min-height: 2.4rem;
    padding: 0 0.6rem;
    font-size: 1.05rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .plan-propose-ask {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.6rem;
    margin-bottom: 0.8rem;
  }
  .plan-propose-ask label {
    display: grid;
    gap: 0.3rem;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .plan-propose-ask .wide {
    grid-column: 1 / -1;
  }
  .plan-propose-ask select {
    width: 100%;
    min-width: 0;
    min-height: 2.6rem;
    padding: 0 0.7rem;
    font-size: 0.9rem;
  }
  .small {
    justify-self: start;
    min-height: 2.2rem;
    padding: 0 0.9rem;
    font-size: 0.82rem;
  }
  .more summary {
    width: fit-content;
    color: var(--text-muted);
    font-size: 0.85rem;
    cursor: pointer;
  }
  .more label {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    margin-top: 0.6rem;
    font-size: 0.88rem;
  }
  .under {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .slots {
    min-height: 1.75rem;
    padding: 0.1rem 0.6rem;
    font-size: 0.8rem;
  }
  .propose-want .under {
    margin-top: 0.5rem;
  }
  @media (max-width: 30rem) {
    .tiles {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .two {
      grid-template-columns: 1fr;
    }
  }
</style>
