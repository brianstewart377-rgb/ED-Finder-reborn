// System layout's table of sites, with a real system, its real 50-site plan
// and Plan's own check of that plan (each fixture's `source` says how it was
// made). Each edit goes through the plan's own mutations (SitesTableTestHost).
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { tick, type ComponentProps } from 'svelte';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { ask } from '$lib/components/kit/ask';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import {
  buildBodyTree,
  facilityFitsLocation,
  flattenBodyTree,
  placeName,
} from './locations';
import {
  PRIMARY_PORT_PROTECTION,
  type PlannerModel,
  type PlannerSite,
} from './model';
import { facilityOptionLabel, facilityShortName } from './facility-names';
import { STATUS_LABELS } from './site-card';
import SitesTableTestHost from './SitesTableTestHost.svelte';

vi.mock('$lib/components/kit/ask', () => ({ ask: vi.fn() }));
beforeEach(() => void vi.mocked(ask).mockReset());

const bodies = real.bodies as PlanBodiesV1;
const facilities = real.facilities as PlanFacilityV1[];
const evaluation = evaluated.answer as PlanEvaluationV1;
const systemName = real.system_name;
// The bodies in the order the body list shows them, as System layout gives them.
const locations = flattenBodyTree(buildBodyTree(bodies));
const facilityById = new Map(facilities.map((item) => [item.id, item]));
// Rendering fifty rows of choices, and axe over them, is slow on CI.
const HEAVY = 20_000;

function plan(change?: (sites: PlannerSite[]) => void): PlannerModel {
  const sites = structuredClone(real.sites) as PlannerSite[];
  change?.(sites);
  return {
    system_id64: bodies.system_id64,
    sites,
    slots: structuredClone(real.slots),
  };
}

type Change = Parameters<
  NonNullable<ComponentProps<typeof SitesTableTestHost>['onchange']>
>;

function show(
  options: Partial<{
    model: PlannerModel;
    evaluation: PlanEvaluationV1 | null;
    selectedSite: string | null;
    stale: boolean;
    economy: (site: PlannerSite) => { name: string; label: string } | null;
  }> = {},
) {
  const changes: Change[] = [];
  const onselectsite = vi.fn();
  const onshowbodies = vi.fn();
  const view = render(SitesTableTestHost, {
    model: plan(),
    facilities,
    locations,
    bodies,
    systemName,
    evaluation,
    onchange: (...change: Change) => changes.push(change),
    onselectsite,
    onshowbodies,
    ...options,
  });
  return { ...view, changes, onselectsite, onshowbodies };
}

