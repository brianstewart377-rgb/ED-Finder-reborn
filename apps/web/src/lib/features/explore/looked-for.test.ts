import { expect, it } from 'vitest';
import { hd52057, recordedSystemEconomies } from './economy-fixtures';
import { cardFor, lookedFor, picksFor } from './looked-for';

const sol = recordedSystemEconomies('sol-economies.json');
const { picks } = sol.card;
const of = (from: string | null, answer = sol) =>
  picksFor(answer, lookedFor(from))?.map((pick) => [
    pick.economies.join('+'),
    pick.body.name,
    ...pick.numbers.map((numbers) => numbers.ground_part),
  ]);

it('speaks of the economy that was looked for, and else of each, the strongest first', () => {
  const second = picks.at(-1)!.economies[0];
  expect(of(`by=economy&economy=${second}`)).toEqual([
    [second, picks.at(-1)!.body.name, picks.at(-1)!.numbers[0].ground_part],
  ]);
  expect(of('by=economy')).toHaveLength(picks.length);
  expect(of(null)?.[0][0]).toBe(picks[0].economies[0]);
  // Looked for, and no body suits it: nothing is said of another.
  expect(
    picksFor(
      { ...sol, card: { ...sol.card, picks: picks.slice(0, 1) } },
      lookedFor(`economy=${second}`),
    ),
  ).toEqual([]);
});

it('of a pair, and after Purest, says what Find itself says', () => {
  // A pair stands in the address as two names with a plus between them. By
  // themselves they reach 8.6 at body 6 and 9.8 at body 16 i.
  expect(of('by=economy&economy=Industrial+Refinery', hd52057('pair'))).toEqual(
    [['Industrial+Refinery', 'HD 52057 16 i', 4.8, 5]],
  );
  // By Strongest it is body 6, up to 11.4.
  expect(
    of('by=economy&economy=Extraction&order=purest', hd52057('purest')),
  ).toEqual([['Extraction', 'HD 52057 7', 7.4]]);
  // An answer without it has nothing to say of it.
  expect(picksFor(sol, lookedFor('economy=Industrial+Refinery'))).toBeNull();
});

it('has the card a search shows, by the slots the member counted', () => {
  const bodies = (from: string | null, answer = hd52057('counted')) =>
    cardFor(answer, lookedFor(from))?.picks.map(({ body }) => body.name);
  expect(bodies('economy=Refinery')).toEqual(['HD 52057 6']);
  expect(
    bodies('economy=Industrial+Refinery', hd52057('counted_pair')),
  ).toEqual(['HD 52057 7 a']);
  // With nothing looked for, its two strongest and what stands level.
  expect(bodies(null)).toEqual(['HD 52057 6', 'HD 52057 6', 'HD 52057 6']);
});
