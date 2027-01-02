import { describe, expect, it } from 'vitest';
import { recorded } from './economy-fixtures';
import {
  dialsOf,
  factsOf,
  isPure,
  leaders,
  pageFigures,
} from './result-figures';

// Real answers of the live site: see ./economy-fixtures.
const band = recorded('refinery-band');
const near = recorded('refinery-near-sol');
const pair = recorded('industrial-refinery-near-sol');
const none = recorded('none-band');
const colonia = recorded('agriculture-near-colonia');
const page = (answer: typeof band) =>
  pageFigures(answer.results, answer.economy);

describe('the gauge of a result', () => {
  it('is how far the economy goes there', () => {
    const [first] = dialsOf(near.results[1], near.economy, page(near));
    expect(first).toMatchObject({
      label: 'all 6 slots built',
      text: '860%',
      max: 10,
    });
    expect(first.value).toBeCloseTo(8.6);
    expect(page(near).level).toBeNull();
  });

  it('is the ground slots where every result comes to the same score, but for the best', () => {
    const figures = page(band);
    expect(figures.level).toBe('980%');
    const [best, second] = band.results;
    expect(dialsOf(second, band.economy, figures)).toEqual([
      { label: 'ground slots', text: '87+', value: 87, max: 87 },
    ]);
    expect(dialsOf(best, band.economy, figures, true)[0]).toMatchObject({
      text: '980%',
      label: 'with all 7 ground slots built',
    });
  });

  it('is one for each of a pair, and the ground slots with none asked for', () => {
    expect(
      dialsOf(pair.results[0], pair.economy, page(pair)).map((dial) => [
        dial.label,
        dial.text,
      ]),
    ).toEqual([
      ['Industrial', '500%'],
      ['Refinery', '620%'],
    ]);
    expect(dialsOf(none.results[0], none.economy, page(none), true)).toEqual([
      { label: 'ground slots', text: '152', value: 152, max: 152 },
    ]);
  });

  it('shows what the game would: 999% at the most, and never past its end', () => {
    const high = none.results.filter(
      (row) => row.card!.picks[0].numbers[0].ground_part > 10,
    );
    expect(high.length).toBeGreaterThan(0);
    // As a search for that economy shows it: none of these was recorded so high.
    const asked = { economies: near.economy.economies };
    for (const row of high)
      expect(dialsOf(row, asked, page(near))).toEqual([
        {
          label: expect.stringMatching(/^all \d slots built$/u),
          text: '999%',
          value: 9.99,
          max: 10,
        },
      ]);
  });
});

describe('the facts of a result', () => {
  it('stand as figures, without what the gauge says, and a long flight says so', () => {
    const [, second, third, fourth] = band.results;
    expect(factsOf(second, true)).toEqual([
      { label: 'A long flight in', text: '122,844 ls', care: true },
      { label: 'Bodies to land on', text: '31 of 47' },
    ]);
    expect(factsOf(third, false)[1]).toEqual({
      label: 'Ground slots',
      text: '42+',
    });
    expect(factsOf(fourth, true)[0]).toEqual({
      label: 'From the star',
      text: '4,936 ls',
      care: false,
    });
  });

  it('say how many bodies are known where some are missing, and nothing where none is', () => {
    const missing = colonia.results.find(
      ({ card }) =>
        card && (card.room.bodies_total ?? 0) > card.room.bodies_known,
    )!;
    const { bodies_known, landable_bodies } = missing.card!.room;
    expect(factsOf(missing, false).at(-1)).toEqual({
      label: 'Bodies to land on',
      text: `${landable_bodies} of ${bodies_known} known`,
    });
    const nearest = recorded('none-near-sol');
    const unknown = nearest.results.find(
      ({ card }) => card?.room.bodies_known === 0,
    )!;
    expect(factsOf(unknown, false)).toEqual([]);
    expect(dialsOf(unknown, nearest.economy, page(nearest))).toEqual([]);
  });
});

describe('a clean market', () => {
  it('is a port with nothing else, where something was asked for', () => {
    const [best, second] = band.results;
    expect(isPure(best, band.economy)).toBe(true);
    expect(isPure(second, band.economy)).toBe(false);
    expect(none.results.some((row) => isPure(row, none.economy))).toBe(false);
  });
});

describe('the ones to look at first', () => {
  it('lead the rest in one thing each, and the nearest pure one is named', () => {
    expect(leaders(band.results, band.economy, null)).toEqual([
      {
        what: 'Shortest flight in',
        name: 'Col 359 Sector LS-T e3-10',
        figure: '4,936 ls',
        id: expect.any(String),
      },
      {
        what: 'Most ground to build on',
        name: 'Graea Hypue OM-H b15-19',
        figure: '87+',
        id: expect.any(String),
      },
      {
        what: 'Most bodies to land on',
        name: 'HD 52057',
        figure: '33',
        id: '168288845',
      },
      expect.objectContaining({
        what: 'Clean market, shortest flight in',
        name: 'Col 359 Sector LS-T e3-10',
        figure: '4,936 ls',
      }),
    ]);
  });

  it('start with the nearest to the system searched near', () => {
    const [first] = leaders(near.results, near.economy, 'Sol');
    const nearest = Math.min(...near.results.map((row) => row.distance!));
    expect(first).toMatchObject({
      what: 'Nearest to Sol',
      figure: `${nearest.toFixed(1)} ly`,
    });
  });

  it('are not named among two, nor where all are the same', () => {
    expect(leaders(band.results.slice(0, 2), band.economy, null)).toEqual([]);
    const [one] = band.results;
    expect(
      leaders([one, one, one], band.economy, null).map((each) => each.what),
    ).toEqual([]);
  });
});
