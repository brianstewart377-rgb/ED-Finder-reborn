<script lang="ts">
  // The member's real construction sites in this system, from Haul, beside
  // the plan: how far along each is by the game's own figures, and which
  // step of the plan has its name. Shown only to a signed-in member with
  // sites here. By default the plan moves on by itself when the game says a
  // site is being built or finished (never backwards); the member can turn
  // that off and press the buttons instead.
  import { untrack } from 'svelte';
  import { createQuery } from '@tanstack/svelte-query';
  import { resolve } from '$app/paths';
  import { getHaulSites } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import { asOf, siteType } from '$lib/features/haul/haul';
  import type { Id64 } from '$lib/domain/id64';
  import {
    HAUL_SITES_KEY,
    followsTheGame,
    moveKey,
    planStep,
    progressText,
    rememberFollowing,
    sitesIn,
    statusToSet,
    statusWord,
    stepsToChoose,
  } from './haul-sites';
  import type { PlannerModel, PlannerSite } from './model';
  import { createSiteLinks, type SiteLinks } from './site-links.svelte';

  let {
    systemId,
    model,
    onstatus,
    onstep,
    facilityName = (id: string) => id,
    count = $bindable(0),
    links: given,
    hold = false,
    putBack = [],
    onmoved,
  }: {
    systemId: Id64;
    model: PlannerModel;
    onstatus: (siteId: string, status: PlannerSite['status']) => void;
    onstep: (siteId: string) => void;
    /** A facility's name in the planner's catalogue, for the step list. */
    facilityName?: (facilityId: string) => string;
    /** How many of the member's sites are here, for the page's toolbar. */
    count?: number;
    /** Which step the member has said a real site is. The plan page hands
     * over the one it shares with the build order; alone, the panel keeps
     * its own. */
    links?: SiteLinks;
    /** The plan is just being read from the member's account: it moves on by
     * itself only after that, so that it is the newest one that does. */
    hold?: boolean;
    /** The moves the member has undone (moveKey): not made again by itself. */
    putBack?: readonly string[];
    /** The plan has moved on by itself: the step, and what it was and is. */
    onmoved?: (
      siteId: string,
      was: PlannerSite['status'],
      now: PlannerSite['status'],
    ) => void;
  } = $props();

  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  let follow = $state(followsTheGame(storage));
  // Which step the member has said a real site is, by the site's number.
  // svelte-ignore state_referenced_locally
  const links = given ?? createSiteLinks();
  const joined = $derived(links.joined);
  const join = (marketId: number, stepId: string | null): void =>
    links.join(marketId, stepId);

  /** "Step 3: Orbital outpost" or "Step 3: Home port (Orbital outpost)". */
  function stepLabel(index: number): string {
    const step = model.sites[index];
    const kind = facilityName(step.facility_id);
    return step.name
      ? `Step ${index + 1}: ${step.name} (${kind})`
      : `Step ${index + 1}: ${kind}`;
  }
  // What has been moved on since this page opened, for the line under the
  // list, and the moves already made so none is made twice.
  let moved = $state<string[]>([]);
  const made: string[] = [];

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
  $effect(() => {
    count = here.length;
  });
  const rows = $derived(
    here.map((site) => {
      const index = planStep(site, model.sites, joined);
      const planned = index === null ? null : model.sites[index];
      return {
        site,
        index,
        planned,
        said: joined[String(site.market_id)] === planned?.site_id,
        choices: planned ? [] : stepsToChoose(site, model.sites, joined),
        next: planned ? statusToSet(planned.status, site.state) : null,
      };
    }),
  );

  $effect(() => {
    if (!follow || hold) return;
    for (const row of rows) {
      if (!row.planned || row.index === null || !row.next) continue;
      const { site_id: id, status: was } = row.planned;
      const key = moveKey(id, row.next);
      if (made.includes(key) || putBack.includes(key)) continue;
      made.push(key);
      onstatus(id, row.next);
      onmoved?.(id, was, row.next);
      const line = `Step ${row.index + 1} is now ${statusWord(row.next)}.`;
      untrack(() => (moved = [...moved, line]));
    }
  });
</script>

{#if here.length > 0}
  <section
    class="plan-pane plan-haul-sites"
    aria-label="Your construction sites here, from Haul"
    data-testid="plan-haul-sites"
  >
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
            {#if row.said}
              <button
                type="button"
                class="plan-haul-unjoin"
                onclick={() => join(row.site.market_id, null)}
                >Not this step</button
              >
            {/if}
            {#if row.next && (!follow || putBack.includes(moveKey(planned.site_id, row.next)))}
              {@const next = row.next}
              <button
                type="button"
                onclick={() => onstatus(planned.site_id, next)}
                >Mark as {statusWord(next)} in the plan</button
              >
            {/if}
          {:else}
            <span class="plan-muted">Not in the plan under this name</span>
            {#if row.choices.length > 0}
              <label class="plan-haul-join">
                Which step of the plan is this?
                <select
                  data-testid={`plan-haul-join-${row.site.market_id}`}
                  onchange={(event) => {
                    join(row.site.market_id, event.currentTarget.value || null);
                    event.currentTarget.value = '';
                  }}
                >
                  <option value="">Choose a step</option>
                  {#each row.choices as choice (choice)}
                    <option value={model.sites[choice].site_id}
                      >{stepLabel(choice)}</option
                    >
                  {/each}
                </select>
              </label>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
    {#if moved.length > 0}
      <p role="status" data-testid="plan-haul-moved">
        Moved on from the game just now: {moved.join(' ')}
      </p>
    {/if}
    <label class="plan-haul-follow">
      <input
        type="checkbox"
        checked={follow}
        onchange={(event) => {
          follow = event.currentTarget.checked;
          rememberFollowing(storage, follow);
        }}
        data-testid="plan-haul-follow"
      />
      Move the plan on by itself when the game says a site is being built or finished
    </label>
    <p class="plan-muted">
      Sites are matched to your plan by name. If one is wrong, choose its step.
      <a href={resolve(`/build/haul?system=${systemId}`)}>Open Haul</a> for what each
      still needs.
    </p>
  </section>
{/if}
