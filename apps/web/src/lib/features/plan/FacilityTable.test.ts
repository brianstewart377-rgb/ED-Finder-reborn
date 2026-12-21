// "Compare all": the table of every facility that the facility picker opens,
// on a real system with its real 50-site plan (plan-propose-real.json) and
// the real catalogue as Plan's route answers it (recorded for the journeys,
// with the fields added in #307). Each fixture's `source` says how it was
// made. The rows' words, the filters and the sorting are worked out in
// facility-table.ts (facility-table.test.ts); here is what a member sees and
// does. jsdom has no modal dialogs, so the browser's showModal and close are
// stood in for: they only open and shut the dialog.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanBodiesV1, PlanFacilityV1 } from '$lib/api';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import real from './__fixtures__/plan-propose-real.json';
import FacilityPicker from './FacilityPicker.svelte';
import FacilityTable from './FacilityTable.svelte';
import SystemPane from './SystemPane.svelte';
import { facilityFitsLocation, resolvePlanLocations } from './locations';
import type { PlannerModel, PlannerSite } from './model';
import { evaluatePlanPreview } from './preview';
import {
  facilityTableRows,
  sortFacilityRows,
  type FacilitySortKey,
} from './facility-table';

vi.mock('./preview', () => ({ evaluatePlanPreview: vi.fn() }));

// axe on a table of 55 rows, and System layout with the 50-site plan, take
// a few seconds each on a busy machine.
const HEAVY = 30_000;

const facilities = recorded.facilities as PlanFacilityV1[];
const bodies = real.bodies as PlanBodiesV1;
const locations = resolvePlanLocations(bodies);
// A landable planet with no rings and no sites yet.
const LANDABLE = '252206655919040025';
// A planet with rings that cannot be landed on.
const RINGED = '972782596298319385';
const BELT = locations.find((location) => location.kind === 'belt')!.body_ref;

function plan(sites = real.sites): PlannerModel {
  return {
    system_id64: bodies.system_id64,
    sites: structuredClone(sites) as PlannerSite[],
    slots: structuredClone(real.slots),
  };
}

function location(bodyRef: string) {
  return locations.find((item) => item.body_ref === bodyRef)!;
}

function show(
  bodyRef = LANDABLE,
  model: PlannerModel = plan(),
  onadd = vi.fn(),
  onclose = vi.fn(),
) {
  render(FacilityPicker, {
    bodies,
    model,
    facilities,
    location: location(bodyRef),
    onadd,
    onclose,
  });
  return { onadd, onclose };
}

async function openTable(): Promise<HTMLElement> {
  await fireEvent.click(screen.getByRole('button', { name: 'Compare all' }));
  return screen.getByRole('dialog', { name: 'Compare all facilities' });
}

function shownIds(table: HTMLElement): string[] {
  return [
    ...table.querySelectorAll<HTMLElement>('tbody tr[data-facility-row]'),
  ].map((row) => row.dataset.facilityRow!);
}

function tableRow(table: HTMLElement, facilityId: string): HTMLElement {
  return table.querySelector<HTMLElement>(
    `tr[data-facility-row="${facilityId}"]`,
  )!;
}

function cell(row: HTMLElement, column: string): HTMLElement {
  return row.querySelector<HTMLElement>(`[data-column="${column}"]`)!;
}

function count(table: HTMLElement): string {
  return table.querySelector('[data-facility-count]')!.textContent!.trim();
}

function addable(table: HTMLElement): string[] {
  return [...table.querySelectorAll<HTMLElement>('[data-add-here]')].map(
    (button) => button.closest<HTMLElement>('tr')!.dataset.facilityRow!,
  );
}

const showModal = vi.fn(function (this: HTMLDialogElement) {
  this.open = true;
});
const close = vi.fn(function (this: HTMLDialogElement) {
  this.open = false;
});

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.mocked(evaluatePlanPreview).mockReset();
  // The picker's own cost previews are not what this is about.
  vi.mocked(evaluatePlanPreview).mockImplementation(
    () => new Promise(() => {}),
  );
  showModal.mockClear();
  close.mockClear();
  HTMLDialogElement.prototype.showModal = showModal;
  HTMLDialogElement.prototype.close = close;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).showModal;
  delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).close;
  document.body.style.overflow = '';
});

