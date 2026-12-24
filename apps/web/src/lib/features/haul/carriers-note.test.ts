import { describe, expect, it } from 'vitest';
import type { HaulAnswer } from '$lib/api/client';
import { carriersNote } from './carriers-note';

const NOW = new Date('2026-12-24T15:00:00Z');
const at = (time: string) => `2026-12-24T${time}:00Z`;
type Mine = NonNullable<HaulAnswer['my_carriers']>[number];
type Counted = NonNullable<HaulAnswer['carriers']>[number];

const ONE: Mine = {
  carrier_id: '1',
  callsign: 'AAA-000',
  commander_name: 'Test Commander One',
  capacity_t: 25_000,
  total_t: 9_000,
  total_at: at('13:00'),
};
const TWO: Mine = {
  carrier_id: '2',
  callsign: 'BBB-000',
  commander_name: 'Test Commander Two',
  capacity_t: 25_000,
  total_t: 5_000,
  total_at: at('14:30'),
};
const counted = (carrier_id: string, counted_t: number, time: string) =>
  ({ carrier_id, counted_t, read_at: at(time) }) as Counted;
/** As the site adds them up: all tonnes, the newest total and the oldest list. */
const answer = (mine: Mine[], carriers: Counted[]): HaulAnswer =>
  ({
    my_carriers: mine,
    carriers,
    carrier_total_t: mine.reduce((sum, one) => sum + (one.total_t ?? 0), 0),
    carrier_total_at: mine
      .map((one) => one.total_at ?? '')
      .sort()
      .at(-1),
    carrier_counted_t: carriers.length
      ? carriers.reduce((sum, one) => sum + one.counted_t, 0)
      : null,
    carrier_at: carriers.map((one) => one.read_at ?? '').sort()[0],
  }) as HaulAnswer;

describe('what Haul knows of the cargo of two carriers', () => {
  it('is not out of date because one has a newer list and the other a newer total', () => {
    // One was loaded after its total was seen, and its list came after that.
    // Two's list is from noon, and its total since is the same.
    expect(
      carriersNote(
        answer(
          [ONE, TWO],
          [counted('1', 10_000, '14:00'), counted('2', 5_000, '12:00')],
        ),
        NOW,
      ),
    ).toBeNull();
  });

  it('is said of the one whose goods are not known, by name and by its own time', () => {
    const said = carriersNote(
      answer([ONE, TWO], [counted('1', 9_000, '13:00')]),
      NOW,
    );
    expect(said).toMatch(
      /^BBB-000, Test Commander Two holds 5,000 t in all, as of \d\d:30 today\. Haul does not know which goods, so none are taken off\.$/u,
    );
  });

  it('is said of each where it is so of both', () => {
    const said = carriersNote(
      answer(
        [ONE, TWO],
        [counted('1', 300, '12:00'), counted('2', 6_000, '12:00')],
      ),
      NOW,
    )!;
    expect(said).toContain('AAA-000, Test Commander One holds 9,000 t');
    expect(said).toContain('Haul only knows about 300 t of it');
    expect(said).toContain('BBB-000, Test Commander Two holds 5,000 t');
    expect(said).toContain('Haul counts 6,000 t on it, which is more');
  });

  it('is of "your carrier" where there is one', () => {
    expect(
      carriersNote(answer([ONE], [counted('1', 300, '12:00')]), NOW),
    ).toMatch(/^Your carrier holds 9,000 t in all/u);
  });
});
