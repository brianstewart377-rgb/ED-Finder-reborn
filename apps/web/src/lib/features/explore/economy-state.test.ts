import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ECONOMY_ORDER,
  ECONOMY_NAMES,
  ECONOMY_SEARCH_RADIUS_CAP_LY,
  NO_ECONOMY_FIND,
  economySearchRadius,
  normalizeEconomies,
  normalizeEconomyState,
  parseEconomySearchParams,
  selectEconomyRequest,
  serializeEconomySearchParams,
} from './economy-state';
import { serializeRankingSearchParams } from './ranking-state';
import {
  SEARCH_RADIUS_OPTIONS,
  serializeExploreSearchParams,
} from './search-state';

const parse = (query: string) =>
  parseEconomySearchParams(new URLSearchParams(query));
const address = (
  state: Parameters<typeof serializeEconomySearchParams>[0],
  base = '',
) => serializeEconomySearchParams(state, new URLSearchParams(base)).toString();

describe('the address of a search by economy', () => {
  it('is the only Find: an address without by=economy (an older one) opens it too', () => {
    const none = { on: true, economies: [], order: 'strongest' };
    expect(parse('by=economy')).toEqual({ state: none, issues: [] });
    expect(parse('')).toEqual({ state: none, issues: [] });
    expect(parse('near=42&radius=250').state).toEqual(none);
    // It is given by=economy, with everything else left as it was.
    expect(address(parse('near=42').state, 'near=42')).toBe(
      'by=economy&near=42',
    );
  });

  it('says so when by is anything else, and opens Find by economy', () => {
    for (const query of ['by=type', 'by=', 'by=economy&by=economy'])
      expect(parse(query)).toEqual({
        state: { on: true, economies: [], order: 'strongest' },
        issues: ['by'],
      });
  });

  it('reads an economy and an order from an address without by=economy', () => {
    expect(parse('economy=Refinery&order=purest')).toEqual({
      state: { on: true, economies: ['Refinery'], order: 'purest' },
      issues: [],
    });
    expect(
      address(
        parse('economy=Refinery&order=purest&near=42').state,
        'economy=Refinery&order=purest&near=42',
      ),
    ).toBe('by=economy&economy=Refinery&order=purest&near=42');
  });

  it.each(ECONOMY_NAMES)('reads one economy: %s', (economy) => {
    const read = parse(`by=economy&economy=${economy}`);
    expect(read).toEqual({
      state: { on: true, economies: [economy], order: 'strongest' },
      issues: [],
    });
    expect(address(read.state)).toBe(`by=economy&economy=${economy}`);
    const purest = parse(`by=economy&economy=${economy}&order=purest`);
    expect(purest.state.order).toBe('purest');
    expect(purest.issues).toEqual([]);
    expect(address(purest.state)).toBe(
      `by=economy&economy=${economy}&order=purest`,
    );
  });

  it('reads a pair, and gives it one address whichever economy came first', () => {
    const read = parse('by=economy&economy=Tourism+HighTech');
    expect(read.state.economies).toEqual(['HighTech', 'Tourism']);
    expect(read.issues).toEqual([]);
    expect(address(read.state)).toBe('by=economy&economy=HighTech+Tourism');
    expect(parse(address(read.state)).state).toEqual(read.state);
    // A comma, a written-out space, or more than one of them between the
    // names is read the same, and put right without a word: nothing of
    // what was asked for is lost.
    for (const typed of [
      'Tourism,HighTech',
      'HighTech%20Tourism',
      'Tourism++HighTech',
      'Tourism,+HighTech',
    ])
      expect(parse(`by=economy&economy=${typed}`)).toEqual(read);
  });

  it('leaves the default order out of the address', () => {
    expect(DEFAULT_ECONOMY_ORDER).toBe('strongest');
    const read = parse('by=economy&economy=Refinery&order=strongest');
    expect(read.issues).toEqual([]);
    expect(address(read.state)).toBe('by=economy&economy=Refinery');
  });

  it.each([
    'economy=Mining',
    'economy=Refinery+Refinery',
    'economy=Refinery,Refinery',
    'economy=Refinery+Industrial+Tourism',
    'economy=Refinery,Industrial,Tourism',
    'economy=Refinery&economy=Tourism',
    'economy=refinery',
    'economy=',
  ])('says so when the economy is not understood: %s', (query) => {
    const read = parse(`by=economy&${query}`);
    expect(read.issues).toEqual(['economy']);
    expect(read.state.on).toBe(true);
    // What could be kept is kept; never more than two, never one twice.
    expect(read.state.economies.length).toBeLessThanOrEqual(2);
    expect(new Set(read.state.economies).size).toBe(
      read.state.economies.length,
    );
  });

  it('keeps an order only for one economy', () => {
    for (const query of [
      'by=economy&order=purest',
      'by=economy&economy=Refinery+Tourism&order=purest',
      'by=economy&economy=Refinery&order=best',
      'by=economy&economy=Refinery&order=purest&order=purest',
    ]) {
      const read = parse(query);
      expect(read.state.order).toBe('strongest');
      expect(read.issues).toEqual(['order']);
    }
  });

  it('never keeps more than two economies, and puts them in its own order', () => {
    expect(normalizeEconomies(['Tourism', 'Agriculture', 'Refinery'])).toEqual([
      'Agriculture',
      'Refinery',
    ]);
    expect(normalizeEconomies(['Tourism', 'Tourism', 7, null])).toEqual([
      'Tourism',
    ]);
    expect(
      normalizeEconomyState({
        on: true,
        economies: ['Tourism'],
        order: 'purest',
      }),
    ).toEqual({ on: true, economies: ['Tourism'], order: 'purest' });
    expect(
      normalizeEconomyState({
        on: true,
        economies: ['Tourism', 'Refinery'],
        order: 'purest',
      }),
    ).toEqual({
      on: true,
      economies: ['Refinery', 'Tourism'],
      order: 'strongest',
    });
    expect(
      normalizeEconomyState({
        on: false,
        economies: ['Tourism'],
        order: 'purest',
      }),
    ).toEqual(NO_ECONOMY_FIND);
  });

  it('keeps its place in the address whichever part of the page writes it', () => {
    // The page's address is written by three hands: the search inputs, this
    // file, then the paging. Written in that order it must come out the same
    // however often, or the page would keep correcting itself.
    const state = {
      on: true,
      economies: ['Refinery'],
      order: 'purest',
    } as const;
    const search = {
      near: null,
      radius: 250,
      bodyFilters: {},
      reach: 500,
    } as const;
    const paging = { pageSize: 25, offset: 50 };
    const written = (base: URLSearchParams) =>
      serializeRankingSearchParams(
        paging,
        serializeEconomySearchParams(
          state,
          serializeExploreSearchParams(search, base),
        ),
      );
    const once = written(new URLSearchParams('selected=42&view=cards'));
    expect(once.toString()).toBe(
      'page_size=25&offset=50&selected=42&by=economy&economy=Refinery&order=purest&view=cards&radius=250&reach=500',
    );
    expect(written(once).toString()).toBe(once.toString());
    // Each hand alone leaves a finished address as it is.
    expect(serializeRankingSearchParams(paging, once).toString()).toBe(
      once.toString(),
    );
    expect(serializeExploreSearchParams(search, once).toString()).toBe(
      once.toString(),
    );
    expect(
      serializeRankingSearchParams(
        paging,
        serializeEconomySearchParams(state, once),
      ).toString(),
    ).toBe(once.toString());
  });
});

