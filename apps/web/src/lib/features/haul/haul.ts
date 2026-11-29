// Words and numbers for the Haul page ("Haul — design", step 4). The figures
// themselves come from the site: the game's own lists, never sums of
// deliveries.
import type { HaulBuild, HaulTable } from '$lib/api/client';

const SITE_TYPES: Readonly<Record<string, string>> = {
  SpaceConstructionDepot: 'Orbital site',
  PlanetaryConstructionDepot: 'Surface site',
  // A system's first port is built at its colonisation ship.
  ColonisationShip: 'System Colonisation Ship',
};

/** "Orbital site", "Surface site" or "System Colonisation Ship", or null
 * when the game did not say. */
export function siteType(type: string | null | undefined): string | null {
  if (!type) return null;
  return SITE_TYPES[type] ?? type;
}

/** The game's share done, as a whole percentage, never rounded up: a site
 * at 99.6% is not finished. */
export function percentDone(progress: number): number {
  const share = Math.min(1, Math.max(0, progress));
  return Math.floor(share * 100 + 1e-9);
}

export function tonnes(amount: number, locale?: string): string {
  return `${amount.toLocaleString(locale)} t`;
}

/** "1 trip" or "12 trips". */
export function tripsText(trips: number): string {
  return trips === 1 ? '1 trip' : `${trips.toLocaleString()} trips`;
}

export interface TimeOptions {
  locale?: string;
  timeZone?: string;
}

function day(date: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** "as of 14:02 today", "as of 14:02 yesterday", or "as of 3 Nov 2025,
 * 14:02". Empty when the time is not a time. */
export function asOf(
  value: string | null | undefined,
  now: Date = new Date(),
  { locale, timeZone }: TimeOptions = {},
): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '';
  const clock = new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  const yesterday = new Date(now.valueOf() - 24 * 60 * 60 * 1000);
  if (day(date, timeZone) === day(now, timeZone)) return `as of ${clock} today`;
  if (day(date, timeZone) === day(yesterday, timeZone))
    return `as of ${clock} yesterday`;
  const when = new Intl.DateTimeFormat(locale, {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
  return `as of ${when}, ${clock}`;
}

/** Whether the carrier's or the hold's column has anything to show: until
 * their figures are known, every good's is empty. */
export function showsCarrier(table: HaulTable): boolean {
  return table.goods.some(
    (good) => good.carrier !== null && good.carrier !== undefined,
  );
}

export function showsHold(table: HaulTable): boolean {
  return table.goods.some(
    (good) => good.hold !== null && good.hold !== undefined,
  );
}

/** The build's system and site, as the page names them. */
export function buildNames(build: HaulBuild): { system: string; site: string } {
  return {
    system: build.system_name ?? 'System not known yet',
    site: build.site_name ?? 'Site not named yet',
  };
}
