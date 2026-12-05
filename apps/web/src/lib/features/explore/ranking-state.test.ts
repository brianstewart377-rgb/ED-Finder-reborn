import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PAGE_SIZE,
  DEFAULT_RANKING_STATE,
  NAVIGATION_LIMIT,
  PAGE_SIZE_MAX,
  PAGE_SIZE_MIN,
  RANKING_URL_PARAMETERS,
  hasRankingSearchParams,
  lastPageCorrection,
  lastValidOffset,
  normalizeRankingState,
  parseRankingSearchParams,
  rankingWireWindow,
  serializeRankingSearchParams,
  stripRankingSearchParams,
} from './ranking-state';

const params = (query: string) => new URLSearchParams(query);
const parse = (query: string) => parseRankingSearchParams(params(query));
const serialize = (
  state: Parameters<typeof serializeRankingSearchParams>[0],
  base = '',
) => serializeRankingSearchParams(state, params(base)).toString();

describe('the page of results', () => {
  it('defaults to page size 50 from the first result', () => {
    expect(DEFAULT_RANKING_STATE).toEqual({ pageSize: 50, offset: 0 });
    expect(normalizeRankingState(undefined)).toEqual(DEFAULT_RANKING_STATE);
    expect([PAGE_SIZE_MIN, PAGE_SIZE_MAX, DEFAULT_PAGE_SIZE]).toEqual([
      1, 50, 50,
    ]);
    expect(NAVIGATION_LIMIT).toBe(1_000);
  });

  it('accepts page sizes 1..50 inclusive and otherwise uses 50', () => {
    expect(normalizeRankingState({ pageSize: 1 }).pageSize).toBe(1);
    expect(normalizeRankingState({ pageSize: 50 }).pageSize).toBe(50);
    for (const pageSize of [0, 51, 24.5, -1, Number.NaN, Infinity]) {
      expect(normalizeRankingState({ pageSize }).pageSize).toBe(50);
    }
  });

  it('applies the exclusive 1,000 offset ceiling before any request', () => {
    expect(normalizeRankingState({ offset: 999 }).offset).toBe(999);
    expect(normalizeRankingState({ offset: 1_000 }).offset).toBe(950);
    expect(normalizeRankingState({ offset: 2_000_000_000 }).offset).toBe(950);
    expect(
      normalizeRankingState({ offset: 2_000_000_000, pageSize: 1 }).offset,
    ).toBe(999);
    expect(
      normalizeRankingState({ offset: 2_000_000_000, pageSize: 24 }).offset,
    ).toBe(984);
    for (const offset of [-1, 1.5, Number.NaN]) {
      expect(normalizeRankingState({ offset }).offset).toBe(0);
    }
  });
});

describe('last valid page calculation', () => {
  it('aligns to the page size and never exceeds the navigation window', () => {
    expect(lastValidOffset(0, 50)).toBe(0);
    expect(lastValidOffset(1, 50)).toBe(0);
    expect(lastValidOffset(50, 50)).toBe(0);
    expect(lastValidOffset(51, 50)).toBe(50);
    expect(lastValidOffset(3, 1)).toBe(2);
    expect(lastValidOffset(1_000, 50)).toBe(950);
    expect(lastValidOffset(1_000, 1)).toBe(999);
    expect(lastValidOffset(2_000_000_000, 50)).toBe(950);
    expect(lastValidOffset(-5, 50)).toBe(0);
    expect(lastValidOffset(120, 0)).toBe(100);
  });

  const envelope = (overrides = {}) => ({
    total: 3,
    navigable_total: 3,
    navigation_limit: 1_000,
    page_size: 1,
    offset: 0,
    ...overrides,
  });

  it('corrects a positive out-of-range response using its own page size', () => {
    expect(lastPageCorrection(envelope({ offset: 3 }))).toBe(2);
    expect(
      lastPageCorrection(
        envelope({ total: 57, navigable_total: 57, page_size: 24, offset: 72 }),
      ),
    ).toBe(48);
    expect(lastPageCorrection(envelope({ total: 1, offset: 50 }))).toBe(0);
  });

  it('keeps a genuine zero-result response at the requested offset', () => {
    for (const offset of [0, 3, 999]) {
      expect(
        lastPageCorrection(envelope({ total: 0, navigable_total: 0, offset })),
      ).toBeNull();
    }
  });

  it('does not replace valid pages, including a partially filled final page', () => {
    for (const offset of [0, 1, 2]) {
      expect(lastPageCorrection(envelope({ offset }))).toBeNull();
    }
    expect(
      lastPageCorrection(
        envelope({ total: 57, navigable_total: 57, page_size: 24, offset: 48 }),
      ),
    ).toBeNull();
  });

  it('aligns a crossing page to the last page of the 1,000 navigation window', () => {
    const saturated = {
      total: 1_000,
      navigable_total: 1_000,
      page_size: 50,
    };
    expect(lastPageCorrection(envelope({ ...saturated, offset: 975 }))).toBe(
      950,
    );
    expect(
      lastPageCorrection(envelope({ ...saturated, offset: 950 })),
    ).toBeNull();
    expect(
      lastPageCorrection(
        envelope({ ...saturated, page_size: 24, offset: 999 }),
      ),
    ).toBe(984);
    expect(
      lastPageCorrection(
        envelope({ ...saturated, page_size: 24, offset: 984 }),
      ),
    ).toBeNull();
  });

  it('bounds correction to the envelope navigation total and hard ceiling', () => {
    expect(
      lastPageCorrection(
        envelope({
          total: 20_000,
          navigable_total: 20_000,
          navigation_limit: 20_000,
          page_size: 50,
          offset: 1_000,
        }),
      ),
    ).toBe(950);
  });
});