function table() {
  return screen.getByRole('table', { name: /^Builds in the plan/ });
}
function bodyRows() {
  return within(table()).getAllByRole('row').slice(1);
}
function stepButton(step: number) {
  return screen.getByRole('button', {
    name: new RegExp(`^Step ${step}(, Primary Port)?: open its card$`),
  });
}
function rowOf(step: number) {
  return stepButton(step).closest('tr')!;
}
function shownSteps(): number[] {
  return bodyRows().map((row) =>
    Number(
      within(row)
        .getByRole('button', { name: /: open its card$/ })
        .textContent!.replace('★', ''),
    ),
  );
}
function siteAt(step: number): PlannerSite {
  return real.sites[step - 1] as PlannerSite;
}
function siteName(site: PlannerSite): string {
  return (
    site.name ||
    facilityShortName(facilityById.get(site.facility_id)!, facilities)
  );
}
function choose(select: HTMLElement, value: string) {
  return fireEvent.change(select, { target: { value } });
}
function options(select: HTMLElement): HTMLOptionElement[] {
  return [...select.querySelectorAll('option')];
}
function header(name: string) {
  return screen.getByRole('button', { name }).closest('th')!;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the sites table', () => {
  it(
    'has one row per site in a captioned table that scrolls in its own box',
    () => {
      show();
      expect(bodyRows()).toHaveLength(real.sites.length);
      const region = screen.getByRole('region', {
        name: /^Builds in the plan/,
      });
      expect(region).toContainElement(table());
      // A keyboard can scroll it sideways on a phone.
      expect(region).toHaveAttribute('tabindex', '0');
      expect(
        within(table())
          .getAllByRole('columnheader')
          .map((cell) => cell.textContent!.replace(/[▲▼]/g, '').trim()),
      ).toEqual([
        'Step',
        'Body',
        'Name',
        'Facility',
        'Status',
        'Result',
        'Points',
        'Remove',
      ]);
    },
    HEAVY,
  );

  it(
    'has no automated accessibility violations, a name being changed included',
    async () => {
      // Six of the plan's real steps: the Primary Port, a finished,
      // a demolished, a being-built, a planned and a blocked row. Fifty rows
      // of choices make axe too slow for CI.
      const keep = new Set([0, 3, 6, 12, 23, 25]);
      show({
        model: plan((sites) => {
          const kept = sites.filter((_, at) => keep.has(at));
          sites.splice(0, sites.length, ...kept);
        }),
        selectedSite: 'site-04',
      });
      await fireEvent.click(
        screen.getByRole('button', { name: 'Change the name of step 5' }),
      );
      const result = await axe.run(document.body, {
        // jsdom draws nothing, so axe cannot measure contrast here.
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(result.violations).toEqual([]);
    },
    HEAVY,
  );

  it(
    'marks the Primary Port with a star, its step number and the row header with the name',
    () => {
      show();
      expect(stepButton(1)).toHaveTextContent('★1');
      expect(stepButton(24)).toHaveTextContent(/^24$/);
      // No site in this plan has a name of its own: the facility shows.
      expect(within(rowOf(24)).getByRole('rowheader')).toHaveTextContent(
        /^Space bar/,
      );
      expect(rowOf(24)).toHaveClass('planned');
      expect(rowOf(7)).toHaveClass('demolished');
      expect(rowOf(4)).not.toHaveClass('planned');
      expect(rowOf(4)).not.toHaveClass('demolished');
    },
    HEAVY,
  );

  it(
    "shows each step's result and its own points from the check, in words for a screen reader",
    () => {
      show();
      const result = (step: number) =>
        rowOf(step).querySelector<HTMLElement>('.col-result')!;
      const points = (step: number) =>
        rowOf(step).querySelector<HTMLElement>('.col-points')!;
      // A planned Space bar the plan can pay for, and one it cannot.
      expect(result(24)).toHaveTextContent('OK');
      expect(result(26)).toHaveTextContent('Blocked');
      expect(result(26)).toHaveAttribute('data-result', 'BLOCKED');
      // A finished site is counted, which its status already says.
      expect(result(4).querySelector('[aria-hidden="true"]')).toHaveTextContent(
        '-',
      );
      expect(result(4)).toHaveTextContent('Counted');
      // One being built is counted but not finished: that is said.
      expect(result(13)).toHaveTextContent('Counted');
      // The Coriolis paid 3 Tier 2 points and earned 1 Tier 3 point.
      expect(points(4).querySelector('[aria-hidden="true"]')).toHaveTextContent(
        '−3 T2 · +1 T3',
      );
      expect(points(4)).toHaveTextContent(
        'Costs 3 Tier 2 points. Earns 1 Tier 3 point.',
      );
      expect(points(48)).toHaveTextContent('−18 T3');
      expect(points(7)).toHaveTextContent('Not counted.');
      expect(points(15)).toHaveTextContent('No construction points.');
    },
    HEAVY,
  );

  it(
    'says a step is not checked yet before Plan has checked the plan, and greys a stale check',
    async () => {
      const first = show({ evaluation: null });
      expect(rowOf(24).querySelector('.col-result')).toHaveTextContent(
        'Not checked yet',
      );
      expect(rowOf(24).querySelector('.col-points')).toHaveTextContent(/^\s*$/);
      first.unmount();
      show({ stale: true });
      expect(rowOf(24).querySelector('.col-result')).toHaveClass('stale');
      expect(rowOf(24).querySelector('.col-points')).toHaveClass('stale');
    },
    HEAVY,
  );

  it(
    "shows the facility's orbital or surface mark and its economy square, with words",
    () => {
      show({
        economy: (site) => {
          const economy = facilityById.get(site.facility_id)?.economy;
          return economy
            ? { name: economy, label: `${economy} economy` }
            : null;
        },
      });
      const tourism = rowOf(17);
      expect(within(tourism).getByText('Surface')).toHaveClass('plan-sr-only');
      expect(
        within(tourism).getByRole('img', { name: 'Tourism economy' }),
      ).toHaveAttribute('data-economy', 'Tourism');
      expect(within(rowOf(24)).getByText('Orbital')).toHaveClass(
        'plan-sr-only',
      );
    },
    HEAVY,
  );

  it(
    'calls a facility what the picker calls it: "Military outpost", not "Military"',
    async () => {
      show();
      // Three of the catalogue's facilities are called "Military", and three
      // "Scientific": the row says which.
      const name = (step: number) =>
        rowOf(step).querySelector('[data-plan-tile]');
      expect(name(3)).toHaveTextContent(/^Military outpost$/);
      expect(name(2)).toHaveTextContent(/^Scientific outpost$/);
      expect(name(3)?.closest('th')).toHaveAttribute('scope', 'row');
      expect(
        within(rowOf(3)).getByRole('button', {
          name: /^Remove build, step 3, /,
        }),
      ).toHaveAccessibleName('Remove build, step 3, Military outpost');
      // Each row's button says "Remove build", as the card's does, and its
      // name starts with those words, so it can be asked for by them.
      const removes = [
        ...document.querySelectorAll<HTMLButtonElement>('[data-remove]'),
      ];
      expect(removes).toHaveLength(real.sites.length - 1);
      for (const button of removes) {
        expect(button).toHaveTextContent(/^Remove build$/);
        expect(button.getAttribute('aria-label')).toMatch(
          /^Remove build, step \d+, /,
        );
      }
      expect(name(24)).toHaveTextContent(/^Space bar$/);
      // A new name starts from the same words.
      await fireEvent.click(
        screen.getByRole('button', { name: 'Change the name of step 3' }),
      );
      expect(
        screen.getByRole('textbox', { name: 'Name for step 3' }),
      ).toHaveAttribute('placeholder', 'Military outpost');
    },
    HEAVY,
  );

  it(
    'on a phone, puts the step, name, facility and status first, and the body, result, points and Remove after',
    async () => {
      // What the page asks: is the window wider than a phone?
      const media = Object.assign(new EventTarget(), {
        matches: false,
        media: '(width > 40rem)',
      });
      const matchMedia = vi.fn().mockReturnValue(media);
      vi.stubGlobal('matchMedia', matchMedia);
      try {
        show();
        expect(matchMedia).toHaveBeenCalledWith('(width > 40rem)');
        const headings = () =>
          within(table())
            .getAllByRole('columnheader')
            .map((cell) => cell.textContent!.replace(/[▲▼]/g, '').trim());
        expect(headings()).toEqual([
          'Step',
          'Name',
          'Facility',
          'Status',
          'Body',
          'Result',
          'Points',
          'Remove',
        ]);
        // Each row's cells follow the headings.
        const cells = [...rowOf(26).children];
        expect(cells[0]).toContainElement(stepButton(26));
        expect(cells[1]).toHaveAttribute('scope', 'row');
        expect(cells[1]).toHaveTextContent('Space bar');
        expect(within(cells[2] as HTMLElement).getByRole('combobox')).toBe(
          screen.getByRole('combobox', { name: 'Facility for step 26' }),
        );
        expect(within(cells[3] as HTMLElement).getByRole('combobox')).toBe(
          screen.getByRole('combobox', { name: 'Status for step 26' }),
        );
        expect(within(cells[4] as HTMLElement).getByRole('combobox')).toBe(
          screen.getByRole('combobox', { name: 'Body for step 26' }),
        );
        expect(cells[5]).toHaveTextContent('Blocked');
        expect(
          within(cells[7] as HTMLElement).getByRole('button', {
            name: 'Remove build, step 26, Space bar',
          }),
        ).toBeVisible();

        // Wider again (a phone turned on its side): the desk's order.
        media.matches = true;
        media.dispatchEvent(new Event('change'));
        await tick();
        expect(headings()).toEqual([
          'Step',
          'Body',
          'Name',
          'Facility',
          'Status',
          'Result',
          'Points',
          'Remove',
        ]);
        expect(rowOf(26).children[1]).toContainElement(
          screen.getByRole('combobox', { name: 'Body for step 26' }),
        );
      } finally {
        vi.unstubAllGlobals();
      }
    },
    HEAVY,
  );

  it('says how to add a build when the plan has none, and goes back to the bodies', async () => {
    const { onshowbodies } = show({ model: plan((sites) => sites.splice(0)) });
    expect(screen.queryByRole('table')).toBeNull();
    expect(
      screen.getByText(/No builds yet\. Add one with \+ on a body\./),
    ).toBeVisible();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Show the bodies' }),
    );
    expect(onshowbodies).toHaveBeenCalledOnce();
  });
});

