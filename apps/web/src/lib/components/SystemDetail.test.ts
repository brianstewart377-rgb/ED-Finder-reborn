import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tick } from 'svelte';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import {
  ApiError,
  getSystem,
  getSystemEconomies,
  getSystemFactions,
  getSystemPorts,
  listV3PlanBodies,
  systemDetailFromV3,
  type SystemEconomies,
  type SystemPorts,
} from '$lib/api/client';
import { queryClient, queryKeys } from '$lib/api/query';
import {
  referenceSystemDetail,
  v3Body,
  v3Ring,
  v3Station,
  v3System,
} from '$lib/api/v3-system-fixtures';
import { parseId64 } from '$lib/domain/id64';
import { recordedSystemEconomies } from '$lib/features/explore/economy-fixtures';
import nobodyLivesThere from '../../../cypress/fixtures/journeys/lp-634-1/factions.json';
import warFactions from '../../../cypress/fixtures/journeys/factions/hr-5295.json';
import told from '../../../cypress/fixtures/journeys/ports/system-ports.json';
import { detailOf } from '$lib/system-map/recorded-systems';
import SystemDetailTestHost from './SystemDetailTestHost.svelte';

vi.mock('$lib/api/client', async (loadOriginal) => {
  const original = await loadOriginal<typeof import('$lib/api/client')>();
  return {
    ...original,
    getSystem: vi.fn(),
    getSystemEconomies: vi.fn(),
    getSystemFactions: vi.fn(),
    getSystemPorts: vi.fn(),
    listV3PlanBodies: vi.fn(),
  };
});

const mockedGetSystem = vi.mocked(getSystem);
const mockedGetEconomies = vi.mocked(getSystemEconomies);
const mockedGetFactions = vi.mocked(getSystemFactions);
const mockedListPlanBodies = vi.mocked(listV3PlanBodies);

// As the live site answered (the table has its own tests:
// SystemEconomies.test.ts).
const solEconomies = () => recordedSystemEconomies('sol-economies.json');
const lp6341Economies = () =>
  recordedSystemEconomies('lp-634-1/economies.json');

/** The System Map's drawing of one body, found by its catalogue key. */
function mapBody(container: HTMLElement, bodyKey: string): Element | null {
  return container.querySelector(`.sm-body[data-body-key="${bodyKey}"]`);
}

/**
 * Records every time any body on the System Map or in the body list is shown
 * as chosen, from now until `stop()`: a stale choice shown for even one
 * render is caught, not only the state at the end.
 */
function watchChoices(container: HTMLElement): {
  seen: string[];
  stop: () => void;
} {
  const seen: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const element = record.target as Element;
      if (element.getAttribute('aria-pressed') === 'true')
        seen.push(
          element.getAttribute('data-body-key') ??
            element.textContent?.trim() ??
            '',
        );
    }
  });
  observer.observe(container, {
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-pressed'],
  });
  return { seen, stop: () => observer.disconnect() };
}

/** Each child element's text, whitespace-normalised: one entry per column. */
const partsOf = (element: HTMLElement): string[] =>
  [...element.children].map(
    (child) => child.textContent?.replace(/\s+/gu, ' ').trim() ?? '',
  );

function detailValue(term: string): string | null {
  const dt = screen.getByText(term, { selector: 'dt' });
  return dt.parentElement?.querySelector('dd')?.textContent?.trim() ?? null;
}

async function openTab(
  name: 'Overview' | 'Bodies' | 'Stations' | 'Factions',
): Promise<HTMLElement> {
  const tab = await screen.findByRole('tab', { name });
  await fireEvent.click(tab);
  return screen.getByRole('tabpanel', { name });
}

async function openSources(): Promise<HTMLElement> {
  await fireEvent.click(
    await screen.findByRole('button', { name: 'How old is this?' }),
  );
  return screen.findByRole('dialog', { name: 'How old is this?' });
}

