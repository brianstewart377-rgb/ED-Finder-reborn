// The card for the selected site, with a real system, its real 50-site plan
// and Plan's own check of that plan (each fixture's `source` says how it was
// made). The page around the card is in PlanWorkspace.card.test.ts.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { ask } from '$lib/components/kit/ask';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import { tonnes } from '$lib/features/haul/haul';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import { resolvePlanLocations } from './locations';
import {
  PRIMARY_PORT_PROTECTION,
  type PlannerModel,
  type PlannerSite,
} from './model';
import { reasonLabels } from './presentation';
import SiteCardTestHost from './SiteCardTestHost.svelte';

vi.mock('$lib/components/kit/ask', () => ({ ask: vi.fn() }));
beforeEach(() => void vi.mocked(ask).mockReset());

const bodies = real.bodies as PlanBodiesV1;
const facilities = real.facilities as PlanFacilityV1[];
const evaluation = evaluated.answer as PlanEvaluationV1;
const locations = resolvePlanLocations(bodies);
const systemName = real.system_name;

function plan(): PlannerModel {
  return {
    system_id64: bodies.system_id64,
    sites: structuredClone(real.sites) as PlannerSite[],
    slots: structuredClone(real.slots),
  };
}

function show(
  siteId: string,
  options: Partial<{
    view: 'now' | 'after_plan';
    evaluation: PlanEvaluationV1 | null;
    closeButton: boolean;
    model: PlannerModel;
  }> = {},
) {
  const changes: PlannerModel[] = [];
  const onclose = vi.fn();
  const onwhy = vi.fn();
  const oneconomywhy = vi.fn();
  const view = render(SiteCardTestHost, {
    model: plan(),
    siteId,
    facilities,
    locations,
    bodies,
    systemName,
    evaluation,
    onchange: (model: PlannerModel) => changes.push(model),
    onclose,
    onwhy,
    oneconomywhy,
    ...options,
  });
  const site = (model: PlannerModel | undefined, id = siteId) =>
    model?.sites.find((item) => item.site_id === id);
  return { ...view, changes, site, onclose, onwhy, oneconomywhy };
}