describe('changing a site in the table', () => {
  it(
    'moves a site to another body, offering only the bodies its facility fits',
    async () => {
      const { changes } = show();
      // Step 17 is a surface settlement: only bodies not known to be
      // unlandable take it.
      const surface = screen.getByRole('combobox', {
        name: 'Body for step 17',
      });
      const offered = options(surface).filter((option) => option.value);
      expect(offered.length).toBeGreaterThan(0);
      for (const option of offered)
        expect(
          locations.find((location) => location.body_ref === option.value)
            ?.is_landable,
        ).not.toBe(false);
      expect(options(surface)[0]).toHaveTextContent('Unplaced');
      const facility = facilityById.get(siteAt(17).facility_id)!;
      expect(offered.map((option) => option.value)).toEqual(
        locations
          .filter((location) => facilityFitsLocation(facility, location))
          .map((location) => location.body_ref),
      );
      // Step 24, a Space bar in orbit, may go to a body that is not landable.
      const orbital = screen.getByRole('combobox', {
        name: 'Body for step 24',
      });
      const elsewhere = locations.find(
        (location) =>
          location.body_ref !== siteAt(24).body_ref &&
          location.is_landable === false &&
          location.kind === 'body',
      )!;
      expect(options(orbital).map((option) => option.value)).toContain(
        elsewhere.body_ref,
      );
      await choose(orbital, elsewhere.body_ref);
      expect(changes).toHaveLength(1);
      const [made, model] = changes[0];
      expect(made).toEqual({
        kind: 'update',
        id: 'site-24',
        patch: { body_ref: elsewhere.body_ref },
      });
      expect(model.sites[23].body_ref).toBe(elsewhere.body_ref);
      expect(
        screen.getByRole('combobox', { name: 'Body for step 24' }),
      ).toHaveDisplayValue(placeName(elsewhere, systemName));
      // Unplaced takes it off its body.
      await choose(
        screen.getByRole('combobox', { name: 'Body for step 24' }),
        '',
      );
      expect(changes[1][0]).toEqual({
        kind: 'update',
        id: 'site-24',
        patch: { body_ref: null },
      });
    },
    HEAVY,
  );

  it(
    'changes the facility to one that fits there, with its slot kind, named as the card names it',
    async () => {
      const { changes } = show();
      const select = screen.getByRole('combobox', {
        name: 'Facility for step 24',
      });
      // Three facilities are called Military; the choices tell them apart.
      const labels = options(select).map((option) => option.textContent);
      expect(labels).toContain('Military installation · T2');
      expect(labels).not.toContain('Military · T2');
      const groups = [...select.querySelectorAll('optgroup')].map(
        (group) => group.label,
      );
      expect(groups).toEqual(['Orbital']);
      const comm = facilities.find(
        (item) => item.id === 'orbital_installation_comm_station',
      )!;
      await choose(select, comm.id);
      expect(changes[0][0]).toEqual({
        kind: 'update',
        id: 'site-24',
        patch: { facility_id: comm.id, slot_kind: 'orbital' },
      });
      expect(
        screen.getByRole('combobox', { name: 'Facility for step 24' }),
      ).toHaveDisplayValue(facilityOptionLabel(comm, facilities));
    },
    HEAVY,
  );

  it(
    "changes the status with the card's words",
    async () => {
      const { changes } = show();
      const select = screen.getByRole('combobox', {
        name: 'Status for step 24',
      });
      expect(options(select).map((option) => option.textContent)).toEqual(
        Object.values(STATUS_LABELS),
      );
      expect(select).toHaveDisplayValue('Planned');
      await choose(select, 'building');
      expect(changes[0][0]).toEqual({
        kind: 'update',
        id: 'site-24',
        patch: { status: 'building' },
      });
      expect(rowOf(24)).not.toHaveClass('planned');
      await choose(
        screen.getByRole('combobox', { name: 'Status for step 24' }),
        'demolished',
      );
      expect(rowOf(24)).toHaveClass('demolished');
    },
    HEAVY,
  );

  it(
    'renames a site in its row: Enter keeps the name, Escape puts it back',
    async () => {
      const { changes } = show();
      const rename = () =>
        screen.getByRole('button', { name: 'Change the name of step 24' });
      await fireEvent.click(rename());
      const input = screen.getByRole('textbox', { name: 'Name for step 24' });
      expect(input).toHaveFocus();
      expect(input).toHaveAttribute('placeholder', 'Space bar');
      await fireEvent.input(input, { target: { value: '  Kilo Echo  ' } });
      await fireEvent.keyDown(input, { key: 'Enter' });
      expect(changes).toHaveLength(1);
      expect(changes[0][0]).toEqual({
        kind: 'update',
        id: 'site-24',
        patch: { name: 'Kilo Echo' },
      });
      expect(within(rowOf(24)).getByRole('rowheader')).toHaveTextContent(
        'Kilo Echo',
      );
      expect(rename()).toHaveFocus();

      await fireEvent.click(rename());
      const again = screen.getByRole('textbox', { name: 'Name for step 24' });
      await fireEvent.input(again, { target: { value: 'Lima' } });
      const outside = vi.fn();
      window.addEventListener('keydown', outside);
      await fireEvent.keyDown(again, { key: 'Escape' });
      window.removeEventListener('keydown', outside);
      // Escape stops only the renaming: nothing else that Escape closes.
      expect(outside).not.toHaveBeenCalled();
      expect(rename()).toHaveFocus();
      expect(changes).toHaveLength(1);
      expect(within(rowOf(24)).getByRole('rowheader')).toHaveTextContent(
        'Kilo Echo',
      );
      expect(screen.queryByRole('textbox')).toBeNull();
    },
    HEAVY,
  );

  it(
    'saves the name with its tick, cancels with its cross, and changes nothing when it is the same',
    async () => {
      const { changes } = show();
      const rename = () =>
        screen.getByRole('button', { name: 'Change the name of step 26' });
      await fireEvent.click(rename());
      await fireEvent.click(
        screen.getByRole('button', { name: 'Save the name' }),
      );
      // Still no name of its own: nothing changed, nothing saved.
      expect(changes).toHaveLength(0);
      await fireEvent.click(rename());
      await fireEvent.input(
        screen.getByRole('textbox', { name: 'Name for step 26' }),
        { target: { value: 'Mike' } },
      );
      await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(changes).toHaveLength(0);
      await fireEvent.click(rename());
      await fireEvent.input(
        screen.getByRole('textbox', { name: 'Name for step 26' }),
        { target: { value: 'Mike' } },
      );
      await fireEvent.click(
        screen.getByRole('button', { name: 'Save the name' }),
      );
      expect(changes[0][0]).toEqual({
        kind: 'update',
        id: 'site-26',
        patch: { name: 'Mike' },
      });
    },
    HEAVY,
  );

  it(
    'opens a site’s card from its step number or its name, and shows which card is open',
    async () => {
      const { onselectsite, rerender } = show();
      await fireEvent.click(stepButton(24));
      expect(onselectsite).toHaveBeenLastCalledWith('site-24');
      const name = within(rowOf(26)).getByRole('button', {
        name: 'Space bar',
      });
      await fireEvent.click(name);
      expect(onselectsite).toHaveBeenLastCalledWith('site-26');
      expect(onselectsite).toHaveBeenCalledTimes(2);
      expect(stepButton(24)).toHaveAttribute('aria-pressed', 'false');
      await rerender({ selectedSite: 'site-24' });
      expect(stepButton(24)).toHaveAttribute('aria-pressed', 'true');
      expect(
        within(rowOf(24)).getByRole('button', { name: 'Space bar' }),
      ).toHaveAttribute('aria-pressed', 'true');
      expect(rowOf(24)).toHaveClass('selected');
      expect(rowOf(26)).not.toHaveClass('selected');
    },
    HEAVY,
  );
});