describe('the request a search by economy adds up to', () => {
  const sol = { x: 0, y: 0, z: 0 };
  const paging = { pageSize: 50, offset: 0 };

  it('looks near a system where there is one', () => {
    const { kind, request, pageSize } = selectEconomyRequest(
      { economies: ['Refinery'], order: 'purest' },
      paging,
      sol,
      { radius: 100, reach: 500 },
    );
    expect(kind).toBe('economy');
    expect(pageSize).toBe(50);
    expect(request).toEqual({
      scope: 'near',
      economies: ['Refinery'],
      order: 'purest',
      reference_coords: sol,
      radius_ly: 100,
      reach_ly: 500,
      size: 50,
      from: 0,
    });
  });

  it('is the same for a link or a search kept from when a strength read 2.6', () => {
    const old = 'by=economy&economy=Industrial&order=purest&elw_count=1-';
    const { state, issues } = parseEconomySearchParams(
      new URLSearchParams(old),
    );
    expect(issues).toEqual([]);
    expect(state).toMatchObject({ economies: ['Industrial'], order: 'purest' });
    expect(
      serializeEconomySearchParams(state, new URLSearchParams(old)).toString(),
    ).toBe(old);
    // No strength is asked for, so there is none to have another meaning.
    expect(
      JSON.stringify(
        selectEconomyRequest(state, paging, sol, { radius: 100, reach: 500 }),
      ),
    ).not.toMatch(/%|strength|ground_part|up_to/u);
  });

  it('looks across the band where there is none, with no radius', () => {
    const { request } = selectEconomyRequest(
      { economies: ['HighTech', 'Tourism'] },
      paging,
      null,
      { radius: 250 },
    );
    expect(request).toEqual({
      scope: 'band',
      economies: ['HighTech', 'Tourism'],
      reach_ly: 250,
      size: 50,
      from: 0,
    });
    // A pair has one order, so none is sent; nor for no economy at all.
    expect('order' in request).toBe(false);
    expect(
      'order' in selectEconomyRequest({ economies: [] }, paging, sol).request,
    ).toBe(false);
  });

  it('treats coordinates that are not numbers as no system at all', () => {
    for (const broken of [
      { x: Number.NaN, y: 0, z: 0 },
      { x: 0, y: null, z: 0 },
      { x: 0, y: 0, z: Number.POSITIVE_INFINITY },
    ])
      expect(
        selectEconomyRequest({ economies: ['Refinery'] }, paging, broken)
          .request.scope,
      ).toBe('band');
  });

  it.each(SEARCH_RADIUS_OPTIONS)(
    'never asks for more than the API looks: %s ly',
    (radius) => {
      expect(ECONOMY_SEARCH_RADIUS_CAP_LY).toBe(250);
      expect(economySearchRadius(radius)).toBe(Math.min(radius, 250));
      expect(
        selectEconomyRequest({ economies: ['Refinery'] }, paging, sol, {
          radius,
        }).request.radius_ly,
      ).toBe(Math.min(radius, 250));
    },
  );

  it('sends the body filters and the page asked for', () => {
    const { request, pageSize } = selectEconomyRequest(
      { economies: ['Agriculture'] },
      { pageSize: 20, offset: 40 },
      sol,
      { bodyFilters: { landable_count: { min: 3 } } },
    );
    expect(request.body_filters).toEqual({ landable_count: { min: 3 } });
    expect([request.size, request.from, pageSize]).toEqual([20, 40, 20]);
    // Near the 1,000th result the size sent is cut short; the page size is not.
    const last = selectEconomyRequest(
      { economies: ['Agriculture'] },
      { pageSize: 50, offset: 980 },
      sol,
    );
    expect([last.request.size, last.request.from, last.pageSize]).toEqual([
      20, 980, 50,
    ]);
  });
});
