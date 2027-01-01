// Which builds count, and what they need together. The builds are two real construction
// sites as recorded (cypress/fixtures/journeys/haul/haul.json), with the site's own total.
import { describe, expect, it } from 'vitest';
import type { HaulAnswer, HaulSharedBuild } from '$lib/api/client';
import journey from '../../../../cypress/fixtures/journeys/haul/haul.json';
import { countedBuilds, countedTable } from './counted';

const recorded = journey as unknown as HaulAnswer;
const [ONE, OTHER] = recorded.builds;
const NOW = new Date(Date.parse(ONE.read_at) + 60 * 60 * 1000);
const ids = (
  choices: Record<string, boolean>,
  more: Partial<HaulAnswer> = {},
) =>
  countedBuilds({ ...recorded, ...more }, choices, NOW).map(
    ({ market_id }) => market_id,
  );

describe('which builds count', () => {
  it('are all that are read lately, less the ones that are unticked', () => {
    expect(ids({})).toEqual([ONE.market_id, OTHER.market_id]);
    expect(ids({ [ONE.market_id]: false })).toEqual([OTHER.market_id]);
    const old = { ...OTHER, read_at: '2025-01-01T00:00:00Z' };
    expect(ids({}, { builds: [ONE, old] })).toEqual([ONE.market_id]);
    expect(ids({ [OTHER.market_id]: true }, { builds: [ONE, old] })).toEqual([
      ONE.market_id,
      OTHER.market_id,
    ]);
  });

  it('are with those of others that are helped with', () => {
    const theirs = { ...OTHER, owner_name: 'A friend' } as HaulSharedBuild;
    const shared = (helping: boolean) => ({
      builds: [ONE],
      shared: [{ ...theirs, helping }],
    });
    expect(ids({}, shared(false))).toEqual([ONE.market_id]);
    expect(ids({}, shared(true))).toEqual([ONE.market_id, OTHER.market_id]);
  });
});

describe('what they need together', () => {
  it('is what the site itself adds up for the same builds', () => {
    const sum = countedTable(recorded.builds, [], null);
    expect(sum.to_buy_t).toBe(recorded.together.to_buy_t);
    expect(sum.left_t).toBe(recorded.together.left_t);
    expect(countedTable([OTHER], [], null).to_buy_t).toBe(OTHER.needs.to_buy_t);
  });

  it('has what is aboard taken off once, where two wait for the same good', () => {
    const wanting = (left: number) => ({
      ...ONE,
      needs: {
        ...ONE.needs,
        goods: [
          {
            symbol: 'steel',
            name: 'Steel',
            required: left,
            provided: 0,
            left,
            carrier: 100,
            to_buy: left - 100,
          },
        ],
        left_t: left,
        to_buy_t: left - 100,
      },
    });
    expect(
      countedTable([wanting(700), wanting(1_300)], [], null).to_buy_t,
    ).toBe(1_900);
  });
});
