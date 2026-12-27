import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { queryClient } from '$lib/api/query';
import { getPlanSystem, getV3PlanCatalogue, listV3PlanBodies } from '$lib/api';
import { colonyProjects, selectedSystem } from '$lib/persistence/stores';
import { parseId64 } from '$lib/domain/id64';
import { planAccount } from '$lib/features/plan/account/plan-account.svelte';
import { compactPlanFixture } from '$lib/features/plan/__fixtures__/compact-plan';
import { v3System } from '$lib/api/v3-system-fixtures';
import PlanPageTestHost from './PlanPageTestHost.svelte';

const { mockedPage, goto } = vi.hoisted(() => ({
  mockedPage: {
    url: new URL('http://localhost/build/plan'),
    state: {} as App.PageState,
  },
  goto: vi.fn(),
}));
vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$lib/api/client', async (original) => ({
  ...(await original<typeof import('$lib/api/client')>()),
  getPlanSystem: vi.fn(),
  getV3PlanCatalogue: vi.fn(),
  listV3PlanBodies: vi.fn(),
}));

function renderPage(search = '?system=42') {
  return render(PlanPageTestHost, {
    initialPage: {
      url: new URL(`http://localhost/plan${search}`),
      state: { finderRequested: true },
    },
    installPage(model) {
      Object.defineProperties(mockedPage, {
        url: {
          configurable: true,
          get: () => model.url,
          set: (url: URL) => {
            model.url = url;
          },
        },
        state: {
          configurable: true,
          get: () => model.state,
          set: (state: App.PageState) => {
            model.state = state;
          },
        },
      });
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  colonyProjects.hydrate();
  selectedSystem.hydrate();
  queryClient.clear();
  const fixture = compactPlanFixture(2, 0);
  const catalogue = {
    rulebook_release: 'test',
    facilities: fixture.facilities,
  };
  const system = v3System({ id64: '42', name: fixture.systemName });
  vi.mocked(getV3PlanCatalogue).mockResolvedValue(catalogue);
  vi.mocked(listV3PlanBodies).mockResolvedValue(fixture.bodies);
  vi.mocked(getPlanSystem).mockResolvedValue(system);
  queryClient.setQueryData(['ed-finder', 'plan-catalogue'], catalogue);
  queryClient.setQueryData(['ed-finder', 'plan-bodies', '42'], fixture.bodies);
  queryClient.setQueryData(['ed-finder', 'plan-system', '42'], system);
  goto.mockImplementation((url: URL, options: { state: App.PageState }) => {
    mockedPage.url = url;
    mockedPage.state = options.state;
    return Promise.resolve();
  });
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe("a member's own plans", () => {
  afterEach(() => {
    planAccount.waiting = false;
    planAccount.shown = null;
  });

  it('are not shown, nor an empty plan to work on, before it is known whose they are', async () => {
    planAccount.waiting = true;
    renderPage();
    expect(screen.getByText('Reading your plans…')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'System layout' })).toBeNull();
    planAccount.waiting = false;
    expect(
      await screen.findByRole('region', { name: 'System layout' }),
    ).toBeVisible();
  });

  it('start on a fresh page when they are somebody else’s: Undo leads back to nobody’s plan', async () => {
    renderPage();
    const before = await screen.findByRole('region', { name: 'System layout' });
    planAccount.shown = 'another member';
    await tick();
    const after = await screen.findByRole('region', { name: 'System layout' });
    expect(after).not.toBe(before);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });
});

describe('what Find advised, in the address', () => {
  it('stands on the plan until the member takes it away, and the rest stays', async () => {
    renderPage('?system=42&find=2.Refinery*refinery*7&tab=build-order');
    expect(
      await screen.findByRole('region', { name: 'From Find' }),
    ).toHaveTextContent('a port and 7 Refinery hubs');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Take away what Find said' }),
    );
    expect(mockedPage.url.search).toBe('?system=42&tab=build-order');
    expect(screen.queryByRole('region', { name: 'From Find' })).toBeNull();
    expect(goto.mock.lastCall![1]).toMatchObject({ replaceState: true });
  });
});

describe('Plan task URL integration', () => {
  const panel = () => screen.getByTestId('plan-panel-order');

  it.each(['invalid', '', 'BUILD-ORDER'])('ignores tab=%s', async (tab) => {
    renderPage(`?system=42&tab=${tab}`);
    expect(
      await screen.findByRole('region', { name: 'System layout' }),
    ).toBeVisible();
    expect(panel()).not.toBeVisible();
    expect(goto).not.toHaveBeenCalled();
  });

  it('opens Build order for an old link, writes URL state, and retains the mounted planner on history changes', async () => {
    const host = renderPage('?system=42&tab=build-order&from=inspect#body');
    const button = await screen.findByRole('button', { name: /^Build order/ });
    const order = panel();
    const saved = get(colonyProjects).value;
    expect(order).toBeVisible();
    expect(screen.getByRole('region', { name: 'System layout' })).toBeVisible();
    await fireEvent.click(screen.getByTestId('plan-panel-order-close'));
    expect(order).not.toBeVisible();
    expect(mockedPage.url.searchParams.has('tab')).toBe(false);
    expect(mockedPage.url.searchParams.get('system')).toBe('42');
    expect(mockedPage.url.searchParams.get('from')).toBe('inspect');
    expect(mockedPage.url.hash).toBe('#body');
    expect(mockedPage.state).toEqual({ finderRequested: true });
    expect(goto).toHaveBeenLastCalledWith(mockedPage.url, {
      replaceState: true,
      keepFocus: true,
      noScroll: true,
      state: { finderRequested: true },
    });
    await fireEvent.click(button);
    expect(mockedPage.url.searchParams.get('tab')).toBe('build-order');
    expect(panel()).toBe(order);
    expect(order).toBeVisible();
    const calls = goto.mock.calls.length;
    mockedPage.url = new URL('http://localhost/build/plan?system=42');
    await tick();
    expect(order).not.toBeVisible();
    expect(goto).toHaveBeenCalledTimes(calls);
    expect(get(colonyProjects).value).toEqual(saved);
    host.unmount();
    renderPage('?system=42&tab=build-order');
    await screen.findByRole('button', { name: /^Build order/ });
    expect(panel()).toBeVisible();
  });
});

describe('choosing a system', () => {
  it('lists systems to choose from when none has been opened', async () => {
    renderPage('');
    expect(
      await screen.findByRole('heading', { name: 'Build' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Your systems' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('combobox', { name: 'Plan any system' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens the system looked at last, and "?choose" shows the list instead', async () => {
    selectedSystem.set(parseId64('42'));
    const first = renderPage('');
    expect(
      await screen.findByRole('region', { name: 'System layout' }),
    ).toBeInTheDocument();
    // The planner says how to get to another system.
    expect(
      screen.getByRole('link', { name: 'Choose another system' }),
    ).toHaveAttribute('href', '/build');
    // Haul, from the switch, starts on this system.
    const choice = screen.getByRole('navigation', { name: 'Plan or Haul' });
    expect(within(choice).getByRole('link', { name: 'Plan' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(choice).getByRole('link', { name: 'Haul' })).toHaveAttribute(
      'href',
      '/build/haul?system=42',
    );
    // The page's label is kept for screen readers only: the menu and the
    // breadcrumb already say which page this is, and the system's name is the
    // heading, so the label does not take a line of its own.
    expect(screen.getByText('Plan', { selector: '.plan-sr-only' })).toHaveClass(
      'plan-sr-only',
    );
    first.unmount();
    renderPage('?choose=1');
    expect(
      await screen.findByRole('heading', {
        name: 'Your systems',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'System layout' })).toBeNull();
    expect(get(selectedSystem).value).toBe('42');
  });

  it('says so when the address names no system', async () => {
    renderPage('?system=not-a-number');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That is not a system number. Choose a system below.',
    );
  });
});