describe('a site’s layout in the table', () => {
  it(
    'is in the Facility cell after the facility, and is cleared with a change of facility',
    async () => {
      // Steps 4 and 49 as Raven's record of the system has them
      // (raven-system-real.json): a quad_truss Coriolis and a euthenia
      // Mining installation.
      const { changes } = show({
        model: plan((sites) => {
          sites[3].layout = 'quad_truss';
          sites[48].layout = 'euthenia';
        }),
      });
      expect(
        screen.getByRole('combobox', { name: 'Facility for step 4' }),
      ).toHaveDisplayValue('Coriolis (Quad truss) · T2');
      const mining = screen.getByRole('combobox', {
        name: 'Facility for step 49',
      });
      expect(mining).toHaveDisplayValue('Mining installation (Euthenia) · T1');
      // Only the site's own facility carries its layout.
      expect(
        options(mining).find(
          (option) => option.value === 'orbital_installation_relay_station',
        ),
      ).toHaveTextContent(/^Relay station · T1$/);
      // Step 5 has no layout chosen.
      expect(
        screen.getByRole('combobox', { name: 'Facility for step 5' }),
      ).toHaveDisplayValue('Commercial outpost · T1');
      await choose(mining, 'orbital_installation_relay_station');
      const [, model] = changes.at(-1)!;
      expect(model.sites[48]).not.toHaveProperty('layout');
      expect(
        screen.getByRole('combobox', { name: 'Facility for step 49' }),
      ).toHaveDisplayValue('Relay station · T1');
    },
    HEAVY,
  );
});

