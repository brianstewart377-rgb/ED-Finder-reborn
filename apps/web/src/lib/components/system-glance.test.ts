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
import told from '../../../cypress/fixtures/journeys/ports/system-ports.json';
import warFactions from '../../../cypress/fixtures/journeys/factions/hr-5295.json';
import {
  ApiError,
  getHaulColonies,
  getHaulSites,
  getPopulationSince,
  getSystem,
  getSystemEconomies,
  getSystemFactions,
  getSystemFirsts,
  getSystemPorts,
  listV3PlanBodies,
  type SystemPorts,
} from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { systemDetailFromV3 } from '$lib/api/system-detail';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import { recordedSystemEconomies } from '$lib/features/explore/economy-fixtures';
import { plannerToRecord } from '$lib/features/plan/model';
import { colonyProjects } from '$lib/persistence/stores';
import SystemDetailTestHost from './SystemDetailTestHost.svelte';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getSystem: vi.fn(),
  getSystemEconomies: vi.fn(),
  getHaulColonies: vi.fn(),
  getHaulSites: vi.fn(),
  getPopulationSince: vi.fn(),
  getSystemFactions: vi.fn(),
  getSystemFirsts: vi.fn(),
  getSystemNotes: vi.fn(),
  getSystemPorts: vi.fn(),
  listV3PlanBodies: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

// LP 634-1 as the live site answered: a white dwarf, three icy planets and an
// icy moon, the one body that can be landed on.
const id64 = parseId64('6131166483162');
type Parts = Parameters<typeof systemDetailFromV3>;

