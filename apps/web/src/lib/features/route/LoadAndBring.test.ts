// "Load there, then bring it": the carrier and then the building site, next in
// EDMC. The systems are real; carriers, site and commanders are made up.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HaulCarrierPlace } from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { ONE, theRoutes, TWO } from './__fixtures__/the-routes';
import { loadAndBring } from './load-and-bring';
import LoadAndBringTestHost from './LoadAndBringTestHost.svelte';

vi.mock('$lib/api/client', async () => ({
  ...(await import('./__fixtures__/the-routes')).routesApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({ user: { account_id: 'account-a' } }) };
});

const [SOL, HR, LP] = [
  { system_id64: '10477373803', system_name: 'Sol' },
  { system_id64: '1694121347427', system_name: 'HR 3635' },
  { system_id64: '2106354862443', system_name: 'LP 634-1' },
];
const SITE = { ...LP, site_name: 'Test Site' };
const CARRIER: HaulCarrierPlace = {
  carrier_id: '3700000011',
  callsign: 'ABC-011',
  ...HR,
};
const OTHER: HaulCarrierPlace = {
  carrier_id: '3700000012',
  callsign: 'ABC-012',
  ...SOL,
};
const load = (
  { carrier_id }: HaulCarrierPlace,
  ...goods: [string, number][]
) => ({
  carrier_id,
  goods: goods.map(([name, tonnes]) => ({ name, tonnes })),
});
const LOAD = load(CARRIER, ['Steel', 1200], ['Titanium', 79]);
const words = (stops: ReturnType<typeof loadAndBring>) =>
  stops.map((one) => [one.system, one.words]);

beforeEach(() => {
  queryClient.clear();
  theRoutes.clear();
  theRoutes.commanders = [ONE, TWO];
});
afterEach(cleanup);

it('says at each stop what to do there', () => {
  expect(words(loadAndBring([LOAD], SITE, [CARRIER]))).toEqual([
    ['HR 3635', 'Load 1,279 t at ABC-011: Steel 1,200 t, Titanium 79 t'],
    ['LP 634-1', 'Deliver at Test Site'],
  ]);
  const two = [LOAD, load(OTHER, ['Aluminium', 300])];
  expect(words(loadAndBring(two, SITE, [CARRIER, OTHER]))).toEqual([
    ['HR 3635', 'Load 1,279 t at ABC-011: Steel 1,200 t, Titanium 79 t'],
    ['Sol', 'Load 300 t at ABC-012: Aluminium 300 t'],
    ['LP 634-1', 'Deliver at Test Site'],
  ]);
});

it('stops once in a system, also in that of the site', () => {
  const two = [LOAD, load(OTHER, ['Aluminium', 300])];
  expect(
    words(loadAndBring(two, SITE, [CARRIER, { ...OTHER, ...HR }])),
  ).toEqual([
    [
      'HR 3635',
      'Load 1,279 t at ABC-011: Steel 1,200 t, Titanium 79 t. Load 300 t at ABC-012: Aluminium 300 t',
    ],
    ['LP 634-1', 'Deliver at Test Site'],
  ]);
  expect(
    words(loadAndBring(two, SITE, [CARRIER, { ...OTHER, ...LP }])),
  ).toEqual([
    ['HR 3635', 'Load 1,279 t at ABC-011: Steel 1,200 t, Titanium 79 t'],
    [
      'LP 634-1',
      'Deliver at Test Site. Before that: Load 300 t at ABC-012: Aluminium 300 t',
    ],
  ]);
});

it('is no way at all where a part of it is not known, or there is nowhere to fly to', () => {
  const two = [LOAD, load(OTHER, ['Aluminium', 300])];
  expect(loadAndBring(two, SITE, [CARRIER])).toEqual([]);
  expect(
    loadAndBring([LOAD], SITE, [{ ...CARRIER, system_id64: null }]),
  ).toEqual([]);
  expect(loadAndBring([LOAD], { site_name: 'Test Site' }, [CARRIER])).toEqual(
    [],
  );
  expect(loadAndBring([LOAD], { ...SITE, ...HR }, [CARRIER])).toEqual([]);
  expect(loadAndBring([], SITE, [CARRIER])).toEqual([]);
});

it('names as many goods as a stop can hold, how many more there are, and always the site', () => {
  const many = (of: HaulCarrierPlace) =>
    load(
      of,
      ...Array.from({ length: 20 }, (_, at): [string, number] => [
        `Material ${at + 1}`,
        20 - at,
      ]),
    );
  const [first, last] = loadAndBring([many(CARRIER), many(OTHER)], SITE, [
    CARRIER,
    { ...OTHER, ...LP },
  ]);
  expect(first.words).toMatch(
    /^Load 210 t at ABC-011: Material 1 20 t, .+ and \d+ more goods$/u,
  );
  expect(last.words).toMatch(
    /^Deliver at Test Site\. Before that: Load 210 t at ABC-012: .+ and \d+ more goods$/u,
  );
  for (const { words: said } of [first, last]) {
    const named = said!.match(/Material/gu)!.length;
    const more = Number(said!.match(/and (\d+) more/u)![1]);
    expect(named + more).toBe(20);
    expect([...said!].length).toBeLessThanOrEqual(200);
    // As many as there is room for.
    expect([...said!].length).toBeGreaterThan(170);
  }
});

it('is one press, for the commander whose ship it is', async () => {
  render(LoadAndBringTestHost, {
    loads: [LOAD],
    whose: TWO.commander_name,
    site: SITE,
    carriers: [CARRIER],
  });
  const key = await screen.findByRole('button', {
    name: 'Load there, then bring it for Test Commander Two: Test Site',
  });
  expect(document.body).toHaveTextContent(
    'Two stops in EDMC for Test Commander Two: your carrier, then the site.',
  );
  await fireEvent.click(key);
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent(
      'Next in EDMC for Test Commander Two',
    ),
  );
  expect(theRoutes.routes[0]).toMatchObject({
    kind: 'trip',
    commander: TWO.journal_fid,
    stops: [
      { system_id64: HR.system_id64, put_in: true },
      { system_id64: LP.system_id64, put_in: true },
    ],
  });
});

it('is not there where it is not known where the carrier is', async () => {
  render(LoadAndBringTestHost, {
    loads: [LOAD],
    site: SITE,
    carriers: [],
  });
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  await tick();
  expect(document.querySelector('[data-stops-in-edmc]')).toBeNull();
});
