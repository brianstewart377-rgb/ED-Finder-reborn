// "Go to", as the shell has it. The systems are real and nobody's: the answers
// are made up in the shape the site gives them.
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
import { tick } from 'svelte';
import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
import {
  autocompleteSystems,
  getExobiologyLastSeen,
  getHaulCarriers,
  getHaulColonies,
  getSystemNotes,
  type AutocompleteSystemsResponse,
} from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import { recentSystems } from '$lib/persistence/recent-systems';
import { goTo } from './go-to.svelte';
import GoToTestHost from './GoToTestHost.svelte';

const { page } = vi.hoisted(() => ({
  page: { url: new URL('http://localhost/build/haul') },
}));
vi.mock('$app/state', () => ({
  page,
  updated: { check: vi.fn().mockResolvedValue(false) },
}));
vi.mock('$app/navigation', () => ({
  afterNavigate: vi.fn(),
  beforeNavigate: vi.fn(),
  goto: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  autocompleteSystems: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
  getSystemNotes: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});
const session = auth as typeof auth & { set: (value: AuthState) => void };
const signedIn = (yes: boolean) =>
  session.set({
    authenticated: yes,
    loading: false,
    user: yes
      ? { account_id: 'one', commander_name: null, is_owner: false }
      : null,
    ownerClaimAvailable: false,
    error: null,
  } as AuthState);

const SOL = { id64: parseId64('10477373803'), name: 'Sol' };
const SOLATI = { id64: parseId64('2869977885097'), name: 'Solati' };
const LP = { id64: parseId64('6131166483162'), name: 'LP 634-1' };
const LHS = { id64: parseId64('5068463809865'), name: 'LHS 1047' };
const found = (...results: object[]) =>
  ({ results }) as unknown as AutocompleteSystemsResponse;

// jsdom has no dialogs that stand over the page: these do what the box needs.
beforeAll(async () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  await import('./GoToBox.svelte');
});

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  queryClient.clear();
  goTo.shut();
  page.url = new URL('http://localhost/build/haul');
  signedIn(true);
  vi.mocked(getExobiologyLastSeen).mockResolvedValue({
    system: null,
    seen_at: null,
    source: null,
  } as unknown as Awaited<ReturnType<typeof getExobiologyLastSeen>>);
  vi.mocked(getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [],
  });
  vi.mocked(getHaulColonies).mockResolvedValue({
    colonies: [],
    claims_known: true,
    planned: [],
  } as unknown as Awaited<ReturnType<typeof getHaulColonies>>);
  vi.mocked(getSystemNotes).mockResolvedValue([
    { system_id64: LP.id64, system_name: LP.name, bookmarked: true },
  ] as unknown as Awaited<ReturnType<typeof getSystemNotes>>);
  vi.mocked(autocompleteSystems).mockResolvedValue(found(SOL, SOLATI));
  recentSystems.set([LHS]);
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

const box = () => screen.queryByTestId('go-to-box');
const field = () => screen.getByRole('combobox');
const lines = () =>
  [...box()!.querySelectorAll('.line .name a > span')].map(
    (one) => one.textContent,
  );
const marked = () =>
  document.getElementById(field().getAttribute('aria-activedescendant') ?? '')
    ?.textContent;
const type = (value: string) => fireEvent.input(field(), { target: { value } });
async function open(): Promise<void> {
  await fireEvent.click(screen.getByTestId('go-to'));
  await waitFor(() => expect(box()).toBeVisible());
}

