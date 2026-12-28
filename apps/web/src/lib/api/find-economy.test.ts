import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseLosslessJson } from '@ed-finder/api-client/lossless-json';
import {
  RECORDED,
  RECORDED_NAMES,
  recorded,
  recordedText,
  SOL,
} from '$lib/features/explore/economy-fixtures';
import { readFileSync } from 'node:fs';
import { parseId64 } from '$lib/domain/id64';
import {
  findByEconomy,
  getSystemEconomies,
  normalizeEconomyResponse,
  pageIsUncounted,
  SOL_ID64,
  type EconomyFindRequest,
} from './client';

afterEach(() => vi.restoreAllMocks());

type Raw = {
  results: {
    id: string;
    id64: string;
    name: string;
    main_star: string | null;
    distance: number | null;
    place: number | null;
    bodies_known: number;
    ground_slots: number;
    card: unknown;
  }[];
  count: number;
  total: number;
  economies: string[];
  order: string;
};
const raw = (name: (typeof RECORDED_NAMES)[number]) =>
  parseLosslessJson(recordedText(name)) as Raw;

function answerWith(text: string) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(text, {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
}

describe('Find by economy: asking the API', () => {
  it('posts the search and keeps every system id exact', async () => {
    const request: EconomyFindRequest = RECORDED['refinery-near-sol'];
    const fetchMock = answerWith(recordedText('refinery-near-sol'));
    const controller = new AbortController();
    const answer = await findByEconomy(request, controller.signal, SOL);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = fetchMock.mock.calls[0]?.[0] as Request;
    expect(new URL(sent.url).pathname).toBe('/api/find/economy');
    expect(sent.method).toBe('POST');
    expect(await sent.json()).toEqual(request);
    // The API sends each id twice: as a number, which a browser would round
    // above 2^53, and as text. The page's ids are the text's, digit for digit.
    const sentRows = raw('refinery-near-sol').results;
    expect(sentRows.length).toBeGreaterThan(0);
    expect(answer.results.map((row) => row.id64)).toEqual(
      sentRows.map((row) => parseId64(row.id)),
    );
  });

  it('refuses a page size the page never asks for, before anything is sent', async () => {
    const fetchMock = answerWith(recordedText('refinery-near-sol'));
    for (const size of [0, 51, 1.5])
      await expect(
        findByEconomy(RECORDED['refinery-near-sol'], undefined, SOL, size),
      ).rejects.toThrow(RangeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Find by economy: an answer, as the page lists it', () => {
  it.each(RECORDED_NAMES)(
    'keeps what the API said of each system: %s',
    (name) => {
      const sent = raw(name);
      const answer = recorded(name);
      expect(answer.results).toHaveLength(sent.results.length);
      answer.results.forEach((row, index) => {
        const from = sent.results[index];
        expect(row.name).toBe(from.name);
        expect(row.main_star_type).toBe(from.main_star);
        expect([row.bodies_known, row.ground_slots, row.place]).toEqual([
          from.bodies_known,
          from.ground_slots,
          from.place,
        ]);
        // The card is the API's own, untouched.
        expect(row.card).toEqual(from.card);
        expect(row.card).not.toBeNull();
      });
      expect(answer.economy.economies).toEqual(sent.economies);
      expect(answer.economy.order).toBe(sent.order);
      expect(answer.page).toMatchObject({
        // Ten systems a page, or five: as each search was asked.
        page_size: RECORDED[name].size,
        offset: 0,
        count: sent.count,
        total: sent.total,
        truncation: { source: 'local-search' },
      });
      expect(pageIsUncounted(answer.page)).toBe(false);
    },
  );

  it('gives distances from the system searched near, and none across the band', () => {
    const near = recorded('refinery-near-sol');
    for (const row of near.results) {
      expect(row.distance).toEqual(expect.any(Number));
      expect(row.distance_reference).toEqual({
        kind: 'sol',
        id64: SOL_ID64,
        name: 'Sol',
      });
      expect(row.place).toBeNull();
    }
    const band = recorded('refinery-band');
    for (const row of band.results) {
      expect(row.distance).toBeUndefined();
      expect(row.distance_reference).toBeNull();
    }
    // Across the band a system has its place in the list, best first.
    const places = band.results.map((row) => row.place);
    expect(places.every((place) => typeof place === 'number')).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a! - b!));
    expect(band.economy.lists?.depth).toBeGreaterThan(0);
    expect(near.economy.lists).toBeNull();
  });

  it('carries the rules and the guide pages the cards cite', () => {
    const answer = recorded('refinery-near-sol');
    const cited = new Set<string>();
    for (const row of answer.results)
      for (const pick of row.card!.picks)
        for (const numbers of pick.numbers)
          for (const way of numbers.ways)
            for (const id of way.rule_ids) cited.add(id);
    expect(cited.size).toBeGreaterThan(0);
    for (const id of cited)
      expect(answer.economy.rules[id]).toMatchObject({
        id,
        statement: expect.any(String),
      });
    expect(answer.economy.guide_pages.first_port).toEqual([65]);
  });

  it('says so when the API answered before the matches were counted', () => {
    // Where its count runs out of time the API sends the page all the same,
    // with `total` as far as the page itself shows (first row + rows) and
    // marked as not counted. This is the recorded answer in that form.
    const sent = raw('refinery-near-sol') as unknown as Parameters<
      typeof normalizeEconomyResponse
    >[0];
    const rows = sent.results.length;
    const request: EconomyFindRequest = {
      ...RECORDED['refinery-near-sol'],
      size: rows,
    };
    const answer = normalizeEconomyResponse(
      {
        ...sent,
        total: rows,
        total_is_capped: false,
        total_is_counted: false,
      },
      request,
      SOL,
      rows,
    );
    expect(pageIsUncounted(answer.page)).toBe(true);
    // The page came back full, so more may follow it: one more can be paged to.
    expect(answer.page.navigable_total).toBe(rows + 1);
    // The answer as recorded was counted: 1,000 or more, as far as paging goes.
    expect(recorded('refinery-near-sol').page).toMatchObject({
      total: 1000,
      navigable_total: 1000,
    });
  });
});

describe('one system: asking the API', () => {
  const SOL_ANSWER = readFileSync(
    'cypress/fixtures/journeys/sol-economies.json',
    'utf8',
  );
  const sent = async (...question: Parameters<typeof getSystemEconomies>) => {
    const fetchMock = answerWith(SOL_ANSWER);
    const answer = await getSystemEconomies(...question);
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    const { pathname, searchParams } = new URL(request.url);
    expect(pathname).toBe(`/api/find/economy/system/${SOL_ID64}`);
    // A site from before has no card of the search in its answer.
    expect(answer.asked).toBeNull();
    fetchMock.mockRestore();
    return {
      method: request.method,
      query: [...searchParams].map((one) => one.join('=')),
      body: request.method === 'POST' ? await request.json() : null,
    };
  };

  it('names the economies and the order of a search, and posts what was counted', async () => {
    expect(await sent(SOL_ID64)).toEqual({
      method: 'GET',
      query: [],
      body: null,
    });
    expect(
      await sent(SOL_ID64, undefined, {
        economies: ['Industrial', 'Refinery'],
      }),
    ).toEqual({
      method: 'GET',
      query: ['economies=Industrial', 'economies=Refinery'],
      body: null,
    });
    expect(
      await sent(SOL_ID64, undefined, {
        economies: ['Tourism'],
        order: 'purest',
      }),
    ).toMatchObject({ query: ['economies=Tourism', 'order=purest'] });
    const ground_slots = { '1657324673349716331': 2 };
    expect(await sent(SOL_ID64, undefined, { ground_slots })).toEqual({
      method: 'POST',
      query: [],
      body: { economies: [], ground_slots },
    });
  });
});
