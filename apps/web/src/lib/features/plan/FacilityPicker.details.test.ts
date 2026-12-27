// What the facility picker says beside each facility, on a real system: its
// real 50-site plan (plan-propose-real.json), Plan's own check of that plan
// (plan-evaluate-real.json) and the real catalogue as Plan's route answers it
// (recorded for the journeys, with the fields added in #307). Each fixture's
// `source` says how it was made. The list itself is tested in
// FacilityPicker.test.ts.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PlanBodiesV1,
  PlanEvaluationV1,
  PlanFacilityV1,
  PlanRequestV1,
} from '$lib/api';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import FacilityPicker from './FacilityPicker.svelte';
import { economyColour } from './economy-presentation';
import { resolvePlanLocations } from './locations';
import type { PlannerModel, PlannerSite } from './model';
import { evaluatePlanPreview } from './preview';

vi.mock('./preview', () => ({ evaluatePlanPreview: vi.fn() }));

// axe on a picker list takes a few seconds on a busy machine.
const HEAVY = 20_000;

const facilities = recorded.facilities as PlanFacilityV1[];
const bodies = real.bodies as PlanBodiesV1;
const answer = evaluated.answer as PlanEvaluationV1;
const locations = resolvePlanLocations(bodies);
// A landable planet with no rings and no sites yet.
const LANDABLE = '252206655919040025';
// The body of the plan's last step, a planned Dodecahedron (site-50).
const LAST_DODECAHEDRON = '540437032070751769';

function plan(): PlannerModel {
  return {
    system_id64: bodies.system_id64,
    sites: structuredClone(real.sites) as PlannerSite[],
    slots: structuredClone(real.slots),
  };
}

function show(
  bodyRef = LANDABLE,
  model: PlannerModel = plan(),
): ReturnType<typeof render> {
  return render(FacilityPicker, {
    bodies,
    model,
    facilities,
    location: locations.find((location) => location.body_ref === bodyRef)!,
    onadd: vi.fn(),
    onclose: vi.fn(),
  });
}

function row(facilityId: string): HTMLElement {
  return document
    .querySelector<HTMLElement>(`button[data-facility-id="${facilityId}"]`)!
    .closest('li')!;
}

async function advance(ms = 250) {
  await tick();
  await vi.advanceTimersByTimeAsync(ms);
  await tick();
}

/**
 * The server's check of the plan with one more site at its end. Plan's own
 * check of the real plan blocked its last step, a Dodecahedron on the same
 * body, for Tier 3 points. A blocked step spends nothing and moves the port
 * count on by nothing, so a second Dodecahedron added after it there has the
 * same points before it and the same price: the check answers it the same
 * way. Nothing else is answered here, so other rows stay "Working out the points…".
 */
