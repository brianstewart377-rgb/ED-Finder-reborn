<script lang="ts">
  // What the plan's planned builds take to build: the tonnes of each good and
  // the trips that is. The figures come with the plan's check. The hold size
  // for trips is the member's own, which Haul learns from the EDMC plugin.
  import { createQuery } from '@tanstack/svelte-query';
  import { resolve } from '$app/paths';
  import Term from '$lib/features/explore/Term.svelte';
  import {
    getHaul,
    type PlanCargoGoodV1,
    type PlanEvaluationV1,
    type PlanFacilityV1,
  } from '$lib/api/client';
  import { goesWith } from '$lib/api/pulse';
  import { auth } from '$lib/auth/auth';
  import { tonnes } from '$lib/features/haul/haul';
  import {
    HAUL_HOLD_KEY,
    allTonnes,
    cargoStep,
    hasCargo,
    tripsPhrase,
  } from './cargo';
  import type { PlannerModel } from './model';
  import ShopLink from './ShopLink.svelte';

  let {
    model,
    facilities,
    evaluation,
    stale = false,
    onstep,
  }: {
    model: PlannerModel;
    facilities: PlanFacilityV1[];
    evaluation: PlanEvaluationV1 | null;
    stale?: boolean;
    onstep: (siteId: string) => void;
  } = $props();

  const haul = createQuery(() => ({
    queryKey: HAUL_HOLD_KEY,
    queryFn: ({ signal }) => getHaul(signal),
    enabled: $auth.authenticated,
    // Only the size of the hold is taken from it.
    ...goesWith({ haul: 600 }),
    staleTime: 60_000,
    retry: false,
  }));
  // What Haul knows of the member's ships, for counting trips; a guest has
  // none.
  const ships = $derived($auth.authenticated ? (haul.data ?? null) : null);
  // Whether there is any hold to count trips by.
  const counts = $derived(tripsPhrase(1, ships) !== null);
  const cargo = $derived(evaluation?.cargo ?? null);
  const first = $derived(cargo?.first_port ?? null);
  const firstStep = $derived(
    first
      ? cargoStep(first.site_id, first.facility_id, model.sites, facilities)
      : null,
  );
  const steps = $derived(
    (cargo?.sites ?? []).map((site) => ({
      ...cargoStep(site.site_id, site.facility_id, model.sites, facilities),
      tonnes: site.tonnes,
    })),
  );

  function trips(amount: number): string {
    const phrase = tripsPhrase(amount, ships);
    return phrase === null ? '' : `About ${phrase}.`;
  }
</script>

{#snippet goodsList(goods: PlanCargoGoodV1[], label: string)}
  <ol class="plan-cargo-goods" aria-label={label}>
    {#each goods as good (good.symbol)}
      <li data-good={good.symbol}>
        <span>{good.name}</span>
        <span>{tonnes(good.tonnes)}</span>
      </li>
    {/each}
  </ol>
{/snippet}

{#if cargo}
  <section
    class="plan-pane plan-cargo"
    aria-label="Cargo for planned builds"
    data-testid="plan-cargo"
  >
    {#if stale}<p class="plan-muted">
        Showing the results from before your last change.
      </p>{/if}
    {#if !hasCargo(cargo)}
      <p class="plan-muted" data-testid="plan-cargo-none">
        No build in this plan is still waiting to be started, so there is no
        cargo to count. Sites being built are not counted here;
        <a href={resolve(`/build/haul?system=${model.system_id64}`)}>Haul</a> has
        what each of those still needs.
      </p>
    {:else}
      <div class:stale>
        {#if first && firstStep}
          <div class="plan-cargo-part" data-testid="plan-cargo-first-port">
            <h3>The first port</h3>
            <p>
              <strong>{firstStep.label}: {tonnes(first.tonnes)}.</strong>
              {#if first.later_tonnes !== null}
                A system's first port takes more than the same port built later
                ({tonnes(first.later_tonnes)}).
              {/if}
              <span data-testid="plan-cargo-first-port-trips"
                >{trips(first.tonnes)}</span
              >
            </p>
            <details>
              <summary>Tonnes of each good ({first.goods.length} goods)</summary
              >
              {@render goodsList(first.goods, 'The first port, good by good')}
            </details>
            {#if $auth.authenticated}<ShopLink
                system={model.system_id64}
                step={first.site_id}
                about="the first port"
              />{/if}
          </div>
        {/if}
        {#if steps.length > 0}
          <div class="plan-cargo-part" data-testid="plan-cargo-rest">
            <h3>
              {first
                ? `The other ${steps.length === 1 ? 'planned build' : `${steps.length} planned builds`}`
                : `The ${steps.length === 1 ? 'planned build' : `${steps.length} planned builds`}`}
            </h3>
            <p>
              <strong>{tonnes(cargo.tonnes)}.</strong>
              <span data-testid="plan-cargo-trips">{trips(cargo.tonnes)}</span>
            </p>
            <details open>
              <summary>Tonnes of each good ({cargo.goods.length} goods)</summary
              >
              {@render goodsList(
                cargo.goods,
                'The planned builds together, good by good',
              )}
            </details>
            <details>
              <summary>Each build's own figure</summary>
              <ul
                class="plan-cargo-sites"
                aria-label="Each planned build's own figure"
              >
                {#each steps as step (step.site_id)}
                  <li data-testid={`plan-cargo-site-${step.site_id}`}>
                    {#if step.step !== null}
                      <button type="button" onclick={() => onstep(step.site_id)}
                        >Step {step.step}</button
                      >
                    {/if}
                    <span>{step.label}</span>
                    <span>{tonnes(step.tonnes)}</span>
                  </li>
                {/each}
              </ul>
            </details>
          </div>
        {/if}
        {#if first && steps.length > 0}
          <p data-testid="plan-cargo-all">
            <strong
              >Everything planned, the first port included: {tonnes(
                allTonnes(cargo),
              )}.</strong
            >
            {trips(allTonnes(cargo))}
          </p>
        {/if}
        {#if $auth.authenticated && steps.length > 0}
          <ShopLink
            system={model.system_id64}
            step="all"
            label={first || steps.length > 1
              ? 'Shop for all of these'
              : 'Shop for this'}
          />
        {/if}
        {#if !counts && !haul.isLoading}
          <p class="plan-muted" data-testid="plan-cargo-no-hold">
            Trips are counted once Haul knows your ship's hold size.
          </p>
        {/if}
      </div>
      <p class="plan-muted" data-testid="plan-cargo-source">
        <Term
          label="Estimate"
          help={`From ${cargo.source}. A real site asks a little more or less.`}
        />. Planned builds only:
        <a href={resolve(`/build/haul?system=${model.system_id64}`)}>Haul</a> has
        what the sites being built still need.
      </p>
    {/if}
  </section>
{/if}
