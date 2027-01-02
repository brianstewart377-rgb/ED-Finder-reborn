import { describe, expect, it } from 'vitest';
import catalogue from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import type { SeenPort } from '$lib/api/client';
import { plannerToRecord } from '$lib/features/plan/model';
import type { MapTree } from '$lib/system-map/tree';
import {
  alreadyFor,
  BUILDS_FOR,
  plannedFor,
  PORTS,
  portsFor,
} from './already-for';
import { ECONOMY_NAMES } from './economy-state';

const SYSTEM = '168288845';
const plan = (
  ...sites: [
    facility: string,
    body: string,
    status?: 'planned' | 'demolished',
  ][]
) => {
  const record = plannerToRecord({
    system_id64: SYSTEM as never,
    slots: {},
    sites: sites.map(([facility_id, body_ref, status = 'planned'], at) => ({
      schema: 'cpe_site_v1' as const,
      site_id: `s${at}`,
      facility_id,
      body_ref,
      slot_kind: 'surface' as const,
      status,
      name: '',
    })) as never,
  });
  return { [record.id]: record };
};

describe('what a system’s bodies are already for', () => {
  it('knows every build of the planner’s catalogue and its economy', () => {
    for (const economy of ECONOMY_NAMES)
      expect([...BUILDS_FOR[economy]].toSorted(), economy).toEqual(
        catalogue.facilities
          .filter((one) => one.economy === economy)
          .map((one) => one.id)
          .toSorted(),
      );
    expect([...PORTS].toSorted()).toEqual(
      catalogue.facilities
        .filter((one) => one.is_port)
        .map((one) => one.id)
        .toSorted(),
    );
  });

  it('takes a body with a port in the plan for what most of its builds are for', () => {
    expect(
      plannedFor(
        plan(
          ['coriolis_station', '7'],
          ['refinery', '7'],
          ['refinery', '7'],
          ['orbital_installation_relay_station', '7'],
          // A relay alone, no port: it is for nothing yet.
          ['orbital_installation_relay_station', '8'],
          // A port and nothing beside it: what it will be is not said.
          ['coriolis_station', '9'],
          // Taken down again.
          ['coriolis_station', '10', 'demolished'],
          ['refinery', '10', 'demolished'],
        ),
        SYSTEM,
      ),
    ).toEqual([{ economy: 'Refinery', body: '7', from: 'plan' }]);
    expect(plannedFor({}, SYSTEM)).toEqual([]);
  });

  it('takes the body a finished port stands at, where that is known, for its main economy', () => {
    const port = (market_id: string, main: string, building = false) =>
      ({
        market_id,
        name: market_id,
        building,
        economies: [
          { name: 'Agriculture', share: 20, rank: 2 },
          { name: main, share: 80, rank: 1 },
        ],
      }) as unknown as SeenPort;
    const at = (id: string, ids: string[], either: string | null = null) => [
      id,
      {
        id,
        orbit: ids.map((one) => ({ id: one, either })),
        ground: [],
      },
    ];
    const tree = {
      nodes: new Map([
        at('7', ['p1', 'p2']),
        // One of two moons: nobody knows which.
        at('8', ['p3'], '8 a or 8 b'),
        at('9', ['p4', 'p5']),
      ] as never),
    } as unknown as MapTree;
    const ports = [
      port('p1', 'Refinery'),
      port('p2', 'Refinery'),
      port('p3', 'Tourism'),
      port('p4', 'Military', true),
      port('p5', 'Colony'),
    ];
    expect(portsFor(ports, tree)).toEqual([
      { economy: 'Refinery', body: '7', from: 'port' },
    ]);
    expect(portsFor(ports, null)).toEqual([]);
  });

  it('goes by the port and not by the plan where a body has both', () => {
    const port = { economy: 'Refinery', body: '7', from: 'port' } as const;
    const planned = [
      { economy: 'Industrial', body: '7', from: 'plan' },
      { economy: 'Tourism', body: '9', from: 'plan' },
    ] as const;
    expect(alreadyFor([port], planned)).toEqual([port, planned[1]]);
  });
});