function checkWithOneMore(request: PlanRequestV1): Promise<PlanEvaluationV1> {
  const added = request.sites.at(-1)!;
  const last = answer.steps.at(-1)!;
  if (
    added.facility_id !== last.facility_id ||
    added.body_ref !== LAST_DODECAHEDRON
  )
    return new Promise(() => {});
  return Promise.resolve({
    ...answer,
    steps: [...answer.steps, { ...last, site_id: added.site_id }],
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.mocked(evaluatePlanPreview).mockReset();
  vi.mocked(evaluatePlanPreview).mockImplementation(checkWithOneMore);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('each row of the picker', () => {
  it('shows a colony port as taking its body’s economies, with its pad and what it changes', () => {
    show();
    const coriolis = row('coriolis_station');
    const economy = coriolis.querySelector<HTMLElement>('[data-economy-name]')!;
    expect(economy).toHaveTextContent("Takes the body's economies");
    expect(economy.dataset.economyName).toBe('Colony');
    expect(
      economy
        .querySelector<HTMLElement>('.economy-square')!
        .style.getPropertyValue('--economy-colour'),
    ).toBe(economyColour('Colony'));
    const pad = coriolis.querySelector<HTMLElement>('.picker-pad')!;
    expect(pad).toHaveAttribute('title', 'Largest landing pad: Large');
    expect(pad.querySelector('[aria-hidden="true"]')).toHaveTextContent(/^L$/);
    const stats = coriolis.querySelector<HTMLElement>('.picker-stats')!;
    expect(stats.querySelector('[aria-hidden="true"]')).toHaveTextContent(
      'Security \u22122 · Tech +2 · Wealth +3 · Standard of living +3 · Development +3',
    );
    expect(stats).toHaveAttribute(
      'title',
      'Security \u22122 · Tech level +2 · Wealth +3 · Standard of living +3 · Development level +3',
    );
    // A screen reader hears the full names, after the tier and points.
    expect(
      within(coriolis).getByRole('button', { name: 'Coriolis' }),
    ).toHaveAccessibleDescription(
      "T2 Largest landing pad: Large Working out the points… Takes the body's economies Security \u22122 · Tech level +2 · Wealth +3 · Standard of living +3 · Development level +3",
    );
  });

  it('names any other economy in its colour, and none for a facility that gives none', () => {
    show();
    const medical = row('orbital_installation_medical');
    expect(
      medical.querySelector<HTMLElement>('[data-economy-name]'),
    ).toHaveTextContent('High Tech');
    expect(
      medical
        .querySelector<HTMLElement>('.economy-square')!
        .style.getPropertyValue('--economy-colour'),
    ).toBe(economyColour('HighTech'));
    const comm = row('orbital_installation_comm_station');
    expect(comm.querySelector('[data-economy-name]')).toBeNull();
    expect(comm.querySelector('.economy-square')).toBeNull();
    expect(comm.querySelector('.picker-stats')).toHaveTextContent(
      'Security +1 · Tech +3',
    );
    // Installations have no pad in the catalogue, so no pad is shown.
    expect(comm.querySelector('.picker-pad')).toBeNull();
  });

  it('shows a settlement’s choice of pads as the catalogue gives it', () => {
    show();
    const pad = row('surface_settlement_agriculture_t1_m').querySelector(
      '.picker-pad',
    )!;
    expect(pad).toHaveAttribute('title', 'Largest landing pad: Small or Large');
    expect(pad.querySelector('[aria-hidden="true"]')).toHaveTextContent(
      /^S\/L$/,
    );
  });

  it('tells apart the facilities the catalogue gives the same name', async () => {
    show();
    for (const [id, name] of [
      ['orbital_installation_military', 'Military installation'],
      ['orbital_outpost_military', 'Military outpost'],
      ['military_installation', 'Military hub'],
      ['orbital_outpost_civilian', 'Civilian outpost, in orbit'],
      ['surface_hub_civilian', 'Civilian hub'],
      ['coriolis_station', 'Coriolis'],
    ])
      expect(
        document.querySelector(`button[data-facility-id="${id}"]`),
      ).toHaveAccessibleName(name);
    await fireEvent.input(screen.getByRole('searchbox'), {
      target: { value: 'military hub' },
    });
    expect(
      Array.from(
        document.querySelectorAll<HTMLElement>('button[data-facility-id]'),
      ).map((button) => button.dataset.facilityId),
    ).toEqual(['military_installation']);
    await fireEvent.click(screen.getByRole('button', { name: 'Military hub' }));
    expect(
      screen.getByRole('heading', { name: 'Preview: Military hub' }),
    ).toHaveFocus();
  });
});

describe('prerequisites against the plan', () => {
  it('marks what the plan already has, and warns of what it still needs', () => {
    show();
    const security = row('orbital_installation_security_station');
    const has = security.querySelector<HTMLElement>('[data-requirement]')!;
    expect(has).toHaveTextContent('✓ Has a Relay station');
    expect(has.dataset.requirement).toBe('met');
    expect(
      within(security).getByRole('button', { name: 'Security station' }),
    ).toHaveAccessibleDescription(
      'T2 Working out the points… Has a Relay station Military Security +9 · Standard of living +3 · Development level +3',
    );
    const hub = row('military_installation');
    const needs = hub.querySelector<HTMLElement>('[data-requirement]')!;
    expect(needs).toHaveTextContent('⚠ Needs a Military installation first');
    expect(needs.dataset.requirement).toBe('missing');
    expect(
      row('surface_hub_civilian').querySelector('[data-requirement]'),
    ).toHaveTextContent('Needs an Agriculture settlement first');
    expect(
      row('orbital_installation_research_station').querySelector(
        '[data-requirement]',
      ),
    ).toHaveTextContent('Has a Bio research settlement');
  });

  it('does not count a demolished site', async () => {
    const model = plan();
    const { rerender } = show(LANDABLE, model);
    // One Space farm is demolished and three are planned.
    expect(
      row('surface_hub_outpost').querySelector('[data-requirement]'),
    ).toHaveTextContent('Has a Space farm');
    await rerender({
      model: {
        ...model,
        sites: model.sites.filter(
          (site) =>
            site.facility_id !== 'orbital_installation_space_farm' ||
            site.status === 'demolished',
        ),
      },
    });
    expect(
      row('surface_hub_outpost').querySelector('[data-requirement]'),
    ).toHaveTextContent('Needs a Space farm first');
  });

  it('does not count a site whose step the server’s check blocked', async () => {
    // The plan's three Tourism settlements that can be built are demolished,
    // which leaves the three the check blocked for Tier 2 points.
    const model = plan();
    for (const site of model.sites)
      if (['site-17', 'site-19', 'site-34'].includes(site.site_id))
        site.status = 'demolished';
    show(LAST_DODECAHEDRON, model);
    const requirement = () =>
      row('tourism_installation').querySelector('[data-requirement]');
    // Before any check is back, the blocked ones still count.
    expect(requirement()).toHaveTextContent('Has a Tourism settlement');
    await advance();
    expect(requirement()).toHaveTextContent(
      'Needs a Tourism settlement first (the one in the plan is blocked)',
    );
  });
});

describe('points', () => {
  it('says how many more Tier 3 points are needed where the server’s check blocked the row for them', async () => {
    show(LAST_DODECAHEDRON);
    const dodecahedron = row('dodecahedron_t3');
    expect(dodecahedron.querySelector('[data-points-warning]')).toBeNull();
    await advance();
    expect(
      vi
        .mocked(evaluatePlanPreview)
        .mock.calls.map(([request]) => request.sites.at(-1)?.facility_id),
    ).toContain('dodecahedron_t3');
    const warning = dodecahedron.querySelector('[data-points-warning]');
    // The plan has 6 Tier 3 points before it, and it costs 18 (Plan's own
    // check, in the recorded answer).
    expect(warning).toHaveTextContent('⚠ Needs 12 more Tier 3 points');
    expect(
      within(dodecahedron).getByRole('button', { name: 'Dodecahedron' }),
    ).toHaveAccessibleDescription(
      expect.stringContaining('-18 T3 Needs 12 more Tier 3 points'),
    );
    // Rows whose check is not back yet say nothing about points.
    expect(row('ocellus_station').querySelector('[data-points-warning]')).toBe(
      null,
    );
  });
});

describe('unlocks', () => {
  it('opens and shuts a list of what a facility unlocks, in the sheet’s words', async () => {
    show();
    const comm = row('orbital_installation_comm_station');
    const button = within(comm).getByRole('button', {
      name: 'Unlocks: Comm station',
    });
    const list = document.getElementById(
      button.getAttribute('aria-controls')!,
    )!;
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(list).not.toBeVisible();
    await fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(list).toBeVisible();
    expect(
      within(comm).getByRole('list', { name: 'What Comm station unlocks' }),
    ).toBe(list);
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent?.trim()),
    ).toEqual([
      'For the whole system: Exploration Hub',
      'For ports it links to strongly: Universal Cartographics and Vista Genomics, Commodities at Pirate, Scientific or Military Outposts',
    ]);
    await fireEvent.click(button);
    expect(list).not.toBeVisible();
    expect(
      within(row('coriolis_station')).queryByRole('button', {
        name: /Unlocks/,
      }),
    ).toBeNull();
  });
});

describe('the preview', () => {
  it('gives the catalogue’s facts in words, with the pad, stats, unlocks and prerequisite', async () => {
    show();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Research station' }),
    );
    const preview = screen.getByRole('region', {
      name: 'Preview: Research station',
    });
    const fact = (term: string) =>
      within(preview).getByText(term).closest('dt')!.nextElementSibling;
    expect(fact('Facility type')).toHaveTextContent('Installation (High Tech)');
    expect(fact('Allowed location')).toHaveTextContent(
      'Orbital, not in an asteroid belt',
    );
    expect(fact('Economy')).toHaveTextContent('High Tech');
    expect(
      within(preview).queryByText('Largest landing pad'),
    ).not.toBeInTheDocument();
    for (const [name, value] of [
      ['Security', '0'],
      ['Tech level', '+8'],
      ['Wealth', '0'],
      ['Standard of living', '0'],
      ['Development level', '+3'],
    ])
      expect(fact(name)).toHaveTextContent(value);
    expect(
      within(preview).getByText(
        'For the whole system: Universal Cartographics at Tier 1 Surface or Tier 2 orbital ports',
      ),
    ).toBeVisible();
    expect(
      within(preview).getByText('Has a Bio research settlement'),
    ).toBeVisible();
    expect(
      within(preview).queryByText(/hightech|Colony|orbital_|Requires:/),
    ).not.toBeInTheDocument();
  });

  it('says a colony port takes its body’s economies, and gives its pad', async () => {
    show();
    await fireEvent.click(screen.getByRole('button', { name: 'Coriolis' }));
    const preview = screen.getByRole('region', { name: 'Preview: Coriolis' });
    const fact = (term: string) =>
      within(preview).getByText(term).closest('dt')!.nextElementSibling;
    expect(fact('Facility type')).toHaveTextContent(/^Starport$/);
    expect(fact('Economy')).toHaveTextContent("Takes the body's economies");
    expect(fact('Largest landing pad')).toHaveTextContent('Large');
    expect(within(preview).queryByText('Unlocks')).not.toBeInTheDocument();
  });

  it('names a facility with a shared name by its kind', async () => {
    show();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Military installation' }),
    );
    const preview = screen.getByRole('region', {
      name: 'Preview: Military installation',
    });
    expect(
      within(preview).getByText('Needs a Military settlement first'),
    ).toBeVisible();
  });
});

