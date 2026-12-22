// What is said once above the cards on Plan's opening page, of the systems
// there that have no plan. The only place these words are.

/** What to say when `without` of the `shown` systems have no plan where the
 * member's plans are kept; null when every one has. */
export function noPlanText(
  without: number,
  shown: number,
  onAccount = false,
): string | null {
  if (without <= 0) return null;
  const kept = onAccount ? 'on your account' : 'in this browser';
  const how =
    'to start a plan, or to bring yours over from Raven Colonial with Import from Raven.';
  if (shown === 1) return `This system has no plan ${kept} yet. Open it ${how}`;
  if (without === shown)
    return `None of these systems has a plan ${kept} yet. Open one ${how}`;
  if (without === 1)
    return `1 of these systems has no plan ${kept} yet. Open it ${how}`;
  return `${without} of these systems have no plan ${kept} yet. Open one ${how}`;
}
