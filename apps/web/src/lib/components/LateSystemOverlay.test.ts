import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { auth } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import AppShellTestHost from './AppShellTestHost.svelte';
import LateSystemOverlay from './LateSystemOverlay.svelte';

type TestPage = { url: URL; state: App.PageState };
const site = vi.hoisted(() => ({
  page: { url: new URL('http://localhost/'), state: {} } as {
    url: URL;
    state: object;
  },
  /** How often the pop-up's code was asked for, and whether it was there. */
  asked: 0,
  gone: false,
  newBuild: vi.fn<() => Promise<boolean>>(),
}));
vi.mock('$app/state', () => ({
  get page() {
    return site.page;
  },
  updated: { check: site.newBuild },
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('./SystemOverlay.svelte', async () => {
  const standIn = await import('./LateSystemOverlayStandIn.svelte');
  return {
    get default() {
      site.asked += 1;
      if (site.gone) throw new Error('Failed to fetch the module');
      return standIn.default;
    },
  };
});

const sol = parseId64('10477373803');
const achenar = parseId64('164098653');

// The stand-in is there before the clock is stopped.
beforeAll(() => import('./SystemOverlay.svelte'));

beforeEach(() => {
  site.asked = 0;
  site.gone = false;
  site.newBuild.mockReset().mockResolvedValue(false);
  vi.spyOn(auth, 'bootstrap').mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the pop-up’s code', () => {
  async function open(path: string, forMs: number) {
    vi.useFakeTimers();
    render(AppShellTestHost, {
      props: {
        initialPage: { url: new URL(path, 'http://localhost'), state: {} },
        installPage: (page: TestPage) => {
          site.page = page;
        },
      },
    });
    await vi.advanceTimersByTimeAsync(forMs);
  }

  it.each([
    '/',
    '/account',
    '/build/plan',
    '/map',
    '/system?system=10477373803',
  ])('is never fetched on %s', async (path) => {
    await open(path, 60_000);
    expect(site.asked).toBe(0);
  });

  it('is fetched on Find a little after the page, before any press', async () => {
    await open('/find', 1_000);
    expect(site.asked).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(site.asked).toBe(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('opening it', () => {
  it('opens on the system asked for, then on another, with the code fetched once', async () => {
    const { rerender } = render(LateSystemOverlay, { id64: sol });
    expect(await screen.findByRole('dialog')).toHaveTextContent(sol);
    await rerender({ id64: null });
    expect(screen.queryByRole('dialog')).toBeNull();
    await rerender({ id64: achenar });
    expect(await screen.findByRole('dialog')).toHaveTextContent(achenar);
    expect(site.asked).toBe(1);
  });

  it('loads the page again when a new build has taken its file away', async () => {
    const reload = vi.fn();
    site.gone = true;
    site.newBuild.mockResolvedValue(true);
    render(LateSystemOverlay, { id64: sol, reload });
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so when it cannot be fetched, and tries again at the next press', async () => {
    const reload = vi.fn();
    site.gone = true;
    const { rerender } = render(LateSystemOverlay, { id64: sol, reload });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This system could not be opened.',
    );
    expect(reload).not.toHaveBeenCalled();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Load the page again' }),
    );
    expect(reload).toHaveBeenCalledOnce();

    site.gone = false;
    await rerender({ id64: null, reload });
    expect(screen.queryByRole('alert')).toBeNull();
    await rerender({ id64: achenar, reload });
    expect(await screen.findByRole('dialog')).toHaveTextContent(achenar);
  });
});