describe('the Primary Port in the table', () => {
  it(
    'locks the finished Primary Port’s facility, body and status, says why, and offers no Remove',
    () => {
      const { container } = show();
      for (const field of ['Facility', 'Body', 'Status']) {
        const select = screen.getByRole('combobox', {
          name: `${field} for step 1`,
        });
        expect(select).toBeDisabled();
        expect(select).toHaveAccessibleDescription(PRIMARY_PORT_PROTECTION);
      }
      expect(
        within(rowOf(1)).queryByRole('button', { name: /^Remove/ }),
      ).toBeNull();
      expect(rowOf(1)).toHaveTextContent("The Primary Port can't be removed");
      // Every other site can be removed.
      expect(container.querySelectorAll('[data-remove]')).toHaveLength(
        real.sites.length - 1,
      );
    },
    HEAVY,
  );

  it(
    'lets a planned Primary Port change its body and facility (ports only), never to demolished',
    async () => {
      const { changes } = show({
        model: plan((sites) => {
          sites[0].status = 'planned';
        }),
      });
      const facility = screen.getByRole('combobox', {
        name: 'Facility for step 1',
      });
      const body = screen.getByRole('combobox', { name: 'Body for step 1' });
      const status = screen.getByRole('combobox', {
        name: 'Status for step 1',
      });
      expect(facility).toBeEnabled();
      expect(body).toBeEnabled();
      expect(status).toBeEnabled();
      for (const option of options(facility))
        expect(facilityById.get(option.value)?.is_port).toBe(true);
      expect(options(status).map((option) => option.textContent)).toEqual([
        'Planned',
        'Being built',
        'Finished',
      ]);
      await choose(status, 'building');
      expect(changes[0][0]).toEqual({
        kind: 'update',
        id: 'site-01',
        patch: { status: 'building' },
      });
      // Being built, it is placed: its body and facility are now kept.
      expect(
        screen.getByRole('combobox', { name: 'Body for step 1' }),
      ).toBeDisabled();
      expect(
        screen.getByRole('combobox', { name: 'Facility for step 1' }),
      ).toBeDisabled();
    },
    HEAVY,
  );
});

