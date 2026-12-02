<script lang="ts">
  // The member's real construction sites in this system, from Haul, beside
  // the plan: how far along each is by the game's own figures, and which
  // step of the plan has its name. Shown only to a signed-in member with
  // sites here.
  import { createQuery } from '@tanstack/svelte-query';
  import { resolve } from '$app/paths';
  import { getHaulSites } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import { asOf, siteType } from '$lib/features/haul/haul';
  import type { Id64 } from '$lib/domain/id64';
  import {
    HAUL_SITES_KEY,
    planStep,
    progressText,
    sitesIn,
    statusToSet,
    statusWord,
  } from './haul-sites';
  import type { PlannerModel, PlannerSite } from './model';

  let {
    systemId,
    model,
    onstatus,
    onstep,
  }: {
    systemId: Id64;
    model: PlannerModel;
    onstatus: (siteId: string, status: PlannerSite['status']) => void;
    onstep: (siteId: string) => void;
  } = $props();

  const all = createQuery(() => ({
    queryKey: HAUL_SITES_KEY,
    queryFn: ({ signal }) => getHaulSites(signal),
    enabled: $auth.authenticated,
    staleTime: 60_000,
    retry: false,
  }));
  const here = $derived(
    $auth.authenticated && all.data ? sitesIn(all.data.sites, systemId) : [],
  );
  const rows = $derived(
    here.map((site) => {
      const index = planStep(site, model.sites);
      const planned = index === null ? null : model.sites[index];
      return {
        site,
        index,
        planned,
        next: planned ? statusToSet(planned.status, site.state) : null,
      };
    }),
  );
</script>

{#if here.length > 0}
  <details class="plan-pane plan-haul-sites" open data-testid="plan-haul-sites">
    <summary>Your construction sites here, from Haul ({here.length})</summary>
    <ul>
      {#each rows as row (row.site.market_id)}
        <li data-testid={`plan-haul-site-${row.site.market_id}`}>
          <strong>{row.site.site_name ?? 'A site not named yet'}</strong>
          <span class="plan-muted">
            {[
              siteType(row.site.site_type),
              progressText(row.site),
              asOf(row.site.read_at),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {#if row.planned && row.index !== null}
            {@const planned = row.planned}
            <span>
              <button
                type="button"
                class="plan-haul-step"
                onclick={() => onstep(planned.site_id)}
                >Step {row.index + 1} of the plan</button
              >
              ({statusWord(planned.status)})
            </span>
            {#if row.next}
              {@const next = row.next}
              <button
                type="button"
                onclick={() => onstatus(planned.site_id, next)}
                >Mark as {statusWord(next)} in the plan</button
              >
            {/if}
          {:else}
            <span class="plan-muted">Not in the plan under this name</span>
          {/if}
        </li>
      {/each}
    </ul>
    <p class="plan-muted">
      The game says where each site is and how far along, not what is being
      built, so a site is matched to the plan by its name.
      <a href={resolve('/haul')}>Open Haul</a> for what each still needs.
    </p>
  </details>
{/if}