function card() {
  return screen.getByRole('region', { name: /^Selected site: / });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('site card heading', () => {
  it('names the site, its step and the Primary Port mark, with a Close button', async () => {
    const { onclose } = show('site-01');
    // The catalogue has more than one "Industrial": the card says which.
    expect(card()).toHaveAccessibleName('Selected site: Industrial outpost');
    expect(within(card()).getByText('Step 1')).toBeVisible();
    const mark = within(card()).getByText('Primary Port');
    expect(mark).toHaveTextContent('★ Primary Port');
    await fireEvent.click(
      within(card()).getByRole('button', { name: 'Close site card' }),
    );
    expect(onclose).toHaveBeenCalledOnce();
  });

  it('has no Primary Port mark on a later step', () => {
    show('site-49');
    expect(card()).toHaveAccessibleName('Selected site: Mining installation');
    expect(within(card()).getByText('Step 49')).toBeVisible();
    expect(within(card()).queryByText('Primary Port')).toBeNull();
  });

  it('leaves its name, step and Close to the side panel it is in', () => {
    show('site-49', { closeButton: false });
    expect(card()).toHaveAccessibleName('Selected site: Mining installation');
    expect(within(card()).queryByRole('heading', { level: 2 })).toBeNull();
    expect(within(card()).queryByText('Step 49')).toBeNull();
    expect(
      within(card()).queryByRole('button', { name: 'Close site card' }),
    ).toBeNull();
  });
});

describe('editing the site in place', () => {
  it('renames it with Enter or the tick, and Escape or the cross leaves it as it was', async () => {
    const { changes, site, onclose } = show('site-49');
    const start = () =>
      fireEvent.click(
        within(card()).getByRole('button', { name: /^Change the name/ }),
      );
    expect(
      within(card()).getByRole('button', { name: /^Change the name/ }),
    ).toHaveAccessibleName('Change the name: no name yet');

    await start();
    const box = within(card()).getByRole('textbox', { name: 'Name' });
    expect(box).toHaveFocus();
    expect(box).toHaveAttribute('maxlength', '64');
    await fireEvent.input(box, { target: { value: '  Ore Run  ' } });
    await fireEvent.keyDown(box, { key: 'Enter' });
    expect(site(changes.at(-1))?.name).toBe('Ore Run');
    expect(card()).toHaveAccessibleName('Selected site: Ore Run');
    const button = within(card()).getByRole('button', {
      name: 'Change the name: Ore Run',
    });
    expect(button).toHaveFocus();

    await start();
    await fireEvent.input(within(card()).getByRole('textbox'), {
      target: { value: 'Not kept' },
    });
    await fireEvent.keyDown(within(card()).getByRole('textbox'), {
      key: 'Escape',
    });
    expect(changes).toHaveLength(1);
    expect(onclose).not.toHaveBeenCalled();
    expect(
      within(card()).getByRole('button', { name: 'Change the name: Ore Run' }),
    ).toHaveFocus();

    await start();
    await fireEvent.input(within(card()).getByRole('textbox'), {
      target: { value: 'Not kept either' },
    });
    await fireEvent.click(
      within(card()).getByRole('button', { name: 'Cancel' }),
    );
    expect(changes).toHaveLength(1);

    await start();
    await fireEvent.input(within(card()).getByRole('textbox'), {
      target: { value: 'North yard' },
    });
    await fireEvent.click(
      within(card()).getByRole('button', { name: 'Save the name' }),
    );
    expect(site(changes.at(-1))?.name).toBe('North yard');
  });

  it('changes the facility from a list grouped by where it goes, telling same-named ones apart', async () => {
    const { changes, site } = show('site-49');
    const select = within(card()).getByRole('combobox', { name: 'Facility' });
    // Body 9 is not landable, so only orbital facilities fit there.
    const groups = [...select.querySelectorAll('optgroup')].map(
      (group) => group.label,
    );
    expect(groups).toEqual(['Orbital']);
    const labels = [...select.querySelectorAll('option')].map(
      (option) => option.textContent,
    );
    expect(labels).toContain('Military installation · T2');
    expect(labels).toContain('Military outpost · T1');
    expect(labels).toContain('Mining installation · T1');
    expect(labels).not.toContain('Military');
    expect(select).toHaveValue('orbital_installation_mining_outpost');

    await fireEvent.change(select, {
      target: { value: 'orbital_installation_space_farm' },
    });
    expect(site(changes.at(-1))).toMatchObject({
      facility_id: 'orbital_installation_space_farm',
      slot_kind: 'orbital',
    });
    expect(card()).toHaveAccessibleName('Selected site: Space farm');
  });

  it('moves a surface build only to bodies it fits, or to Unplaced', async () => {
    const { changes, site } = show('site-17');
    const select = within(card()).getByRole('combobox', { name: 'Body' });
    const options = [...select.querySelectorAll('option')];
    const refs = options.map((option) => option.value);
    expect(options[0]).toHaveTextContent('Unplaced');
    expect(select).toHaveValue('2161732897924130329');
    // A belt takes only an asteroid base; a body known not to be landable
    // takes nothing on its surface.
    for (const location of locations) {
      const fits = location.kind === 'body' && location.is_landable !== false;
      expect(refs.includes(location.body_ref)).toBe(fits);
    }
    expect(refs).not.toContain('576465829089715737');
    expect(
      within(select).getByRole('option', { name: '12 e' }),
    ).toBeInTheDocument();

    await fireEvent.change(select, {
      target: { value: '2197761694943094297' },
    });
    expect(site(changes.at(-1))?.body_ref).toBe('2197761694943094297');
    await fireEvent.change(select, { target: { value: '' } });
    expect(site(changes.at(-1))?.body_ref).toBeNull();
  });

  it('changes the status, in plain words', async () => {
    const { changes, site } = show('site-49');
    const select = within(card()).getByRole('combobox', { name: 'Status' });
    expect(
      [...select.querySelectorAll('option')].map(
        (option) => option.textContent,
      ),
    ).toEqual(['Planned', 'Being built', 'Finished', 'Demolished']);
    await fireEvent.change(select, { target: { value: 'building' } });
    expect(site(changes.at(-1))?.status).toBe('building');
  });

  it('keeps a finished Primary Port’s facility, body and status locked, and cannot remove it', () => {
    show('site-01');
    const protection = within(card()).getByText(PRIMARY_PORT_PROTECTION);
    for (const name of ['Facility', 'Body', 'Status']) {
      const select = within(card()).getByRole('combobox', { name });
      expect(select).toBeDisabled();
      expect(select).toHaveAccessibleDescription(PRIMARY_PORT_PROTECTION);
    }
    expect(protection).toBeVisible();
    expect(
      within(card()).queryByRole('button', { name: 'Remove build' }),
    ).toBeNull();
    expect(
      within(card()).queryByRole('option', { name: 'Demolished' }),
    ).toBeNull();
  });

  it('lets a planned Primary Port change, but only to another port and never to demolished', async () => {
    const model = plan();
    model.sites[0] = { ...model.sites[0], status: 'planned' };
    const changes: PlannerModel[] = [];
    render(SiteCardTestHost, {
      model,
      siteId: 'site-01',
      facilities,
      locations,
      bodies,
      systemName,
      evaluation,
      onchange: (next: PlannerModel) => changes.push(next),
    });
    const facility = within(card()).getByRole('combobox', { name: 'Facility' });
    expect(facility).toBeEnabled();
    const choices = [...facility.querySelectorAll('option')].map(
      (option) => option.value,
    );
    expect(
      choices.every((id) => facilities.find((item) => item.id === id)?.is_port),
    ).toBe(true);
    expect(
      within(card()).getByRole('combobox', { name: 'Status' }),
    ).toBeEnabled();
    expect(
      within(card()).queryByRole('option', { name: 'Demolished' }),
    ).toBeNull();
    await fireEvent.change(facility, { target: { value: 'coriolis_station' } });
    expect(changes.at(-1)?.sites[0].facility_id).toBe('coriolis_station');
  });

  it('removes a build after the page’s usual question, and not when it is refused', async () => {
    const confirm = vi.mocked(ask).mockResolvedValueOnce(false);
    const { changes } = show('site-49');
    const remove = within(card()).getByRole('button', { name: 'Remove build' });
    await fireEvent.click(remove);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Remove step 49, Mining installation, from the plan?',
        words: 'It goes from the build order too.',
      }),
    );
    expect(changes).toHaveLength(0);
    confirm.mockResolvedValueOnce(true);
    await fireEvent.click(remove);
    expect(changes.at(-1)?.sites.map((item) => item.site_id)).not.toContain(
      'site-49',
    );
    expect(changes.at(-1)?.sites).toHaveLength(49);
    expect(screen.getByText('No site shown')).toBeVisible();
  });
});

