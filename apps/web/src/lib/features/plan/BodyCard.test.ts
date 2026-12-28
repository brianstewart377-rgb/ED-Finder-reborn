// The card for the selected body, with a real system, its real 50-site plan
// and the answers Plan's own check gave for a port that is not in the plan
// (each fixture's `source` says how it was made). The page around the card is
// in PlanWorkspace.body-card.test.ts.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PlanBodiesV1,
  PlanEvaluationV1,
  PlanFacilityV1,
  PlanRequestV1,
} from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import ports from './__fixtures__/plan-port-start-real.json';
import { classedPlan } from './__fixtures__/recorded-classes';
import lp634 from '../../../../cypress/fixtures/journeys/lp-634-1/plan-bodies.json';
import BodyCardTestHost from './BodyCardTestHost.svelte';
import { economyColour } from './economy-presentation';
import { resolvePlanLocations, type PlannerLocation } from './locations';
import {
  MAX_SITES,
  type PlannerModel,
  type PlannerSite,
  type SlotCounts,
} from './model';
import { evaluatePlanPreview } from './preview';

vi.mock('./preview', () => ({ evaluatePlanPreview: vi.fn() }));

const bodies = real.bodies as PlanBodiesV1;
const facilities = real.facilities as PlanFacilityV1[];
const locations = resolvePlanLocations(bodies);
const systemName = real.system_name;

function plan(): PlannerModel {
  return {
    system_id64: bodies.system_id64,
    sites: structuredClone(real.sites) as PlannerSite[],
    slots: structuredClone(real.slots) as Record<string, SlotCounts>,
  };
}

function place(short: string, from = locations, system = systemName) {
  const name = short ? `${system} ${short}` : system;
  const found = from.find((location) => location.name === name);
  if (!found) throw new Error(`No location ${name}`);
  return found;
}

/** Plan's check answers as it did for that body (the fixture's answers). */
function answers() {
  vi.mocked(evaluatePlanPreview).mockImplementation(
    async (request: PlanRequestV1) => {
      const ask = Object.values(ports.asks).find(
        (item) => item.body_ref === request.sites[0]?.body_ref,
      );
      if (!ask) throw new Error('No recorded answer for that body');
      return ask.answer as PlanEvaluationV1;
    },
  );
}

function show(
  location: PlannerLocation,
  options: Partial<{
    model: PlannerModel;
    bodies: PlanBodiesV1;
    systemName: string;
    closeButton: boolean;
  }> = {},
) {
  const changes: PlannerModel[] = [];
  const onclose = vi.fn();
  const onaddbuild = vi.fn();
  const onselectsite = vi.fn();
  const view = render(BodyCardTestHost, {
    model: plan(),
    location,
    facilities,
    bodies,
    systemName,
    onchange: (model: PlannerModel) => changes.push(model),
    onclose,
    onaddbuild,
    onselectsite,
    ...options,
  });
  return { ...view, changes, onclose, onaddbuild, onselectsite };
}

function card() {
  return screen.getByRole('region', { name: /^Selected body: / });
}

/** What the card says for each line of a list of facts. */
function lines(list: HTMLElement): Record<string, string> {
  return Object.fromEntries(
    [...list.querySelectorAll('dt')].map((term) => [
      term.textContent?.trim() ?? '',
      term.nextElementSibling?.textContent?.trim() ?? '',
    ]),
  );
}

/** What the body is: the list under the card's name. */
function facts(): Record<string, string> {
  return lines(card().querySelector<HTMLElement>('[data-body-facts]')!);
}

function features(): Record<string, string> {
  return lines(
    within(card())
      .getByRole('heading', { name: 'Features' })
      .parentElement!.querySelector('dl')!,
  );
}

function portStart(): HTMLElement {
  return card().querySelector<HTMLElement>('[data-plan-port-start]')!;
}

/** Each economy the port would start with: its name, total and lines. */
function economies() {
  return [
    ...portStart().querySelectorAll<HTMLElement>('[data-economy-name]'),
  ].map((item) => ({
    name: item.querySelector('strong')?.textContent?.trim(),
    total: item.querySelector('.port-start-total')?.textContent?.trim(),
    lines: [...item.querySelectorAll('.port-start-lines li')].map((line) =>
      line.textContent?.replace(/\s+/g, ' ').trim(),
    ),
  }));
}

