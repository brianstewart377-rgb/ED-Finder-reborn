import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getSystem,
  getSystemEconomies,
  getSystemSummary,
} from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { referenceSystemDetail } from '$lib/api/v3-system-fixtures';
import { auth } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import { recordedSystemEconomies } from '$lib/features/explore/economy-fixtures';
import { selectedSystem } from '$lib/persistence/stores';
import InspectPageTestHost from '../../routes/system/InspectPageTestHost.svelte';
import AppShellTestHost from './AppShellTestHost.svelte';

type TestPage = { url: URL; state: App.PageState };
const { navigation, mockedGoto } = vi.hoisted(() => ({
  navigation: {
    page: {
      url: new URL('http://localhost/find'),
      state: {} as App.PageState,
    },
  },
  mockedGoto: vi.fn(),
}));
vi.mock('$app/state', () => ({
  get page() {
    return navigation.page;
  },
}));
vi.mock('$app/navigation', () => ({ goto: mockedGoto }));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getSystem: vi.fn(),
  getSystemSummary: vi.fn(),
  getSystemEconomies: vi.fn(),
}));

const selectedId = parseId64('9007199254740993');
const inspectedId = parseId64('42');
const anchor = {
  id64: parseId64('43'),
  name: 'Anchor A',
  x: 12,
  y: -34,
  z: 56,
};

function mount(path: string, state: App.PageState = {}) {
  return render(AppShellTestHost, {
    props: {
      initialPage: { url: new URL(path, 'http://localhost'), state },
      installPage: (page: TestPage) => {
        navigation.page = page;
      },
    },
  });
}

function restore(path: string, state: App.PageState = {}) {
  navigation.page.state = state;
  navigation.page.url = new URL(path, 'http://localhost');
}

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
  localStorage.clear();
  selectedSystem.hydrate();
  selectedSystem.set(null);
  vi.spyOn(auth, 'bootstrap').mockResolvedValue(undefined);
  vi.mocked(getSystem).mockImplementation(async (id64) =>
    referenceSystemDetail({ id64, name: `System ${id64}` }),
  );
  vi.mocked(getSystemEconomies).mockResolvedValue(
    recordedSystemEconomies('sol-economies.json'),
  );
  // The bar's name look-up answers nothing until a test says otherwise.
  vi.mocked(getSystemSummary).mockImplementation(() => new Promise(() => {}));
  mockedGoto.mockImplementation(
    async (destination: string | URL, options?: { state?: App.PageState }) => {
      restore(String(destination), options?.state ?? {});
    },
  );
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
});

describe('AppShell and the Map tab', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('takes the old #map address there too', async () => {
    window.history.replaceState(null, '', `/#map/system/${selectedId}`);
    mount('/');
    await waitFor(() =>
      expect(mockedGoto).toHaveBeenCalledWith(`/map?system=${selectedId}`, {
        replaceState: true,
      }),
    );
  });

  it('leaves Find where it is with a system still selected and its search cleared', async () => {
    window.history.replaceState(null, '', `/find?selected=${selectedId}`);
    mount(`/find?selected=${selectedId}`);
    await screen.findByTestId('selected-system-context');
    expect(mockedGoto).not.toHaveBeenCalled();
  });

  it('has no bar about the system on the map: its card says the same', async () => {
    mount(`/map?system=${selectedId}`);
    await waitFor(() => expect(get(selectedSystem).value).toBe(selectedId));
    expect(screen.queryByTestId('selected-system-context')).toBeNull();
    // Nor is its name asked for, to show nowhere.
    expect(getSystemSummary).not.toHaveBeenCalled();
  });
});

describe('Skip to main content', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('goes to the page’s content, and to no other page', async () => {
    mount(`/system?system=${selectedId}`);
    const link = screen.getByRole('link', { name: 'Skip to main content' });
    const target = link.getAttribute('href')!;
    expect(document.querySelector(target)).toHaveTextContent('Shell content');
    window.history.replaceState(null, '', target);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(mockedGoto).not.toHaveBeenCalled();
  });
});