describe('the layout it is built in', () => {
  /** The real plan with one site's layout set, as the page would save it:
   * site-04 is a Coriolis that Raven's record of the system has as
   * quad_truss (raven-system-real.json). */
  function withLayout(siteId: string, layout: string): PlannerModel {
    const model = plan();
    return {
      ...model,
      sites: model.sites.map((item) =>
        item.site_id === siteId ? { ...item, layout } : item,
      ),
    };
  }
  const layoutSelect = () =>
    within(card()).getByRole('combobox', { name: 'Layout' });
  const choices = () =>
    [...layoutSelect().querySelectorAll('option')].map(
      (option) => option.textContent,
    );

  it('is in the heading after the facility, and chosen on a list of the facility’s layouts', async () => {
    const { changes, site } = show('site-04', {
      model: withLayout('site-04', 'quad_truss'),
    });
    expect(card()).toHaveAccessibleName('Selected site: Coriolis (Quad truss)');
    expect(layoutSelect()).toHaveValue('quad_truss');
    expect(choices()).toEqual([
      'Not chosen',
      'No truss (most common)',
      'Quad truss',
      'Dual truss',
    ]);
    await fireEvent.change(layoutSelect(), {
      target: { value: 'dual_truss' },
    });
    expect(site(changes.at(-1))?.layout).toBe('dual_truss');
    expect(card()).toHaveAccessibleName('Selected site: Coriolis (Dual truss)');
    await fireEvent.change(layoutSelect(), { target: { value: '' } });
    expect(site(changes.at(-1))).not.toHaveProperty('layout');
    expect(card()).toHaveAccessibleName('Selected site: Coriolis');
    expect(layoutSelect()).toHaveValue('');
  });

  it('starts as not chosen, and a named site keeps its name as the heading', async () => {
    const { changes, site } = show('site-49');
    expect(layoutSelect()).toHaveValue('');
    expect(choices()).toEqual([
      'Not chosen',
      'Euthenia (most common)',
      'Phorcys',
    ]);
    await fireEvent.click(
      within(card()).getByRole('button', { name: /^Change the name/ }),
    );
    const box = within(card()).getByRole('textbox', { name: 'Name' });
    await fireEvent.input(box, { target: { value: 'Ore Run' } });
    await fireEvent.keyDown(box, { key: 'Enter' });
    await fireEvent.change(layoutSelect(), { target: { value: 'phorcys' } });
    expect(site(changes.at(-1))).toMatchObject({
      name: 'Ore Run',
      layout: 'phorcys',
    });
    expect(card()).toHaveAccessibleName('Selected site: Ore Run');
  });

  it('is cleared when the facility changes, and the list is the new facility’s', async () => {
    const { changes, site } = show('site-49', {
      model: withLayout('site-49', 'phorcys'),
    });
    await fireEvent.change(
      within(card()).getByRole('combobox', { name: 'Facility' }),
      { target: { value: 'orbital_installation_relay_station' } },
    );
    expect(site(changes.at(-1))).toMatchObject({
      facility_id: 'orbital_installation_relay_station',
    });
    expect(site(changes.at(-1))).not.toHaveProperty('layout');
    expect(layoutSelect()).toHaveValue('');
    expect(choices()).toEqual([
      'Not chosen',
      'Enodia (most common)',
      'Ichnaea',
    ]);
    expect(card()).toHaveAccessibleName('Selected site: Relay station');
  });

  it('is not asked for where the facility has no layouts to choose', () => {
    // site-35 is an Ocellus.
    show('site-35');
    expect(
      within(card()).queryByRole('combobox', { name: 'Layout' }),
    ).toBeNull();
  });

  it('can be recorded on a finished Primary Port, whose facility is locked', async () => {
    const { changes, site } = show('site-01');
    expect(
      within(card()).getByRole('combobox', { name: 'Facility' }),
    ).toBeDisabled();
    expect(layoutSelect()).toBeEnabled();
    expect(choices()).toEqual(['Not chosen', 'Vulcan']);
    await fireEvent.change(layoutSelect(), { target: { value: 'vulcan' } });
    expect(site(changes.at(-1))?.layout).toBe('vulcan');
    expect(card()).toHaveAccessibleName(
      'Selected site: Industrial outpost (Vulcan)',
    );
  });

  it('has no accessibility problems with a layout chosen', async () => {
    show('site-04', { model: withLayout('site-04', 'quad_truss') });
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  });
});