describe('opening and closing the table', () => {
  it('opens from Compare all, beside the picker’s Close, as a modal dialog with focus on its Close', async () => {
    show();
    const heading = screen
      .getByRole('heading', { name: /^Add a facility on/ })
      .closest('div')!;
    const compare = within(heading).getByRole('button', {
      name: 'Compare all',
    });
    expect(
      within(heading)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Compare all', 'Close']);
    // Its Close says, to a screen reader, what it closes.
    expect(
      within(heading).getByRole('button', { name: 'Close picker' }),
    ).toHaveTextContent(/^Close$/);
    expect(compare).toHaveAttribute('aria-haspopup', 'dialog');
    expect(compare).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('dialog')).toBeNull();

    const table = await openTable();
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(table.tagName).toBe('DIALOG');
    expect(compare).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() =>
      expect(
        within(table).getByRole('button', { name: 'Close' }),
      ).toHaveFocus(),
    );
    // The page behind does not scroll while it is open.
    expect(document.body.style.overflow).toBe('hidden');
  });

  it('closes with Escape, leaves the picker open, and gives focus back to Compare all', async () => {
    const { onclose, onadd } = show();
    const table = await openTable();
    await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(close).toHaveBeenCalledTimes(1);
    expect(table).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.getByRole('heading', { name: /^Add a facility on/ }),
    ).toBeInTheDocument();
    expect(onclose).not.toHaveBeenCalled();
    expect(onadd).not.toHaveBeenCalled();
    const compare = screen.getByRole('button', { name: 'Compare all' });
    expect(compare).toHaveFocus();
    expect(compare).toHaveAttribute('aria-expanded', 'false');
    expect(document.body.style.overflow).toBe('');
  });

  it('closes with its Close button the same way, and opens again afresh', async () => {
    show();
    let table = await openTable();
    await fireEvent.click(
      within(table).getByRole('button', { name: 'Orbital' }),
    );
    expect(count(table)).toBe('Showing 24 of 55');
    await fireEvent.click(within(table).getByRole('button', { name: 'Close' }));
    expect(table).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Compare all' })).toHaveFocus();
    table = await openTable();
    expect(count(table)).toBe('Showing 55 of 55');
  });

  it('closes when the browser asks it to (its cancel), as with Escape', async () => {
    show();
    const table = await openTable();
    const cancel = new Event('cancel', { cancelable: true });
    table.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    await waitFor(() => expect(table).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Compare all' })).toHaveFocus();
  });
});

