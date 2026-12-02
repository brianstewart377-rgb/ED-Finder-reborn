import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import { ApiError } from '@ed-finder/api-client/core';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import {
  SHIP_SYSTEM,
  TWO_SITE_SYSTEM,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
import { colonyProjects } from '$lib/persistence/stores';
import PlanChooser from './PlanChooserTestHost.svelte';
import { emptyPlan, plannerToRecord } from './model';

const { goto } = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$lib/api/client', () => ({
  getHaulSites: vi.fn(),
  autocompleteSystems: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

function sign(authenticated: boolean): void {
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated,
    loading: false,
    user: authenticated
      ? { account_id: 'account-one', commander_name: null, is_owner: false }
      : null,
    ownerClaimAvailable: false,
    error: null,
  });
}

const sites = realSites();

describe('choosing the system to plan', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    colonyProjects.hydrate();
    vi.mocked(api.getHaulSites).mockResolvedValue({ sites });
    sign(true);
  });
  afterEach(() => cleanup());

  it('lists the systems the member is building in, each a link to its plan', async () => {
    render(PlanChooser);
    const list = await screen.findByTestId('plan-choose-systems');
    const links = within(list).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      `/plan?system=${TWO_SITE_SYSTEM}`,
      `/plan?system=${SHIP_SYSTEM}`,
    ]);
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('2 being built');
    // BGS-Tally's colonisation ship is in this system.
    expect(rows[1]).toHaveTextContent('Bleae Thua ED-D c12-5');
    expect(rows[1]).toHaveTextContent('1 being built');
  });

  it('says so when Haul has no sites yet, when it cannot answer, and to a visitor', async () => {
    vi.mocked(api.getHaulSites).mockResolvedValue({ sites: [] });
    render(PlanChooser);
    expect(await screen.findByTestId('plan-choose-none')).toHaveTextContent(
      'when you dock there with the ED-Finder plugin running in EDMC',
    );
    cleanup();

    vi.mocked(api.getHaulSites).mockRejectedValue(
      new ApiError(503, '/api/v1/haul/sites', {
        detail: 'Haul is not ready on this site yet.',
      }),
    );
    render(PlanChooser);
    expect(await screen.findByTestId('plan-choose-no-haul')).toBeTruthy();
    cleanup();

    vi.mocked(api.getHaulSites).mockClear();
    sign(false);
    render(PlanChooser);
    expect(screen.getByTestId('plan-choose-sign-in')).toBeTruthy();
    expect(api.getHaulSites).not.toHaveBeenCalled();
  });

  it('lists the plans kept in this browser', async () => {
    const plan = {
      ...emptyPlan(SHIP_SYSTEM),
      sites: [
        {
          schema: 'cpe_site_v1' as const,
          site_id: 'port',
          facility_id: 'orbital_outpost_commercial',
          body_ref: null,
          slot_kind: 'orbital' as const,
          status: 'planned' as const,
          name: 'Judson Depot',
        },
      ],
    };
    const record = plannerToRecord(plan, undefined, {
      systemName: 'Bleae Thua ED-D c12-5',
    });
    const projects = colonyProjects;
    let current!: Parameters<typeof projects.set>[0];
    projects.subscribe((value) => (current = value.value))();
    projects.set({
      ...current,
      state: { ...current.state, projects: { [record.id]: record } },
    });
    sign(false);
    render(PlanChooser);
    const kept = screen.getByTestId('plan-choose-kept-list');
    const link = within(kept).getByRole('link', {
      name: 'Bleae Thua ED-D c12-5',
    });
    expect(link).toHaveAttribute('href', `/plan?system=${SHIP_SYSTEM}`);
    expect(kept).toHaveTextContent('1 site');
  });

  it('opens any system picked by name, and shows a problem it is given', async () => {
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [
        { id64: parseId64('10477373803'), name: 'Sol', x: 0, y: 0, z: 0 },
      ],
    } as Awaited<ReturnType<typeof api.autocompleteSystems>>);
    render(PlanChooser, {
      problem: 'That is not a system number. Choose a system below.',
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'That is not a system number.',
    );
    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      { target: { value: 'Sol' } },
    );
    await fireEvent.click(await screen.findByRole('option', { name: /Sol/ }));
    await vi.waitFor(() =>
      expect(goto).toHaveBeenCalledExactlyOnceWith('/plan?system=10477373803'),
    );
  });
});
