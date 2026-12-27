// Which targets an evening's trip does without. The answers are the site's own for
// real systems.
import { expect, it } from 'vitest';
import type { ExobiologyStop, ExobiologyTargets } from '$lib/api/client';
import highValue from '../../../../cypress/fixtures/journeys/exobiology-high-value.json';
import nearEtaCarinae from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import { bestChance, unsampled, worthTogether } from './exobiology';
import { poorOnes } from './poor-ones';

const all = ({ stops }: ExobiologyTargets) =>
  stops.map((stop) => ({ stop, open: unsampled(stop) }));
const near = all(nearEtaCarinae as ExobiologyTargets);
const high = all(highValue as ExobiologyTargets);
const chances = (stops: typeof near) => {
  const poor = poorOnes(stops);
  return stops
    .filter(({ stop }) => poor.has(stop.system.id64))
    .map(({ open }) => bestChance(open)!.text);
};

it('are those where they would most likely find nothing', () => {
  expect(chances(near)).toEqual(['12%', '15%', '9%']);
  expect(chances(high)).toEqual(['9%']);
});

it('are not those that only pay less than the others', () => {
  const pays = ({ stop, open }: (typeof near)[number]) =>
    worthTogether(stop, open);
  // Both have a sure or an even chance, and pay under a quarter of the best.
  for (const [stops, chance] of [
    [near, '49%'],
    [high, '99%'],
  ] as const) {
    const best = Math.max(...stops.map(pays));
    const little = stops.filter(
      (one) => pays(one) < best / 4 && bestChance(one.open)!.chance > 0.4,
    );
    expect(little.map(({ open }) => bestChance(open)!.text)).toContain(chance);
    const poor = poorOnes(stops);
    expect(little.filter(({ stop }) => poor.has(stop.system.id64))).toEqual([]);
  }
});

it('go by all that is left there together', () => {
  const at = (chance: string) =>
    near.find(({ open }) => bestChance(open)!.text === chance)!;
  const [twelve, fifteen, better] = [at('12%'), at('15%'), at('49%')];
  const id = twelve.stop.system.id64;
  // As if both planets were at one star: 1 in 4 to find it on one of them.
  const both = [...twelve.open, ...fifteen.open];
  const stop: ExobiologyStop = { ...twelve.stop, targets: both };
  expect(poorOnes([{ stop, open: both }, better])).toEqual(new Set());
  // The other one is marked by now.
  expect(poorOnes([{ stop, open: twelve.open }, better])).toEqual(
    new Set([id]),
  );
});

it('are never those of which nobody knows how likely it is', () => {
  const [good, poor] = [near[0], near.at(-1)!];
  const id = poor.stop.system.id64;
  expect(poorOnes([good, poor])).toEqual(new Set([id]));
  const open = poor.open.map((one) => ({
    ...one,
    evidence: 'possible' as const,
  }));
  expect(poorOnes([good, { ...poor, open }])).toEqual(new Set());
});

it('are none where there is nothing better', () => {
  const poor = near.slice(-3);
  expect(chances([near[0], ...poor])).toHaveLength(3);
  expect(poorOnes(poor)).toEqual(new Set());
  expect(poorOnes([])).toEqual(new Set());
});