describe('the page in the address', () => {
  it("names the page options, and the colony types' old ones it removes", () => {
    expect(RANKING_URL_PARAMETERS).toEqual([
      'archetype',
      'min-tier',
      'weight',
      'page_size',
      'offset',
    ]);
  });

  it('parses an empty URL as the default state, canonically', () => {
    expect(parse('')).toEqual({
      state: DEFAULT_RANKING_STATE,
      issues: [],
      canonical: true,
    });
  });

  it('round-trips a page', () => {
    const parsed = parse('page_size=1&offset=50');
    expect(parsed).toEqual({
      state: { pageSize: 1, offset: 50 },
      issues: [],
      canonical: true,
    });
    expect(serialize(parsed.state)).toBe('page_size=1&offset=50');
  });

  it("removes the colony types' old options, saying so, and keeps the page", () => {
    const parsed = parse(
      'archetype=manufacturing_hub&min-tier=A&weight=capacity:2500&page_size=1&offset=50',
    );
    expect(parsed.state).toEqual({ pageSize: 1, offset: 50 });
    expect(parsed.issues).toEqual([
      {
        parameter: 'archetype',
        reason: 'unsupported',
        value: 'manufacturing_hub',
      },
      { parameter: 'min-tier', reason: 'unsupported', value: 'A' },
      { parameter: 'weight', reason: 'unsupported', value: 'capacity:2500' },
    ]);
    expect(parsed.canonical).toBe(false);
    expect(
      serialize(
        parsed.state,
        'archetype=manufacturing_hub&min-tier=A&page_size=1&offset=50',
      ),
    ).toBe('page_size=1&offset=50');
    // An old option alone does not ask for a page of results.
    expect(hasRankingSearchParams(params('archetype=flexible'))).toBe(false);
  });

  it('rejects duplicate, fractional, negative and out-of-range page sizes/offsets', () => {
    expect(parse('page_size=1&page_size=2')).toMatchObject({
      state: { pageSize: 50 },
      issues: [{ parameter: 'page_size', reason: 'duplicate' }],
    });
    expect(parse('offset=5&offset=6')).toMatchObject({
      state: { offset: 0 },
      issues: [{ parameter: 'offset', reason: 'duplicate' }],
    });
    for (const value of ['1.5', '-1', 'abc', '', '+3', '0x10', '1e3']) {
      expect(parse(`page_size=${value}`).state.pageSize).toBe(50);
      expect(parse(`offset=${value}`).state.offset).toBe(0);
    }
    expect(parse('page_size=0')).toMatchObject({
      state: { pageSize: 50 },
      issues: [{ parameter: 'page_size', reason: 'out-of-range' }],
    });
    expect(parse('page_size=51').state.pageSize).toBe(50);
    expect(parse('page_size=50').state.pageSize).toBe(50);
    expect(parse('page_size=1').state.pageSize).toBe(1);
    expect(parse('offset=0').canonical).toBe(false);
    expect(parse('offset=1').state.offset).toBe(1);
  });

  it('corrects an offset at or beyond 1,000 to the last valid page from the URL alone', () => {
    const fresh = parse('offset=2000000000');
    expect(fresh.state.offset).toBe(950);
    expect(fresh.issues).toEqual([
      { parameter: 'offset', reason: 'out-of-range', value: '2000000000' },
    ]);
    expect(fresh.canonical).toBe(false);
    expect(serialize(fresh.state)).toBe('offset=950');
    expect(parse('page_size=1&offset=1000').state.offset).toBe(999);
    expect(parse('offset=999').state.offset).toBe(999);
    expect(parse('offset=99999999999999999999').state.offset).toBe(950);
  });

  it('preserves selected, system and unrelated parameters in serialization', () => {
    const base =
      'view=cards&offset=50&selected=9007199254740993&archetype=flexible&system=158872029&zoom=2';
    const parsed = parseRankingSearchParams(params(base));
    expect(parsed.canonical).toBe(false);
    expect(serialize(parsed.state, base)).toBe(
      'offset=50&selected=9007199254740993&system=158872029&view=cards&zoom=2',
    );
    const stripped = stripRankingSearchParams(params(base));
    expect(stripped.toString()).toBe(
      'view=cards&selected=9007199254740993&system=158872029&zoom=2',
    );
    expect(hasRankingSearchParams(params(base))).toBe(true);
    expect(hasRankingSearchParams(stripped)).toBe(false);
  });

  it('serializes keys in the canonical order so one state yields one URL', () => {
    const state = { offset: 100, pageSize: 10 };
    expect(serialize(state)).toBe('page_size=10&offset=100');
    expect(serialize(state, 'offset=3&page_size=7')).toBe(
      'page_size=10&offset=100',
    );
  });
});

describe('the page as the API is asked for it', () => {
  it('clamps the wire window at the 1,000 boundary', () => {
    expect(rankingWireWindow({ pageSize: 50, offset: 950 })).toEqual({
      limit: 50,
      offset: 950,
    });
    expect(rankingWireWindow({ pageSize: 50, offset: 975 })).toEqual({
      limit: 25,
      offset: 975,
    });
    expect(rankingWireWindow({ pageSize: 50, offset: 1_000 })).toEqual({
      limit: 50,
      offset: 950,
    });
  });
});
