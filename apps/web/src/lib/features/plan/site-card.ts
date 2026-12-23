// What the card for the selected site works out from the plan and its check:
// plain words for a site's status, a facility's name that tells it apart from
// another of the same name, and the market links read from the ports'
// economies (the check sends no list of links of its own).
import type { EconomyItemV1, PlanFacilityV1, PortEconomyV1 } from '$lib/api';
import { facilityShortName } from './facility-names';
import { withLayout } from './layouts';
import type { PlannerSite } from './model';

export const STATUS_LABELS: Readonly<Record<PlannerSite['status'], string>> = {
  planned: 'Planned',
  building: 'Being built',
  complete: 'Finished',
  demolished: 'Demolished',
};

/** What a site's card is called: the site's name, or its facility with its
 * layout. */
export function siteCardTitle(
  site: PlannerSite,
  facilities: readonly PlanFacilityV1[],
): string {
  const facility = facilities.find((item) => item.id === site.facility_id);
  return (
    site.name ||
    withLayout(
      facility ? facilityShortName(facility, facilities) : site.facility_id,
      site.layout,
    )
  );
}

/** The kinds of economy item that are a strong link from another site. */
const STRONG_KINDS: ReadonlySet<EconomyItemV1['kind']> = new Set([
  'strong_link',
  'passed_on_link',
  'planetary_port_link',
]);

export function isStrongLink(item: EconomyItemV1): boolean {
  return STRONG_KINDS.has(item.kind);
}

// The names a facility goes by are shared with the facility picker; they are
// kept in facility-names.ts and given on from here for the card.
export { facilityKind, facilityOptionLabel } from './facility-names';

export interface MarketLinkRow {
  economy: string;
  /** How many sites send this economy to the port by a strong link. */
  strong: number;
  /** How many weak links of this economy the port gets. */
  weak: number;
}

export interface MarketLinks {
  rows: MarketLinkRow[];
  /** Every site with a strong link to the port, each once, first seen first. */
  strongFrom: string[];
}

/** The links a port gets, counted from its economy items. */
export function marketLinks(port: PortEconomyV1 | undefined): MarketLinks {
  const rows: MarketLinkRow[] = [];
  const strongFrom: string[] = [];
  for (const economy of port?.economies ?? []) {
    const strong = new Set<string>();
    let weak = 0;
    for (const item of economy.items) {
      if (isStrongLink(item)) {
        for (const source of item.source_site_ids) {
          if (source === port?.site_id) continue;
          strong.add(source);
          if (!strongFrom.includes(source)) strongFrom.push(source);
        }
      } else if (item.kind === 'weak_links') {
        weak += item.count ?? item.source_site_ids.length;
      }
    }
    if (strong.size || weak)
      rows.push({ economy: economy.name, strong: strong.size, weak });
  }
  return { rows, strongFrom };
}

export interface SiteFeeds {
  /** Each port this site sends a strong link to, and which economies. */
  strong: { portId: string; economies: string[] }[];
  /** How many ports this site reaches by weak links and no strong one. */
  weakOnly: number;
}

/** The ports a site gives to, read from every port's economy items. */
export function siteFeeds(
  siteId: string,
  ports: readonly PortEconomyV1[],
): SiteFeeds {
  const strong: SiteFeeds['strong'] = [];
  let weakOnly = 0;
  for (const port of ports) {
    if (port.site_id === siteId) continue;
    const economies = port.economies
      .filter((economy) =>
        economy.items.some(
          (item) => isStrongLink(item) && item.source_site_ids.includes(siteId),
        ),
      )
      .map((economy) => economy.name);
    if (economies.length) {
      strong.push({ portId: port.site_id, economies });
    } else if (
      port.economies.some((economy) =>
        economy.items.some(
          (item) =>
            item.kind === 'weak_links' && item.source_site_ids.includes(siteId),
        ),
      )
    ) {
      weakOnly += 1;
    }
  }
  return { strong, weakOnly };
}