function sourceRow(dialog: HTMLElement, product: string): HTMLElement {
  const row = dialog.querySelector(`[data-source-product="${product}"]`);
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

describe('shared system detail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    mockedGetEconomies.mockResolvedValue(solEconomies());
    mockedGetFactions.mockResolvedValue(nobodyLivesThere);
    // The builder's list of bodies is not part of these tests unless one
    // gives it: without it the System Map is drawn from the catalogue alone.
    mockedListPlanBodies.mockRejectedValue(new Error('not in this test'));
    // Without it the Stations tab has what the catalogue says.
    vi.mocked(getSystemPorts).mockRejectedValue(new Error('not in this test'));
    // The System Map measures its stage with a ResizeObserver, which jsdom
    // lacks; stub it as ExploreWorkspace.test.ts does.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
        unobserve = vi.fn();
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('links the four tasks to mounted panels and keeps only the active task keyboard-accessible', async () => {
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });

    const tablist = await screen.findByRole('tablist', {
      name: 'System sections',
    });
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      'Overview',
      'Bodies',
      'Stations',
      'Factions',
    ]);
    for (const [index, tab] of tabs.entries()) {
      const panel = document.getElementById(tab.getAttribute('aria-controls')!);
      expect(panel).toHaveAttribute('role', 'tabpanel');
      expect(panel).toHaveAttribute('aria-labelledby', tab.id);
      expect(tab).toHaveAttribute('aria-selected', String(index === 0));
      expect(tab).toHaveAttribute('tabindex', index === 0 ? '0' : '-1');
      if (index === 0) {
        expect(panel).toBeVisible();
        expect(panel).toHaveProperty('inert', false);
      } else {
        expect(panel).toHaveAttribute('hidden');
        expect(panel).toHaveProperty('inert', true);
      }
    }
    const overview = screen.getByRole('tabpanel', { name: 'Overview' });
    expect(within(overview).getByText('Planets and moons')).toBeVisible();
    expect(
      await within(overview).findByRole('table', {
        name: 'Where to build what',
      }),
    ).toBeVisible();
    expect(
      within(overview).getByRole('button', { name: 'How old is this?' }),
    ).toBeVisible();
    expect(screen.queryByRole('list', { name: 'System bodies' })).toBeNull();

    const bodies = await openTab('Bodies');
    expect(
      within(bodies).getByRole('list', { name: 'System bodies' }),
    ).toBeVisible();
    // Its heading is for screen readers: the tab says what it is, and the
    // room is the map's. The number of bodies is beside the list.
    expect(
      within(bodies).getByRole('heading', { level: 2, name: 'System map' }),
    ).toHaveClass('system-map-title');
    expect(within(bodies).getByText(/bodies\. Select one/u)).toBeVisible();
    // The key is folded away under the map until it is asked for.
    const key = within(bodies).getByText(
      'What the marks mean, and where the layout comes from',
    );
    expect(key).toBeVisible();
    expect(
      within(bodies).getByRole('complementary', {
        name: 'System map legend',
        hidden: true,
      }),
    ).not.toBeVisible();
    await fireEvent.click(key);
    const legend = within(bodies).getByRole('complementary', {
      name: 'System map legend',
    });
    expect(legend).toBeVisible();
    // The "not to scale" note is in the key, not above the map.
    expect(legend).toHaveTextContent('sizes are for reading, not to scale');
    expect(overview).toHaveAttribute('hidden');
    expect(overview).toHaveProperty('inert', true);
    const stations = await openTab('Stations');
    expect(within(stations).getByText('Reference Port')).toBeVisible();
    expect(screen.getAllByRole('tabpanel', { hidden: true })).toHaveLength(4);
  });

  it('fits the map to the Bodies tab, which is as tall as the window below its tabs', async () => {
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    const window_ = { width: window.innerWidth, height: window.innerHeight };
    const size = (width: number, height: number) => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: width,
      });
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: height,
      });
      window.dispatchEvent(new Event('resize'));
    };
    try {
      size(1754, 934);
      render(SystemDetailTestHost, {
        props: { id64: parseId64('10477373803') },
      });
      const bodies = await openTab('Bodies');
      expect(bodies).toHaveClass('bodies-tab');
      const section = bodies.querySelector<HTMLElement>('.system-map-panel')!;
      const stage = bodies.querySelector<HTMLElement>('.system-map-stage')!;
      // The tab 846 pixels tall from 225 down (a window 934 tall, scrolled
      // to the tabs); the map's buttons take it to 360, and the key under
      // the map ends 35 pixels below it.
      const tall = (pixels: number) => {
        bodies.style.minHeight = `${pixels}px`;
      };
      tall(846);
      vi.spyOn(bodies, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: 98, y: 225, width: 1600, height: 846 }),
      );
      vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: 98, y: 360, width: 1210, height: 405 }),
      );
      vi.spyOn(section, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: 98, y: 235, width: 1600, height: 565 }),
      );
      const height = () =>
        section.style.getPropertyValue('--system-map-height');
      size(1754, 934);
      // 846, less the 135 above the map and the 35 below it: 676, where it
      // was 405.
      await waitFor(() => expect(height()).toBe('676px'));
      // A shorter tab: never less than 22rem.
      tall(400);
      size(1754, 500);
      await waitFor(() => expect(height()).toBe('352px'));
      // With the key open, the map keeps its height.
      tall(846);
      bodies.querySelector<HTMLDetailsElement>('.system-map-key')!.open = true;
      size(1754, 934);
      expect(height()).toBe('352px');
      bodies.querySelector<HTMLDetailsElement>('.system-map-key')!.open = false;
      size(1754, 934);
      await waitFor(() => expect(height()).toBe('676px'));
      // Where the list goes under the map, the map keeps its own height.
      size(900, 934);
      await waitFor(() => expect(height()).toBe(''));
    } finally {
      size(window_.width, window_.height);
    }
  });

  it('shows a body picked from the list where its details are above the list', async () => {
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    const width = window.innerWidth;
    const shown = vi.fn();
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = shown;
    const pick = async (at: number) => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: at,
      });
      shown.mockClear();
      const bodies = screen.getByRole('tabpanel', { name: 'Bodies' });
      await fireEvent.click(
        within(bodies).getByRole('button', {
          name: 'Reference System 3 Planet',
        }),
      );
      await tick();
      return within(bodies).getByRole('article');
    };
    try {
      render(SystemDetailTestHost, {
        props: { id64: parseId64('10477373803') },
      });
      await openTab('Bodies');
      // Beside the map they are in view already.
      await pick(1754);
      expect(shown).not.toHaveBeenCalled();
      const card = await pick(390);
      await waitFor(() => expect(shown.mock.contexts).toEqual([card]));
    } finally {
      Element.prototype.scrollIntoView = before;
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: width,
      });
    }
  });

  it('automatically activates arrow, Home and End navigation with roving focus and wraparound', async () => {
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    const overview = await screen.findByRole('tab', { name: 'Overview' });
    overview.focus();
    for (const [key, name] of [
      ['ArrowRight', 'Bodies'],
      ['ArrowRight', 'Stations'],
      ['ArrowRight', 'Factions'],
      ['ArrowRight', 'Overview'],
      ['ArrowLeft', 'Factions'],
      ['Home', 'Overview'],
      ['End', 'Factions'],
    ] as const) {
      await fireEvent.keyDown(document.activeElement!, { key });
      const active = screen.getByRole('tab', { name });
      expect(active).toHaveFocus();
      expect(active).toHaveAttribute('aria-selected', 'true');
      expect(active).toHaveAttribute('tabindex', '0');
      expect(
        screen.getAllByRole('tab').filter((tab) => tab.tabIndex === 0),
      ).toEqual([active]);
      expect(screen.getByRole('tabpanel', { name })).toBeVisible();
    }
    await fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(screen.getByRole('tab', { name: 'Factions' })).toHaveFocus();
  });

  it('retains body selection and sources state without refetching on tab switches', async () => {
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    await screen.findByRole('table', { name: 'Where to build what' });
    const sources = await openSources();
    expect(sources).toHaveFocus();
    const bodies = await openTab('Bodies');
    expect(
      screen.queryByRole('dialog', { name: 'How old is this?' }),
    ).toBeNull();
    expect(screen.getByRole('tab', { name: 'Bodies' })).toHaveFocus();
    const body = within(bodies).getByRole('button', {
      name: 'Reference System 3 Planet',
    });
    await fireEvent.click(body);
    const selectedCard = within(bodies).getByRole('article');
    expect(selectedCard).toHaveAttribute('data-selected-body-id', '3');
    await openTab('Stations');
    await openTab('Overview');
    expect(
      await screen.findByRole('dialog', { name: 'How old is this?' }),
    ).toBeVisible();
    await openTab('Bodies');
    expect(within(bodies).getByRole('article')).toBe(selectedCard);
    expect(body).toHaveAttribute('aria-pressed', 'true');
    expect(selectedCard).toBeVisible();
    await openTab('Stations');
    expect(mockedGetSystem).toHaveBeenCalledTimes(1);
    expect(mockedGetEconomies).toHaveBeenCalledTimes(1);
  });

  it('says who runs it on the Overview, as the way to the Factions tab', async () => {
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    mockedGetFactions.mockResolvedValue(warFactions);
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    const ruler = await screen.findByRole('button', {
      name: 'Mako Militia, 39.9%',
    });
    expect(ruler.closest('[role="tabpanel"]')).toBe(
      screen.getByRole('tabpanel', { name: 'Overview' }),
    );
    await fireEvent.click(ruler);
    const tab = screen.getByRole('tab', { name: 'Factions' });
    expect(tab).toHaveFocus();
    expect(tab).toHaveAttribute('aria-selected', 'true');
    const panel = screen.getByRole('tabpanel', { name: 'Factions' });
    expect(within(panel).getByText('Run by')).toBeVisible();
    // One question for both.
    expect(mockedGetFactions).toHaveBeenCalledTimes(1);
  });

  it('has no line for who runs a system that nobody lives in', async () => {
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    await openTab('Factions');
    expect(await screen.findByText(/Nobody lives here yet/u)).toBeVisible();
    expect(screen.queryByText('Run by')).toBeNull();
  });

  it.each(['Overview', 'Bodies', 'Stations', 'Factions'] as const)(
    'has no axe violations on the %s task',
    async (name) => {
      mockedGetSystem.mockResolvedValue(referenceSystemDetail());
      const { container } = render(SystemDetailTestHost, {
        props: { id64: parseId64('10477373803') },
      });
      await screen.findByRole('table', { name: 'Where to build what' });
      await openTab(name);
      const result = await axe.run(container, {
        rules: {
          'color-contrast': { enabled: false },
          region: { enabled: false },
        },
      });
      expect(result.violations).toEqual([]);
    },
  );

  it('moves focus out of a panel hidden by an external tab change', async () => {
    const id64 = parseId64('10477373803');
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    const view = render(SystemDetailTestHost, {
      props: { id64, tab: 'bodies' },
    });
    const body = await screen.findByRole('button', {
      name: 'Reference System 3 Planet',
    });
    body.focus();
    expect(body).toHaveFocus();
    await view.rerender({ id64, tab: 'stations' });
    expect(screen.getByRole('tab', { name: 'Stations' })).toHaveFocus();
    expect(body.closest('[role="tabpanel"]')).toHaveAttribute('hidden');
    expect(body).not.toHaveFocus();
  });

  it('renders V3 canonical fields with an exact unsafe id64', async () => {
    const id64 = parseId64('9007199254740993');
    mockedGetSystem.mockResolvedValue(
      referenceSystemDetail({
        id64: '9007199254740993',
        name: 'V3 Lossless Reach',
      }),
    );

    const { container } = render(SystemDetailTestHost, { props: { id64 } });

    expect(
      await screen.findByRole('heading', { name: 'V3 Lossless Reach' }),
    ).toBeInTheDocument();
    expect(screen.getByText('9007199254740993')).toBeInTheDocument();
    // How far it is, with its place behind it; what stands above is not said
    // again here.
    const far = screen.getByRole('button', { name: 'From Sol' });
    expect(far.closest('div')).toHaveTextContent('3.7 ly');
    await fireEvent.click(far);
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Its place on the galaxy map: 1.00, 2.00, 3.00 ly.',
    );
    await fireEvent.click(far);
    expect(screen.queryByText('Main star', { selector: 'dt' })).toBeNull();
    expect(screen.queryByText('Bodies', { selector: 'dt' })).toBeNull();
    expect(detailValue('Stations')).toBe('1');
    expect(detailValue('Updated')).not.toBeNull();
    // The facts that decide lead the Overview, then the economies; no
    // placeholder rows remain.
    const overview = screen.getByRole('tabpanel', { name: 'Overview' });
    expect(overview.children[0]).toHaveAttribute('data-system-glance');
    // Then the economies. What stands at the side is a column of its own.
    const [, side, next] = overview.children;
    expect(side).toHaveClass('beside');
    expect(next).toHaveClass('system-economies');
    expect(overview).not.toHaveTextContent('Not integrated yet');
    expect(
      screen.queryByText('Development fit', { selector: 'dt' }),
    ).toBeNull();
    expect(container.textContent).not.toMatch(/undefined|null|NaN/u);
  });

  it('labels a system that is no longer current in the catalogue', async () => {
    mockedGetSystem.mockResolvedValue(
      referenceSystemDetail({ lifecycle_state: 'RETIRED' }),
    );
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    await screen.findByRole('heading', { name: 'Reference System' });
    expect(detailValue('In the galaxy data')).toBe(
      'No longer: it was taken out',
    );
  });

  it('shows exactly the sources used with their own known dates and generation identities', async () => {
    const detail = referenceSystemDetail();
    const latestObserved = '2026-10-31T16:20:00Z';
    mockedGetSystem.mockResolvedValue({
      ...detail,
      canonicalGenerationId: 'canonical-generation-id',
      canonicalGenerationLabel: 'canonical-november',
      stations: [
        {
          ...detail.stations[0]!,
          lastObservedAt: latestObserved,
          economies: [
            {
              economy: 'extraction',
              weight: null,
              isPrimary: true,
              isSecondary: false,
            },
          ],
        },
        {
          ...detail.stations[0]!,
          stationKey: '128000001',
          name: 'Older Port',
          lastObservedAt: '2026-10-30T12:00:00Z',
        },
      ],
    });
    render(SystemDetailTestHost, { props: { id64: detail.id64 } });
    await screen.findByRole('table', { name: 'Where to build what' });
    const dialog = await openSources();

    expect(
      [...dialog.querySelectorAll('[data-source-product]')].map((row) =>
        row.getAttribute('data-source-product'),
      ),
    ).toEqual([
      'canonical',
      'body-scans',
      'find-facts',
      'station-observations',
    ]);
    // The day each is from, and no more words than that needs. Which copy of
    // the galaxy and which rulebook is for whoever looks for a fault.
    const canonical = sourceRow(dialog, 'canonical');
    expect(canonical).toHaveTextContent('Somebody was last here');
    expect(canonical).toHaveAttribute('data-generation', 'canonical-november');
    expect(canonical.querySelector('time')).toHaveAttribute(
      'datetime',
      detail.sourceUpdatedAt,
    );
    expect(canonical.querySelector('time')).toHaveTextContent(
      /^\d+ \p{L}+ \d{4}, .+ ago$/u,
    );
    const facts = sourceRow(dialog, 'find-facts');
    const { facts: fill } = solEconomies().context;
    expect(facts.querySelector('time')).toHaveAttribute(
      'datetime',
      fill.finished_at,
    );
    expect(facts).toHaveAttribute('data-rulebook', fill.version);
    const observations = sourceRow(dialog, 'station-observations');
    expect(observations.querySelector('time')).toHaveAttribute(
      'datetime',
      latestObserved,
    );
    expect(observations).toHaveTextContent('The others can be older.');
    expect(dialog).not.toHaveTextContent(fill.version);
    expect(dialog).not.toHaveTextContent('canonical-generation-id');
    // Opening provenance reuses the detail and economies already on screen.
    expect(mockedGetSystem).toHaveBeenCalledTimes(1);
    expect(mockedGetEconomies).toHaveBeenCalledTimes(1);
  });

  it.each(['no stations', 'fleet carriers only'] as const)(
    'omits station observations when the page uses no station economies: %s',
    async (scenario) => {
      const detail = referenceSystemDetail();
      mockedGetSystem.mockResolvedValue({
        ...detail,
        stations:
          scenario === 'no stations'
            ? []
            : [{ ...detail.stations[0]!, stationType: 'fleet_carrier' }],
      });
      render(SystemDetailTestHost, { props: { id64: detail.id64 } });
      const dialog = await openSources();
      expect(
        [...dialog.querySelectorAll('[data-source-product]')].map((row) =>
          row.getAttribute('data-source-product'),
        ),
      ).toEqual(['canonical', 'body-scans', 'find-facts']);
    },
  );

  it('gives the age of the scans as their own, and not as the last visit', async () => {
    const detail = referenceSystemDetail();
    const [body] = detail.bodies;
    const scanned = (sourceUpdatedAt: string | null, bodyType = 'planet') => ({
      ...body!,
      bodyKey: String(sourceUpdatedAt),
      bodyType,
      sourceUpdatedAt,
    });
    mockedGetSystem.mockResolvedValue({
      ...detail,
      sourceUpdatedAt: '2026-09-22T23:12:30Z',
      bodies: [
        scanned('2026-09-22T23:12:04Z', 'star'),
        scanned('2021-08-31T17:21:19Z'),
        scanned('2024-07-07T09:19:14Z'),
        // An empty point two bodies circle is no scan of a body.
        scanned('2019-01-01T00:00:00Z', 'barycentre'),
      ],
    });
    render(SystemDetailTestHost, { props: { id64: detail.id64 } });
    const dialog = await openSources();
    expect(sourceRow(dialog, 'canonical')).toHaveTextContent(
      '22 September 2026',
    );
    const scans = sourceRow(dialog, 'body-scans');
    expect(scans).toHaveTextContent('31 August 2021 to 22 September 2026');
    expect(scans).not.toHaveTextContent('2019');
  });

  it('says how it knows that a planet with an old scan can be landed on', async () => {
    const detail = referenceSystemDetail();
    const planet = detail.bodies.findLast(
      (body) => body.bodyType === 'planet',
    )!;
    mockedGetSystem.mockResolvedValue({
      ...detail,
      bodies: detail.bodies.map((body) =>
        body === planet
          ? {
              ...body,
              isLandable: true,
              landableByTodaysRules: true,
              sourceUpdatedAt: '2021-08-31T17:21:19Z',
            }
          : body,
      ),
    });
    render(SystemDetailTestHost, { props: { id64: detail.id64 } });
    await openTab('Bodies');
    await fireEvent.click(
      within(screen.getByRole('list', { name: 'System bodies' })).getByRole(
        'button',
        { name: new RegExp(planet.name, 'u') },
      ),
    );
    const word = screen.getByRole('button', { name: 'Landable' });
    expect(word.closest('dt')!.nextElementSibling).toHaveTextContent(
      'Yes, by today’s rules. Last scanned in 2021.',
    );
  });

  it('says that a day is not known, and makes none up', async () => {
    mockedGetSystem.mockResolvedValue(
      referenceSystemDetail({ source_updated_at: null }),
    );
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    const dialog = await openSources();
    for (const product of ['canonical', 'station-observations']) {
      const row = sourceRow(dialog, product);
      expect(
        row.querySelector('[data-availability="unknown"]'),
        product,
      ).toHaveTextContent('Not known');
      expect(row.querySelector('time'), product).toBeNull();
    }
  });

  it('keeps returned station economies available without inventing an observation date', async () => {
    const detail = referenceSystemDetail();
    mockedGetSystem.mockResolvedValue({
      ...detail,
      stations: [
        {
          ...detail.stations[0]!,
          economies: [
            {
              economy: 'extraction',
              weight: null,
              isPrimary: true,
              isSecondary: false,
            },
          ],
        },
      ],
    });
    render(SystemDetailTestHost, { props: { id64: detail.id64 } });
    const observations = sourceRow(await openSources(), 'station-observations');
    expect(observations).toHaveTextContent('Not known');
    expect(observations.querySelector('time')).toBeNull();
    await openTab('Stations');
    expect(screen.getByText('Extraction (primary)')).toBeVisible();
  });

  it('marks a system Find keeps no facts for not worked out, without inventing numbers or offering to try again', async () => {
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    mockedGetEconomies.mockRejectedValueOnce(
      new ApiError(404, '/api/find/economy/system/10477373803', {}),
    );
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    await screen.findByText(
      /Find keeps its facts only for systems within 500 ly of an inhabited system, and has none for this one\./u,
    );
    const facts = sourceRow(await openSources(), 'find-facts');
    expect(facts.querySelector('[data-unavailable-fields]')).toHaveAttribute(
      'data-availability',
      'unknown',
    );
    expect(facts).toHaveTextContent('nobody lives within 500 ly');
    expect(within(facts).queryByRole('button')).toBeNull();
    expect(
      screen.queryByRole('table', { name: 'Where to build what' }),
    ).toBeNull();
    expect(mockedGetEconomies).toHaveBeenCalledTimes(1);
  });

  it('retries the economies once from the pop-out when they could not be read', async () => {
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    mockedGetEconomies
      .mockRejectedValueOnce(
        new ApiError(503, '/api/find/economy/system/10477373803', {}),
      )
      .mockRejectedValueOnce(
        new ApiError(503, '/api/find/economy/system/10477373803', {}),
      );
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    await screen.findByText(
      'Its economies could not be loaded.',
      {},
      { timeout: 3_000 },
    );
    const dialog = await openSources();
    const facts = sourceRow(dialog, 'find-facts');
    expect(facts.querySelector('[data-unavailable-fields]')).toHaveAttribute(
      'data-availability',
      'unavailable',
    );
    expect(facts).toHaveTextContent('It could not be read just now.');
    const callsBeforeRetry = mockedGetEconomies.mock.calls.length;

    await fireEvent.click(
      within(facts).getByRole('button', { name: 'Try again' }),
    );

    await waitFor(() =>
      expect(facts).toHaveAttribute(
        'data-rulebook',
        solEconomies().context.facts.version,
      ),
    );
    expect(facts.querySelector('time')).not.toBeNull();
    expect(within(facts).queryByRole('button')).toBeNull();
    expect(mockedGetEconomies).toHaveBeenCalledTimes(callsBeforeRetry + 1);
    expect(mockedGetSystem).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByRole('table', { name: 'Where to build what' }),
    ).toBeInTheDocument();
  });

  it.each(['Escape', 'Close', 'outside', 'trigger'] as const)(
    'opens a non-modal sources dialog and closes on %s with focus restored',
    async (method) => {
      mockedGetSystem.mockResolvedValue(referenceSystemDetail());
      render(SystemDetailTestHost, {
        props: { id64: parseId64('10477373803') },
      });
      const trigger = await screen.findByRole('button', {
        name: 'How old is this?',
      });
      trigger.focus();
      const dialog = await openSources();
      expect(dialog).toHaveAttribute('aria-modal', 'false');
      expect(dialog).toHaveFocus();
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
      if (method === 'Escape')
        await fireEvent.keyDown(window, { key: 'Escape' });
      else if (method === 'Close')
        await fireEvent.click(
          within(dialog).getByRole('button', { name: 'Close' }),
        );
      else if (method === 'outside') await fireEvent.click(document.body);
      else await fireEvent.click(trigger);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(trigger).toHaveFocus();
    },
  );

  it('has no axe violations with How old is this? open', async () => {
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    await screen.findByRole('table', { name: 'Where to build what' });
    const dialog = await openSources();
    const result = await axe.run(dialog, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });

  it('allows focus to leave the non-modal pop-out and still handles Escape first', async () => {
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    const dialog = await openSources();
    const overview = screen.getByRole('tab', { name: 'Overview' });
    overview.focus();
    await fireEvent.keyDown(overview, { key: 'Tab' });
    expect(overview).toHaveFocus();
    expect(dialog).toBeVisible();

    await fireEvent.keyDown(overview, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'How old is this?' }),
    ).toHaveFocus();
  });

  it("clears the open sources and the previous system's facts when moving to a cached system", async () => {
    const first = parseId64('10477373803');
    const next = parseId64('6131166483162');
    let complete!: (economies: SystemEconomies) => void;
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    mockedGetEconomies.mockImplementation((id64) =>
      id64 === first
        ? Promise.resolve(solEconomies())
        : new Promise((resolve) => {
            complete = resolve;
          }),
    );
    queryClient.setQueryData(queryKeys.system(next), {
      ...referenceSystemDetail({ id64: next, name: 'Second System' }),
      canonicalGenerationLabel: 'second-canonical',
      stations: [],
    });
    const view = render(SystemDetailTestHost, { props: { id64: first } });
    await screen.findByRole('table', { name: 'Where to build what' });
    const original = await openSources();
    expect(
      sourceRow(original, 'find-facts').querySelector('time'),
    ).toBeVisible();

    await view.rerender({ id64: next });
    await screen.findByRole('heading', { name: 'Second System' });
    expect(screen.queryByRole('dialog')).toBeNull();
    const dialog = await openSources();
    expect(sourceRow(dialog, 'canonical')).toHaveAttribute(
      'data-generation',
      'second-canonical',
    );
    // Not the first system's: nothing until the second's answer is in.
    const facts = sourceRow(dialog, 'find-facts');
    expect(facts).toHaveTextContent('Reading…');
    expect(facts.querySelector('time')).toBeNull();
    expect(facts).not.toHaveAttribute('data-rulebook');
    expect(
      dialog.querySelector('[data-source-product="station-observations"]'),
    ).toBeNull();
    await waitFor(() =>
      expect(mockedGetEconomies).toHaveBeenCalledWith(
        next,
        expect.anything(),
        {},
      ),
    );
    complete(lp6341Economies());
    await waitFor(() => expect(facts.querySelector('time')).not.toBeNull());
    expect(facts.querySelector('time')).toHaveAttribute(
      'datetime',
      lp6341Economies().context.facts.finished_at,
    );
    const callsBeforeReopening = mockedGetEconomies.mock.calls.length;
    await fireEvent.click(
      within(dialog).getByRole('button', { name: 'Close' }),
    );
    await openSources();
    expect(mockedGetEconomies).toHaveBeenCalledTimes(callsBeforeReopening);
  });

  it.each(['Earth-like world', 'Unrecognised catalogue class', null])(
    'shows the raw planet class %s in the body list and selection pane',
    async (bodyClass) => {
      mockedGetSystem.mockResolvedValue(
        systemDetailFromV3(
          v3System(),
          [
            v3Body({
              name: 'Catalogued planet',
              body_type: 'planet',
              body_class: bodyClass,
              body_class_source:
                bodyClass == null ? null : 'ratings-v4-derived',
              spectral_class: null,
              luminosity_class: null,
            }),
          ],
          [],
          [],
        ),
      );
      render(SystemDetailTestHost, {
        props: { id64: parseId64('10477373803') },
      });

      await openTab('Bodies');
      const bodies = await screen.findByRole('list', { name: 'System bodies' });
      const label = bodyClass ?? 'Planet';
      const button = within(bodies).getByRole('button', {
        name: `Catalogued planet ${label}`,
      });
      await fireEvent.click(button);
      const card = await screen.findByRole('article');
      expect(
        within(card).getByText(label, { selector: 'dd' }),
      ).toBeInTheDocument();
    },
  );

  it('keeps Inspect usable when the facade omits unknown coordinates', async () => {
    const id64 = parseId64('9007199254740993');
    mockedGetSystem.mockResolvedValue({
      ...referenceSystemDetail({ id64, name: 'Unknown position' }),
      x: undefined,
      y: undefined,
      z: undefined,
    });
    const { container } = render(SystemDetailTestHost, { props: { id64 } });

    expect(
      await screen.findByRole('heading', { name: 'Unknown position' }),
    ).toBeInTheDocument();
    expect(screen.getByText(id64)).toBeInTheDocument();
    expect(container.querySelector('[data-system-id64]')).toHaveAttribute(
      'data-system-id64',
      id64,
    );
    expect(detailValue('Its place')).toBe('Unknown');
    expect(
      screen.getByText('Its place', { selector: 'dt' }).parentElement,
    ).toHaveAttribute('data-availability', 'unknown');
    expect(container.textContent).not.toMatch(
      /undefined|null|NaN|0\.00, 0\.00, 0\.00/u,
    );

    await openTab('Bodies');
    const bodies = screen.getByRole('list', { name: 'System bodies' });
    await fireEvent.click(
      within(bodies).getByRole('button', { name: 'Reference System 3 Planet' }),
    );
    expect(await screen.findByRole('article')).toHaveAttribute(
      'data-selected-body-id',
      '3',
    );
  });

  it('counts the bodies as the game does, without the empty points that pairs circle', async () => {
    // Maia: 50 stars and planets, and six such points beside them in our data.
    const maia = detailOf('maia');
    expect(maia.bodies).toHaveLength(56);
    const last = maia.bodies.findLast((body) => body.bodyType === 'planet')!;
    mockedGetSystem.mockResolvedValueOnce(maia);
    const first = render(SystemDetailTestHost, { props: { id64: maia.id64 } });
    const glance = await screen.findByRole('region', { name: 'At a glance' });
    expect(glance).toHaveTextContent('50 bodies');
    expect(screen.queryByText('Bodies', { selector: 'dt' })).toBeNull();
    expect(await openTab('Bodies')).toHaveTextContent('50 bodies. Select one');
    first.unmount();

    // One planet short: the points do not stand in for it.
    queryClient.clear();
    mockedGetSystem.mockResolvedValueOnce({
      ...maia,
      bodies: maia.bodies.filter((body) => body !== last),
    });
    render(SystemDetailTestHost, { props: { id64: maia.id64 } });
    await screen.findByRole('heading', { name: 'Maia' });
    expect(detailValue('Bodies')).toBe('49 of 50 known');
  });

  it('says the day it was updated by the game’s own clock, as the pop-out beside it does', async () => {
    // Half past midnight on the 22nd by a British clock in summer.
    vi.stubEnv('TZ', 'Europe/London');
    onTestFinished(() => void vi.unstubAllEnvs());
    mockedGetSystem.mockResolvedValue(
      referenceSystemDetail({ source_updated_at: '2026-07-21T23:30:00+00:00' }),
    );
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    await screen.findByRole('heading', { name: 'Reference System' });
    expect(detailValue('Updated')).toMatch(/^21 July 2026/u);
    const canonical = sourceRow(await openSources(), 'canonical');
    expect(canonical.querySelector('time')).toHaveTextContent(
      /^21 July 2026,/u,
    );
  });

  it('flags an incomplete body catalogue but not a lagging source total', async () => {
    mockedGetSystem.mockResolvedValueOnce(
      referenceSystemDetail({ source_body_count: 5 }),
    );
    const first = render(SystemDetailTestHost, {
      props: { id64: parseId64('10477373803') },
    });
    await screen.findByRole('heading', { name: 'Reference System' });
    expect(detailValue('Bodies')).toBe('3 of 5 known');
    first.unmount();

    queryClient.clear();
    mockedGetSystem.mockResolvedValueOnce(
      referenceSystemDetail({ source_body_count: 2 }),
    );
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    await screen.findByRole('heading', { name: 'Reference System' });
    expect(screen.queryByText('Bodies', { selector: 'dt' })).toBeNull();
  });

  it('lists every catalogued body as selectable and shows its catalogued facts', async () => {
    const id64 = parseId64('10477373803');
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());

    const { container } = render(SystemDetailTestHost, { props: { id64 } });

    await openTab('Bodies');
    const list = await screen.findByRole('list', { name: 'System bodies' });
    const buttons = within(list).getAllByRole('button');
    // The map draws by catalogue key, so a body without a Frontier BodyID
    // is drawn and chosen like any other.
    expect(buttons).toHaveLength(3);
    [
      'Reference System Star · G2 V',
      'Reference System 3 Planet',
      'Reference System 3 a Planet',
    ].forEach((name, at) => expect(buttons[at]).toHaveAccessibleName(name));
    // The eye has the system's name above the list already.
    expect(within(buttons[2]).getByText('body 3 a')).toBeVisible();
    await fireEvent.click(buttons[2] as HTMLElement);
    const moon = await screen.findByRole('article');
    expect(moon).toHaveAttribute(
      'data-selected-body-key',
      '180143985094819840',
    );
    expect(moon).not.toHaveAttribute('data-selected-body-id');
    expect(within(moon).getByText('Reference System 3')).toBeInTheDocument();
    expect(mapBody(container, '180143985094819840')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await fireEvent.click(buttons[1] as HTMLElement);
    const card = await screen.findByRole('article');
    expect(card).toHaveAttribute('data-selected-body-id', '3');
    expect(within(card).getByText('Planet')).toBeInTheDocument();
    expect(within(card).getByText('11,450 ls')).toBeInTheDocument();
    expect(within(card).getByText('70,000 km')).toBeInTheDocument();
    expect(within(card).getByText('1 known')).toBeInTheDocument();
    expect(within(card).getByText('No')).toBeInTheDocument();
    expect(
      within(card).getByText('2 biological · 1 geological'),
    ).toBeInTheDocument();

    await fireEvent.click(buttons[0] as HTMLElement);
    const star = await screen.findByRole('article');
    expect(star).toHaveAttribute('data-selected-body-id', '0');
    expect(within(star).getByText('Star · G2 V')).toBeInTheDocument();
    expect(within(star).getByText('Belts')).toBeInTheDocument();
    expect(within(star).getAllByText('None recorded')).toHaveLength(2);
  });

  it('marks a body placed by its distance on the map, in the legend and on its card', async () => {
    mockedGetSystem.mockResolvedValue(
      systemDetailFromV3(
        v3System(),
        [
          v3Body(),
          v3Body({
            body_id: '10',
            frontier_body_id: '1',
            direct_parent_body_id: '36028797018963968',
            name: 'Known planet',
            body_type: 'planet',
            is_main_star: false,
            spectral_class: null,
            luminosity_class: null,
            semi_major_axis_km: 150_000_000,
            distance_from_arrival_ls: 500,
          }),
          v3Body({
            body_id: '11',
            frontier_body_id: '2',
            direct_parent_body_id: '10',
            name: 'Moon without distance',
            body_type: 'planet',
            is_main_star: false,
            spectral_class: null,
            luminosity_class: null,
            semi_major_axis_km: null,
            distance_from_arrival_ls: null,
          }),
          v3Body({
            body_id: '12',
            frontier_body_id: '3',
            direct_parent_body_id: '999',
            name: 'Body without parent',
            body_type: 'planet',
            is_main_star: false,
            spectral_class: null,
            luminosity_class: null,
            semi_major_axis_km: 50_000,
            distance_from_arrival_ls: 750,
          }),
        ],
        [],
        [],
      ),
    );
    const { container } = render(SystemDetailTestHost, {
      props: { id64: parseId64('10477373803') },
    });

    await openTab('Bodies');
    await fireEvent.click(
      await screen.findByText(
        'What the marks mean, and where the layout comes from',
      ),
    );
    const legend = await screen.findByRole('complementary', {
      name: 'System map legend',
    });
    expect(container.querySelector('.system-map-truth-note')).toHaveTextContent(
      'placed by its name or its distance, and marked so',
    );
    // Only the body whose parent is not in the catalogue is a guess. The moon
    // without a distance has a parent our data gives.
    const guessed = within(legend).getByRole('list', {
      name: 'Bodies placed by name or distance',
    });
    expect(within(guessed).getAllByRole('listitem')).toHaveLength(1);
    expect(guessed).toHaveTextContent(
      'Body without parent: placed by how far it is from the main star',
    );
    const onMap = mapBody(container, '12');
    expect(onMap).toHaveClass('sm-guessed');
    expect(onMap?.getAttribute('aria-label')).toContain(
      'placed by its distance',
    );
    expect(mapBody(container, '11')).not.toHaveClass('sm-guessed');

    const bodies = screen.getByRole('list', { name: 'System bodies' });
    await fireEvent.click(
      within(bodies).getByRole('button', {
        name: 'Body without parent Planet',
      }),
    );
    const card = await screen.findByRole('article');
    expect(card).toHaveAttribute('data-selected-body-id', '3');
    expect(
      within(card).getByText(
        'Reference System (placed by its distance: our data gives no parent)',
      ),
    ).toBeInTheDocument();
    expect(onMap).toHaveAttribute('aria-pressed', 'true');
  });

  it('says where each station in orbit was worked out to be, and lists the ones at no body', async () => {
    mockedGetSystem.mockResolvedValue(detailOf('sol'));
    render(SystemDetailTestHost, {
      props: { id64: parseId64('10477373803') },
    });
    await openTab('Bodies');
    await fireEvent.click(
      within(screen.getByRole('list', { name: 'System bodies' })).getByRole(
        'button',
        { name: /^Saturn / },
      ),
    );
    expect(
      within(await screen.findByRole('article')).getByText(
        'Titan City, orbis starport (at Titan or Saturn: its distance on 8 September 2026 does not say which)',
      ),
    ).toBeInTheDocument();
    await fireEvent.click(
      screen.getByText('What the marks mean, and where the layout comes from'),
    );
    expect(
      within(
        screen.getByRole('list', { name: 'Stations not placed at any body' }),
      )
        .getAllByRole('listitem')
        .map((one) => one.textContent),
    ).toEqual(['Daedalus, orbis starport', 'Abraham Lincoln, orbis starport']);
  });

  it('clears the chosen body on the map and in the list when the next system is cached', async () => {
    const id64 = parseId64('10477373803');
    const next = parseId64('42');
    // The second system has the same body keys, so a stale choice would show.
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    queryClient.setQueryData(
      queryKeys.system(next),
      referenceSystemDetail({ id64: next, name: 'Second System' }),
    );
    const view = render(SystemDetailTestHost, { props: { id64 } });
    await openTab('Bodies');
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Reference System 3 Planet' }),
    );
    expect(screen.getByRole('article')).toHaveAttribute(
      'data-selected-body-id',
      '3',
    );
    expect(mapBody(view.container, '108086391056891904')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    const choices = watchChoices(view.container);
    await view.rerender({ id64: next });
    await screen.findByRole('heading', { name: 'Second System' });
    await openTab('Bodies');
    choices.stop();

    expect(choices.seen).toEqual([]);
    expect(screen.queryByRole('article')).toBeNull();
    expect(
      view.container
        .querySelector('.system-map-stage')
        ?.getAttribute('data-system-id64'),
    ).toBe('42');
    for (const body of view.container.querySelectorAll('.sm-body')) {
      expect(body).toHaveAttribute('aria-pressed', 'false');
    }
    const bodies = screen.getByRole('list', { name: 'System bodies' });
    for (const button of within(bodies).getAllByRole('button')) {
      expect(button).toHaveAttribute('aria-pressed', 'false');
    }
  });

  it('clears the chosen body while another system loads and after it resolves', async () => {
    const id64 = parseId64('10477373803');
    const next = parseId64('42');
    const secondSystem = referenceSystemDetail({
      id64: next,
      name: 'Second System',
    });
    let complete!: (system: typeof secondSystem) => void;
    const secondResponse = new Promise<typeof secondSystem>((resolve) => {
      complete = resolve;
    });
    mockedGetSystem.mockImplementation((requestedId) =>
      requestedId === next
        ? secondResponse
        : Promise.resolve(referenceSystemDetail()),
    );
    const view = render(SystemDetailTestHost, { props: { id64 } });
    await openTab('Bodies');
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Reference System 3 Planet' }),
    );
    expect(screen.getByRole('article')).toHaveAttribute(
      'data-selected-body-id',
      '3',
    );
    const choices = watchChoices(view.container);

    await view.rerender({ id64: next });
    await screen.findByRole('heading', { name: 'Loading system…' });
    await waitFor(() =>
      expect(mockedGetSystem).toHaveBeenCalledWith(next, expect.anything()),
    );
    expect(screen.queryByRole('article')).toBeNull();
    expect(
      view.container
        .querySelector('.system-detail > [aria-live="polite"]')
        ?.textContent?.trim(),
    ).toBe('');
    expect(view.container.querySelector('.sm-body')).toBeNull();

    complete(secondSystem);
    await screen.findByRole('heading', { name: 'Second System' });
    await openTab('Bodies');
    choices.stop();

    expect(screen.queryByRole('article')).toBeNull();
    expect(choices.seen).toEqual([]);
    expect(
      view.container
        .querySelector('.system-map-stage')
        ?.getAttribute('data-system-id64'),
    ).toBe('42');
    for (const body of view.container.querySelectorAll('.sm-body')) {
      expect(body).toHaveAttribute('aria-pressed', 'false');
    }
  });

  it.each(['invalidate', 'refetch'] as const)(
    'keeps the selected body through a same-system %s',
    async (refresh) => {
      const id64 = parseId64('10477373803');
      const refreshedDetail = referenceSystemDetail({
        name: 'Refreshed System',
      });
      const refreshedSystem = {
        ...refreshedDetail,
        bodies: refreshedDetail.bodies.map((body) =>
          body.id === 3 ? { ...body, name: 'Updated body name' } : body,
        ),
      };
      let complete!: (system: typeof refreshedSystem) => void;
      mockedGetSystem
        .mockResolvedValueOnce(referenceSystemDetail())
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              complete = resolve;
            }),
        );
      const view = render(SystemDetailTestHost, { props: { id64 } });
      await openTab('Bodies');
      await fireEvent.click(
        await screen.findByRole('button', {
          name: 'Reference System 3 Planet',
        }),
      );
      const options = { queryKey: queryKeys.system(id64), exact: true };
      const refreshed =
        refresh === 'invalidate'
          ? queryClient.invalidateQueries(options)
          : queryClient.refetchQueries(options);
      await waitFor(() => expect(mockedGetSystem).toHaveBeenCalledTimes(2));
      expect(screen.getByRole('article')).toHaveAttribute(
        'data-selected-body-id',
        '3',
      );

      complete(refreshedSystem);
      await refreshed;
      await screen.findByRole('heading', { name: 'Refreshed System' });

      expect(screen.getByRole('article')).toHaveAttribute(
        'data-selected-body-id',
        '3',
      );
      expect(
        screen.getByRole('button', { name: 'Updated body name Planet' }),
      ).toHaveAttribute('aria-pressed', 'true');
      expect(
        within(screen.getByRole('article')).getByRole('heading', {
          name: 'Updated body name',
        }),
      ).toBeInTheDocument();
      expect(
        view.container
          .querySelector('.system-detail > [aria-live="polite"]')
          ?.textContent?.trim(),
      ).toBe('Selected Reference System 3');
      expect(mapBody(view.container, '108086391056891904')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(
        mapBody(view.container, '108086391056891904')?.getAttribute(
          'aria-label',
        ),
      ).toContain('Updated body name');
    },
  );

  it('does not restore a body selection when returning to a previously visited system', async () => {
    const id64 = parseId64('10477373803');
    const next = parseId64('42');
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    queryClient.setQueryData(
      queryKeys.system(next),
      referenceSystemDetail({ id64: next, name: 'Second System' }),
    );
    const view = render(SystemDetailTestHost, { props: { id64 } });
    await openTab('Bodies');
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Reference System 3 Planet' }),
    );
    expect(screen.getByRole('article')).toHaveAttribute(
      'data-selected-body-id',
      '3',
    );
    const choices = watchChoices(view.container);

    await view.rerender({ id64: next });
    await screen.findByRole('heading', { name: 'Second System' });
    expect(screen.queryByRole('article')).toBeNull();

    await view.rerender({ id64 });
    await screen.findByRole('heading', { name: 'Reference System' });
    await openTab('Bodies');
    choices.stop();

    expect(screen.queryByRole('article')).toBeNull();
    expect(choices.seen).toEqual([]);
    expect(
      screen.getByRole('button', { name: 'Reference System 3 Planet' }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(mapBody(view.container, '108086391056891904')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('announces only the selected body name and silently clears the announcement on a system change', async () => {
    const id64 = parseId64('10477373803');
    const next = parseId64('42');
    mockedGetSystem.mockResolvedValue(referenceSystemDetail());
    queryClient.setQueryData(
      queryKeys.system(next),
      referenceSystemDetail({ id64: next, name: 'Second System' }),
    );
    const view = render(SystemDetailTestHost, { props: { id64 } });
    await screen.findByRole('heading', { name: 'Reference System' });
    // Body selection gets exactly one persistent, visually hidden region
    // owned by Inspect.
    const announcements = view.container.querySelectorAll(
      '.system-detail > [aria-live="polite"]',
    );
    expect(announcements).toHaveLength(1);
    const announcement = announcements[0] as HTMLElement;
    expect(announcement).toHaveClass('system-detail-announcement');
    expect(announcement.textContent?.trim()).toBe('');

    await openTab('Bodies');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Reference System 3 Planet' }),
    );
    expect(announcement.textContent?.trim()).toBe(
      'Selected Reference System 3',
    );
    const card = screen.getByRole('article');
    expect(card).toHaveAttribute('data-selected-body-id', '3');
    expect(card).not.toHaveAttribute('aria-live');

    await fireEvent.click(
      screen.getByRole('button', { name: 'Reference System Star · G2 V' }),
    );
    expect(announcement.textContent?.trim()).toBe('Selected Reference System');

    await view.rerender({ id64: next });
    await screen.findByRole('heading', { name: 'Second System' });

    expect(announcement).toBeInTheDocument();
    expect(announcement.textContent?.trim()).toBe('');
    expect(screen.queryByRole('article')).toBeNull();
  });

  it('hides the selection announcement visually through a global rule', () => {
    // The announcement uses a global style; a class missing from app.css
    // would render the announcement as visible page text.
    const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
    const rule = /\.system-detail-announcement\s*\{([^}]*)\}/.exec(css)?.[1];
    expect(rule).toBeDefined();
    expect(rule).toMatch(/position:\s*absolute/);
    expect(rule).toMatch(/width:\s*1px/);
    expect(rule).toMatch(/height:\s*1px/);
    expect(rule).toMatch(/overflow:\s*hidden/);
    expect(rule).toMatch(/clip-path:\s*inset\(50%\)/);
  });

  it('treats 404 and out-of-range 422 as not found and retries other API errors', async () => {
    const id64 = parseId64('42');
    mockedGetSystem.mockRejectedValueOnce(
      new ApiError(404, '/api/v1/systems/42', {}),
    );
    const first = render(SystemDetailTestHost, { props: { id64 } });
    expect(
      await screen.findByRole('heading', { name: 'System not found' }),
    ).toBeInTheDocument();
    first.unmount();
    expect(mockedGetSystem).toHaveBeenCalledTimes(1);

    queryClient.clear();
    const huge = parseId64('18446744073709551615');
    mockedGetSystem.mockRejectedValueOnce(
      new ApiError(422, '/api/v1/systems/18446744073709551615', {}),
    );
    const second = render(SystemDetailTestHost, { props: { id64: huge } });
    expect(
      await screen.findByRole('heading', { name: 'System not found' }),
    ).toBeInTheDocument();
    second.unmount();

    queryClient.clear();
    mockedGetSystem
      .mockRejectedValueOnce(new ApiError(503, '/api/v1/systems/42', {}))
      .mockRejectedValueOnce(new ApiError(503, '/api/v1/systems/42', {}))
      .mockResolvedValueOnce(
        referenceSystemDetail({ id64: '42', name: 'Recovered system' }),
      );
    render(SystemDetailTestHost, { props: { id64 } });
    expect(
      await screen.findByRole(
        'heading',
        { name: 'This system could not be read' },
        { timeout: 3_000 },
      ),
    ).toBeInTheDocument();
    const failure = screen.getByRole('alert');
    expect(failure).toHaveAttribute('data-unavailable-fields');
    expect(failure).toHaveAttribute('data-availability', 'unavailable');
    expect(failure).toHaveTextContent('Try again in a minute.');
    const callsBeforeRetry = mockedGetSystem.mock.calls.length;
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'Recovered system' }),
      ).toBeInTheDocument(),
    );
    expect(mockedGetSystem).toHaveBeenCalledTimes(callsBeforeRetry + 1);
  });
  it('lists each ring and belt with its type, reserves and mining hotspots', async () => {
    mockedGetSystem.mockResolvedValue(
      systemDetailFromV3(
        v3System(),
        [
          v3Body(),
          v3Body({
            body_id: '108086391056891904',
            frontier_body_id: '3',
            name: 'Reference System 3',
            body_type: 'planet',
            is_main_star: null,
            spectral_class: null,
            luminosity_class: null,
            distance_from_arrival_ls: 11_450,
          }),
        ],
        [
          v3Ring({
            ring_type: 'metallic',
            reserve_type: 'pristine',
            signals: [
              { signal_type: 'painite', count: 1 },
              { signal_type: 'platinum', count: 2 },
            ],
          }),
          v3Ring({
            ring_id: '900719925632971231',
            name: 'Reference System 3 B Ring',
            ring_type: 'icy',
            reserve_type: null,
            signals_complete: null,
          }),
          v3Ring({
            ring_id: '900719925632971232',
            kind: 'BELT',
            name: 'Reference System 3 A Belt',
            ring_type: 'rocky',
            reserve_type: null,
          }),
        ],
        [],
      ),
    );
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });

    await openTab('Bodies');
    const list = await screen.findByRole('list', { name: 'System bodies' });
    await fireEvent.click(
      within(list).getByRole('button', { name: /Reference System 3/u }),
    );
    const card = await screen.findByRole('article');
    const rings = within(card).getAllByRole('listitem');
    expect(rings.map(partsOf)).toEqual([
      [
        'Reference System 3 A Ring',
        'Metallic · Pristine reserves',
        'Hotspots: 2 Platinum · 1 Painite',
      ],
      ['Reference System 3 B Ring', 'Icy', 'Hotspots not recorded'],
      // A recorded, empty signal list is a real "none", not a gap.
      ['Reference System 3 A Belt', 'Rocky', 'No hotspots'],
    ]);
  });

  it('lists stations with their type, distance, body and economies', async () => {
    mockedGetSystem.mockResolvedValue(
      systemDetailFromV3(
        v3System(),
        [
          v3Body(),
          v3Body({
            body_id: '108086391056891904',
            frontier_body_id: '3',
            name: 'Reference System 3',
            body_type: 'planet',
            is_main_star: null,
            distance_from_arrival_ls: 11_450,
          }),
        ],
        [],
        [
          v3Station({
            station_id: '128000002',
            name: 'Far Outpost',
            station_type: 'outpost',
            distance_from_arrival_ls: 9_000,
          }),
          v3Station({
            station_id: '128000003',
            name: 'K7Q-1XZ',
            station_type: 'fleet_carrier',
            distance_from_arrival_ls: 12,
          }),
          v3Station({
            station_type: 'coriolis_starport',
            body_id: '108086391056891904',
            association_state: 'BODY_RESOLVED',
            economies: [
              {
                economy: 'refinery',
                economy_weight: 0.3,
                is_primary: false,
                is_secondary: true,
              },
              {
                economy: 'extraction',
                economy_weight: 0.7,
                is_primary: true,
                is_secondary: false,
              },
            ],
          }),
        ],
      ),
    );
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });

    await openTab('Stations');
    const heading = await screen.findByRole('heading', { name: 'Stations' });
    const section = heading.closest('section') as HTMLElement;
    // The first list is the fixed ports; carriers follow inside <details>.
    const ports = section.querySelector('ul') as HTMLElement;
    // Nearest first; the far outpost's placement and economy are unknown.
    expect(within(ports).getAllByRole('listitem').map(partsOf)).toEqual([
      [
        'Reference Port',
        'Coriolis Starport · 500 ls · Reference System 3',
        'Extraction 70% (primary) · Refinery 30% (secondary)',
      ],
      ['Far Outpost', 'Outpost · 9,000 ls', 'Economy: Unknown'],
    ]);
    // Fleet carriers are listed apart, behind a closed toggle.
    const carriers = section.querySelector(
      'details.station-carriers',
    ) as HTMLElement;
    expect(carriers.hasAttribute('open')).toBe(false);
    expect(carriers.querySelector('summary')?.textContent?.trim()).toBe(
      '1 fleet carrier',
    );
    expect(
      [...carriers.querySelectorAll('li')].map((item) => partsOf(item)),
    ).toEqual([['K7Q-1XZ', 'Fleet Carrier · 12 ls']]);
  });

  it('says what each station really is, those being built last, and lists ports the catalogue lacks', async () => {
    // The site's own answer for a real colony, its ports' names replaced; the
    // catalogue here knows one of them, by its market number.
    const answer = { ...told, system_id64: '10477373803' } as SystemPorts;
    vi.mocked(getSystemPorts).mockResolvedValue(answer);
    const [known, fresh, begun] = [
      'Test Port 3',
      'Test Port 7',
      'Test Port 1',
    ].map((name) => answer.ports.find((port) => port.name === name)!);
    vi.mocked(getSystemPorts).mockResolvedValue({
      ...answer,
      ports: [begun, known, fresh],
    });
    mockedGetSystem.mockResolvedValue(
      systemDetailFromV3(
        v3System({ id64: '10477373803' }),
        [],
        [],
        [
          v3Station({
            station_id: known.market_id!,
            market_id: known.market_id,
            name: known.name,
          }),
        ],
      ),
    );
    render(SystemDetailTestHost, { props: { id64: parseId64('10477373803') } });
    await screen.findByRole('tab', { name: 'Stations' });

    const panel = await openTab('Stations');
    expect(await within(panel).findByText(/Population/)).toHaveTextContent(
      'Population 300 million',
    );
    // The Overview and this tab ask once.
    expect(getSystemPorts).toHaveBeenCalledTimes(1);
    expect(
      [...panel.querySelectorAll('[data-station-key]')].map((one) =>
        one.getAttribute('data-station-key'),
      ),
    ).toEqual([known, fresh, begun].map((port) => port.market_id));
    const docked = panel.querySelector(
      `[data-station-key="${known.market_id}"]`,
    ) as HTMLElement;
    const economies = within(docked).getByRole('list', { name: /^Economies/ });
    expect(economies).toHaveTextContent(/Extraction 695%\s*Refinery 365%/);
    expect(docked).toHaveTextContent('Sells 23 of 55 building goods');
    expect(docked).toHaveTextContent('Vista Genomics');

    const added = panel.querySelector(
      `[data-station-key="${fresh.market_id}"]`,
    ) as HTMLElement;
    expect(within(added).getByRole('button', { name: 'New' })).toBeVisible();
    expect(within(docked).queryByRole('button', { name: 'New' })).toBeNull();
    // Only the nightly file has it: which economy leads, and no percentages.
    expect(added).toHaveTextContent(/Industrial\s*main/);
    expect(added).not.toHaveTextContent('%');
    const found = await axe.run(panel, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(found.violations).toEqual([]);
  });
});
