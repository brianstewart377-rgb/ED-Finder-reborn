// The Haul page before the parts that a press opens are there (late-parts.ts).
// Every other test of the page has them from the start.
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
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import * as api from '$lib/api/client';
import type { CarrierLinkAnswer, HaulAnswer } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { LatePart, late } from '$lib/components/late-part.svelte';
import { loadPageAgain } from '$lib/components/load-page-again';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import haul from '../../../../cypress/fixtures/journeys/haul/haul.json';
import HaulBoard from './HaulBoardTestHost.svelte';

type Parts = typeof import('./late-code');
const site = vi.hoisted(() => ({
  part: null as unknown,
  newBuild: vi.fn<() => Promise<boolean>>(),
}));
vi.mock('./late-parts', async () => {
  const { LatePart: Part } = await import('$lib/components/late-part.svelte');
  site.part = new Part(() => import('./late-code'));
  return {
    get lateParts() {
      return site.part;
    },
  };
});
vi.mock('$app/state', () => ({ updated: { check: site.newBuild } }));
vi.mock('$lib/components/load-page-again', () => ({ loadPageAgain: vi.fn() }));
vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  getHaul: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulPace: vi.fn(),
  getHaulSellers: vi.fn(),
  getHaulSellersTogether: vi.fn(),
  autocompleteSystems: vi.fn(),
  getPluginKeys: vi.fn(),
  getCarrierLink: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const HAUL = haul as unknown as HaulAnswer;
const NO_LINKS: CarrierLinkAnswer = {
  available: false,
  recently_signed_in: false,
  recent_seconds_left: 0,
  consent_version: 1,
  links: [],
};
let code: Parts;
beforeAll(async () => {
  code = await import('./late-code');
});
/** The parts' file, on its way until `arrives`, or not to be had. */
let arrives: () => void;
let fails: () => void;
let asked: number;

