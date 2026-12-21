// Which step of the plan the member has said each real site is. One of these
// is made for the plan page and handed to both places that can say so ("Your
// sites" and "Docked? Build it" on a step), so that what one says the other
// sees at once. Kept in this browser, as the plans themselves are.
import { loadJoined, saveJoined, type JoinedSites } from './haul-sites';

export interface SiteLinks {
  /** The step's id, by the site's market number. */
  readonly joined: JoinedSites;
  /** Says a site is a step, or with null that it is no step after all. */
  join(marketId: number, stepId: string | null): void;
}

export function createSiteLinks(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined,
): SiteLinks {
  let joined = $state<JoinedSites>(loadJoined(storage));
  return {
    get joined() {
      return joined;
    },
    join(marketId, stepId) {
      const next = { ...joined };
      if (stepId) next[String(marketId)] = stepId;
      else delete next[String(marketId)];
      joined = next;
      saveJoined(storage, next);
    },
  };
}
