// The first visit's keys say what each economy's ports sell: held to what real ports
// sell and what each build takes, as the planner has them.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { ECONOMY_NAMES } from './economy-state';
import { MAKES } from './what-it-makes';

const read = (name: string) =>
  JSON.parse(
    readFileSync(
      resolve(process.cwd(), '../api/src/edfinder_api/cpe/data', name),
      'utf8',
    ),
  );
const goods = read('goods.json').goods as Record<
  string,
  { orbital?: { made_by: Record<string, [number, number]> } }
>;
const builds = Object.values(read('cargo.json').facilities) as {
  goods: Record<string, number>;
}[];
/** What nearly every port of that economy has on sale. */
const sells = (economy: string): string[] =>
  Object.entries(goods).flatMap(([good, { orbital }]) => {
    const [sold, ports] = orbital?.made_by[economy] ?? [0, 1];
    return sold / ports >= 0.9 ? [good] : [];
  });
/** How much of a build, on average, those ports have. */
const shareOf = (economy: string): number => {
  const made = new Set(sells(economy));
  const shares = builds.map(({ goods: takes }) => {
    const all = Object.entries(takes);
    const sum = (of: typeof all) => of.reduce((tons, [, t]) => tons + t, 0);
    return sum(all.filter(([good]) => made.has(good))) / sum(all);
  });
  return shares.reduce((sum, one) => sum + one, 0) / shares.length;
};

/** The game's own name for each good that is named on a key. */
const NAMED: Record<string, string> = {
  Water: 'water',
  grain: 'grain',
  coffee: 'coffee',
  beer: 'beer',
  Robotics: 'robotics',
  pesticides: 'pesticides',
  'H.E. suits': 'hazardousenvironmentsuits',
  'Food cartridges': 'foodcartridges',
  'power generators': 'powergenerators',
  'building fabricators': 'buildingfabricators',
  Steel: 'steel',
  titanium: 'titanium',
  aluminium: 'aluminium',
};

it('names only what those ports sell', () => {
  for (const economy of ECONOMY_NAMES) {
    const words = MAKES[economy];
    // Of Military and of those with next to nothing, in words of their own.
    if (/^(Weapons and armour|Almost nothing)/u.test(words)) continue;
    for (const good of words.split(':')[0].split(', '))
      expect(sells(economy), `${economy}: ${good}`).toContain(NAMED[good]);
  }
  expect(sells('Military')).toEqual(
    expect.arrayContaining(['nonlethalweapons', 'reactivearmour']),
  );
});

it('says how much of a build that is', () => {
  expect(shareOf('Refinery')).toBeGreaterThan(0.5);
  expect(shareOf('Military')).toBeLessThan(0.02);
  for (const economy of ECONOMY_NAMES)
    if (MAKES[economy].startsWith('Almost nothing'))
      expect(sells(economy).length, economy).toBeLessThanOrEqual(1);
});
