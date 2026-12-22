import { describe, expect, it } from 'vitest';
import { recorded } from './economy-fixtures';
import {
  alsoThere,
  barsOf,
  dialsOf,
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
      label: 'up to',
      text: '8.6',
      max: 10,
    });
    expect(first.value).toBeCloseTo(8.6);
    expect(page(near).level).toBeNull();
  });

  it('is the ground slots where every result comes to the same score, but for the best', () => {
    const figures = page(band);
    expect(figures.level).toBe('9.8');
    const [best, second] = band.results;
    expect(dialsOf(second, band.economy, figures)).toEqual([
      { label: 'ground slots', text: '87+', value: 87, max: 87 },
    ]);
    expect(dialsOf(best, band.economy, figures, true)[0].text).toBe('9.8');
  });

  it('is one for each of a pair, and the ground slots with none asked for', () => {
    expect(
      dialsOf(pair.results[0], pair.economy, page(pair)).map((dial) => [
        dial.label,
        dial.text,
      ]),
    ).toEqual([
      ['Industrial', '5.0'],
      ['Refinery', '6.2'],
    ]);
    expect(dialsOf(none.results[0], none.economy, page(none), true)).toEqual([
      { label: 'ground slots', text: '152', value: 152, max: 152 },
    ]);
  });

  it('never runs past its end: a score above 10 makes it longer for them all', () => {
    const most = Math.max(
      ...none.results.map((row) => row.card!.picks[0].numbers[0].ground_part),
    );
    expect(most).toBeGreaterThan(10);
    expect(page(none).upTo).toBeGreaterThanOrEqual(most);
  });
});

describe('the bars of a result', () => {
  it('are set against the most on the page, without what the gauge says', () => {
    const [, second] = band.results;
    expect(
      barsOf(second, page(band), true).map((bar) => [bar.label, bar.text]),
    ).toEqual([
      ['From arrival', '122,844 ls'],
      ['Landable', '31'],
      ['Bodies', '47'],
    ]);
    const withSlots = barsOf(second, page(band), false);
    expect(withSlots[1]).toMatchObject({ label: 'Ground slots', text: '87+' });
    for (const bar of withSlots) {
      expect(bar.value).toBeLessThanOrEqual(bar.max);
      expect(bar.cool).toBe(bar.label === 'From arrival');
    }
  });

  it('say how many bodies are known where some are missing, and nothing where none is', () => {
    const missing = colonia.results.find(
      ({ card }) =>
        card && (card.room.bodies_total ?? 0) > card.room.bodies_known,
    )!;
    const { bodies_known, bodies_total } = missing.card!.room;
    expect(barsOf(missing, page(colonia), false).at(-1)).toMatchObject({
      label: 'Bodies known',
      text: `${bodies_known} of ${bodies_total}`,
    });
    const nearest = recorded('none-near-sol');
    const unknown = nearest.results.find(
      ({ card }) => card?.room.bodies_known === 0,
    )!;
    expect(barsOf(unknown, page(nearest), false)).toEqual([]);
    expect(dialsOf(unknown, nearest.economy, page(nearest))).toEqual([]);
  });
});

describe('what else a port there would have', () => {
  it('is named, and a pure one has nothing to name', () => {
    const [best, second] = band.results;
    expect(isPure(best, band.economy)).toBe(true);
    expect(alsoThere(best, band.economy)).toBeNull();
    expect(isPure(second, band.economy)).toBe(false);
    expect(alsoThere(second, band.economy)).toBe('also Industrial 1.4');
    // With no economy asked for there is nothing to be pure of.
    expect(none.results.some((row) => isPure(row, none.economy))).toBe(false);
  });
});

describe('the ones to look at first', () => {
  it('lead the rest in one thing each, and the pure ones are named', () => {
    expect(leaders(band.results, band.economy, null)).toEqual([
      {
        what: 'Nearest to arrival',
        name: 'Col 359 Sector LS-T e3-10',
        figure: '4,936 ls',
        id: expect.any(String),
      },
      {
        what: 'Most ground slots',
        name: 'Graea Hypue OM-H b15-19',
        figure: '87+',
        id: expect.any(String),
      },
      {
        what: 'Most landable bodies',
        name: 'HD 52057',
        figure: '33',
        id: '168288845',
      },
      expect.objectContaining({ what: 'Pure market', name: 'HD 52057' }),
      expect.objectContaining({
        what: 'Pure market',
        name: 'Col 359 Sector LS-T e3-10',
      }),
    ]);
  });

  it('start with the nearest to the system searched near', () => {
    const [first] = leaders(near.results, near.economy, 'Sol');
    const nearest = Math.min(...near.results.map((row) => row.distance!));
    expect(first).toMatchObject({
      what: 'Nearest to Sol',
      figure: `${nearest.toFixed(1)} LY`,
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