describe('what the step costs and gives', () => {
  it('shows the step’s points from the check, and a planned site’s cargo', async () => {
    const { onwhy } = show('site-49');
    const points = within(card()).getByRole('region', {
      name: 'Construction points',
    });
    const step = evaluation.steps.find((item) => item.site_id === 'site-49')!;
    expect(step).toMatchObject({ cost_t2: 0, reward_t2: 1, t2_after: 5 });
    expect(
      within(points).getByText('Costs').nextElementSibling,
    ).toHaveTextContent('Nothing');
    expect(
      within(points).getByText('Earns').nextElementSibling,
    ).toHaveTextContent('1 T2 / 0 T3');
    expect(
      within(points).getByText('After this step').nextElementSibling,
    ).toHaveTextContent('5 T2 / 6 T3');
    expect(within(points).getByText('OK')).toBeVisible();
    const cargo = evaluation.cargo!.sites.find(
      (item) => item.site_id === 'site-49',
    )!;
    expect(
      within(card()).getByText(
        `About ${tonnes(cargo.tonnes)} to haul (estimate).`,
      ),
    ).toBeVisible();
    await fireEvent.click(within(points).getByRole('button', { name: 'Why?' }));
    expect(onwhy).toHaveBeenCalledExactlyOnceWith('site-49');
  });

  it('says why a step is blocked, in plain words, beside the tier it is short of', () => {
    // site-26, a Space bar: it costs a Tier 2 point and there are none left,
    // while Tier 3 is at −4 from the steps before it.
    show('site-26');
    const points = within(card()).getByRole('region', {
      name: 'Construction points',
    });
    expect(within(points).getByText('Blocked')).toBeVisible();
    const after = within(points).getByText('After this step')
      .nextElementSibling as HTMLElement;
    expect(after).toHaveTextContent('0 T2 / -4 T3 Needs 1 more Tier 2 point');
    // Only Tier 2, the tier it is short of, is in red.
    expect(after.querySelector('[data-tier="2"]')).toHaveClass('negative');
    expect(after.querySelector('[data-tier="3"]')).not.toHaveClass('negative');
    expect(after.querySelector('[data-short-tier="2"]')).toHaveTextContent(
      /^Needs 1 more Tier 2 point$/,
    );
    expect(after.querySelector('[data-short-tier="3"]')).toBeNull();
    // It is said once, beside the figure, not again under it.
    expect(within(points).queryByText(reasonLabels.INSUFFICIENT_T2)).toBeNull();
    expect(points.querySelector('.site-card-reasons')).toBeNull();
  });

  it('marks a Tier 3 shortfall on Tier 3 only, with how many it needs', () => {
    // site-48, a Dodecahedron at the raised price of 18 Tier 3 points, with
    // 6 to spend.
    show('site-48');
    const after = within(card()).getByText('After this step')
      .nextElementSibling as HTMLElement;
    expect(after.querySelector('[data-tier="3"]')).toHaveClass('negative');
    expect(after.querySelector('[data-tier="2"]')).not.toHaveClass('negative');
    expect(after.querySelector('[data-short-tier="3"]')).toHaveTextContent(
      /^Needs 12 more Tier 3 points$/,
    );
  });

  it('shows what a step being built earns when finished, and says, on the word, that Whole plan built counts it already', async () => {
    // site-13, a Security station being built: the check gives it no points
    // of its own yet, and counts its Tier 3 point in "Whole plan built".
    show('site-13');
    const points = within(card()).getByRole('region', {
      name: 'Construction points',
    });
    const word = within(points).getByRole('button', { name: 'Earns' });
    const earns = word.closest('dt')!.nextElementSibling as HTMLElement;
    expect(earns).toHaveTextContent(/^0 T2 \/ 1 T3 when finished$/);
    expect(earns.querySelector('[data-plan-site-earns]')).toHaveClass(
      'site-card-later',
    );
    await fireEvent.click(word);
    expect(within(points).getByRole('tooltip')).toHaveTextContent(
      'You get these points when it is finished. “Whole plan built” counts them already; “After this step” does not yet.',
    );
    expect(
      within(points).getByText('After this step').nextElementSibling,
    ).toHaveTextContent('-4 T2 / 6 T3');
    // "Being built" says it is counted: no "Counted" as well.
    expect(within(points).queryByText('Counted')).toBeNull();
    cleanup();
    // A finished site has earned its points: nothing to come.
    show('site-49');
    expect(
      within(card()).getByText('Earns').nextElementSibling,
    ).toHaveTextContent(/^1 T2 \/ 0 T3$/);
    expect(document.querySelector('[data-plan-site-later]')).toBeNull();
  });

  it('shows the port number a port is counted as, and no cargo for a finished site', () => {
    show('site-20');
    const points = within(card()).getByRole('region', {
      name: 'Construction points',
    });
    const number = within(points)
      .getByText('Port number for pricing')
      .closest('dt')!;
    expect(number.nextElementSibling).toHaveTextContent(/^2nd$/);
    expect(
      within(points).getByText('Costs').nextElementSibling,
    ).toHaveTextContent('0 T2 / 6 T3');
    // A finished site is Counted: the card does not say so twice.
    expect(within(points).queryByText('Counted')).toBeNull();
    expect(card().querySelector('[data-plan-site-next]')).toBeNull();
  });

  it('waits for the check before it shows points', () => {
    show('site-49', { evaluation: null });
    const points = within(card()).getByRole('region', {
      name: 'Construction points',
    });
    expect(
      within(points).getByText('Worked out once Plan has checked the plan.'),
    ).toBeVisible();
    expect(within(points).getByRole('button', { name: 'Why?' })).toBeDisabled();
  });
});