describe('removing a site from the table', () => {
  it(
    'asks first, as the card does, and keeps the site when the answer is no',
    async () => {
      vi.mocked(ask).mockResolvedValue(false);
      const { changes } = show();
      await fireEvent.click(
        screen.getByRole('button', {
          name: 'Remove build, step 24, Space bar',
        }),
      );
      expect(ask).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Remove step 24, Space bar, from the plan?',
          words: 'It goes from the build order too.',
        }),
      );
      expect(changes).toHaveLength(0);
      expect(bodyRows()).toHaveLength(real.sites.length);
    },
    HEAVY,
  );

  it(
    'removes it when the answer is yes, says so, and puts focus on the next row',
    async () => {
      vi.mocked(ask).mockResolvedValue(true);
      const { changes } = show();
      const order = bodyRows().map((row) => row.dataset.planRow);
      const next = order[order.indexOf('site-24') + 1]!;
      await fireEvent.click(
        screen.getByRole('button', {
          name: 'Remove build, step 24, Space bar',
        }),
      );
      expect(changes[0][0]).toEqual({ kind: 'remove', id: 'site-24' });
      expect(
        changes[0][1].sites.some((site) => site.site_id === 'site-24'),
      ).toBe(false);
      await vi.waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(
          'Space bar removed from the plan.',
        ),
      );
      expect(bodyRows()).toHaveLength(real.sites.length - 1);
      expect(document.activeElement).toHaveAttribute('data-remove', next);
    },
    HEAVY,
  );
});

