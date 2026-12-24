import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import bodies from '../../../cypress/fixtures/journeys/lp-634-1/bodies.json';
import summary from '../../../cypress/fixtures/journeys/lp-634-1/system.json';
import {
  ApiError,
  getSystem,
  getSystemEconomies,
  listV3PlanBodies,
} from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { systemDetailFromV3 } from '$lib/api/system-detail';
import { parseId64 } from '$lib/domain/id64';
import { recordedSystemEconomies } from '$lib/features/explore/economy-fixtures';
import { plannerToRecord } from '$lib/features/plan/model';
import { colonyProjects } from '$lib/persistence/stores';
import SystemDetailTestHost from './SystemDetailTestHost.svelte';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getSystem: vi.fn(),
  getSystemEconomies: vi.fn(),
  listV3PlanBodies: vi.fn(),
}));

// LP 634-1 as the live site answered: a white dwarf, three icy planets and an
// icy moon, the one body that can be landed on.
const id64 = parseId64('6131166483162');
type Parts = Parameters<typeof systemDetailFromV3>;

const glance = () => screen.findByRole('region', { name: 'At a glance' });

describe('the top of a system’s Overview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    vi.mocked(getSystem).mockResolvedValue(
      systemDetailFromV3(
        summary as unknown as Parts[0],
        bodies as unknown as Parts[1],
        [],
        [],
      ),
    );
    vi.mocked(getSystemEconomies).mockResolvedValue(
      recordedSystemEconomies('lp-634-1/economies.json'),
    );
    vi.mocked(listV3PlanBodies).mockRejectedValue(new Error('not here'));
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

  it('says what the system is best for, how far that goes, and how much there is to build on', async () => {
    render(SystemDetailTestHost, { props: { id64 } });
    const top = await glance();
    await vi.waitFor(() =>
      expect(top).toHaveTextContent('Industrial at LP 634-1 1 a pure'),
    );
    expect(within(top).getByRole('figure')).toHaveTextContent(
      '2.6 Industrial, up to',
    );
    expect(top).toHaveTextContent('5 bodies 1 landable 2 ground slots');
    // It watches the answer the table asks for, and asks nothing itself.
    expect(getSystemEconomies).toHaveBeenCalledOnce();
  });

  it('shows the planets in order with their moons, and opens the one pressed on the Bodies tab', async () => {
    render(SystemDetailTestHost, { props: { id64 } });
    const row = within(await glance()).getByRole('list', {
      name: 'Bodies from LP 634-1 outwards',
    });
    const planets = within(row).getAllByRole('button');
    expect(
      planets.map((one) => one.textContent?.replace(/\s+/gu, ' ').trim()),
    ).toEqual(['1 1 moon', '2', '3']);
    // What is under each begins what is said of it.
    expect(planets[0]).toHaveAccessibleName(/^1, 1 moon, [A-Z]/u);
    expect(planets[1]).toHaveAccessibleName(/^2, [A-Z]/u);
    expect(planets[1]).toHaveAccessibleDescription('Show it on the Bodies tab');
    await fireEvent.click(planets[1]);
    expect(screen.getByRole('tab', { name: 'Bodies' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(
      within(screen.getByRole('article')).getByRole('heading', {
        name: 'LP 634-1 2',
      }),
    ).toBeVisible();
  });

  it('keeps to what is known of a system Find has no facts for', async () => {
    vi.mocked(getSystemEconomies).mockRejectedValue(
      new ApiError(404, '/api/find/economy/system', {}),
    );
    render(SystemDetailTestHost, { props: { id64 } });
    const top = await glance();
    await screen.findByText(/Find keeps its facts only for systems/u);
    expect(top).toHaveTextContent('5 bodies 1 landable');
    expect(top).not.toHaveTextContent(/ground slots|up to|pure/u);
    expect(within(top).queryByRole('figure')).toBeNull();
  });

  it('shows the slots the member counted, on the Overview and at the body', async () => {
    const LANDABLE = '72063725204411098';
    const record = plannerToRecord({
      system_id64: id64,
      sites: [],
      slots: { [LANDABLE]: { orbital_slots: 3, surface_slots: 5 } },
    });
    colonyProjects.set({
      version: 3,
      state: { projects: { [record.id]: record } },
    });
    render(SystemDetailTestHost, { props: { id64, tab: 'bodies' } });
    const top = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-system-glance]');
      expect(found).toHaveTextContent('5 ground slots, you counted');
      return found!;
    });
    // The one body that can be landed on is counted: the ground is whole.
    expect(top).not.toHaveTextContent('2 ground slots');
    expect(top).toHaveTextContent('You counted 3 orbital slots at 1 body.');
    await fireEvent.click(
      within(screen.getByRole('list', { name: 'System bodies' })).getByRole(
        'button',
        { name: /LP 634-1 1 a/u },
      ),
    );
    const card = document.querySelector('.system-body-card');
    expect(card).toHaveTextContent('5 (you counted)');
    expect(card).toHaveTextContent('3 (you counted)');
    expect(card).not.toHaveTextContent('predicted');
    colonyProjects.set({ version: 3, state: { projects: {} } });
  });
});
