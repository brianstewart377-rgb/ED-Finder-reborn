<script lang="ts">
  import type { EconomyV1 } from '$lib/api';
  import {
    CONTRIBUTION_LABELS,
    economyChange,
    economyColour,
    economyPercent,
    economyRuleIds,
    economyTotal,
    economyWords,
    pastWhatTheGameShows,
    type EconomyWhySelection,
  } from './economy-presentation';
  import Term from '$lib/features/explore/Term.svelte';
  import { PLAN_WORDS } from './presentation';
  import SnapshotChange from './SnapshotChange.svelte';
  import { economyShifts } from './snapshots';

  type Props = {
    siteId: string;
    view: 'now' | 'after_plan';
    now: EconomyV1[];
    after: EconomyV1[];
    scale: number;
    siteNames: Record<string, string>;
    onwhy: (selection: EconomyWhySelection) => void;
    /** The port's economies in a snapshot of this view, to compare with. */
    then?: EconomyV1[] | null;
    /** Says on the total what it means, where nothing beside the bar does
     * (a build's card; Port economies says it once for all its bars). */
    explain?: boolean;
  };
  let {
    siteId,
    view,
    now,
    after,
    scale,
    siteNames,
    onwhy,
    then = null,
    explain = false,
  }: Props = $props();
  const id = $props.id();
  /** A thinner segment cannot hold its percentage; the legend below has it. */
  const MIN_LABELLED_SHARE = 0.08;
  let focused = $state<string | null>(null);
  let hovered = $state<string | null>(null);
  let dismissed = $state(false);
  const label = $derived(
    view === 'now' ? PLAN_WORDS.now : PLAN_WORDS.afterThePlan,
  );
  const economies = $derived(view === 'now' ? now : after);
  const total = $derived(economyTotal(economies));
  const shifts = $derived(then ? economyShifts(economies, then) : []);
  /** What the port had in the snapshot and has no more. */
  const lost = $derived(
    shifts.filter(
      (shift) => !economies.some((economy) => economy.name === shift.name),
    ),
  );
  const active = $derived(
    dismissed
      ? undefined
      : economies.find((economy) => economy.name === (focused ?? hovered)),
  );

  function why(name: string) {
    onwhy({
      siteId,
      economyName: name,
      ruleIds: economyRuleIds(name, now, after),
    });
  }
</script>

<div
  class="economy-row"
  data-economy-view={view}
  role="group"
  aria-labelledby={`${id}-label`}
  onmouseleave={() => {
    hovered = null;
  }}