const session = auth as typeof auth & {
  set: (value: Partial<AuthState>) => void;
};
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
    session.set({ loading: false, authenticated: false, user: null });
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
      expect(top).toHaveTextContent('Industrial at Moon 1 a clean'),
    );
    expect(within(top).getByRole('figure')).toHaveTextContent(
      '260% Industrial if filled',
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
    // How much fits there comes with the answer about its economies.
    await vi.waitFor(() => expect(planets[0]).toHaveTextContent('2 builds'));
    expect(
      planets.map((one) => one.textContent?.replace(/\s+/gu, ' ').trim()),
    ).toEqual(['1 Icy 2 builds', '2 Icy orbit only', '3 Icy orbit only']);
    // What is under each begins what is said of it, and its one moon is drawn.
    expect(planets[0]).toHaveAccessibleName(
      '1, Icy, 2 builds, Icy body. 1 moon, to land on. Room for 2 ground builds on 1 a',
    );
    expect(planets[1]).toHaveAccessibleName(
      '2, Icy, orbit only, Icy body. No ground to build on: orbit only',
    );
    expect(
      planets.map((one) => one.querySelectorAll('.moon.land').length),
    ).toEqual([1, 0, 0]);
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
    expect(top).not.toHaveTextContent(/ground slots|if filled|clean/u);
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

  describe('where people live, or in a colony of the member', () => {
    /** The real ports of a real colony, as if they stood here. */
    const PORTS = { ...told, system_id64: id64 } as unknown as SystemPorts;
    beforeEach(() => {
      vi.mocked(getSystemPorts).mockResolvedValue(PORTS);
      vi.mocked(getSystemFactions).mockResolvedValue(warFactions);
      vi.mocked(getSystemFirsts).mockRejectedValue(new Error('not here'));
      vi.mocked(getHaulSites).mockResolvedValue({
        sites: [
          {
            market_id: 3954301442,
            read_at: '2026-12-20T10:00:00Z',
            system_id64: id64,
            system_name: 'LP 634-1',
            site_name: 'Test Port 1',
            progress: 0.62,
            state: 'building',
            left_t: 1200,
          },
        ],
        claims: [],
        my_commanders: [],
      } as unknown as Awaited<ReturnType<typeof getHaulSites>>);
      vi.mocked(getPopulationSince).mockResolvedValue({
        ready: true,
        mine: true,
        population: 299_899_008,
        read_at: '2026-12-21T04:00:00Z',
        since: '2026-12-21T04:00:00Z',
        population_then: 299_899_008,
      });
      vi.mocked(getHaulColonies).mockResolvedValue({
        claims_known: true,
        colonies: [
          {
            system_id64: id64,
            system_name: 'LP 634-1',
            place: null,
            claimed_at: null,
            building: 1,
            complete: 4,
            left_t: 1200,
            journal_fids: [],
          },
        ],
        planned: [],
        my_commanders: [],
      });
      session.set({
        loading: false,
        authenticated: true,
        user: { account_id: 'one', commander_name: null, is_owner: false },
      });
    });
    afterEach(() =>
      colonyProjects.set({ version: 3, state: { projects: {} } }),
    );

    it('leads with the people, the ports and what they sell, and not with what it could become', async () => {
      render(SystemDetailTestHost, { props: { id64 } });
      const top = await glance();
      await vi.waitFor(() =>
        expect(top).toHaveTextContent('300 million people'),
      );
      expect(top).not.toHaveTextContent('if filled');
      expect(top).toHaveTextContent('5 stations 4 being built');
      expect(top).toHaveTextContent('45 of 55 building goods sold here');
      await vi.waitFor(() =>
        expect(top).toHaveTextContent('High security, run by Mako Militia'),
      );
      await vi.waitFor(() =>
        expect(top).toHaveTextContent('counted since 21 December'),
      );
      // The three that sell most of it, with what is known of their economies.
      const ports = within(top).getByRole('list', { name: 'Its stations' });
      expect(
        within(ports)
          .getAllByRole('button')
          .map((one) => one.textContent?.replace(/\s+/gu, ' ').trim()),
      ).toEqual([
        'Test Port 7 Industrial main',
        'Test Port 5 Extraction 375% Refinery 365%',
        'Test Port 3 Extraction 695% Refinery 365%',
        'and 2 more',
      ]);
      // No plan, no dial. What it could become is still there, named so.
      expect(within(top).queryByRole('figure')).toBeNull();
      expect(
        screen.getByRole('table', { name: 'Where to build what' }),
      ).toBeVisible();
      // The people are said once, and the new ports are counted too.
      const about = screen.getByRole('region', { name: 'About the system' });
      expect(about).not.toHaveTextContent('Population');
      expect(about).toHaveTextContent('Stations 9');
      await fireEvent.click(within(ports).getAllByRole('button')[0]);
      const panel = screen.getByRole('tabpanel', { name: 'Stations' });
      expect(panel).toHaveTextContent('Being built: 62% done');
    });

    it('says the security as the game has it since December, at the top and on the Stations tab', async () => {
      vi.mocked(getSystemPorts).mockResolvedValue({
        ...PORTS,
        security: 'Anarchy',
      });
      render(SystemDetailTestHost, { props: { id64 } });
      const top = await glance();
      await vi.waitFor(() =>
        expect(top).toHaveTextContent('Criminal, level not known yet, run by'),
      );
      const panel = screen.getByText(/^Population 300 million$/u).closest('p')!;
      expect(panel).toHaveTextContent(
        'Population 300 million, criminal, level not known yet',
      );
      expect(document.body).not.toHaveTextContent(/anarchy security/iu);
    });

    it('says how much of the plan stands', async () => {
      const step = (at: number, status: 'complete' | 'planned') => ({
        schema: 'cpe_site_v1' as const,
        site_id: `s${at}`,
        facility_id: 'coriolis_station',
        body_ref: '72063725204411098',
        slot_kind: 'orbital' as const,
        status,
        name: '',
      });
      const record = plannerToRecord({
        system_id64: id64,
        sites: [],
        slots: {},
      });
      colonyProjects.set({
        version: 3,
        state: {
          projects: {
            [record.id]: {
              ...record,
              build_plan_placements: [
                step(1, 'complete'),
                step(2, 'planned'),
                step(3, 'planned'),
              ],
            },
          },
        },
      });
      render(SystemDetailTestHost, { props: { id64 } });
      const top = await glance();
      await vi.waitFor(() =>
        expect(within(top).getByRole('figure')).toHaveTextContent(
          '1 of 3 in your plan built',
        ),
      );
    });

    it('is the same for a colony of theirs with nobody in it yet, and not for a free system', async () => {
      vi.mocked(getSystemPorts).mockResolvedValue({
        ...PORTS,
        population: 0,
        security: null,
        ports: PORTS.ports.filter((port) => port.building).slice(0, 1),
      });
      render(SystemDetailTestHost, { props: { id64 } });
      const top = await glance();
      await vi.waitFor(() =>
        expect(top).toHaveTextContent('Nobody lives here yet'),
      );
      expect(top).toHaveTextContent('0 stations 1 being built');
      cleanup();
      queryClient.clear();
      vi.mocked(getSystemPorts).mockClear();
      vi.mocked(getHaulColonies).mockResolvedValue({
        claims_known: true,
        colonies: [],
        planned: [],
        my_commanders: [],
      });
      render(SystemDetailTestHost, { props: { id64 } });
      await vi.waitFor(async () =>
        expect(await glance()).toHaveTextContent('Industrial at Moon 1 a'),
      );
      // Nobody can live where there is no station and no claim: nothing asked.
      expect(getSystemPorts).not.toHaveBeenCalled();
    });
  });
});
