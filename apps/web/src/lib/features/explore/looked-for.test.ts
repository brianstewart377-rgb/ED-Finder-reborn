import { expect, it } from 'vitest';
import { recordedSystemEconomies } from './economy-fixtures';
import { lookedFor, pickFor } from './looked-for';

const { picks } = recordedSystemEconomies('sol-economies.json').card;
const of = (from: string | null) =>
  pickFor(picks, lookedFor(from))?.economies[0] ?? null;

it('speaks of the economy that was looked for, of a pair too, and else of the strongest', () => {
  const strongest = picks[0].economies[0];
  const [first, second] = picks.slice(-2).map((pick) => pick.economies[0]);
  expect(first).not.toBe(strongest);
  expect(of(`by=economy&economy=${second}`)).toBe(second);
  // A pair stands in the address as two names with a plus between them.
  expect(of(`by=economy&economy=${second}+${first}`)).toBe(first);
  expect(of('by=economy')).toBe(strongest);
  expect(of(null)).toBe(strongest);
  // Looked for, and no body suits it: nothing is said of another.
  expect(pickFor(picks.slice(0, 1), lookedFor(`economy=${second}`))).toBeNull();
});
