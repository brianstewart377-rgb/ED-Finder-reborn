// Which step of the plan the member has said each real site is. The plan page
// hands one of these to both places that can say so ("Your sites" and
// "Docked? Build it" on a step), so that what one says the other sees at
// once. Kept where the plans themselves are.
import { fromStore } from 'svelte/store';
import { planLinks } from '$lib/persistence/stores';
import type { JoinedSites } from './haul-sites';

export interface SiteLinks {
  /** The step's id, by the site's market number. */
  readonly joined: JoinedSites;
  /** Says a site is a step, or with null that it is no step after all. */
  join(marketId: number, stepId: string | null): void;
}

export function createSiteLinks(): SiteLinks {
  planLinks.hydrate();
  const kept = fromStore(planLinks);
  return {
    get joined() {
      return kept.current.value;
    },
    join(marketId, stepId) {
      const next = { ...kept.current.value };
      if (stepId) next[String(marketId)] = stepId;
      else delete next[String(marketId)];
      planLinks.set(next);
    },
  };
}
