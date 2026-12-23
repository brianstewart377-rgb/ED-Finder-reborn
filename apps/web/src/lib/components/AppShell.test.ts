import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import { tick } from 'svelte';
import { get } from 'svelte/store';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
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

// The pop-up's code comes late (LateSystemOverlay.test.ts); here it is ready.
beforeAll(() => import('./SystemOverlay.svelte'));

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
    await waitFor(() => expect(get(selectedSystem).value).toBe(selectedId));
    expect(mockedGoto).not.toHaveBeenCalled();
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
    await waitFor(() => expect(get(selectedSystem).value).toBe(selectedId));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getSystem).not.toHaveBeenCalled();
    expect(mockedGoto).not.toHaveBeenCalled();
  });

  it('puts nothing above any page about the selected system, and does not ask for its name', async () => {
    mount(`/find?selected=${selectedId}`);
    await waitFor(() => expect(get(selectedSystem).value).toBe(selectedId));
    for (const path of [
      '/',
      '/account',
      '/exobiology',
      '/build',
      '/build/plan?choose=1',
      `/system?system=${inspectedId}`,
      `/map?system=${selectedId}`,
    ]) {
      restore(path);
      await waitFor(() =>
        expect(navigation.page.url.href).toBe(`http://localhost${path}`),
      );
      // The page itself comes straight after the skip link.
      expect(
        screen.getByRole('link', { name: 'Skip to main content' })
          .nextElementSibling,
      ).toHaveAttribute('id', 'main-content');
      expect(document.body).not.toHaveTextContent('Selected system');
    }
    // It is still kept: Plan and the Map open on it.
    expect(get(selectedSystem).value).toBe(selectedId);
    expect(getSystemSummary).not.toHaveBeenCalled();
  });

  it('opens explicit detail without creating a passive selection', async () => {
    selectedSystem.set(selectedId);
    mount(`/find?system=${inspectedId}`);
    await screen.findByRole('dialog', { name: 'System Detail' });
    expect(get(selectedSystem).value).toBeNull();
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
    await waitFor(() => expect(get(selectedSystem).value).toBe(inspectedId));
    expect(screen.queryByRole('dialog')).toBeNull();
    restore('/build/plan');
    await waitFor(() => expect(get(selectedSystem).value).toBe(inspectedId));
    restore('/find');
    await waitFor(() => expect(get(selectedSystem).value).toBeNull());
  });
});

describe('another member signing in in the same browser', () => {
  type State = Parameters<Parameters<typeof auth.subscribe>[0]>[0];
  const member = (account_id: string): State => ({
    loading: false,
    authenticated: true,
    user: { account_id, commander_name: null, is_owner: false },
    ownerClaimAvailable: false,
    error: null,
  });

  it('starts every page again, with nothing kept of the member before', async () => {
    let state: State = { ...member(''), authenticated: false, user: null };
    const told = new Set<(state: State) => void>();
    vi.spyOn(auth, 'subscribe').mockImplementation((run) => {
      told.add(run);
      run(state);
      return () => told.delete(run);
    });
    const tell = (next: State) => {
      state = next;
      for (const run of told) run(next);
    };
    mount('/build');
    const box = screen.getByRole('textbox', { name: 'A box' });
    const theirs = ['ed-finder', 'haul-sites'];
    // Signing in at first, and being told again who it is, changes nothing.
    tell(member('one'));
    await tick();
    queryClient.setQueryData(theirs, 'of the first member');
    tell(member('one'));
    await tick();
    expect(screen.getByRole('textbox', { name: 'A box' })).toBe(box);
    expect(queryClient.getQueryData(theirs)).toBe('of the first member');
    tell(member('two'));
    await tick();
    expect(screen.getByRole('textbox', { name: 'A box' })).not.toBe(box);
    expect(queryClient.getQueryData(theirs)).toBeUndefined();
  });
});
