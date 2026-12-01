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

/** "12.3 ly"; "0 ly" for a station in the build's own system. */
export function lightYears(distance: number): string {
  if (distance < 0.05) return '0 ly';
  return `${distance.toLocaleString(undefined, { maximumFractionDigits: 1 })} ly`;
}

/** "1,234 ls from the star", or empty when not known. */
export function fromArrival(distance: number | null | undefined): string {
  if (distance === null || distance === undefined) return '';
  return `${Math.round(distance).toLocaleString()} ls from the star`;
}

const PAD_NAMES: Readonly<Record<string, string>> = {
  S: 'small pad',
  M: 'medium pad',
  L: 'large pad',
};

/** "large pad", or "pad not known". */
export function padText(pad: string | null | undefined): string {
  return (pad && PAD_NAMES[pad]) || 'pad not known';
}

const DAY = 24 * 60 * 60 * 1000;

/** How old a market's figures are: "today", "1 day old", "45 days old".
 * Empty when the time is not a time. */
export function ageText(
  value: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '';
  const days = Math.max(0, Math.floor((now.valueOf() - date.valueOf()) / DAY));
  if (days === 0) return 'today';
  return days === 1 ? '1 day old' : `${days.toLocaleString()} days old`;
}

/** "5,000 cr". */
export function credits(price: number): string {
  return `${price.toLocaleString()} cr`;
}

const PAD_KEY = 'edfinder.haul.pad';

/** The pad size the member picked last, on this browser; large if none. */
export function rememberedPad(): 'S' | 'M' | 'L' {
  try {
    const pad = globalThis.localStorage?.getItem(PAD_KEY);
    if (pad === 'S' || pad === 'M' || pad === 'L') return pad;
  } catch {
    // Storage can be missing or refused; large is the first guess.
  }
  return 'L';
}

export function rememberPad(pad: 'S' | 'M' | 'L'): void {
  try {
    globalThis.localStorage?.setItem(PAD_KEY, pad);
  } catch {
    // Not remembered, which only means asking again.
  }
}
