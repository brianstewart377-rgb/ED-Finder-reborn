/**
 * The bodies a system is said to have: its stars, planets and moons. The galaxy
 * data also lists the empty points that two bodies circle (barycentres) and the
 * clumps of belts, which the game does not count. Every page that says how many
 * bodies a system has counts these, as the API does (find_inputs.py).
 */
export const starsAndPlanets = <
  Body extends Readonly<{ bodyType: string | null }>,
>(
  bodies: readonly Body[],
): Body[] =>
  bodies.filter(({ bodyType }) => bodyType === 'star' || bodyType === 'planet');