>
  <div class="economy-head">
    <h4 id={`${id}-label`}>{label}</h4>
    {#if economies.length && Math.abs(total - 1) > 1e-9}<span
        class="muted"
        data-economy-total-note
        >{#if explain}<Term
            label={`${economyPercent(total)} in all`}
            of="economy-percent"
          />{:else}{economyPercent(total)} in all{/if}</span
      >{/if}
  </div>
  {#if economies.length === 0}
    <p class="muted">No economy</p>
  {:else}
    <div class="economy-track">
      {#each economies as economy, index (economy.name)}
        {@const change = economyChange(economy.name, now, after, view)}
        <button
          type="button"
          class="economy-segment"
          class:changed={change !== null}
          data-economy-name={economy.name}
          data-economy-change={change ?? undefined}
          style:width={`${(economy.strength / scale) * 100}%`}
          style:--economy-colour={economyColour(economy.name)}
          aria-label={`${label}: ${economyWords(economy.name)} ${economyPercent(economy.strength)}. ${change ? `${change}. ` : ''}Open economy rules.`}
          aria-describedby={active?.name === economy.name
            ? `${id}-breakdown-${index}`
            : undefined}
          onfocus={() => {
            focused = economy.name;
            dismissed = false;
          }}
          onblur={() => {
            focused = null;
          }}
          onmouseenter={() => {
            hovered = economy.name;
            dismissed = false;
          }}
          onkeydown={(event) => {
            if (event.key === 'Escape') {
              dismissed = true;
              event.stopPropagation();
            }
          }}
          onclick={() => why(economy.name)}
          >{#if economy.strength / scale >= MIN_LABELLED_SHARE}<span
              class="segment-label"
              aria-hidden="true">{economyPercent(economy.strength)}</span
            >{/if}</button
        >
      {/each}
    </div>
    <ul class="economy-legend" aria-label={`${label} economy legend`}>
      {#each economies as economy (economy.name)}
        {@const change = economyChange(economy.name, now, after, view)}
        <li>
          <span
            class="swatch"
            style:background={economyColour(economy.name)}
            aria-hidden="true"
          ></span>
          <span
            >{economyWords(economy.name)}
            <strong>{economyPercent(economy.strength)}</strong>
            <SnapshotChange
              change={shifts.find((shift) => shift.name === economy.name)
                ?.change ?? null}
            /></span
          >
          {#if change}<span class="change">{change}</span>{/if}
        </li>
      {/each}
      {#each lost as economy (economy.name)}
        <li data-economy-lost={economy.name}>
          <span
            class="swatch"
            style:background={economyColour(economy.name)}
            aria-hidden="true"
          ></span>
          <span
            >{economyWords(economy.name)}
            <strong>{economyPercent(0)}</strong>
            <SnapshotChange change={economy.change} /></span
          >
        </li>
      {/each}
    </ul>
    {#if active}
      <div
        id={`${id}-breakdown-${economies.indexOf(active)}`}
        class="economy-breakdown"
        role="tooltip"
      >
        <strong
          >{economyWords(active.name)}: {economyPercent(active.strength)} ({label})</strong
        >
        {#if pastWhatTheGameShows(active) !== null}
          <p data-economy-stops>
            The game shows no more than 999%. The parts add up to {economyPercent(
              pastWhatTheGameShows(active) ?? 0,
            )}.
          </p>
        {/if}
        <dl>
          {#each Object.entries(CONTRIBUTION_LABELS) as [kind, title] (kind)}
            <div>
              <dt>{title}</dt>
              <dd>
                {#each active.items.filter((item) => item.kind === kind) as item, itemIndex (itemIndex)}
                  <p>
                    {economyPercent(item.value)} (base {economyPercent(
                      item.base,
                    )})
                    {#if item.modifiers.length}
                      · Because of: {item.modifiers
                        .map(
                          (modifier) =>
                            `${modifier.condition} ${modifier.delta >= 0 ? '+' : ''}${economyPercent(modifier.delta)}`,
                        )
                        .join('; ')}
                    {/if}
                    {#if item.floored}
                      · Raised to the least there can be{/if}
                    {#if item.count !== null}
                      · Count: {item.count}{/if}
                    {#if item.source_site_ids.length}
                      · From: {item.source_site_ids
                        .map((source) => siteNames[source] || source)
                        .join(', ')}
                    {/if}
                    {#if item.via_site_id !== null}
                      · By way of: {siteNames[item.via_site_id] ||
                        item.via_site_id}
                    {/if}
                    {#if item.rule_ids.length}
                      · Rules: {item.rule_ids.join(', ')}{/if}
                  </p>
                {:else}
                  Nothing gives it
                {/each}
              </dd>
            </div>
          {/each}
        </dl>
        <p class="muted">Press it to see why. Escape hides this.</p>
      </div>
    {/if}
  {/if}
</div>

<style>
  .economy-row {
    min-width: 0;
  }
  .economy-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem;
    margin-bottom: 0.4rem;
    font-size: 0.8rem;
  }
  h4 {
    margin: 0;
    font-size: 0.85rem;
  }
  p {
    margin: 0.35rem 0;
    font-size: 0.8rem;
    line-height: 1.5;
  }
  .muted {
    color: var(--text-muted, var(--muted));
  }
  .economy-track {
    display: flex;
    width: 100%;
    height: 2rem;
    background: var(--panel-raised);
    border-radius: 0.35rem;
  }
  .economy-track .economy-segment {
    position: relative;
    flex: 0 0 auto;
    min-width: 0;
    max-width: none;
    height: 100%;
    padding: 0;
    border: 1px solid var(--color-panel);
    border-radius: 0;
    background: var(--economy-colour);
    color: var(--accent-text);
    cursor: pointer;
  }
  .economy-segment:first-child {
    border-radius: 0.35rem 0 0 0.35rem;
  }
  .economy-segment:last-child {
    border-radius: 0 0.35rem 0.35rem 0;
  }
  .economy-track .economy-segment:focus-visible {
    z-index: 1;
    outline: 2px solid var(--text);
    outline-offset: 2px;
  }
  .segment-label {
    display: block;
    overflow: hidden;
    white-space: nowrap;
    font-size: 0.75rem;
    font-weight: 700;
  }
  .economy-track .changed {
    box-shadow: inset 0 -4px var(--accent-text);
  }
  .economy-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 1rem;
    padding: 0;
    margin: 0.65rem 0;
    list-style: none;
    font-size: 0.8rem;
  }
  .economy-legend li {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .swatch {
    width: 0.7rem;
    height: 0.7rem;
    flex-shrink: 0;
    border-radius: 0.15rem;
  }
  .change {
    color: var(--text-muted, var(--muted));
    text-decoration: underline dotted;
    text-underline-offset: 0.2em;
  }
  .economy-breakdown {
    margin-top: 0.75rem;
    padding: 0.75rem;
    border: 1px solid var(--line);
    border-radius: 0.35rem;
    background: var(--panel-raised);
    font-size: 0.8rem;
    overflow-wrap: anywhere;
  }
  dl {
    margin: 0.6rem 0;
  }
  dl > div {
    display: grid;
    grid-template-columns: minmax(5rem, 1fr) minmax(0, 4fr);
    gap: 0.5rem;
    margin-top: 0.4rem;
  }
  dt {
    font-weight: 650;
  }
  dd {
    margin: 0;
  }
  dd p:first-child {
    margin-top: 0;
  }
</style>