describe('sorting the table', () => {
  const bodyIndex = new Map(
    locations.map((location, at) => [location.body_ref, at]),
  );
  const byStep = (step: number) => siteAt(step);
  const collate = (a: string, b: string) =>
    a.localeCompare(b, 'en-GB', { numeric: true, sensitivity: 'base' });

  it(
    'opens by body, in the order the body list shows the bodies, each body’s sites in build order',
    () => {
      show();
      expect(header('Body')).toHaveAttribute('aria-sort', 'ascending');
      for (const name of ['Name', 'Facility', 'Status'])
        expect(header(name)).not.toHaveAttribute('aria-sort');
      expect(header('Body')).toHaveTextContent('▲');
      const steps = shownSteps();
      const rows = bodyRows();
      expect([...steps].sort((a, b) => a - b)).toEqual(
        real.sites.map((_, at) => at + 1),
      );
      for (let at = 1; at < steps.length; at++) {
        const [before, after] = [byStep(steps[at - 1]), byStep(steps[at])];
        const [a, b] = [
          bodyIndex.get(before.body_ref!)!,
          bodyIndex.get(after.body_ref!)!,
        ];
        expect(a).toBeLessThanOrEqual(b);
        if (a === b) expect(steps[at - 1]).toBeLessThan(steps[at]);
        // A dotted line where the body changes, and only there.
        expect(rows[at].classList.contains('group-start')).toBe(a !== b);
      }
    },
    HEAVY,
  );

  it(
    'turns the order round when the heading is pressed again, still in build order within a body',
    async () => {
      show();
      await fireEvent.click(screen.getByRole('button', { name: 'Body' }));
      expect(header('Body')).toHaveAttribute('aria-sort', 'descending');
      expect(header('Body')).toHaveTextContent('▼');
      const steps = shownSteps();
      for (let at = 1; at < steps.length; at++) {
        const [a, b] = [
          bodyIndex.get(byStep(steps[at - 1]).body_ref!)!,
          bodyIndex.get(byStep(steps[at]).body_ref!)!,
        ];
        expect(a).toBeGreaterThanOrEqual(b);
        if (a === b) expect(steps[at - 1]).toBeLessThan(steps[at]);
      }
      await fireEvent.click(screen.getByRole('button', { name: 'Body' }));
      expect(header('Body')).toHaveAttribute('aria-sort', 'ascending');
    },
    HEAVY,
  );

  it(
    'keeps sites with no body last, whichever way round',
    async () => {
      show({
        model: plan((sites) => {
          sites[23].body_ref = null;
          sites[25].body_ref = null;
        }),
      });
      expect(shownSteps().slice(-2)).toEqual([24, 26]);
      await fireEvent.click(screen.getByRole('button', { name: 'Body' }));
      expect(shownSteps().slice(-2)).toEqual([24, 26]);
      expect(
        screen.getByRole('combobox', { name: 'Body for step 24' }),
      ).toHaveDisplayValue('Unplaced');
    },
    HEAVY,
  );

  it(
    'sorts by name both ways, with no dotted lines',
    async () => {
      show();
      await fireEvent.click(screen.getByRole('button', { name: 'Name' }));
      expect(header('Name')).toHaveAttribute('aria-sort', 'ascending');
      expect(header('Body')).not.toHaveAttribute('aria-sort');
      const names = () => shownSteps().map((step) => siteName(byStep(step)));
      const up = names();
      expect(up).toEqual([...up].sort(collate));
      expect(
        bodyRows().some((row) => row.classList.contains('group-start')),
      ).toBe(false);
      await fireEvent.click(screen.getByRole('button', { name: 'Name' }));
      expect(header('Name')).toHaveAttribute('aria-sort', 'descending');
      const down = names();
      expect(down).toEqual([...down].sort((a, b) => collate(b, a)));
    },
    HEAVY,
  );

  it(
    'sorts by facility and by status both ways, with a dotted line between groups',
    async () => {
      show();
      const label = (step: number) =>
        facilityOptionLabel(
          facilityById.get(byStep(step).facility_id)!,
          facilities,
        );
      await fireEvent.click(screen.getByRole('button', { name: 'Facility' }));
      expect(header('Facility')).toHaveAttribute('aria-sort', 'ascending');
      let shown = shownSteps().map(label);
      expect(shown).toEqual([...shown].sort(collate));
      const starts = bodyRows().map((row) =>
        row.classList.contains('group-start'),
      );
      shown.forEach((value, at) =>
        expect(starts[at]).toBe(at > 0 && value !== shown[at - 1]),
      );
      await fireEvent.click(screen.getByRole('button', { name: 'Facility' }));
      shown = shownSteps().map(label);
      expect(shown).toEqual([...shown].sort((a, b) => collate(b, a)));

      const order = ['planned', 'building', 'complete', 'demolished'];
      const status = () =>
        shownSteps().map((step) => order.indexOf(byStep(step).status));
      await fireEvent.click(screen.getByRole('button', { name: 'Status' }));
      expect(header('Status')).toHaveAttribute('aria-sort', 'ascending');
      expect(status()).toEqual([...status()].sort((a, b) => a - b));
      expect(status()[0]).toBe(0);
      await fireEvent.click(screen.getByRole('button', { name: 'Status' }));
      expect(header('Status')).toHaveAttribute('aria-sort', 'descending');
      expect(status()).toEqual([...status()].sort((a, b) => b - a));
      expect(status()[0]).toBe(3);
    },
    HEAVY,
  );
});
