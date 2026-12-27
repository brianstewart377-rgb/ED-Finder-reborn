// When a year is looked back on, and which. Apart from the page's words, so that
// Home fetches nothing of the page for its one line.

/** The year that is looked back on: in January still the one before. */
export const yearToLookBackOn = (now: Date): string =>
  String(now.getFullYear() - (now.getMonth() === 0 ? 1 : 0));

/** From 27 December to 15 January Home leads there: the year, and what follows
 * "/year" in the address. */
export function lookBack(now: Date): { year: string; query: string } | null {
  const [month, day] = [now.getMonth() + 1, now.getDate()];
  if (!((month === 12 && day >= 27) || (month === 1 && day <= 15))) return null;
  const year = yearToLookBackOn(now);
  return { year, query: `?of=${year}` };
}