beforeEach(() => {
  vi.mocked(evaluatePlanPreview).mockReset();
  answers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('what the body is', () => {
  it('says in its heading what the body is, with its full name to hand, and has a Close button', async () => {
    const { onclose } = show(place('7'));
    // Not a bare "7", which reads as a number: a body, and what kind.
    expect(card()).toHaveAccessibleName('Selected body: Body 7 · Water world');
    const heading = within(card()).getByRole('heading', { level: 2 });
    expect(heading).toHaveAttribute('title', `${systemName} 7`);
    expect(heading).toHaveTextContent(
      /^Selected body:\s*Body 7 · Water world$/,
    );
    // The full name, as the game shows it, just under the heading.
    expect(heading.parentElement!.nextElementSibling).toHaveTextContent(
      `${systemName} 7`,
    );
    await fireEvent.click(
      within(card()).getByRole('button', { name: 'Close body card' }),
    );
    expect(onclose).toHaveBeenCalledOnce();
  });

  it('says what it is in plain words and units', () => {
    show(place('7'));
    expect(facts()).toEqual({
      Type: 'Water world (planet)',
      'From the main star': '111 ls',
      Gravity: '1.15 g',
      'Surface temperature': '275 K',
      Radius: '9,886 km',
      Landable: 'No',
      Atmosphere: 'Thick Argon-rich',
      'System reserves': 'Pristine',
    });
    expect(features()).toEqual({
      // Its signals were never all read: none recorded is not none there.
      'Biological signals': 'Not known',
      'Geological signals': 'Not known',
      Volcanism: 'Major Water Geysers',
      Rings: 'No',
      Terraformable: 'No',
      'Tidally locked': 'Yes',
    });
  });

  it('counts the signals of a body whose signals were all read', () => {
    show(place('10 b'));
    expect(features()).toMatchObject({
      'Biological signals': 'None',
      'Geological signals': '2',
      Volcanism: 'Water Geysers',
    });
    expect(facts()).toMatchObject({
      Type: 'Icy body (planet)',
      'From the main star': '822 ls',
      Gravity: '0.06 g',
      Landable: 'Yes',
      Atmosphere: 'None',
    });
  });

  it('says where it can be landed on by today’s rules and not by its last scan', () => {
    const moon = place('10 b');
    show({
      ...moon,
      body: {
        ...moon.body!,
        landable_by_todays_rules: true,
        source_updated_at: '2021-03-09T10:00:00+00:00',
      },
    });
    expect(facts().Landable).toBe(
      'Yes, by today’s rules. Last scanned in 2021.',
    );
    expect(
      within(card()).getByRole('button', { name: 'Landable' }),
    ).toBeVisible();
  });

  it('says Not known for what the galaxy data lacks, rather than leaving it out', () => {
    show(place('3'));
    expect(features()).toMatchObject({
      'Biological signals': 'Not known',
      'Geological signals': 'Not known',
      Volcanism: 'Not known',
      'Tidally locked': 'No',
    });
    // A real system whose reserves the galaxy data has not got.
    const lpBodies = lp634 as PlanBodiesV1;
    cleanup();
    show(place('1 a', resolvePlanLocations(lpBodies), 'LP 634-1'), {
      model: { system_id64: lpBodies.system_id64, sites: [], slots: {} },
      bodies: lpBodies,
      systemName: 'LP 634-1',
    });
    expect(facts()).toMatchObject({
      Type: 'Icy body (planet)',
      'System reserves': 'Not known',
    });
    expect(features()).toMatchObject({ Volcanism: 'Not known' });
  });

  it('says a planet has no volcanism where its scan named none, and gives a gas giant no line for its air', () => {
    // As the API answers since 27 December 2026: a scanned planet with no word
    // for volcanism has none.
    const quiet = place('3');
    show({
      ...quiet,
      body: { ...quiet.body!, volcanism: null, volcanism_present: false },
    });
    expect(features()).toMatchObject({ Volcanism: 'None' });
    cleanup();
    const sol = classedPlan('sol');
    const air = (name: string, atmosphere?: string) => {
      const found = resolvePlanLocations(sol).find(
        (location) => location.name === name,
      )!;
      show(
        atmosphere ? { ...found, body: { ...found.body!, atmosphere } } : found,
        {
          model: { system_id64: sol.system_id64, sites: [], slots: {} },
          bodies: sol,
          systemName: 'Sol',
        },
      );
      const said = facts().Atmosphere;
      cleanup();
      return said;
    };
    expect(air('Venus')).toBe('Hot thick Carbon dioxide');
    // The game names no atmosphere for one: it is all air. A few records say
    // that a giant has none.
    expect(air('Jupiter')).toBeUndefined();
    expect(air('Jupiter', 'No atmosphere')).toBeUndefined();
  });

  it('gives a star no surface lines, and counts its asteroid belts as its rings', () => {
    show(place(''));
    // The main star is "Star", as in the body list, with its own name under
    // it, and "Star" is not said twice.
    expect(card()).toHaveAccessibleName('Selected body: Star');
    expect(
      within(card()).getByText(systemName, { selector: 'p' }),
    ).toBeVisible();
    expect(facts()).toEqual({
      Type: 'Star',
      'From the main star': '0 ls',
      'Surface temperature': '3,150 K',
      Radius: '340,759 km',
      'System reserves': 'Pristine',
    });
    expect(features()).toEqual({ Rings: '2 asteroid belts' });
  });

  it('says a star’s class and a gas giant’s in its heading and Type line, where Plan’s answer has them', async () => {
    // Real systems, with each body's class as Plan's answer now sends it.
    const cases = [
      [
        'LP 634-1',
        'LP 634-1',
        'DA-type white dwarf',
        'DA-type white dwarf (star)',
      ],
      [
        'lhs3447',
        'LHS 3447',
        'K-type star (yellow-orange)',
        'K-type star (yellow-orange)',
      ],
      ['sol', 'Jupiter', 'Class I gas giant', 'Class I gas giant (planet)'],
    ] as const;
    for (const [system, name, heading, type] of cases) {
      const classed = classedPlan(system);
      const found = resolvePlanLocations(classed).find(
        (location) => location.name === name,
      )!;
      show(found, {
        model: { system_id64: classed.system_id64, sites: [], slots: {} },
        bodies: classed,
        systemName: name === 'Jupiter' ? 'Sol' : name,
      });
      // The star has the system's own name: "Star" says it.
      expect(card()).toHaveAccessibleName(
        `Selected body: ${name === 'Jupiter' ? name : 'Star'} · ${heading}`,
      );
      expect(facts()).toMatchObject({ Type: type });
      if (system === 'lhs3447')
        expect(await axe.run(document.body)).toHaveProperty('violations', []);
      cleanup();
    }
  });

  it('says what a belt is, and gives it only an orbital slot', () => {
    show(place('A Belt'));
    expect(card()).toHaveAccessibleName(
      'Selected body: A Belt · Asteroid belt',
    );
    expect(facts()).toEqual({
      Type: 'Asteroid belt (metal rich)',
      'Belt reserves': 'Not known',
      Landable: 'No',
      'System reserves': 'Pristine',
    });
    expect(
      within(card()).queryByRole('heading', { name: 'Features' }),
    ).toBeNull();
    expect(card().querySelectorAll('[data-slot-kind]')).toHaveLength(1);
    expect(card().querySelector('[data-slot-kind="orbital"]')).not.toBeNull();
  });
});

describe('its slots and builds', () => {
  it('has the body row’s slot editors, which change the plan the same way', async () => {
    const { changes } = show(place('10 b'));
    const orbital = within(card()).getByRole('button', {
      name: `1/2 orbital slots used on ${systemName} 10 b`,
    });
    within(card()).getByRole('button', {
      name: `2/2 surface slots used on ${systemName} 10 b`,
    });
    await fireEvent.click(orbital);
    const editor = screen.getByRole('dialog', {
      name: `Orbital slots on ${systemName} 10 b`,
    });
    await fireEvent.click(
      within(editor).getByRole('button', { name: 'Increase orbital slots' }),
    );
    expect(changes.at(-1)?.slots['1152926581393139225']).toEqual({
      orbital_slots: 3,
      surface_slots: 2,
    });
    expect(orbital).toHaveAccessibleName(
      `1/3 orbital slots used on ${systemName} 10 b`,
    );
  });

  it('keeps the surface editor shut on a body that cannot be landed on', () => {
    show(place('7'));
    const surface = card().querySelector('[data-slot-kind="surface"]');
    expect(surface).toBeDisabled();
    expect(surface).toHaveAccessibleName(`0 surface slots on ${systemName} 7`);
  });

  it('leaves one slot empty, or all of the body, and says so on the figures', async () => {
    const { changes } = show(place('11 c'));
    const box = () =>
      screen.getByRole('checkbox', { name: /Leave its free slots empty/ });
    const mark = () =>
      Object.entries(changes.at(-1)!.slots).find(([ref]) =>
        ref.startsWith('keep:'),
      )?.[1];
    const figures = `0/2 orbital slots used on ${systemName} 11 c`;
    expect(box()).not.toBeChecked();
    await fireEvent.click(screen.getByRole('button', { name: figures }));
    const more = screen.getByRole('button', {
      name: 'Leave more orbital slots empty',
    });
    await fireEvent.click(more);
    expect(mark()).toEqual({ orbital_slots: 1, surface_slots: 0 });
    expect(
      screen.getByRole('button', { name: `${figures}, 1 left empty` }),
    ).toBeInTheDocument();
    // The next step is all of them, however many there turn out to be.
    await fireEvent.click(more);
    expect(more).toBeDisabled();
    expect(
      screen.getByLabelText('Orbital slots to leave empty'),
    ).toHaveTextContent('All');
    expect(mark()).toEqual({ orbital_slots: 64, surface_slots: 0 });
    expect(box()).not.toBeChecked();
    await fireEvent.click(box());
    expect(mark()).toEqual({ orbital_slots: 64, surface_slots: 64 });
    expect(box()).toBeChecked();
    await fireEvent.click(box());
    expect(mark()).toBeUndefined();
  });

  it('closes only a slot editor with Escape, then the card', async () => {
    const { onclose } = show(place('10 b'));
    await fireEvent.click(
      card().querySelector<HTMLElement>('[data-slot-kind="orbital"]')!,
    );
    const editor = screen.getByRole('dialog');
    await fireEvent.keyDown(editor, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onclose).not.toHaveBeenCalled();
    expect(card().querySelector('[data-slot-kind="orbital"]')).toHaveFocus();
    await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onclose).toHaveBeenCalledOnce();
  });

  it('leaves Escape alone while focus is outside the card', async () => {
    const { onclose } = show(place('10 b'));
    const outside = screen.getByRole('button', { name: 'Outside the card' });
    outside.focus();
    await fireEvent.keyDown(outside, { key: 'Escape' });
    expect(onclose).not.toHaveBeenCalled();
  });

  it('offers "Add a build here", for the same choices as the body’s +', async () => {
    const { onaddbuild } = show(place('10 b'));
    const add = within(card()).getByRole('button', {
      name: 'Add a build here',
    });
    expect(add).toHaveAttribute('aria-haspopup', 'dialog');
    await fireEvent.click(add);
    expect(onaddbuild).toHaveBeenCalledExactlyOnceWith('1152926581393139225');
  });

  it('turns "Add a build here" off once the plan has as many builds as it can hold', () => {
    const full = plan();
    const first = full.sites[0];
    full.sites = Array.from({ length: MAX_SITES }, (_, index) =>
      index < full.sites.length
        ? full.sites[index]
        : { ...first, site_id: `copy-${index}`, status: 'planned' },
    );
    const { onaddbuild } = show(place('10 b'), { model: full });
    const add = within(card()).getByRole('button', {
      name: 'Add a build here',
    });
    expect(add).toBeDisabled();
    expect(add).toHaveAttribute(
      'title',
      '300-site limit reached. Remove a site before adding another.',
    );
    expect(onaddbuild).not.toHaveBeenCalled();
  });

  it('lists the builds on it in build order, each opening that site’s card', async () => {
    const { onselectsite } = show(place('10 b'));
    const list = within(card()).getByRole('list', { name: 'Builds here (3)' });
    const buttons = within(list).getAllByRole('button');
    expect(buttons.map((button) => button.textContent?.trim())).toEqual([
      'Large bio research settlement (step 39)',
      'Large bio research settlement (step 40)',
      // The picker's name: three facilities are called "Scientific".
      'Scientific outpost (step 46)',
    ]);
    expect(list.querySelectorAll('li')[2]).toHaveTextContent(
      'Orbital · Planned',
    );
    await fireEvent.click(buttons[2]);
    expect(onselectsite).toHaveBeenCalledExactlyOnceWith('site-46');
  });

  it('marks the Primary Port among them, and says when there are none', () => {
    const model = plan();
    show(place('9'), { model });
    const list = within(card()).getByRole('list', { name: /^Builds here/ });
    expect(list.querySelector('li')).toHaveTextContent(
      '★ Industrial outpost (step 1)',
    );
    expect(list.querySelector('li')).toHaveTextContent(
      'Primary Port · Orbital · Finished',
    );
    cleanup();
    show(place('A Belt'));
    expect(
      within(card()).getByRole('heading', { name: 'Builds here (0)' }),
    ).toBeVisible();
    expect(within(card()).getByText('No builds here yet.')).toBeVisible();
  });
});

describe('what a port here would start with', () => {
  it('asks Plan’s check about a Coriolis that is not in the plan, once, as the fixture was asked', async () => {
    show(place('7'));
    expect(
      within(portStart()).getByText(
        'Working out what a Coriolis here would start with…',
      ),
    ).toHaveAttribute('role', 'status');
    await within(portStart()).findByText(/^If a Coriolis were built here/);
    expect(evaluatePlanPreview).toHaveBeenCalledOnce();
    const [request, signal] = vi.mocked(evaluatePlanPreview).mock.calls[0];
    // The very request the recorded answer was made for: the system's real
    // bodies and slot counts, and the port alone.
    expect(request).toEqual(ports.asks['7'].request);
    expect(request.sites).toEqual([
      {
        site_id: 'port-start-preview',
        facility_id: 'coriolis_station',
        body_ref: '504408235051787801',
        slot_kind: 'orbital',
        status: 'planned',
        name: '',
      },
    ]);
    expect(signal.aborted).toBe(false);
  });

  it('shows each economy it would start with, every rise and fall and why, and the total', async () => {
    show(place('7'));
    await within(portStart()).findByText(
      'If a Coriolis were built here, it would start with these economies:',
    );
    expect(economies()).toEqual([
      {
        name: 'Tourism',
        total: '140%',
        lines: ['Starts at 100%', '+40% a water world'],
      },
      {
        name: 'Agriculture',
        total: '100%',
        lines: [
          'Starts at 100%',
          '+40% a water world',
          '−40% tidally locked to its star',
        ],
      },
    ]);
    // Each economy has its colour square, beside its name in words.
    const square = portStart().querySelector<HTMLElement>(
      '[data-economy-name="Tourism"] .body-card-swatch',
    )!;
    expect(square).toHaveAttribute('aria-hidden', 'true');
    const tourism = document.createElement('span');
    tourism.style.background = economyColour('Tourism');
    expect(square.style.background).toBe(tourism.style.background);
    expect(
      within(portStart()).getByText('Links from other builds would add to it.'),
    ).toBeVisible();
    // What Plan did not know about the body, from the check's own notes.
    expect(
      within(portStart())
        .getByRole('list', {
          name: 'Not known about this body or system, so left out:',
        })
        .querySelectorAll('li'),
    ).toHaveLength(2);
    expect(
      within(portStart()).getByText('Geological signals: counted as none.'),
    ).toBeVisible();
    expect(
      within(portStart()).getByText('Biological signals: counted as none.'),
    ).toBeVisible();
  });

  it('says nothing is unknown where the check knew everything it needed', async () => {
    show(place('10 b'));
    await within(portStart()).findByText(/^If a Coriolis were built here/);
    expect(economies()).toEqual([
      {
        name: 'Extraction',
        total: '180%',
        lines: [
          'Starts at 100%',
          "+40% the system's reserves are major or pristine",
          '+40% volcanism',
        ],
      },
      {
        name: 'Industrial',
        total: '140%',
        lines: [
          'Starts at 100%',
          "+40% the system's reserves are major or pristine",
        ],
      },
    ]);
    expect(within(portStart()).queryByText(/^Not known about/)).toBeNull();
  });

  it('tries an Asteroid base in a belt', async () => {
    show(place('A Belt'));
    await within(portStart()).findByText(
      'If an Asteroid base were built here, it would start with these economies:',
    );
    expect(vi.mocked(evaluatePlanPreview).mock.calls[0][0].sites).toEqual([
      expect.objectContaining({
        facility_id: 'asteroid_base',
        body_ref: 'belt:4109453834225151252',
      }),
    ]);
    expect(economies()).toEqual([
      {
        name: 'Extraction',
        total: '140%',
        lines: [
          'Starts at 100%',
          "+40% the system's reserves are major or pristine",
        ],
      },
    ]);
    expect(
      within(portStart()).getByText(
        'What kind of body it is: a port here takes no economies from it.',
      ),
    ).toBeVisible();
    expect(
      within(portStart()).getByText('Tidal lock: counted as not locked.'),
    ).toBeVisible();
  });

  it('does not ask again when the plan changes while the card is open', async () => {
    show(place('10 b'));
    await within(portStart()).findByText(/^If a Coriolis were built here/);
    await fireEvent.click(
      card().querySelector<HTMLElement>('[data-slot-kind="orbital"]')!,
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Increase orbital slots' }),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(evaluatePlanPreview).toHaveBeenCalledOnce();
    expect(economies()).toHaveLength(2);
  });

  it('stops asking when the card closes before the check is asked', async () => {
    const { unmount } = show(place('10 b'));
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(evaluatePlanPreview).not.toHaveBeenCalled();
  });

  it('says so when the system’s economy data is not there, and asks nothing', async () => {
    show(place('7'), {
      bodies: { ...bodies, economy_facts_generation_id: null },
    });
    expect(
      within(portStart()).getByText(
        "This system's economy data is not available yet, so Plan cannot say.",
      ),
    ).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(evaluatePlanPreview).not.toHaveBeenCalled();
  });

  it('offers to try again when the check could not be made', async () => {
    vi.mocked(evaluatePlanPreview).mockRejectedValueOnce(
      new Error('Too many requests'),
    );
    show(place('7'));
    const again = await within(portStart()).findByRole('button', {
      name: 'Try again',
    });
    expect(
      within(portStart()).getByText('Plan could not work this out just now.'),
    ).toBeVisible();
    await fireEvent.click(again);
    await within(portStart()).findByText(/^If a Coriolis were built here/);
    expect(evaluatePlanPreview).toHaveBeenCalledTimes(2);
    expect(
      within(portStart()).queryByRole('button', { name: 'Try again' }),
    ).toBeNull();
  });

  it('treats an answer without the port as one that could not be made', async () => {
    // The real answer for this body, with its ports taken out.
    const answer = ports.asks['7'].answer as PlanEvaluationV1;
    vi.mocked(evaluatePlanPreview).mockResolvedValueOnce({
      ...answer,
      economies: { ...answer.economies, after_plan: [] },
    });
    show(place('7'));
    expect(
      await within(portStart()).findByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  });
});

it('has nothing axe finds wrong, with the port’s start shown', async () => {
  show(place('7'));
  await within(portStart()).findByText(/^If a Coriolis were built here/);
  expect(await axe.run(document.body)).toHaveProperty('violations', []);
});

it('has nothing axe finds wrong in a side panel, without its own Close', async () => {
  show(place('A Belt'), { closeButton: false });
  await within(portStart()).findByText(/^If an Asteroid base were built here/);
  expect(
    within(card()).queryByRole('button', { name: 'Close body card' }),
  ).toBeNull();
  expect(await axe.run(document.body)).toHaveProperty('violations', []);
});