describe('a port’s economy and market links', () => {
  it('shows the economies and counts the links from the economy items', async () => {
    const { oneconomywhy } = show('site-04');
    const economy = within(card()).getByRole('region', {
      name: 'Economy · Whole plan built',
    });
    expect(
      within(economy).getByRole('group', { name: 'Whole plan built' }),
    ).toBeVisible();
    const table = within(economy).getByRole('table', { name: 'Market links' });
    const rows = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) =>
        [...row.querySelectorAll('th, td')].map((cell) =>
          cell.textContent?.trim(),
        ),
      );
    expect(rows).toEqual([
      ['Tourism', '1', '11'],
      ['Agriculture', '1', '6'],
      ['High Tech', '0', '8'],
      ['Military', '0', '5'],
      ['Extraction', '0', '1'],
      ['Refinery', '0', '1'],
    ]);
    const from = within(economy).getByRole('list', {
      name: 'Strong links from:',
    });
    expect(
      within(from)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Commercial outpost (step 27)']);
    await fireEvent.click(
      within(economy).getByRole('button', {
        name: /^Whole plan built: Tourism/,
      }),
    );
    expect(oneconomywhy).toHaveBeenCalledWith(
      expect.objectContaining({ siteId: 'site-04', economyName: 'Tourism' }),
    );
  });

  it('shows the linked site’s card from Strong links from, and what that one feeds', async () => {
    show('site-04');
    await fireEvent.click(
      within(card()).getByRole('button', {
        name: 'Commercial outpost (step 27)',
      }),
    );
    expect(card()).toHaveAccessibleName('Selected site: Commercial outpost');
    expect(within(card()).getByText('Step 27')).toBeVisible();
    const gives = within(card()).getByRole('region', { name: 'What it gives' });
    const feeds = within(gives).getByRole('list', {
      name: 'Sends a strong link to:',
    });
    expect(within(feeds).getByRole('listitem')).toHaveTextContent(
      /^Coriolis \(step 4\) Tourism, Agriculture$/,
    );
    await fireEvent.click(
      within(feeds).getByRole('button', { name: 'Coriolis (step 4)' }),
    );
    expect(card()).toHaveAccessibleName('Selected site: Coriolis');
  });

  it('follows the Summary’s Now view', () => {
    show('site-04', { view: 'now' });
    const economy = within(card()).getByRole('region', {
      name: 'Economy · Built so far',
    });
    expect(
      within(economy).getByRole('group', { name: 'Built so far' }),
    ).toBeVisible();
    // Before the plan, the converted port next to it is not finished: no
    // strong links yet.
    expect(
      within(economy).queryByRole('list', { name: 'Strong links from:' }),
    ).toBeNull();
    cleanup();
    show('site-33', { view: 'now' });
    expect(
      within(card()).getByText('No economy now: it is not finished yet.'),
    ).toBeVisible();
  });
});

