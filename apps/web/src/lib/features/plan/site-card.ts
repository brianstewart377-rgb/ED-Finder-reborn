// What the card for the selected site works out from the plan and its check:
// plain words for a site's status, a facility's name that tells it apart from
// another of the same name, and the market links read from the ports'
// economies (the check sends no list of links of its own).
import type { EconomyItemV1, PlanFacilityV1, PortEconomyV1 } from '$lib/api';
import type { PlannerSite } from './model';

export const STATUS_LABELS: Readonly<Record<PlannerSite['status'], string>> = {
  planned: 'Planned',
  building: 'Being built',
  complete: 'Finished',
  demolished: 'Demolished',
};

/** The kinds of economy item that are a strong link from another site. */
const STRONG_KINDS: ReadonlySet<EconomyItemV1['kind']> = new Set([
  'strong_link',
  'passed_on_link',
  'planetary_port_link',
]);

export function isStrongLink(item: EconomyItemV1): boolean {
  return STRONG_KINDS.has(item.kind);
}

/**
 * What kind of facility it is, in the words of the facility picker's sections
 * (Orbital starports, outposts and installations; Surface ports, settlements
 * and hubs), so the card and the picker call a facility the same thing.
 */
export function facilityKind(facility: PlanFacilityV1): string {
  if (facility.allowed_location.includes('surface')) {
    if (facility.is_port) return 'port';
    return facility.category === 'settlement' ||
      facility.id.startsWith('surface_settlement_')
      ? 'settlement'
      : 'hub';
  }
  if (facility.is_port) return facility.tier > 1 ? 'starport' : 'outpost';
  return 'installation';
}

/**
 * "Coriolis · T2". Where the catalogue has more than one facility of the same
 * name (three are called "Military"), the kind is added to tell them apart:
 * "Military installation · T2", "Military outpost · T1", "Military hub · T2".
 */
export function facilityOptionLabel(
  facility: PlanFacilityV1,
  facilities: readonly PlanFacilityV1[],
): string {
  const shared = facilities.some(
    (other) => other.id !== facility.id && other.name === facility.name,
  );
  return `${facility.name}${shared ? ` ${facilityKind(facility)}` : ''} · T${facility.tier}`;
}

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