describe('the keys that open it', () => {
  it.each([
    ['a slash', { key: '/' }],
    ['Ctrl and K', { key: 'k', ctrlKey: true }],
    ['the Mac key and K', { key: 'k', metaKey: true }],
  ])(
    'are %s, which the browser then does nothing else with',
    async (_, key) => {
      render(GoToTestHost);
      expect(await fireEvent.keyDown(document.body, key)).toBe(false);
      await waitFor(() => expect(box()).toBeVisible());
      expect(field()).toHaveFocus();
    },
  );

  it('leave a slash in a field where it is typed, and Ctrl and K work there', async () => {
    render(GoToTestHost);
    const other = screen.getByLabelText('A field');
    expect(await fireEvent.keyDown(other, { key: '/' })).toBe(true);
    expect(box()).toBeNull();
    await fireEvent.keyDown(other, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(box()).toBeVisible());
  });

  it('do nothing while something else has the whole page', async () => {
    render(GoToTestHost);
    const question = document.createElement('div');
    question.setAttribute('aria-modal', 'true');
    document.body.append(question);
    await fireEvent.keyDown(document.body, { key: '/' });
    await goTo.show();
    expect(box()).toBeNull();
    question.remove();
  });
});

describe('what it lists', () => {
  it('is their own systems and then the pages, with nothing typed', async () => {
    render(GoToTestHost);
    await open();
    await waitFor(() => expect(lines()[0]).toBe('LP 634-1'));
    expect(lines().slice(0, 4)).toEqual([
      'LP 634-1',
      'LHS 1047',
      'Now',
      'Find',
    ]);
    expect(
      [...box()!.querySelectorAll('[role=rowgroup]')].map((one) =>
        one.getAttribute('aria-label'),
      ),
    ).toEqual(['Your bookmarks', 'Looked at lately', 'Pages']);
    expect(autocompleteSystems).not.toHaveBeenCalled();
    // The page they are on has a key for it at the top.
    expect(lines()).not.toContain('Where to buy');
    expect((await axe.run(box()!)).violations).toEqual([]);
  });

  it('comes all at once, so that nothing moves under the mark', async () => {
    let answer: (notes: never[]) => void = () => {};
    vi.mocked(getSystemNotes).mockReturnValue(
      new Promise((done) => (answer = done)),
    );
    render(GoToTestHost);
    await open();
    expect(lines()).toEqual([]);
    expect(within(box()!).getByRole('status')).toHaveTextContent('Looking…');
    // A page that is typed waits for nothing.
    await type('map');
    expect(lines()[0]).toBe('Map');
    await type('');
    answer([]);
    await waitFor(() =>
      expect(lines().slice(0, 2)).toEqual(['LHS 1047', 'Now']),
    );
  });

  it('is for a visitor what this browser knows, and the pages without a sign-in', async () => {
    signedIn(false);
    render(GoToTestHost);
    await open();
    expect(lines()).toEqual([
      'LHS 1047',
      'Now',
      'Find',
      'Map',
      'System',
      'Build',
      'Exobiology',
      'Account',
    ]);
    expect(getSystemNotes).not.toHaveBeenCalled();
  });

  it('is for some letters the pages, their own systems and then all others', async () => {
    vi.mocked(autocompleteSystems).mockResolvedValue(found(LP, SOL));
    render(GoToTestHost);
    await open();
    await waitFor(() => expect(lines()[0]).toBe('LP 634-1'));
    await type('lp');
    await waitFor(() => expect(lines()).toEqual(['LP 634-1', 'Sol']));
    expect(within(box()!).getByText('Other systems')).toBeVisible();
    await type('h');
    expect(lines()).toEqual(['Haul', 'Now', 'LHS 1047']);
    expect(autocompleteSystems).toHaveBeenCalledTimes(1);
  });

  it('says when there is nothing, or when it could not be read', async () => {
    vi.mocked(autocompleteSystems).mockResolvedValueOnce(found());
    render(GoToTestHost);
    await open();
    await type('z');
    expect(within(box()!).getByRole('status')).toHaveTextContent(
      'One more letter for a system.',
    );
    await type('zz');
    await waitFor(() =>
      expect(within(box()!).getByRole('status')).toHaveTextContent(
        'Nothing by that name.',
      ),
    );
    vi.mocked(autocompleteSystems).mockRejectedValue(new Error('No network'));
    await type('zzz');
    await waitFor(
      () =>
        expect(within(box()!).getByRole('status')).toHaveTextContent(
          'The systems could not be read just now.',
        ),
      { timeout: 5000 },
    );
  });
});