describe('the layout to build it in', () => {
  const layoutGroup = (preview: HTMLElement) =>
    within(preview).getByRole('group', { name: 'Layout' });
  const chips = (preview: HTMLElement) =>
    within(layoutGroup(preview))
      .getAllByRole('button')
      .map((chip) => [chip.textContent, chip.getAttribute('aria-pressed')]);

  it('offers the facility’s layouts as chips, none chosen at first, and adds with the one chosen', async () => {
    const onadd = vi.fn();
    render(FacilityPicker, {
      bodies,
      model: plan(),
      facilities,
      location: locations.find((location) => location.body_ref === LANDABLE)!,
      onadd,
      onclose: vi.fn(),
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Coriolis' }));
    const preview = screen.getByRole('region', { name: 'Preview: Coriolis' });
    expect(chips(preview)).toEqual([
      ['Not chosen', 'true'],
      ['No truss (most common)', 'false'],
      ['Quad truss', 'false'],
      ['Dual truss', 'false'],
    ]);
    await fireEvent.click(
      within(layoutGroup(preview)).getByRole('button', { name: 'Quad truss' }),
    );
    expect(chips(preview)).toEqual([
      ['Not chosen', 'false'],
      ['No truss (most common)', 'false'],
      ['Quad truss', 'true'],
      ['Dual truss', 'false'],
    ]);
    await fireEvent.click(screen.getByRole('button', { name: 'Add to plan' }));
    expect(onadd).toHaveBeenLastCalledWith(
      facilities.find((item) => item.id === 'coriolis_station'),
      'quad_truss',
    );
    // "Not chosen" takes it off again.
    await fireEvent.click(
      within(layoutGroup(preview)).getByRole('button', { name: 'Not chosen' }),
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Add to plan' }));
    expect(onadd).toHaveBeenLastCalledWith(
      facilities.find((item) => item.id === 'coriolis_station'),
      undefined,
    );
  });

  it('starts another facility’s preview with none chosen, and asks nothing where there are none', async () => {
    show();
    await fireEvent.click(screen.getByRole('button', { name: 'Coriolis' }));
    let preview = screen.getByRole('region', { name: 'Preview: Coriolis' });
    await fireEvent.click(
      within(layoutGroup(preview)).getByRole('button', { name: 'Dual truss' }),
    );
    const closePreview = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    await closePreview();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Research station' }),
    );
    preview = screen.getByRole('region', {
      name: 'Preview: Research station',
    });
    expect(chips(preview)).toEqual([
      ['Not chosen', 'true'],
      ['Astraeus (most common)', 'false'],
      ['Coeus', 'false'],
      ['Dione', 'false'],
      ['Dodona', 'false'],
    ]);
    await closePreview();
    await fireEvent.click(screen.getByRole('button', { name: 'Coriolis' }));
    preview = screen.getByRole('region', { name: 'Preview: Coriolis' });
    expect(
      within(layoutGroup(preview)).getByRole('button', { name: 'Dual truss' }),
    ).toHaveAttribute('aria-pressed', 'false');
    await closePreview();
    await fireEvent.click(screen.getByRole('button', { name: 'Ocellus' }));
    preview = screen.getByRole('region', { name: 'Preview: Ocellus' });
    expect(within(preview).queryByRole('group', { name: 'Layout' })).toBeNull();
  });
});

describe('accessibility', () => {
  it(
    'has no axe problems with an Unlocks list open, nor in the preview',
    async () => {
      // On the Dodecahedron's body, so that one row has a points warning.
      show(LAST_DODECAHEDRON);
      await advance();
      expect(
        row('dodecahedron_t3').querySelector('[data-points-warning]'),
      ).not.toBeNull();
      await fireEvent.click(
        within(row('orbital_installation_comm_station')).getByRole('button', {
          name: 'Unlocks: Comm station',
        }),
      );
      vi.useRealTimers();
      expect(await axe.run(document.body)).toHaveProperty('violations', []);
      await fireEvent.click(
        screen.getByRole('button', { name: 'Security station' }),
      );
      // Its four layouts, one chosen.
      await fireEvent.click(screen.getByRole('button', { name: 'Nomos' }));
      expect(screen.getByRole('button', { name: 'Nomos' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(await axe.run(document.body)).toHaveProperty('violations', []);
    },
    HEAVY,
  );
});
