// Real systems, as read in December 2026 (see factions.test.ts).
import { expect, it } from 'vitest';
import type { MySystemFactions } from '$lib/api/client';
import recorded from '../../../../cypress/fixtures/journeys/factions/my-factions.json';
import { mayBeCriminal } from './security-note';

const factionsOf = (name: string) =>
  structuredClone(
    (recorded.systems as unknown as MySystemFactions[]).find(
      (one) => one.system_name === name,
    )!.factions,
  );

it('is where a criminal faction runs the system, by the old word or the new one', () => {
  const war = factionsOf('HR 5295');
  expect(war.find((one) => one.controlling)?.government).toBe('Anarchy');
  expect(mayBeCriminal(war)).toBe(true);
  for (const one of war)
    if (one.government === 'Anarchy') one.government = 'Criminal';
  expect(mayBeCriminal(war)).toBe(true);
});

it('is not where one only lives there', () => {
  // The Clan of HIP 10570 and the Chi Nongoi Rats run nothing there.
  for (const name of ['HIP 10570', 'Homam', '32 Lyncis'])
    expect(mayBeCriminal(factionsOf(name))).toBe(false);
});

it('is where one fights for control, and not where nobody lives yet', () => {
  const war = factionsOf('HR 5295');
  // The same war, seen after the other side had taken over.
  for (const one of war)
    one.controlling = one.name === 'Constitution Party of Daii';
  expect(mayBeCriminal(war)).toBe(true);
  expect(mayBeCriminal([])).toBe(false);
});
