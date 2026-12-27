<script lang="ts">
  // The card for the body chosen in System layout, as Raven Colonial's body
  // card: what the body is, its slots and builds, and what a port built there
  // would start with. That last part is Plan's own check of a port that is
  // not in the plan (body-card.ts); the card works out no economy itself.
  import { untrack } from 'svelte';
  import type { PlanBodiesV1, PlanFacilityV1 } from '$lib/api';
  import {
    economyColour,
    economyPercent,
    economyWords,
  } from './economy-presentation';
  import { midPlace, placeName, type PlannerLocation } from './locations';
  import {
    countLocationSlots,
    locationSlots,
    MAX_SITES,
    surfaceSlotPrediction,
    type PlannerModel,
    type PlannerSite,
  } from './model';
  import { bodyLook } from './body-colours';
  import PlanIcon from './PlanIcon.svelte';
  import Planet from './Planet.svelte';
  import { evaluatePlanPreview } from './preview';
  import { STATUS_LABELS } from './site-card';
  import { facilityName, facilityShortName } from './facility-names';
  import SlotEditor from './SlotEditor.svelte';
  import { ALL, keptFree, type KeptFree } from './kept-free';
  import Term from '$lib/features/explore/Term.svelte';
  import BodyCouldHave from './BodyCouldHave.svelte';
  import type { CouldHave } from './body-could-have';
  import {
    bodyCardHeading,
    bodyFacts,
    bodyFeatures,
    portStart,
    portStartRequest,
    portToTry,
    type BodyFact,
    type PortStart,
  } from './body-card';

  let {
    location,
    model,
    facilities,
    bodies,
    systemName,
    closeButton = true,
    onclose,
    onslot,
    onkeep,
    onaddbuild,
    onselectsite,
    could = null,
  }: {
    location: PlannerLocation;
    model: PlannerModel;
    facilities: PlanFacilityV1[];
    bodies: PlanBodiesV1;
    systemName: string;
    /** Off inside a side panel, whose own bar has the name and Close. */
    closeButton?: boolean;
    onclose: () => void;
    /** The same as the body's own slot editors in System layout. */
    onslot: (
      ref: string,
      kind: 'orbital' | 'surface',
      value: number | null,
    ) => void;
    /** How many of its free slots to leave empty. */
    onkeep?: (ref: string, change: Partial<KeptFree>) => void;
    /** Opens the choices the "+" in the body's row opens. */
    onaddbuild: (ref: string) => void;
    /** Shows the card of a build on this body. */
    onselectsite: (id: string) => void;
    /** "What could this body have?", where the page can ask it. */
    could?: CouldHave | null;
  } = $props();

  const id = $props.id();
  let element = $state<HTMLElement>();
  const name = $derived(midPlace(placeName(location, systemName)));
  const heading = $derived(bodyCardHeading(location, systemName));
  const look = $derived(bodyLook(location));
  const facts = $derived(bodyFacts(location, bodies));
  const features = $derived(bodyFeatures(location, bodies));
  const used = $derived(countLocationSlots(model, bodies, location.body_ref));
  const slots = $derived(locationSlots(model, bodies, location.body_ref));
  const keep = $derived(keptFree(model, bodies, location.body_ref));
  const hasGround = $derived(
    location.kind !== 'belt' && location.is_landable !== false,
  );
  const allKept = $derived(
    keep.orbital === ALL && (!hasGround || keep.surface === ALL),
  );
  const builds = $derived(
    model.sites.filter((site) => site.body_ref === location.body_ref),
  );
  const atLimit = $derived(model.sites.length >= MAX_SITES);
  const facilityById = $derived(
    new Map(facilities.map((facility) => [facility.id, facility])),
  );
  const port = $derived(portToTry(facilities, location));
  const portName = $derived.by(() => {
    const words = port ? facilityName(port, facilities) : '';
    return words && `${/^[aeiou]/i.test(words) ? 'an' : 'a'} ${words}`;
  });
  const economyFacts = $derived(bodies.economy_facts_generation_id != null);

  let start = $state<PortStart | null>(null);
  let failed = $state(false);
  let attempt = $state(0);
  $effect(() => {
    // One check per body opened. What a port starts with comes from the body
    // and the system alone, so a change to the plan while the card is open
    // does not ask again; the preview cache keeps the answer for next time.
    void attempt;
    const candidate = port;
    if (!candidate || !economyFacts) return;
    const ref = untrack(() => location.body_ref);
    const request = untrack(() =>
      portStartRequest(model, bodies, location, candidate),
    );
    const controller = new AbortController();
    start = null;
    failed = false;
    // A member running down the bodies does not ask about each one passed.
    const timer = setTimeout(() => {
      evaluatePlanPreview(request, controller.signal)
        .then((answer) => {
          if (controller.signal.aborted) return;
          start = portStart(answer, ref);
          failed = start === null;
        })
        .catch(() => {
          if (!controller.signal.aborted) failed = true;
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  function siteName(site: PlannerSite): string {
    const facility = facilityById.get(site.facility_id);
    return (
      site.name ||
      (facility ? facilityShortName(facility, facilities) : site.facility_id)
    );
  }

  function siteNamed(siteId: string): string {
    const at = model.sites.findIndex((site) => site.site_id === siteId);
    return at < 0 ? siteId : `${siteName(model.sites[at])} (step ${at + 1})`;
  }

  function delta(value: number): string {
    return `${value < 0 ? '−' : '+'}${economyPercent(Math.abs(value))}`;
  }

  // A slot editor open inside the card has Escape to itself: the card, and
  // the side panel it may be in, leave the key to it.
  function nestedEscape(event: KeyboardEvent): void {
    if (
      event.key === 'Escape' &&
      event.target instanceof Element &&
      event.target.closest('[role="dialog"]') &&
      element?.contains(event.target.closest('[role="dialog"]'))
    )
      event.preventDefault();
  }

  // Escape closes the card only while focus is inside it, so it never takes
  // the key from a dialog that is open over the plan. Heard on the card
  // itself, before the side panel it may stand beside hears it.
  function keydown(event: KeyboardEvent): void {
    nestedEscape(event);
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    onclose();
  }
</script>

{#snippet named({ label, means }: BodyFact)}
  {#if means}<Term of={means} {label} />{:else}{label}{/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape alone, from the controls inside; every one of them is a real control) -->
<section
  bind:this={element}
  class="plan-pane body-card"
  aria-label={`Selected body: ${[heading.name, heading.kind].filter(Boolean).join(' · ')}`}
  data-plan-body-card={location.body_ref}
  onkeydown={keydown}
>
  {#if closeButton}<div class="body-card-head">
      <h2 class="body-card-title" title={location.name} tabindex="-1">
        <span class="plan-sr-only">Selected body:</span>
        {heading.name}{heading.kind ? ' ' : ''}{#if heading.kind}<span
            class="body-card-kind">· {heading.kind}</span
          >{/if}
      </h2>
      <button
        type="button"
        class="body-card-close"
        aria-label="Close body card"
        onclick={onclose}>Close</button
      >
    </div>{/if}

  <div class="body-card-hero">
    <Planet {look} size={look.star ? 72 : 64} ringed={location.has_rings} />
    <div>
      {#if heading.kind}<strong>{heading.kind}</strong>{/if}
      {#if name !== location.name}<p class="plan-muted body-card-full-name">
          {location.name}
        </p>{/if}
    </div>
  </div>

  <dl class="body-card-facts" data-body-facts>
    {#each facts as fact (fact.label)}
      <div>
        <dt>{@render named(fact)}</dt>
        <dd>{fact.value}</dd>
      </div>
    {/each}
  </dl>

  {#if features.length}
    <section class="body-card-part" aria-labelledby={`${id}-features`}>
      <h3 id={`${id}-features`}>Features</h3>
      <dl class="body-card-facts">
        {#each features as feature (feature.label)}
          <div>
            <dt>{@render named(feature)}</dt>
            <dd>{feature.value}</dd>
          </div>
        {/each}
      </dl>
    </section>
  {/if}

  <section class="body-card-part" aria-labelledby={`${id}-slots`}>
    <h3 id={`${id}-slots`}>Slots</h3>
    <div class="body-card-slots">
      <div class="body-card-slot">
        <span class="body-card-label"
          ><Term of="orbital-slots" label="Orbital" /></span
        >
        <SlotEditor
          label={location.name}
          kind="orbital"
          used={used.orbital_slots}
          value={slots?.orbital_slots ?? null}
          onchange={(value) => onslot(location.body_ref, 'orbital', value)}
          keep={keep.orbital}
          onkeep={onkeep &&
            ((count) => onkeep(location.body_ref, { orbital: count }))}
        />
      </div>
      {#if location.kind !== 'belt'}
        <div class="body-card-slot">
          <span class="body-card-label"
            ><Term of="ground-slots" label="Surface" /></span
          >
          <SlotEditor
            label={location.name}
            kind="surface"
            used={used.surface_slots}
            value={slots?.surface_slots ?? null}
            sourceWords
            source={model.slots[location.body_ref]?.surface_slots != null
              ? 'entered by you'
              : 'predicted'}
            prediction={surfaceSlotPrediction(location.body)}
            disabled={location.is_landable === false}
            onchange={(value) => onslot(location.body_ref, 'surface', value)}
            keep={keep.surface}
            onkeep={onkeep &&
              ((count) => onkeep(location.body_ref, { surface: count }))}
          />
        </div>
      {/if}
    </div>
    {#if onkeep}<label class="body-card-keep"
        ><input
          type="checkbox"
          checked={allKept}
          onchange={(event) => {
            const count = event.currentTarget.checked ? ALL : 0;
            onkeep(location.body_ref, {
              orbital: count,
              surface: hasGround ? count : 0,
            });
          }}
        />
        <Term
          of="leave-empty"
          help="For one slot alone, press the slot figures above."
        /></label
      >{/if}
    <button
      type="button"
      class="body-card-add"
      aria-haspopup="dialog"
      disabled={atLimit}
      title={atLimit
        ? '300-site limit reached. Remove a site before adding another.'
        : undefined}
      onclick={() => onaddbuild(location.body_ref)}
      ><span aria-hidden="true">+</span> Add a build here</button
    >
    {#if could && economyFacts}<BodyCouldHave
        bodyRef={location.body_ref}
        {name}
        {facilities}
        {could}
        siteName={siteNamed}
      />{/if}
  </section>

  <section class="body-card-part" aria-labelledby={`${id}-builds`}>
    <h3 id={`${id}-builds`}>Builds here ({builds.length})</h3>
    {#if builds.length}
      <ul class="body-card-builds" aria-labelledby={`${id}-builds`}>
        {#each builds as site (site.site_id)}
          {@const step = model.sites.indexOf(site) + 1}
          <li>
            <button type="button" onclick={() => onselectsite(site.site_id)}
              >{#if step === 1}<span aria-hidden="true">★&nbsp;</span
                >{/if}{siteName(site)} (step {step})</button
            >
            <span class="plan-muted body-card-build-line"
              ><PlanIcon kind={site.status} />
              {step === 1 ? 'Primary Port · ' : ''}{site.slot_kind === 'orbital'
                ? 'Orbital'
                : 'Surface'} · {STATUS_LABELS[site.status]}</span
            >
          </li>
        {/each}
      </ul>
    {:else}
      <p class="plan-muted">No builds here yet.</p>
    {/if}
  </section>

  <section
    class="body-card-part"
    aria-labelledby={`${id}-start`}
    data-plan-port-start
  >
    <h3 id={`${id}-start`}>What a port here would start with</h3>
    {#if !economyFacts}
      <p class="plan-muted">
        This system's economy data is not available yet, so Plan cannot say.
      </p>
    {:else if !port}
      <p class="plan-muted">Plan's list of builds has no port to try here.</p>
    {:else if failed}
      <p class="plan-muted">Plan could not work this out just now.</p>
      <button
        type="button"
        class="body-card-retry"
        onclick={() => (attempt += 1)}>Try again</button
      >
    {:else if !start}
      <p class="plan-muted" role="status">
        Working out what {portName} here would start with…
      </p>
    {:else}
      <p>
        If {portName} were built here, it would start with {start.economies
          .length
          ? 'these economies:'
          : 'no economy of its own.'}
      </p>
      {#if start.economies.length}
        <ul
          class="port-start-economies"
          aria-label={`Economies ${portName} here would start with`}
        >
          {#each start.economies as economy (economy.name)}
            <li data-economy-name={economy.name}>
              <p class="port-start-economy">
                <span
                  class="body-card-swatch"
                  style:background={economyColour(economy.name)}
                  aria-hidden="true"
                ></span>
                <strong>{economyWords(economy.name)}</strong>
                <strong class="port-start-total"
                  >{economyPercent(economy.total)}</strong
                >
              </p>
              <ul class="port-start-lines">
                <li>Starts at {economyPercent(economy.base)}</li>
                {#each economy.changes as change (change.condition)}
                  <li class="port-start-change">
                    <span class="port-start-delta">{delta(change.delta)}</span>
                    <span>{change.words}</span>
                  </li>
                {/each}
                {#if economy.floored}
                  <li>
                    Raised to {economyPercent(economy.total)}, the lowest
                    {economyWords(economy.name)} starts at{economy.total < 1
                      ? ' (assumed, not measured)'
                      : ''}
                  </li>
                {/if}
              </ul>
            </li>
          {/each}
        </ul>
      {/if}
      <p class="plan-muted">Links from other builds would add to it.</p>
      {#if start.unknowns.length}
        <p class="body-card-label" id={`${id}-unknowns`}>
          Not known about this body or system, so left out:
        </p>
        <ul class="port-start-unknowns" aria-labelledby={`${id}-unknowns`}>
          {#each start.unknowns as unknown (unknown)}<li>{unknown}</li>{/each}
        </ul>
      {/if}
    {/if}
  </section>
</section>

<style>
  .body-card {
    display: grid;
    gap: 0.6rem;
    font-size: 0.85rem;
  }
  .body-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  /* A body's name keeps its case: in "10 b" the b is a moon, where a "B"
     would be a star. */
  .body-card-title {
    min-width: 0;
    overflow-wrap: anywhere;
    text-transform: none;
  }
  .body-card-kind {
    color: var(--text-muted);
    font-size: 0.85em;
    font-weight: 400;
  }
  .body-card-hero {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    padding: 0.35rem 0.6rem 0.35rem 1rem;
  }
  .body-card-hero strong {
    font-size: 0.95rem;
  }
  .body-card-full-name {
    margin: 0.15rem 0 0;
    font-size: 0.78rem;
  }
  .body-card-title:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .body-card-close {
    flex: 0 0 auto;
    min-height: 2rem;
  }
  .body-card-facts {
    display: grid;
    gap: 0.2rem;
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .body-card-facts > div {
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.2rem 0;
    border-bottom: 1px solid color-mix(in srgb, var(--line) 60%, transparent);
  }
  .body-card-facts dt {
    flex: 0 0 auto;
    color: var(--text-muted);
  }
  .body-card-facts dd {
    min-width: 0;
    margin: 0;
    text-align: right;
    overflow-wrap: anywhere;
  }
  .body-card-part {
    display: grid;
    gap: 0.35rem;
    padding-top: 0.5rem;
    border-top: 1px solid var(--line);
  }
  .body-card-part h3 {
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 700;
  }
  .body-card-part h3,
  .body-card-part p {
    margin: 0;
  }
  .body-card-label {
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 650;
  }
  .body-card-slots {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
  }
  .body-card-slot {
    display: flex;
    align-items: flex-start;
    gap: 0.4rem;
  }
  .body-card-slot .body-card-label {
    line-height: 24px;
  }
  .body-card-keep {
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }
  .body-card-add {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    width: 100%;
    padding: 0.3rem 0.6rem;
    border: 1px dashed var(--neon);
    background: transparent;
    font-weight: 650;
  }
  .body-card-add:hover:not(:disabled) {
    background: var(--neon-soft);
  }
  .body-card-builds {
    display: grid;
    gap: 0.3rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* Each build: its button, then where it is and how far along, under it. */
  .body-card-builds li {
    display: grid;
    gap: 0.15rem;
  }
  .body-card-builds button {
    padding: 0.35rem 0.7rem;
    font-weight: 650;
    text-align: left;
  }
  .body-card-build-line {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.75rem;
  }
  .body-card-retry {
    justify-self: start;
  }
  .port-start-economies {
    display: grid;
    gap: 0.45rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .port-start-economy {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }
  .port-start-total {
    margin-left: auto;
    font-variant-numeric: tabular-nums;
  }
  .body-card-swatch {
    flex: 0 0 auto;
    width: 0.65rem;
    height: 0.65rem;
    border-radius: 0.15rem;
  }
  .port-start-lines {
    display: grid;
    gap: 0.1rem;
    margin: 0.15rem 0 0;
    padding-left: 1rem;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  /* A reason that runs onto a second line stays clear of its figure. */
  .port-start-change {
    display: flex;
    gap: 0.35rem;
  }
  .port-start-delta {
    flex: 0 0 2.6rem;
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }
  .port-start-unknowns {
    margin: 0;
    padding-left: 1.1rem;
    list-style: disc;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
</style>
