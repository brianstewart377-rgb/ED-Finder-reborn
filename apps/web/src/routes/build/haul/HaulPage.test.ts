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
import * as api from '$lib/api/client';
import type { HaulAnswer } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import haul from '../../../../cypress/fixtures/journeys/haul/haul.json';
import HaulPageTestHost from './HaulPageTestHost.svelte';

const { mockedPage, goto } = vi.hoisted(() => ({
  mockedPage: {
    url: new URL('http://localhost/build/haul'),
    state: {} as App.PageState,
  },
  goto: vi.fn(),
}));
vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$lib/api/client', async (original) => ({
  ...(await original<typeof import('$lib/api/client')>()),
  getHaul: vi.fn(),
  getCarrierLink: vi.fn(),
  getPluginKeys: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

// The two systems of the Haul journeys' recorded answer, newest first.
const [FIRST, SECOND] = haul.builds.map((build) => build.system_id64);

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

function renderPage(search = '') {
  return render(HaulPageTestHost, {
    initialPage: {
      url: new URL(`http://localhost/build/haul${search}`),
      state: {},
    },
    installPage(model) {
      Object.defineProperty(mockedPage, 'url', {
        configurable: true,
        get: () => model.url,
        set: (url: URL) => {
          model.url = url;
        },
      });
    },
  });
}

const link = (name: string) =>
  within(screen.getByRole('navigation', { name: 'Plan or Haul' })).getByRole(
    'link',
    { name },
  );
const systemShown = async () =>
  ((await screen.findByTestId('haul-system-select')) as HTMLSelectElement)
    .value;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sign(true);
  vi.mocked(api.getPluginKeys).mockResolvedValue([]);
  vi.mocked(api.getHaul).mockResolvedValue(haul as unknown as HaulAnswer);
  vi.mocked(api.getCarrierLink).mockResolvedValue({
    available: false,
    links: [],
    recent_seconds_left: 0,
  } as unknown as Awaited<ReturnType<typeof api.getCarrierLink>>);
  goto.mockImplementation((href: string) => {
    mockedPage.url = new URL(href, 'http://localhost');
    return Promise.resolve();
  });
});
afterEach(cleanup);

describe('Haul, in the Build tab', () => {
  it('starts on the system open in Plan, and goes back to its plan', async () => {
    renderPage(`?system=${SECOND}`);
    expect(await systemShown()).toBe(SECOND);
    expect(link('Haul')).toHaveAttribute('aria-current', 'page');
    expect(link('Plan')).not.toHaveAttribute('aria-current');
    expect(link('Plan')).toHaveAttribute(
      'href',
      `/build/plan?system=${SECOND}`,
    );
  });

  it('goes back to the plan that was open when that system has no sites', async () => {
    renderPage('?system=42');
    expect(await systemShown()).toBe(FIRST);
    expect(link('Plan')).toHaveAttribute('href', '/build/plan?system=42');
    // One press still opens the plan of the system Haul shows.
    expect(screen.getByTestId('haul-open-plan')).toHaveAttribute(
      'href',
      `/build/plan?system=${FIRST}`,
    );
  });

  it('follows the system chosen in Haul, with no extra step in the history', async () => {
    renderPage(`?system=${FIRST}`);
    await systemShown();
    await fireEvent.change(screen.getByTestId('haul-system-select'), {
      target: { value: SECOND },
    });
    expect(goto).toHaveBeenCalledExactlyOnceWith(
      `/build/haul?system=${SECOND}`,
      { replaceState: true, keepFocus: true, noScroll: true },
    );
    await waitFor(() =>
      expect(link('Plan')).toHaveAttribute(
        'href',
        `/build/plan?system=${SECOND}`,
      ),
    );
    expect(await systemShown()).toBe(SECOND);
  });

  it.each(['', '?system=junk'])(
    'goes to the systems to choose from when none is open (%s)',
    async (search) => {
      renderPage(search);
      await systemShown();
      expect(link('Plan')).toHaveAttribute('href', '/build');
    },
  );

  it('has the switch for a visitor too, and no accessibility faults', async () => {
    sign(false);
    const { container } = renderPage();
    expect(
      screen.getByRole('heading', { name: 'Sign in to see your builds' }),
    ).toBeVisible();
    expect(link('Plan')).toHaveAttribute('href', '/build');
    const found = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(found.violations).toEqual([]);
  });
});
