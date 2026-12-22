// What is said once above the cards on Plan's opening page, of the systems
// there that have no plan. The only place these words are.

/** Where the member's plans are kept, as the page puts it. */
const KEPT = 'in this browser';

/** What to say when `without` of the `shown` systems have no plan; null when
 * every one has. */
export function noPlanText(without: number, shown: number): string | null {
  if (without <= 0) return null;
  const how =
    'to start a plan, or to bring yours over from Raven Colonial with Import from Raven.';
  if (shown === 1) return `This system has no plan ${KEPT} yet. Open it ${how}`;
  if (without === shown)
    return `None of these systems has a plan ${KEPT} yet. Open one ${how}`;
  if (without === 1)
    return `1 of these systems has no plan ${KEPT} yet. Open it ${how}`;
  return `${without} of these systems have no plan ${KEPT} yet. Open one ${how}`;
}
