/**
 * Where the app's links into Find go. Find opens on Find by economy, as
 * serializeEconomySearchParams({ on: true }) writes it (find-home.test.ts holds
 * the two together). Written out here, as the menu of every page has this link
 * and needs nothing else of Find.
 */
export const findHome = (): `/find?${string}` => '/find?by=economy';

/** The same, with "Only what I can claim now" ticked. */
export const findClaimable = (): `/find?${string}` =>
  '/find?by=economy&claimable=now';

/** Find, with Compare open. */
export const compareHref = (): `/find?${string}` =>
  '/find?by=economy&open=compare';
