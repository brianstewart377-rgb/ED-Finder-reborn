import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import * as api from '$lib/api/client';
import type { HaulAnswer } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { colonyProjects } from '$lib/persistence/stores';
import {
  FACILITIES,
  PLAN_SYSTEM,
  STEPS,
  cargoFigures,
  planRecord,
} from '$lib/features/haul/__fixtures__/plans';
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
  getHaulSites: vi.fn(),
  getPlanCargoFigures: vi.fn(),
  getPlanSystem: vi.fn(),
  getV3PlanCatalogue: vi.fn(),
  listV3PlanBodies: vi.fn(),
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
  colonyProjects.set({ version: 3, state: { projects: {} } });
  sign(true);
  vi.mocked(api.getHaulSites).mockResolvedValue({ sites: [] });
  for (const asked of [api.getPlanSystem, api.listV3PlanBodies])
    vi.mocked(asked).mockRejectedValue(new Error('not known'));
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

  it('stays on the system whose plan was open when it has no builds, and says so', async () => {
    renderPage('?system=42');
    expect(await screen.findByTestId('haul-none-here')).toHaveTextContent(
      'No builds in this system yet.',
    );
    expect(await systemShown()).toBe('42');
    expect(link('Plan')).toHaveAttribute('href', '/build/plan?system=42');
    expect(screen.getByTestId('haul-open-plan')).toHaveAttribute(
      'href',
      '/build/plan?system=42',
    );
    // One press shows the other builds, and the address follows.
    await fireEvent.click(screen.getByTestId('haul-show-others'));
    expect(await systemShown()).toBe(FIRST);
    expect(goto).toHaveBeenCalledExactlyOnceWith(
      `/build/haul?system=${FIRST}`,
      { replaceState: true, keepFocus: true, noScroll: true },
    );
  });

  it('opens on the planned build in the address ("Shop for this")', async () => {
    colonyProjects.set({
      version: 3,
      state: { projects: { plan: planRecord() } },
    });
    vi.mocked(api.getV3PlanCatalogue).mockResolvedValue({
      rulebook_release: '',
      facilities: FACILITIES,
    });
    vi.mocked(api.getPlanCargoFigures).mockResolvedValue(cargoFigures());
    const [wanted] = STEPS.filter((step) => step.status === 'planned').slice(3);
    renderPage(`?system=${PLAN_SYSTEM}&step=${wanted.site_id}`);
    expect(
      await screen.findByTestId(`haul-plan-${wanted.site_id}`),
    ).toHaveAttribute('aria-pressed', 'true');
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

  it('says in the address which ticks it adds up, and opens on them when it is loaded again', async () => {
    // Both builds were read lately, and so are ticked.
    vi.useFakeTimers({
      toFake: ['Date'],
      now: Date.parse(haul.builds[0].read_at),
    });
    onTestFinished(() => void vi.useRealTimers());
    const only = { replaceState: true, keepFocus: true, noScroll: true };
    const side = (name: RegExp) => screen.findByRole('button', { name });
    renderPage();
    expect(await side(/^All ticked/u)).toHaveAttribute('aria-pressed', 'true');
    // Another system is opened, and still every tick counts.
    await fireEvent.change(screen.getByTestId('haul-system-select'), {
      target: { value: SECOND },
    });
    expect(goto).toHaveBeenLastCalledWith(
      `/build/haul?system=${SECOND}&ticked=all`,
      only,
    );
    await fireEvent.click(await side(/^This system/u));
    expect(goto).toHaveBeenLastCalledWith(`/build/haul?system=${SECOND}`, only);
    await fireEvent.click(await side(/^All ticked/u));
    const left = mockedPage.url.search;
    cleanup();
    renderPage(left);
    expect(await side(/^All ticked/u)).toHaveAttribute('aria-pressed', 'true');
    cleanup();
    renderPage(`?system=${SECOND}`);
    expect(await side(/^This system/u)).toHaveAttribute('aria-pressed', 'true');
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
