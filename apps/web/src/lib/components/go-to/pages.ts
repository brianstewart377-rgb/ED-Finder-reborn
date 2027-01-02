// The pages of the site as "Go to" lists them (GoToBox.svelte), and which of
// them a few typed letters mean.
import { yearToLookBackOn } from '$lib/features/year/look-back';
import { findHome } from '$lib/features/explore/find-link';
import { mapHref, whereToBuyHref } from '$lib/features/map/map-href';
import { PLANNED } from '$lib/galaxy-map/trip-ahead';

export interface SitePage {
  readonly name: string;
  readonly href: string;
  /** Other words for it that somebody may type, not shown. */
  readonly also: string;
  /** Only for who is signed in, or for the owner; nothing: for everybody. */
  readonly for?: 'member' | 'owner';
}

export const PAGES: readonly SitePage[] = [
  { name: 'Now', href: '/', also: 'home front start' },
  { name: 'Find', href: findHome(), also: 'search economy systems' },
  { name: 'Map', href: mapHref(), also: 'galaxy stars' },
  {
    name: 'Flight log',
    href: mapHref(null, 'latest'),
    also: 'journeys days map',
    for: 'member',
  },
  {
    name: 'Planned trips',
    href: mapHref(null, PLANNED),
    also: 'route stops map',
    for: 'member',
  },
  { name: 'System', href: '/system', also: 'look up bodies stations' },
  {
    name: 'Factions',
    href: '/system/factions',
    also: 'bgs influence',
    for: 'member',
  },
  { name: 'Build', href: '/build', also: 'plan colony colonies' },
  {
    name: 'Haul',
    href: '/build/haul',
    also: 'goods carrier deliver',
    for: 'member',
  },
  {
    name: 'Where to buy',
    href: whereToBuyHref('together'),
    also: 'shop goods stations haul',
    for: 'member',
  },
  {
    name: 'Mining',
    href: '/mining',
    also: 'merits powerplay ring sell platinum',
    for: 'member',
  },
  {
    name: 'My runs',
    href: '/mining?view=runs',
    also: 'mining merits sales rate',
    for: 'member',
  },
  {
    name: 'Exobiology',
    // Its own address says nothing when another of its views is open.
    href: '/exobiology?view=targets',
    also: 'targets life samples',
  },
  {
    name: 'My samples',
    href: '/exobiology?view=mine',
    also: 'sell board exobiology income',
    for: 'member',
  },
  {
    name: 'My codex',
    href: '/exobiology?view=codex',
    also: 'exobiology species regions',
    for: 'member',
  },
  {
    name: 'Flown past',
    href: '/exobiology?view=flown',
    also: 'exobiology',
    for: 'member',
  },
  {
    name: 'Not reported',
    href: '/exobiology?view=unreported',
    also: 'exobiology',
    for: 'member',
  },
  {
    name: 'Your year',
    href: '/year',
    also: `${yearToLookBackOn(new Date())} look back month picture`,
    for: 'member',
  },
  { name: 'Account', href: '/account', also: 'plugin journals pcs keys edmc' },
  { name: 'Members', href: '/account/members', also: 'invite', for: 'owner' },
];

/** Those that whoever is here can open. */
export const pagesFor = (who: {
  member: boolean;
  owner: boolean;
}): readonly SitePage[] =>
  PAGES.filter((page) =>
    page.for === 'owner'
      ? who.owner
      : page.for === 'member'
        ? who.member
        : true,
  );

const words = (text: string): string[] => text.toLowerCase().split(/\s+/u);

/**
 * The pages a few letters mean: each word typed begins a word of the page's
 * name or one of its other words. Those meant by their name come first, in the
 * menu's order. Nothing typed is every page.
 */
export function pagesMeant(
  pages: readonly SitePage[],
  typed: string,
): readonly SitePage[] {
  const asked = words(typed.trim()).filter(Boolean);
  if (!asked.length) return pages;
  const begins = (all: readonly string[]) =>
    asked.every((one) => all.some((word) => word.startsWith(one)));
  const named = pages.filter((page) => begins(words(page.name)));
  return [
    ...named,
    ...pages.filter(
      (page) =>
        !named.includes(page) &&
        begins([...words(page.name), ...words(page.also)]),
    ),
  ];
}