beforeEach(() => {
  vi.resetAllMocks();
  asked = 0;
  site.part = new LatePart(() => {
    asked += 1;
    return new Promise<Parts>((resolve, reject) => {
      arrives = () => resolve(code);
      fails = () => reject(new TypeError('Failed to fetch the module'));
    });
  });
  // The browser is busy: nothing is fetched before it is wanted.
  vi.stubGlobal(
    'requestIdleCallback',
    vi.fn(() => 1),
  );
  vi.stubGlobal('cancelIdleCallback', vi.fn());
  late.missing = false;
  site.newBuild.mockResolvedValue(false);
  localStorage.clear();
  theAccount.clear();
  history.replaceState(null, '', '/build/haul');
  vi.mocked(api.getHaul).mockResolvedValue(HAUL);
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [],
  });
  vi.mocked(api.getHaulPace).mockReturnValue(new Promise(() => {}));
  vi.mocked(api.getHaulSellersTogether).mockReturnValue(new Promise(() => {}));
  vi.mocked(api.getPluginKeys).mockResolvedValue([]);
  vi.mocked(api.getCarrierLink).mockResolvedValue(NO_LINKS);
  (auth as typeof auth & { set: (value: Partial<AuthState>) => void }).set({
    authenticated: true,
    loading: false,
    user: { account_id: 'me', commander_name: null, is_owner: false },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function theBuilds(props = {}): Promise<void> {
  render(HaulBoard, props);
  await screen.findByTestId('haul-table');
}
const inside = (panel: string) =>
  screen.getByTestId(panel).querySelector('.side-panel-body')!;

describe('before a press', () => {
  it('the goods stand there without them, and they come by themselves once the browser is idle', async () => {
    let idle = () => {};
    vi.stubGlobal(
      'requestIdleCallback',
      vi.fn((call: () => void) => ((idle = call), 1)),
    );
    await theBuilds();
    expect(asked).toBe(0);
    idle();
    expect(asked).toBe(1);
    arrives();
    // What the plugin needs is there without a press, folded up.
    await waitFor(() =>
      expect(screen.getByTestId('haul-setup').children.length).toBe(2),
    );
  });

  it('the Carrier button says how the links to Frontier stand', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue({
      ...NO_LINKS,
      available: true,
      links: [
        {
          journal_fid: 'F1',
          commander_name: 'Test Commander One',
          state: 'sign_in_needed',
          agreed_at: '2026-12-01T00:00:00Z',
        },
      ],
    });
    await theBuilds();
    await waitFor(() =>
      expect(screen.getByTestId('haul-carrier-open')).toHaveTextContent(
        'needs you',
      ),
    );
    expect(asked).toBe(0);
  });
});

describe('a press before they are there', () => {
  it.each([
    ['haul-where-open', 'haul-where-panel'],
    ['haul-fit-open', 'haul-fit-panel'],
    ['haul-carrier-open', 'haul-carrier-panel'],
  ])(
    'on %s opens the panel at once, and what is in it follows',
    async (key, panel) => {
      await theBuilds();
      await fireEvent.click(screen.getByTestId(key));
      expect(screen.getByTestId(panel)).toBeVisible();
      const close = within(screen.getByTestId(panel)).getByRole('button', {
        name: 'Close',
      });
      expect(close).toHaveFocus();
      expect(asked).toBe(1);
      expect(inside(panel).children).toHaveLength(0);
      arrives();
      await waitFor(() =>
        expect(inside(panel).children.length).toBeGreaterThan(0),
      );
      expect(close).toHaveFocus();
      expect(asked).toBe(1);
      // The site has a <main> round all of it, which makes a panel's header
      // no header of the page.
      const { violations } = await axe.run(screen.getByTestId(panel), {
        rules: { 'landmark-no-duplicate-banner': { enabled: false } },
      });
      expect(violations).toEqual([]);
    },
  );

  it('on Your PCs opens what the plugin needs, with the focus on its line', async () => {
    await theBuilds();
    await fireEvent.click(screen.getByTestId('haul-your-pcs'));
    const setup = screen.getByTestId('haul-setup');
    await waitFor(() => expect(setup.querySelector('summary')).toHaveFocus());
    expect(setup).toHaveAttribute('open');
    expect(asked).toBe(1);
    arrives();
    await waitFor(() => expect(setup.children.length).toBe(2));
    expect(setup.querySelector('summary')).toHaveFocus();
  });

  it('is not needed where the address asks for the panel, or on a page with no builds', async () => {
    await theBuilds({ buy: 'together' });
    await waitFor(() =>
      expect(screen.getByTestId('haul-where-panel')).toBeVisible(),
    );
    expect(asked).toBe(1);
    cleanup();
    asked = 0;
    site.part = new LatePart(() => ((asked += 1), new Promise(() => {})));
    vi.mocked(api.getHaul).mockResolvedValue({ ...HAUL, builds: [] });
    render(HaulBoard);
    await screen.findByTestId('haul-empty');
    await waitFor(() => expect(asked).toBe(1));
  });

  it('is not needed either when Frontier sends them back: what it said is in the panel', async () => {
    history.replaceState(null, '', '/build/haul?auth=denied');
    vi.mocked(api.getCarrierLink).mockResolvedValue({
      ...NO_LINKS,
      available: true,
    });
    await theBuilds();
    await waitFor(() =>
      expect(screen.getByTestId('haul-carrier-panel')).toBeVisible(),
    );
    expect(location.search).toBe('');
    arrives();
    expect(await screen.findByTestId('haul-carrier-link-note')).toBeVisible();
  });
});

describe('when they cannot be fetched', () => {
  const said = 'This part of Haul could not be opened. Your ticks are kept.';

  it('says so until the panel is closed, and the next press tries again', async () => {
    await theBuilds();
    await fireEvent.click(screen.getByTestId('haul-fit-open'));
    fails();
    expect(await screen.findByText(said)).toBeVisible();
    expect(loadPageAgain).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByTestId('haul-fit-panel-close'));
    expect(screen.queryByText(said)).toBeNull();
    await fireEvent.click(screen.getByTestId('haul-carrier-open'));
    expect(asked).toBe(2);
    arrives();
    await waitFor(() =>
      expect(inside('haul-carrier-panel').children.length).toBeGreaterThan(0),
    );
    expect(screen.queryByText(said)).toBeNull();
  });

  it('loads the page again over a new build of the site', async () => {
    site.newBuild.mockResolvedValue(true);
    await theBuilds();
    await fireEvent.click(screen.getByTestId('haul-where-open'));
    fails();
    await waitFor(() => expect(loadPageAgain).toHaveBeenCalledOnce());
    expect(screen.queryByText(said)).toBeNull();
  });
});