describe('what a facility feeds', () => {
  it('names the port it sends a strong link to, and counts the weak ones', async () => {
    show('site-49');
    const links = within(card()).getByRole('region', {
      name: 'Market links · Whole plan built',
    });
    const feeds = within(links).getByRole('list', {
      name: 'Sends a strong link to:',
    });
    expect(within(feeds).getByRole('listitem')).toHaveTextContent(
      /^Industrial outpost \(step 1\) Extraction$/,
    );
    expect(
      within(links).getByText(/^And a weak link to \d+ other ports\.$/),
    ).toBeVisible();
    await fireEvent.click(
      within(feeds).getByRole('button', {
        name: 'Industrial outpost (step 1)',
      }),
    );
    expect(card()).toHaveAccessibleName('Selected site: Industrial outpost');
  });

  it('says when a facility gives no economy, or gives nothing yet', () => {
    show('site-18');
    expect(within(card()).getByText('Gives no economy.')).toBeVisible();
    cleanup();
    show('site-49', { view: 'now' });
    expect(
      within(card()).getByText('Gives nothing now: it is not finished yet.'),
    ).toBeVisible();
  });
});

describe('closing and accessibility', () => {
  it('closes on Escape only while focus is inside the card', async () => {
    const { onclose } = show('site-49');
    const outside = screen.getByRole('button', { name: 'Outside the card' });
    outside.focus();
    await fireEvent.keyDown(outside, { key: 'Escape' });
    expect(onclose).not.toHaveBeenCalled();
    const status = within(card()).getByRole('combobox', { name: 'Status' });
    status.focus();
    await fireEvent.keyDown(status, { key: 'Escape' });
    expect(onclose).toHaveBeenCalledOnce();
  });

  it.each(['site-04', 'site-49', 'site-01', 'site-13', 'site-26'])(
    'has no accessibility problems (%s)',
    async (siteId) => {
      show(siteId);
      expect(await axe.run(document.body)).toHaveProperty('violations', []);
    },
  );
});
