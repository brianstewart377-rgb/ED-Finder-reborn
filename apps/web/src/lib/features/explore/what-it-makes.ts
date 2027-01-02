/**
 * What a port of each economy sells, of what builds need: for who does not know which
 * to look for. From what real ports sell and what each build takes
 * (cpe/data/goods.json and cargo.json), which what-it-makes.test.ts holds this to.
 */
import type { EconomyName } from '$lib/api/client';

const HARDLY = 'Almost nothing that a build needs';
export const MAKES: Readonly<Record<EconomyName, string>> = {
  Agriculture: 'Water, grain, coffee, beer',
  Extraction: HARDLY,
  HighTech: 'Robotics, pesticides, H.E. suits',
  Industrial: 'Food cartridges, power generators, building fabricators',
  Military: 'Weapons and armour, which few builds need',
  Refinery: 'Steel, titanium, aluminium: most of what every build needs',
  Tourism: HARDLY,
};
