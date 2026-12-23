import { describe, expect, it } from 'vitest';
import type { HaulSite } from '$lib/api/client';
import { FACILITIES, cargoFigures, planRecord } from './__fixtures__/plans';
import {
  finishedLately,
  finishedText,
  loadPutAway,
  nextText,
  savePutAway,
} from './finished';
import { systemPlans } from './planned';

const NOW = new Date('2026-12-15T12:00:00Z');
const site = (
  market_id: number,
  site_name: string,
  read_at: string,
  more: Partial<HaulSite> = {},
): HaulSite => ({
  market_id,
  read_at,
  system_id64: '10477373803',
  system_name: 'Sol',
  site_name,
  progress: 1,
  state: 'complete',
  left_t: 0,
  ...more,
});
const names = (found: ReturnType<typeof finishedLately>) =>
  found.map((one) => [one.system, one.names]);

describe('sites finished lately', () => {
  it('are one line for each system, the newest first, for a fortnight', () => {
    const sites = [
      site(1, 'Judson Depot', '2026-12-13T10:00:00Z'),
      site(2, 'Womack Landing', '2026-12-14T10:00:00Z'),
      site(3, 'Long done', '2026-11-20T10:00:00Z'),
      site(4, 'Being built', '2026-12-15T10:00:00Z', { state: 'building' }),
      site(5, 'Gone wrong', '2026-12-15T10:00:00Z', { state: 'failed' }),
      site(6, 'Elsewhere', '2026-12-15T09:00:00Z', {
        system_id64: '164098653',
      }),
      site(7, 'Nowhere', '2026-12-15T09:00:00Z', { system_id64: null }),
    ];
    expect(names(finishedLately(sites, {}, null, NOW))).toEqual([
      ['164098653', ['Elsewhere']],
      ['10477373803', ['Womack Landing', 'Judson Depot']],
    ]);
    // A friend's system is not the member's to go on from.
    expect(
      names(finishedLately(sites, {}, new Set(['10477373803']), NOW)),
    ).toEqual([['10477373803', ['Womack Landing', 'Judson Depot']]]);
  });

  it('go when they are put away, and only the next one brings the line back', () => {
    const first = site(1, 'Judson Depot', '2026-12-13T10:00:00Z');
    const [line] = finishedLately([first], {}, null, NOW);
    localStorage.clear();
    savePutAway(localStorage, { [line.system]: line.at });
    const kept = loadPutAway(localStorage);
    expect(finishedLately([first], kept, null, NOW)).toEqual([]);
    const next = site(2, 'Womack Landing', '2026-12-14T10:00:00Z');
    expect(names(finishedLately([next, first], kept, null, NOW))).toEqual([
      ['10477373803', ['Womack Landing']],
    ]);
    localStorage.setItem('edfinder.haul.finished-seen', '[1]');
    expect(loadPutAway(localStorage)).toEqual({});
  });

  it('count from the day the port was seen, for one that was not read finished', () => {
    const seen = site(1, 'Judson Depot', '2026-11-01T10:00:00Z', {
      finished_at: '2026-12-14T10:00:00Z',
    });
    const [line] = finishedLately([seen], {}, null, NOW);
    expect([line.at, line.markets]).toEqual(['2026-12-14T10:00:00Z', [1]]);
  });

  it('wait for a member who was away, when it is a port', () => {
    const done = { finished_at: '2026-11-25T10:00:00Z' };
    const port = site(1, 'Judson Depot', '2026-11-01T10:00:00Z', {
      ...done,
      becomes_port: true,
    });
    const other = site(2, 'Womack Landing', '2026-11-01T10:00:00Z', done);
    const left = new Date('2026-11-20T12:00:00Z');
    expect(finishedLately([port, other], {}, null, NOW)).toEqual([]);
    expect(names(finishedLately([port, other], {}, null, NOW, left))).toEqual([
      ['10477373803', ['Judson Depot']],
    ]);
    // Finished before they left: they had their fortnight.
    expect(
      finishedLately([port], {}, null, NOW, new Date('2026-11-26T12:00:00Z')),
    ).toEqual([]);
  });

  it('are said in words', () => {
    expect(finishedText({ names: ['A'] })).toBe('A is finished.');
    expect(finishedText({ names: ['A', 'B'] })).toBe('A and B are finished.');
    expect(finishedText({ names: ['A', 'B', 'C'] })).toBe(
      'A and 2 more are finished.',
    );
  });
});

describe('the next step of the plan', () => {
  const record = planRecord();
  /** The first step planned, with this on a carrier. */
  const next = (goods: Record<string, number> | null) =>
    systemPlans(
      { [record.id]: record },
      [],
      {},
      FACILITIES,
      cargoFigures(),
      goods && [{ carrier_id: '1', goods }],
    )[0].planned[0];
  const nothing = { goods: [], left_t: 0, to_buy_t: 0 };
  const start = `Next in your plan: step ${next(null).planned.number}, ${next(null).planned.label}, about 8,500 t`;

  it('says what is left to buy, or that everything is aboard', () => {
    expect(nextText(next(null), nothing)).toBe(`${start}.`);
    expect(nextText(next({}), nothing)).toBe(`${start}.`);
    // 40 t of 8,538 t: not worth a word.
    expect(nextText(next({ steel: 40 }), nothing)).toBe(`${start}.`);
    expect(nextText(next({ steel: 2_121 }), nothing)).toBe(
      `${start}, 6,400 t of it to buy.`,
    );
    const all = Object.fromEntries(
      next(null).needs.goods.map((good) => [good.symbol, good.left]),
    );
    expect(nextText(next(all), nothing)).toBe(
      `${start}. Everything for it is aboard.`,
    );
    // The builds being counted want the same goods: said, and nothing taken
    // off for them.
    expect(nextText(next(all), next(all).needs)).toBe(
      `${start}. Everything for it is aboard. The builds you are counting need some of what is aboard too.`,
    );
  });
});