describe('going there', () => {
  it('goes with Enter to the marked one, which up and down move', async () => {
    render(GoToTestHost);
    await open();
    await type('so');
    await waitFor(() => expect(lines()).toEqual(['Sol', 'Solati']));
    expect(marked()).toBe('Sol');
    await fireEvent.keyDown(field(), { key: 'ArrowDown' });
    expect(marked()).toBe('Solati');
    await fireEvent.keyDown(field(), { key: 'ArrowDown' });
    expect(marked()).toBe('Sol');
    await fireEvent.keyDown(field(), { key: 'ArrowUp' });
    await fireEvent.keyDown(field(), { key: 'Enter' });
    expect(goto).toHaveBeenCalledExactlyOnceWith(
      `/system?system=${SOLATI.id64}`,
    );
    expect(box()).toBeNull();
  });

  it('shuts with Escape, and with the word Close', async () => {
    render(GoToTestHost);
    await open();
    expect(await fireEvent.keyDown(field(), { key: 'Escape' })).toBe(false);
    expect(box()).toBeNull();
    await open();
    await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(box()).toBeNull();
    expect(goto).not.toHaveBeenCalled();
  });

  it('is not left over the page that Back goes to', async () => {
    render(GoToTestHost);
    await open();
    const [went] = vi.mocked(afterNavigate).mock.calls.at(-1)!;
    const by = (type: string) => went({ type } as Parameters<typeof went>[0]);
    // The page they came to is ready only now.
    by('link');
    await tick();
    expect(box()).not.toBeNull();
    by('popstate');
    await waitFor(() => expect(box()).toBeNull());
  });

  it('waits for the answer to the last letters when Enter comes first', async () => {
    let answer: (found: AutocompleteSystemsResponse) => void = () => {};
    render(GoToTestHost);
    await open();
    await type('so');
    await waitFor(() => expect(lines()).toEqual(['Sol', 'Solati']));
    vi.mocked(autocompleteSystems).mockReturnValue(
      new Promise((done) => (answer = done)),
    );
    // What is left of the answer before is not what was meant.
    await type('sol');
    expect(lines()).toEqual(['Sol', 'Solati']);
    await fireEvent.keyDown(field(), { key: 'Enter' });
    expect(goto).not.toHaveBeenCalled();
    answer(found(SOLATI, SOL));
    await waitFor(() =>
      expect(goto).toHaveBeenCalledExactlyOnceWith(
        `/system?system=${SOL.id64}`,
      ),
    );
  });

  it('has a system’s plan, its place on the map and the search near it beside the marked one', async () => {
    render(GoToTestHost);
    await open();
    await type('sol');
    await waitFor(() => expect(lines()).toEqual(['Sol', 'Solati']));
    const to = (name: string) =>
      screen.getByRole('link', { name, hidden: true });
    expect(to('Plan: Sol')).toHaveAttribute(
      'href',
      `/build/plan?system=${SOL.id64}`,
    );
    expect(to('Map: Sol')).toHaveAttribute('href', `/map?system=${SOL.id64}`);
    expect(to('Search near here: Sol')).toHaveAttribute(
      'href',
      expect.stringContaining(`near=${SOL.id64}`),
    );
    // Tab goes from the field to these, and not to every other line's.
    expect(to('Plan: Sol')).toHaveAttribute('tabindex', '0');
    expect(to('Plan: Solati')).toHaveAttribute('tabindex', '-1');
    const [begins] = vi.mocked(beforeNavigate).mock.calls.at(-1)!;
    const nothing = {} as Parameters<typeof begins>[0];
    // Another way begun before is no reason to shut.
    begins(nothing);
    await tick();
    expect(box()).not.toBeNull();
    // Not at the press, but as the way there begins: before that it would take
    // back its own step in the history, and the new page's with it.
    await fireEvent.click(to('Plan: Sol'));
    expect(box()).not.toBeNull();
    begins(nothing);
    await waitFor(() => expect(box()).toBeNull());
  });
});
