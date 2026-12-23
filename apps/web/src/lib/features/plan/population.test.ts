// The people of a system once its ports are full: what real ports held (how
// they were read is in docs/development/population.md), and a real plan.
import { cleanup, render, screen } from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import type { PlanSystemBodyV1 } from '$lib/api';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import real from './__fixtures__/plan-propose-real.json';
import { resolvePlanLocations, type PlannerLocation } from './locations';
import type { PlannerModel, PlannerSite } from './model';
import PeopleWhenFull from './PeopleWhenFull.svelte';
import {
  bodyTimes,
  isCountedPort,
  peopleRange,
  portPeople,
  partWords,
  systemPeople,
} from './population';
import SiteCardTestHost from './SiteCardTestHost.svelte';

const facilities = recorded.facilities as PlanFacilityV1[];
const bodies = real.bodies as PlanBodiesV1;
const locations = resolvePlanLocations(bodies);
const sites = real.sites as PlannerSite[];

afterEach(cleanup);

/** A body as the galaxy data has it, with only what this reads. */
const body = (
  body_type: string,
  body_class: string,
  economy_kind: PlanSystemBodyV1['economy_kind'],
): PlanSystemBodyV1 =>
  ({
    body_type,
    body_class,
    spectral_class: null,
    economy_kind,
  }) as PlanSystemBodyV1;
const at = (found: PlanSystemBodyV1): PlannerLocation[] => [
  {
    body_ref: 'b',
    kind: 'body',
    parent_ref: null,
    body: found,
  } as PlannerLocation,
];
const ICY = body('Planet', 'Icy body', 'icy_body');

// Real systems with one port, full for over a year: the port, where it is, and
// the people the galaxy data gave the system in December 2026.
const REAL_PORTS: [string, PlanSystemBodyV1, number][] = [
  ['coriolis_station', ICY, 1_997_525],
  [
    'coriolis_station',
    body('Planet', 'Class I gas giant', 'gas_giant'),
    3_990_236,
  ],
  ['coriolis_station', body('Planet', 'Water giant', null), 3_992_332],
  ['coriolis_station', body('Planet', 'Rocky body', 'rocky_body'), 2_198_297],
  [
    'coriolis_station',
    body('Planet', 'Rocky Ice world', 'rocky_ice_body'),
    2_497_853,
  ],
  [
    'coriolis_station',
    body('Planet', 'Water world', 'water_world'),
    59_939_950,
  ],
  [
    'coriolis_station',
    body('Planet', 'Earth-like world', 'earth_like_world'),
    99_848_433,
  ],
  [
    'coriolis_station',
    body('Planet', 'Ammonia world', 'ammonia_world'),
    2_981_424,
  ],
  ['orbital_outpost_scientific', body('Planet', 'Water giant', null), 397_086],
  [
    'orbital_outpost_civilian',
    body('Star', 'L (Brown dwarf) Star', 'brown_dwarf'),
    318_658,
  ],
  [
    'orbital_outpost_civilian',
    body('Star', 'T (Brown dwarf) Star', 'brown_dwarf'),
    318_758,
  ],
  [
    'orbital_outpost_civilian',
    body('Star', 'Y (Brown dwarf) Star', 'brown_dwarf'),
    438_420,
  ],
  [
    'orbital_outpost_civilian',
    body('Star', 'M (Red dwarf) Star', 'other_star'),
    318_559,
  ],
  [
    'orbital_outpost_military',
    body('Star', 'G (White-Yellow) Star', 'other_star'),
    218_159,
  ],
  [
    'orbital_outpost_military',
    body('Star', 'White Dwarf (DA) Star', 'white_dwarf'),
    200_227,
  ],
  ['orbis_t3', ICY, 59_946_460],
  ['orbis_t3', body('Star', 'Black Hole', 'black_hole'), 60_327_405],
  ['orbis_t3', body('Planet', 'Water world', 'water_world'), 1_799_910_073],
  [
    'orbis_t3',
    body('Planet', 'Earth-like world', 'earth_like_world'),
    2_998_351_517,
  ],
  ['dodecahedron_t3', ICY, 137_465_736],
  [
    'dodecahedron_t3',
    body('Planet', 'Earth-like world', 'earth_like_world'),
    6_951_906_817,
  ],
];

describe('one port', () => {
  it.each(REAL_PORTS)(
    '%s holds what a real one did',
    (facility_id, found, people) => {
      const port = portPeople(
        { site_id: 's', facility_id, body_ref: 'b' },
        at(found),
      )!;
      expect(Math.abs(port.people! / people - 1)).toBeLessThan(0.03);
    },
  );

  it('counts every port of the catalogue, and nothing else', () => {
    expect(
      facilities
        .filter(isCountedPort)
        .map((item) => item.id)
        .sort(),
    ).toEqual(
      facilities
        .filter((item) => item.is_port)
        .map((item) => item.id)
        .sort(),
    );
  });

  it('says nothing of a port with no body, or on one of no known kind', () => {
    const lost = (body_ref: string | null, found = ICY) =>
      portPeople(
        { site_id: 's', facility_id: 'orbis_t3', body_ref },
        at(found),
      )!.people;
    expect(lost(null)).toBeNull();
    expect(lost('elsewhere')).toBeNull();
    expect(lost('b', body('Planet', 'Unknown', null))).toBeNull();
    expect(bodyTimes(null)).toBeNull();
  });
});