describe('the table', () => {
  it('has a row for every facility of the catalogue, under labelled, sortable headings', async () => {
    show();
    const table = await openTable();
    expect(
      within(table).getByRole('table', {
        name: /^Every facility in Plan's catalogue, one row each/,
      }),
    ).toBeInTheDocument();
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent!.replace(/[▲▼]/g, '').trim()),
    ).toEqual([
      'Name',
      `Add on ${location(LANDABLE).name}`,
      'Where',
      'Tier',
      'Largest pad',
      'Economy',
      'Base cost',
      'Earns',
      'Security',
      'TechTech level',
      'Wealth',
      'Standard of living',
      'DevelopmentDevelopment level',
      'Needs first',
      'Unlocks',
    ]);
    // What a screen reader hears for the short headings.
    expect(
      within(table).getByRole('button', { name: 'Development level' }),
    ).toHaveAttribute('title', 'Sort by development level');
    // The column is the catalogue's price, and its heading says what the *
    // beside a port's price means.
    expect(
      within(table).getByRole('button', { name: 'Base cost' }),
    ).toHaveAttribute(
      'title',
      'Sort by base cost. A port marked * costs this as the first or second after the Primary Port, and more after that. The picker shows what it would cost in this plan.',
    );
    expect(shownIds(table).sort()).toEqual(
      facilities.map((item) => item.id).sort(),
    );
    expect(within(table).getAllByRole('rowheader')).toHaveLength(55);
    expect(count(table)).toBe('Showing 55 of 55');
    expect(table.querySelector('[data-facility-count]')).toHaveAttribute(
      'role',
      'status',
    );
  });

  it('says what each facility is, costs, earns and adds, in words, with blanks for nothing', async () => {
    show();
    const table = await openTable();
    const coriolis = tableRow(table, 'coriolis_station');
    expect(within(coriolis).getByRole('rowheader')).toHaveTextContent(
      'Coriolis',
    );
    expect(cell(coriolis, 'where')).toHaveTextContent('Orbital starport');
    expect(cell(coriolis, 'where')).toHaveAttribute(
      'title',
      'Orbital, not in an asteroid belt',
    );
    expect(cell(coriolis, 'tier')).toHaveTextContent('2');
    expect(cell(coriolis, 'pad')).toHaveTextContent('Large');
    expect(cell(coriolis, 'economy')).toHaveTextContent(
      "Takes the body's economies",
    );
    expect(
      cell(coriolis, 'economy').querySelector('.economy-square'),
    ).toHaveAttribute('aria-hidden', 'true');
    expect(cell(coriolis, 'costs')).toHaveTextContent(
      '\u22123 T2*, more after the first two ports',
    );
    expect(cell(coriolis, 'earns')).toHaveTextContent('+1 T3');
    expect(cell(coriolis, 'security')).toHaveTextContent('\u22122');
    expect(cell(coriolis, 'wealth')).toHaveTextContent('+3');

    const asteroid = tableRow(table, 'asteroid_base');
    expect(cell(asteroid, 'where')).toHaveTextContent(
      'Orbital starportring or belt',
    );

    const military = tableRow(table, 'orbital_installation_military');
    expect(within(military).getByRole('rowheader')).toHaveTextContent(
      'Military installation',
    );
    expect(cell(military, 'pad').textContent).toBe('');
    expect(cell(military, 'costs')).toHaveTextContent(/^\u22121 T2$/);
    expect(cell(military, 'security')).toHaveTextContent('+7');
    expect(cell(military, 'tech_level').textContent).toBe('');
    expect(cell(military, 'needs')).toHaveTextContent('Military settlement');
    const unlocks = cell(military, 'unlocks').querySelector('details')!;
    expect(unlocks.open).toBe(false);
    expect(unlocks.querySelector('summary')).toHaveTextContent(
      /^Military Hub, Shipyard at T1 surface ports/,
    );
    expect(
      within(unlocks).getByRole('list', {
        name: 'What Military installation unlocks',
        hidden: true,
      }),
    ).toHaveTextContent(
      'For the whole system: Military Hub, Shipyard at T1 surface ports, Outfitting at non-Military Outposts and non-Industrial T1 surface ports',
    );

    const comm = tableRow(table, 'orbital_installation_comm_station');
    expect(cell(comm, 'economy').textContent).toBe('');
    expect(cell(comm, 'unlocks').querySelector('summary')).toHaveTextContent(
      'Exploration Hub +1 more',
    );
    expect(cell(comm, 'unlocks').querySelectorAll('li')).toHaveLength(2);
  });
});