describe('AppShell selection hydration', () => {
  it('hydrates a lossless passive selection without opening detail', async () => {
    mount(`/find?selected=${selectedId}`);
    expect(
      await screen.findByTestId('selected-system-context'),
    ).toHaveTextContent(selectedId);
    expect(get(selectedSystem).value).toBe(selectedId);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getSystem).not.toHaveBeenCalled();
    expect(mockedGoto).not.toHaveBeenCalled();
  });

  it('names the selected system in the bar with one small look-up, not the whole detail', async () => {
    // LP 634-1 as the live site holds it: all 5 of its bodies.
    vi.mocked(getSystemSummary).mockResolvedValue({
      name: 'LP 634-1',
      loadedBodyCount: 5,
      sourceBodyCount: 5,
    });
    mount(`/find?selected=${selectedId}`);
    const chip = await screen.findByTestId('selected-system-context');
    await waitFor(() =>
      expect(chip).toHaveTextContent('Selected system LP 634-1'),
    );
    expect(chip).not.toHaveTextContent(selectedId);
    expect(getSystemSummary).toHaveBeenCalledExactlyOnceWith(
      selectedId,
      expect.any(AbortSignal),
    );
    expect(getSystem).not.toHaveBeenCalled();
  });

  it('keeps the id64 in the bar when the name cannot be had', async () => {
    vi.mocked(getSystemSummary).mockRejectedValue(new Error('offline'));
    mount(`/find?selected=${selectedId}`);
    const chip = await screen.findByTestId('selected-system-context');
    await waitFor(() => expect(getSystemSummary).toHaveBeenCalled());
    expect(chip).toHaveTextContent(`Selected system ${selectedId}`);
  });

  it("leaves the bar out on a system's plan, which already shows that system, but not on the list of plans", async () => {
    mount(`/find?selected=${selectedId}`);
    await screen.findByTestId('selected-system-context');
    restore(`/build/plan?system=${selectedId}`);
    await waitFor(() =>
      expect(screen.queryByTestId('selected-system-context')).toBeNull(),
    );
    expect(screen.getByText('Shell content')).toBeInTheDocument();
    restore('/build');
    await screen.findByTestId('selected-system-context');
    // Haul has the Plan | Haul switch instead.
    vi.mocked(getSystemSummary).mockClear();
    restore(`/build/haul?system=${inspectedId}`);
    await waitFor(() =>
      expect(screen.queryByTestId('selected-system-context')).toBeNull(),
    );
    // Nor is its name asked for, to show nowhere.
    expect(get(selectedSystem).value).toBe(inspectedId);
    expect(getSystemSummary).not.toHaveBeenCalled();
    restore('/build/plan?choose=1');
    await screen.findByTestId('selected-system-context');
    // With no system in the address the plan shown is the selected system's.
    restore('/build/plan');
    await waitFor(() =>
      expect(screen.queryByTestId('selected-system-context')).toBeNull(),
    );
  });

  it('keeps the bar when the plan page lists the systems because the address names no real system', async () => {
    mount(`/find?selected=${selectedId}`);
    await screen.findByTestId('selected-system-context');
    for (const junk of ['junk', '', '-5', '99999999999999999999999']) {
      // A real plan in between, so each junk address is a fresh change.
      restore(`/build/plan?system=${selectedId}`);
      await waitFor(() =>
        expect(screen.queryByTestId('selected-system-context')).toBeNull(),
      );
      restore(`/build/plan?system=${junk}`);
      expect(
        await screen.findByTestId('selected-system-context'),
      ).toHaveTextContent('Open plan');
    }
  });

  it('opens explicit detail without creating a passive selection', async () => {
    selectedSystem.set(selectedId);
    mount(`/find?system=${inspectedId}`);
    await screen.findByRole('dialog', { name: 'System Detail' });
    expect(get(selectedSystem).value).toBeNull();
    expect(screen.queryByTestId('selected-system-context')).toBeNull();
  });

  it('closes only system, and clearing selected leaves the independent overlay open', async () => {
    const path = `/find?archetype=flexible&selected=${selectedId}&system=${inspectedId}&view=cards`;
    mount(path, { anchor });
    await screen.findByRole('dialog', { name: 'System Detail' });
    expect(get(selectedSystem).value).toBe(selectedId);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Close system detail' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(navigation.page.url.searchParams.toString()).toBe(
      `archetype=flexible&selected=${selectedId}&view=cards`,
    );
    expect(get(selectedSystem).value).toBe(selectedId);
    expect(navigation.page.state.anchor).toEqual(anchor);

    restore(path, { anchor });
    await screen.findByRole('dialog', { name: 'System Detail' });
    const cleared = new URL(navigation.page.url);
    cleared.searchParams.delete('selected');
    restore(cleared.href, { anchor });
    await waitFor(() => expect(get(selectedSystem).value).toBeNull());
    expect(
      screen.getByRole('dialog', { name: 'System Detail' }),
    ).toBeInTheDocument();
    expect(navigation.page.url.searchParams.get('system')).toBe(inspectedId);
    expect(navigation.page.url.searchParams.get('archetype')).toBe('flexible');
    expect(navigation.page.url.searchParams.get('view')).toBe('cards');
    expect(screen.queryByTestId('selected-system-context')).toBeNull();
  });

  it('rehydrates navigation and Back/Forward page URLs without writing history', async () => {
    const paths = [
      `/find?selected=${selectedId}`,
      `/find?selected=${inspectedId}`,
      '/find',
    ];
    mount(paths[0]);
    await waitFor(() => expect(get(selectedSystem).value).toBe(selectedId));
    restore(paths[1]);
    await waitFor(() => expect(get(selectedSystem).value).toBe(inspectedId));
    restore(paths[2]);
    await waitFor(() => expect(get(selectedSystem).value).toBeNull());
    // SvelteKit publishes the restored URL through page on popstate.
    for (const [path, expected] of [
      [paths[1], inspectedId],
      [paths[0], selectedId],
      [paths[1], inspectedId],
    ] as const) {
      restore(path);
      await fireEvent(window, new PopStateEvent('popstate'));
      await waitFor(() => expect(get(selectedSystem).value).toBe(expected));
    }
    expect(mockedGoto).not.toHaveBeenCalled();
  });

  it.each(['selected=invalid', 'selected=42&selected=43', 'selected='])(
    'fails closed on %s without falling back to the overlay id',
    async (query) => {
      selectedSystem.set(selectedId);
      mount(`/find?${query}&system=${inspectedId}`);
      await screen.findByRole('dialog', { name: 'System Detail' });
      expect(get(selectedSystem).value).toBeNull();
    },
  );

  it('retains the existing detail selection contract on other routes', async () => {
    mount(`/system?system=${inspectedId}&selected=${selectedId}`);
    expect(
      await screen.findByTestId('selected-system-context'),
    ).toHaveTextContent(inspectedId);
    expect(screen.queryByRole('dialog')).toBeNull();
    restore('/build/plan');
    await waitFor(() => expect(get(selectedSystem).value).toBe(inspectedId));
    restore('/find');
    await waitFor(() => expect(get(selectedSystem).value).toBeNull());
  });

  it('round trips the Explore query and current anchor through the context chip Inspect link', async () => {
    const shell = mount(
      `/find?archetype=flexible&min-tier=A&page_size=1&offset=2&selected=${selectedId}`,
      { anchor },
    );
    const chip = await screen.findByTestId('selected-system-context');
    const link = within(chip).getByRole('link', { name: 'System' });
    const origin = navigation.page.url.searchParams.toString();
    const destination = new URL(
      link.getAttribute('href')!,
      navigation.page.url,
    );
    expect(destination.pathname).toBe('/system');
    expect(destination.searchParams.get('from')).toBe(origin);
    expect(destination.searchParams.get('system')).toBe(selectedId);
    const currentAnchor = { ...anchor, x: 99 };
    navigation.page.state = { anchor: currentAnchor };
    await fireEvent.click(link);
    expect(mockedGoto).toHaveBeenCalledWith(
      destination.pathname + destination.search,
      {
        replaceState: false,
        state: { anchor: currentAnchor },
        keepFocus: true,
        noScroll: true,
      },
    );
    shell.unmount();
    const inspect = render(InspectPageTestHost, {
      props: {
        initialPage: navigation.page,
        installPage: (page: TestPage) => {
          navigation.page = page;
        },
      },
    });
    await fireEvent.click(
      screen.getByRole('link', { name: 'Back to results' }),
    );
    expect(navigation.page.url.searchParams.toString()).toBe(origin);
    expect(navigation.page.state.anchor).toEqual(currentAnchor);
    inspect.unmount();
    mount(navigation.page.url.href, navigation.page.state);
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(get(selectedSystem).value).toBe(selectedId));
  });
});