describe('a whole system', () => {
  it('adds up its ports, by the view the page shows', () => {
    const now = systemPeople(sites, locations, 'now');
    const after = systemPeople(sites, locations, 'after_plan');
    const ports = (list: PlannerSite[]) =>
      list.filter(
        (site) =>
          facilities.find((item) => item.id === site.facility_id)!.is_port,
      );
    expect(after.ports.length + after.leftOut).toBe(
      ports(sites.filter((site) => site.status !== 'demolished')).length,
    );
    expect(now.ports.length + now.leftOut).toBe(
      ports(sites.filter((site) => site.status === 'complete')).length,
    );
    expect(after.total).toBeGreaterThan(now.total);
    expect(after.total).toBe(
      after.ports.reduce((sum, port) => sum + port.people!, 0),
    );
    expect(after.ports[0].people).toBe(
      Math.max(...after.ports.map((port) => port.people!)),
    );
  });

  it('says where few real ports were read, and leaves out what it cannot count', () => {
    const site = (
      site_id: string,
      facility_id: string,
      body_ref: string | null,
    ) =>
      ({
        site_id,
        facility_id,
        body_ref,
        slot_kind: 'orbital',
        status: 'planned',
        name: '',
      }) as PlannerSite;
    const found = systemPeople(
      [
        site('a', 'planetary_port', 'b'),
        site('c', 'orbis_t3', null),
        site('d', 'refinery', 'b'),
      ],
      at(body('Planet', 'Ammonia world', 'ammonia_world')),
      'after_plan',
    );
    expect(found.leftOut).toBe(1);
    expect(found.ports.map((port) => port.site_id)).toEqual(['a']);
    expect(found.few).toHaveLength(2);
  });
});

describe('the words', () => {
  it('gives a range in two figures, never one number', () => {
    expect(peopleRange(200_000)).toBe('180,000 to 220,000');
    expect(peopleRange(457_000_000)).toBe('410 to 500 million');
    expect(peopleRange(1_000_000_000)).toBe('900 million to 1.1 billion');
    expect(peopleRange(7_000_000_000)).toBe('6.3 to 7.7 billion');
  });

  it('says how much of the system one port has', () => {
    expect(
      [1, 0.7, 0.5, 0.33, 0.25, 0.2, 0.1, 0.01].map((part) =>
        partWords(part, 1),
      ),
    ).toEqual([
      'nearly all',
      'most',
      'about half',
      'about a third',
      'about a quarter',
      'about a fifth',
      'about a tenth',
      'a small part',
    ]);
  });
});

describe('on the page', () => {
  it('names the port with most of them, and how sure it is', async () => {
    const people = systemPeople(sites, locations, 'after_plan');
    const { container } = render(PeopleWhenFull, {
      people,
      name: (id: string) => `Port ${id}`,
    });
    expect(
      container.querySelector('[data-plan-people-range]')?.textContent,
    ).toBe(`About ${peopleRange(people.total)}`);
    expect(
      container.querySelector('[data-plan-people-most]')?.textContent,
    ).toContain(`Port ${people.ports[0].site_id}`);
    // Three Dodecahedrons at water worlds: none has most of them.
    expect(
      container
        .querySelector('[data-plan-people-most]')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim(),
    ).toMatch(
      /has about a (third|quarter) of them, and 2 other ports as many each\.$/,
    );
    expect(screen.getByText(/half by about day 113 to 142/)).toBeTruthy();
    expect((await axe.run(container)).violations).toEqual([]);
  });

  it("gives a port's own on its card, and nothing on a build that is no port", () => {
    const show = (siteId: string) =>
      render(SiteCardTestHost, {
        model: {
          system_id64: bodies.system_id64,
          sites,
          slots: real.slots,
        } as unknown as PlannerModel,
        siteId,
        facilities,
        locations,
        bodies,
        systemName: real.system_name,
        evaluation: evaluated.answer as unknown as PlanEvaluationV1,
      }).container.querySelector('[data-plan-site-people]');
    const people = systemPeople(sites, locations, 'after_plan');
    expect(
      show(people.ports[0].site_id)?.textContent?.replace(/\s+/g, ' '),
    ).toContain(
      `about ${peopleRange(people.ports[0].people!)}, ${partWords(people.ports[0].people!, people.total)} of the system's`,
    );
    cleanup();
    expect(
      show(sites.find((site) => site.facility_id === 'refinery')!.site_id),
    ).toBeNull();
  });
});