describe('the filters', () => {
  it('filters by where, tier and economy, alone and together, and counts what it shows', async () => {
    show();
    const table = await openTable();
    const where = within(table).getByRole('group', { name: 'Where' });
    const tier = within(table).getByRole('group', { name: 'Tier' });
    const economy = within(table).getByRole('combobox', { name: 'Economy' });
    expect(within(where).getByRole('button', { name: 'Both' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await fireEvent.click(
      within(where).getByRole('button', { name: 'Surface' }),
    );
    expect(
      within(where).getByRole('button', { name: 'Surface' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(count(table)).toBe('Showing 31 of 55');
    expect(
      shownIds(table).every((id) =>
        cell(tableRow(table, id), 'where').textContent!.startsWith('Surface'),
      ),
    ).toBe(true);

    await fireEvent.click(within(tier).getByRole('button', { name: 'Tier 2' }));
    expect(count(table)).toBe('Showing 19 of 55');
    expect(
      shownIds(table).every(
        (id) => cell(tableRow(table, id), 'tier').textContent === '2',
      ),
    ).toBe(true);

    expect(
      within(economy)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      'Any',
      'Agriculture',
      'Contraband',
      'Extraction',
      'High Tech',
      'Industrial',
      'Military',
      'Refinery',
      "Takes the body's economies",
      'Tourism',
      'No economy',
    ]);
    await fireEvent.change(economy, { target: { value: 'Tourism' } });
    expect(count(table)).toBe('Showing 4 of 55');
    expect(shownIds(table).sort()).toEqual([
      'surface_hub_exploration',
      'surface_settlement_tourism_t1_m',
      'surface_settlement_tourism_t1_s',
      'surface_settlement_tourism_t2_l',
    ]);

    // Orbital with the same tier and economy.
    await fireEvent.click(
      within(where).getByRole('button', { name: 'Orbital' }),
    );
    expect(shownIds(table)).toEqual([
      'orbital_installation_space_bar',
      'tourism_installation',
    ]);
    await fireEvent.click(within(tier).getByRole('button', { name: 'Tier 3' }));
    expect(count(table)).toBe('Showing 0 of 55');
    expect(table.querySelector('tbody')).toHaveTextContent(
      'No facilities match these filters.',
    );

    await fireEvent.click(within(tier).getByRole('button', { name: 'All' }));
    await fireEvent.click(within(where).getByRole('button', { name: 'Both' }));
    await fireEvent.change(economy, { target: { value: '' } });
    expect(count(table)).toBe('Showing 55 of 55');
  });

  it('searches names and kinds, with the other filters', async () => {
    show();
    const table = await openTable();
    const search = within(table).getByRole('searchbox', { name: 'Find' });
    await fireEvent.input(search, { target: { value: 'military' } });
    expect(count(table)).toBe('Showing 6 of 55');
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((th) => th.textContent),
    ).toEqual([
      'Military outpost',
      'Military installation',
      'Military T2 L',
      'Military T1 M',
      'Military T1 S',
      'Military hub',
    ]);
    await fireEvent.input(search, { target: { value: 'Settlement' } });
    const settlements = facilities.filter((item) =>
      item.id.startsWith('surface_settlement_'),
    );
    expect(shownIds(table).sort()).toEqual(
      settlements.map((item) => item.id).sort(),
    );
    expect(count(table)).toBe(`Showing ${settlements.length} of 55`);
    await fireEvent.click(
      within(table).getByRole('button', { name: 'Tier 1' }),
    );
    expect(shownIds(table).sort()).toEqual(
      settlements
        .filter((item) => item.tier === 1)
        .map((item) => item.id)
        .sort(),
    );
  });
});

describe('sorting', () => {
  const rows = facilityTableRows(facilities);

  function header(table: HTMLElement, name: string): HTMLElement {
    return within(table)
      .getByRole('button', { name })
      .closest<HTMLElement>('th')!;
  }

  it('opens sorted by kind, as the picker lists them, and says so', async () => {
    show();
    const table = await openTable();
    expect(header(table, 'Where')).toHaveAttribute('aria-sort', 'ascending');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .filter((th) => th.hasAttribute('aria-sort')),
    ).toHaveLength(1);
    expect(shownIds(table)).toEqual(
      sortFacilityRows(rows, { key: 'where', descending: false }).map(
        (row) => row.facility.id,
      ),
    );
    expect(shownIds(table).slice(0, 5)).toEqual([
      'dodecahedron_t3',
      'ocellus_station',
      'orbis_t3',
      'coriolis_station',
      'asteroid_base',
    ]);
  });

  it.each([
    ['Name', 'name'],
    ['Tier', 'tier'],
    ['Largest pad', 'pad'],
    ['Economy', 'economy'],
    ['Base cost', 'costs'],
    ['Earns', 'earns'],
    ['Standard of living', 'standard_of_living'],
    ['Needs first', 'needs'],
    ['Unlocks', 'unlocks'],
  ] as [string, FacilitySortKey][])(
    'sorts by %s from its heading, and the other way the second time',
    async (name, key) => {
      show();
      const table = await openTable();
      const ascending = sortFacilityRows(rows, { key, descending: false }).map(
        (row) => row.facility.id,
      );
      await fireEvent.click(within(table).getByRole('button', { name }));
      expect(header(table, name)).toHaveAttribute('aria-sort', 'ascending');
      expect(header(table, name)).toHaveTextContent('▲');
      expect(header(table, 'Where')).not.toHaveAttribute('aria-sort');
      expect(shownIds(table)).toEqual(ascending);
      await fireEvent.click(within(table).getByRole('button', { name }));
      expect(header(table, name)).toHaveAttribute('aria-sort', 'descending');
      expect(header(table, name)).toHaveTextContent('▼');
      expect(shownIds(table)).toEqual([...ascending].reverse());
    },
  );

  it('puts what it shows in order: names A to Z, numbers from the lowest', async () => {
    show();
    const table = await openTable();
    await fireEvent.click(within(table).getByRole('button', { name: 'Name' }));
    const names = within(table)
      .getAllByRole('rowheader')
      .map((th) => th.textContent!);
    expect(names).toEqual(
      [...names].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    );
    await fireEvent.click(within(table).getByRole('button', { name: 'Tier' }));
    const tiers = shownIds(table).map((id) =>
      Number(cell(tableRow(table, id), 'tier').textContent),
    );
    expect(tiers).toEqual([...tiers].sort((a, b) => a - b));
    const security = within(table).getByRole('button', { name: 'Security' });
    await fireEvent.click(security);
    await fireEvent.click(security);
    const figures = shownIds(table).map((id) =>
      Number(
        (cell(tableRow(table, id), 'security').textContent || '0').replace(
          '\u2212',
          '-',
        ),
      ),
    );
    expect(figures[0]).toBe(10);
    expect(figures).toEqual([...figures].sort((a, b) => b - a));
  });

  it('keeps the sort while filtering', async () => {
    show();
    const table = await openTable();
    const costs = within(table).getByRole('button', { name: 'Base cost' });
    await fireEvent.click(costs);
    await fireEvent.click(costs);
    await fireEvent.click(
      within(table).getByRole('button', { name: 'Orbital' }),
    );
    expect(shownIds(table).slice(0, 3)).toEqual([
      'orbis_t3',
      'ocellus_station',
      'dodecahedron_t3',
    ]);
    expect(header(table, 'Base cost')).toHaveAttribute(
      'aria-sort',
      'descending',
    );
  });
});

describe('Add here', () => {
  it('is offered only on facilities that fit the body the picker is open for', async () => {
    for (const ref of [LANDABLE, RINGED, BELT]) {
      show(ref);
      const table = await openTable();
      const fitting = facilities
        .filter((facility) => facilityFitsLocation(facility, location(ref)))
        .map((facility) => facility.id);
      expect(addable(table).sort(), ref).toEqual(fitting.sort());
      cleanup();
    }
  });

  it('offers no surface facility on a body that cannot be landed on, and only the asteroid base in a belt', async () => {
    show(RINGED);
    let table = await openTable();
    expect(addable(table)).toContain('asteroid_base');
    expect(addable(table)).toContain('coriolis_station');
    expect(addable(table).some((id) => id.startsWith('surface_'))).toBe(false);
    expect(addable(table)).not.toContain('planetary_port');
    cleanup();
    show(BELT);
    table = await openTable();
    expect(addable(table)).toEqual(['asteroid_base']);
    cleanup();
    show(LANDABLE);
    table = await openTable();
    expect(addable(table)).not.toContain('asteroid_base');
    expect(addable(table)).toContain('planetary_port');
  });

  it('offers only ports while the plan has no Primary Port', async () => {
    show(LANDABLE, plan([]));
    const table = await openTable();
    const ports = facilities
      .filter(
        (facility) =>
          facility.is_port &&
          facilityFitsLocation(facility, location(LANDABLE)),
      )
      .map((facility) => facility.id);
    expect(addable(table).sort()).toEqual(ports.sort());
  });

  it("adds through the picker's own add, closing the table first", async () => {
    const { onadd, onclose } = show();
    const table = await openTable();
    const add = within(
      tableRow(table, 'orbital_installation_space_farm'),
    ).getByRole('button', { name: 'Add here: Space Farm' });
    await fireEvent.click(add);
    expect(close).toHaveBeenCalledTimes(1);
    expect(onadd).toHaveBeenCalledTimes(1);
    expect(onadd).toHaveBeenCalledWith(
      facilities.find((item) => item.id === 'orbital_installation_space_farm'),
    );
    expect(onclose).not.toHaveBeenCalled();
    expect(table).not.toBeInTheDocument();
  });

  it('is not offered where the table is opened without a body', () => {
    render(FacilityTable, { facilities, onclose: vi.fn() });
    const table = screen.getByRole('dialog', {
      name: 'Compare all facilities',
    });
    expect(addable(table)).toEqual([]);
    expect(within(table).getAllByRole('columnheader')).toHaveLength(14);
  });
});

describe('the table in System layout', () => {
  function showSystem(onadd = vi.fn()) {
    render(SystemPane, {
      bodies,
      model: plan(),
      systemName: real.system_name,
      facilities,
      evaluation: null,
      selectedBody: null,
      stale: false,
      onselectbody: vi.fn(),
      onselectsite: vi.fn(),
      onslot: vi.fn(),
      onadd,
    });
    return onadd;
  }

  function plus(): HTMLElement {
    return screen.getByRole('button', {
      name: `Add a build on ${location(LANDABLE).name}`,
    });
  }

  async function openPicker(): Promise<HTMLElement> {
    plus().focus();
    await fireEvent.click(plus());
    return screen.getByRole('dialog', {
      name: `Add a facility on ${location(LANDABLE).name}`,
    });
  }

  it(
    'takes Escape first, so the picker under it stays open until a second Escape',
    async () => {
      showSystem();
      const picker = await openPicker();
      const table = await openTable();
      await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(table).not.toBeInTheDocument();
      expect(picker).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Compare all' })).toHaveFocus();
      await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(picker).not.toBeInTheDocument();
      expect(plus()).toHaveFocus();
    },
    HEAVY,
  );

  it(
    'does not close the picker when the table is used',
    async () => {
      showSystem();
      const picker = await openPicker();
      const table = await openTable();
      await fireEvent.click(
        within(table).getByRole('button', { name: 'Tier 1' }),
      );
      await fireEvent.click(table);
      expect(table).toBeInTheDocument();
      expect(picker).toBeInTheDocument();
    },
    HEAVY,
  );

  it(
    'adds on the body the picker is for, closes the picker and says so, as Add to plan does',
    async () => {
      const onadd = showSystem();
      await openPicker();
      const table = await openTable();
      await fireEvent.click(
        within(tableRow(table, 'orbital_installation_space_farm')).getByRole(
          'button',
          { name: 'Add here: Space Farm' },
        ),
      );
      // With no layout: the table has none to choose.
      expect(onadd).toHaveBeenCalledWith(
        facilities.find(
          (item) => item.id === 'orbital_installation_space_farm',
        ),
        LANDABLE,
        undefined,
      );
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() =>
        expect(
          document.querySelector('[data-plan-addition]'),
        ).toHaveTextContent(
          `Space Farm added to plan on ${location(LANDABLE).name}.`,
        ),
      );
      expect(plus()).toHaveFocus();
    },
    HEAVY,
  );
});

describe('accessibility', () => {
  it(
    'has no axe violations with the table open, filtered and an unlock shown',
    async () => {
      show();
      const table = await openTable();
      await fireEvent.click(
        within(table).getByRole('button', { name: 'Surface' }),
      );
      const details = tableRow(table, 'surface_hub_exploration').querySelector(
        'details',
      )!;
      details.open = true;
      expect(await axe.run(document.body)).toHaveProperty('violations', []);
    },
    HEAVY,
  );
});
