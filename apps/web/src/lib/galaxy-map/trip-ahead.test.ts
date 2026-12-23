import { expect, it } from 'vitest';
import type { ExobiologyTargets } from '$lib/api/client';
import recorded from '../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import {
  isPlanned,
  plannedHref,
  plannedInAddress,
  planDrawing,
  planOnCard,
  systemsOfPlan,
  type TripOnMap,
} from './trip-ahead';

// Real places, from the site's own answer (tests/test_exobiology.py).
const { places, stops } = recorded as ExobiologyTargets;
const PLAN: TripOnMap = {
  id: '1',
  name: 'Carina',
  places,
  stops: [
    { system_id64: '7', system: 'Nobody knows where' },
    ...stops.slice(0, 12).map(({ system }, at) => ({
      system_id64: system.id64,
      system: system.name,
      words: at === 0 ? 'Planet A 5' : null,
    })),
  ],
};

it('draws the stops in order, the first ten with their numbers, and one line', () => {
  const { systems = [], lines = [] } = planDrawing(PLAN);
  expect(systems.map(({ system }) => system.id64)).toEqual(
    PLAN.stops.slice(1).map((one) => one.system_id64),
  );
  // Each has its number in the list, whoever is missing before it.
  expect(
    systems.map(({ icons }) =>
      (icons ?? [])
        .map((one) => /target-(\d+)/u.exec(JSON.stringify(one))![1])
        .join(),
    ),
  ).toEqual(['2', '3', '4', '5', '6', '7', '8', '9', '10', '', '', '']);
  expect(lines).toHaveLength(1);
  expect(lines[0].points).toEqual(
    systemsOfPlan(PLAN).map(({ x, y, z }) => [x, y, z]),
  );
  expect(planDrawing({ ...PLAN, stops: PLAN.stops.slice(0, 2) }).lines).toEqual(
    [],
  );
});

it('says on the card which stop it is, and what to do there', () => {
  expect(planOnCard(PLAN, stops[0].system.id64)).toBe(
    'Carina: stop 2 of 13 · Planet A 5',
  );
  expect(planOnCard(PLAN, stops[1].system.id64)).toBe('Carina: stop 3 of 13');
  expect(planOnCard(PLAN, '10477373803')).toBeNull();
});

it('is named in the address', () => {
  expect(plannedInAddress(plannedHref('abc'))).toBe('abc');
  for (const log of ['planned', plannedHref('abc')])
    expect(isPlanned(log)).toBe(true);
  for (const log of [null, 'latest', 'trips', '2026-12-20'])
    expect([isPlanned(log), plannedInAddress(log)]).toEqual([false, null]);
});
