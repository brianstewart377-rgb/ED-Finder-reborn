<script lang="ts">
  // "Docked? Build it": the box that opens under a step of the plan when the
  // member says they have placed that step in the game.
  //
  // The game never says what kind of facility a construction site is, or
  // which body it is at. The step of the plan says both. So the member starts
  // from the step, and this box offers the real sites Haul has read here
  // that are no step of the plan yet, the one docked at most recently first.
  // "Yes, this is it" links the two (kept in this browser), and the step
  // takes the status the game gives. Nothing is sent to the site, and no
  // browser box is used. To undo it: "Not this step" in Your sites (and a
  // step that took the site's name is still matched by that name, as any
  // step with a site's name is, until the name is changed).
  import { tick } from 'svelte';
  import type { HaulSite } from '$lib/api/client';
  import { asOf, siteType } from '$lib/features/haul/haul';
  import {
    linkPatch,
    progressText,
    sitesForStep,
    type JoinedSites,
  } from './haul-sites';
  import type { PlannerSite } from './model';

  let {
    step,
    index,
    label,
    sites,
    planSites,
    joined,
    looking = false,
    onlink,
    onlook,
    onclose,
  }: {
    step: PlannerSite;
    /** The step's place in the plan, counted from 0. */
    index: number;
    /** The step as the build order names it. */
    label: string;
    /** The member's real sites in this system. */
    sites: readonly HaulSite[];
    planSites: readonly PlannerSite[];
    joined: JoinedSites;
    /** While the site is being asked again. */
    looking?: boolean;
    /** The member said this site is the step; `patch` is what changes on it. */
    onlink: (
      site: HaulSite,
      patch: Partial<Pick<PlannerSite, 'status' | 'name'>>,
    ) => void;
    /** Ask the site again for the member's sites. */
    onlook?: () => void;
    onclose: () => void;
  } = $props();
  const id = $props.id();

  const found = $derived(sitesForStep(step, sites, planSites, joined));
  // The site the member picked; until they pick, the one read most recently.
  let picked = $state<number | null>(null);
  const chosen = $derived(
    found.fits.find((site) => site.market_id === picked) ??
      found.fits[0] ??
      null,
  );
  let rename = $state(true);
  const newName = $derived((chosen?.site_name ?? '').trim().slice(0, 64));

  let box = $state<HTMLElement | null>(null);
  $effect(() => {
    // Opened by a press: the member's hand goes to the first thing to press.
    void tick().then(() =>
      box?.querySelector<HTMLElement>('[data-first]')?.focus(),
    );
  });

  function described(site: HaulSite): string {
    return [siteType(site.site_type), progressText(site), asOf(site.read_at)]
      .filter(Boolean)
      .join(' · ');
  }
  function otherKindText(count: number): string {
    const other = step.slot_kind === 'orbital' ? 'on the surface' : 'in orbit';
    const mine = step.slot_kind === 'orbital' ? 'in orbit' : 'on the surface';
    return count === 1
      ? `1 other site here is ${other}, and this step is ${mine}, so it cannot be this step.`
      : `${count} other sites here are ${other}, and this step is ${mine}, so they cannot be this step.`;
  }
</script>

<!-- The listener only catches Escape from the controls inside the box. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="docked-box"
  role="group"
  aria-labelledby={`${id}-title`}
  bind:this={box}
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onclose();
    }
  }}
  data-testid="plan-docked-box"
>
  <p id={`${id}-title`}>
    <strong>Have you placed step {index + 1}, {label}, in the game?</strong>
  </p>
  {#if found.fits.length > 0}
    <p class="plan-muted">
      {found.fits.length === 1
        ? 'Haul has one construction site of yours in this system that is not in the plan yet.'
        : 'Haul has these construction sites of yours in this system that are not in the plan yet. The one you docked at most recently is first.'}
    </p>
    <ul class="docked-sites">
      {#each found.fits as site, at (site.market_id)}
        <li>
          <label>
            <input
              type="radio"
              name={`${id}-site`}
              value={site.market_id}
              checked={chosen?.market_id === site.market_id}
              onchange={() => (picked = site.market_id)}
              data-first={at === 0 ? '' : undefined}
              data-testid={`plan-docked-site-${site.market_id}`}
            />
            <span>
              <strong>{site.site_name ?? 'A site not named yet'}</strong>
              <span class="plan-muted">{described(site)}</span>
            </span>
          </label>
        </li>
      {/each}
    </ul>
    {#if newName && newName !== step.name}
      <label class="docked-rename">
        <input
          type="checkbox"
          bind:checked={rename}
          data-testid="plan-docked-rename"
        />
        Name the step “{newName}”, as the game does
      </label>
    {/if}
    {#if found.otherKind > 0}
      <p class="plan-muted">{otherKindText(found.otherKind)}</p>
    {/if}
    <div class="docked-buttons">
      <button
        type="button"
        class="docked-yes"
        disabled={!chosen}
        onclick={() => {
          if (chosen) onlink(chosen, linkPatch(step, chosen, rename));
        }}
        data-testid="plan-docked-yes">Yes, this is it</button
      >
      <button type="button" onclick={onclose} data-testid="plan-docked-no"
        >Cancel</button
      >
    </div>
    <p class="plan-muted">
      The step is linked to that site and follows it: being built, then
      finished. To undo it later, open Your sites and press “Not this step”. A
      step that has the site’s name stays linked until you change that name.
    </p>
  {:else}
    <p>
      Haul has no construction site of yours in this system that is not already
      a step of the plan.
      {#if found.otherKind > 0}{otherKindText(found.otherKind)}{/if}
    </p>
    <p class="plan-muted">
      Dock at the site with EDMC running, then press “Look again”. The site
      shows here a few seconds after you dock.
    </p>
    <div class="docked-buttons">
      {#if onlook}
        <button
          type="button"
          disabled={looking}
          onclick={onlook}
          data-first
          data-testid="plan-docked-look"
          >{looking ? 'Looking…' : 'Look again'}</button
        >
      {/if}
      <button
        type="button"
        onclick={onclose}
        data-first={onlook ? undefined : ''}
        data-testid="plan-docked-no">Close</button
      >
    </div>
  {/if}
</div>

<style>
  .docked-box {
    grid-column: 1 / -1;
    display: grid;
    gap: 0.4rem;
    margin-top: 0.25rem;
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--accent);
    border-radius: var(--radius-sm);
    background: var(--panel-raised);
    font-size: 0.8rem;
    line-height: 1.35;
  }
  .docked-box p {
    margin: 0;
  }
  .docked-sites {
    display: grid;
    gap: 0.25rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .docked-sites label,
  .docked-rename {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
    cursor: pointer;
  }
  .docked-sites label > span {
    display: grid;
  }
  .docked-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .docked-buttons button {
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: var(--panel-raised);
    padding: 0.2rem 0.6rem;
    font-size: inherit;
    cursor: pointer;
  }
  .docked-buttons .docked-yes {
    border-color: var(--accent);
    color: var(--accent);
  }
  .docked-buttons button:disabled {
    opacity: 0.6;
    cursor: default;
  }
</style>
