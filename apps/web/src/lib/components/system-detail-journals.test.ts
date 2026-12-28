import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getSystem,
  getSystemEconomies,
  getSystemFirsts,
  listV3PlanBodies,
} from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { referenceSystemDetail } from '$lib/api/v3-system-fixtures';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import { detailOf } from '$lib/system-map/recorded-systems';
import SystemDetailTestHost from './SystemDetailTestHost.svelte';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getSystem: vi.fn(),
  getSystemEconomies: vi.fn(),
  getSystemFirsts: vi.fn(),
  listV3PlanBodies: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const session = auth as typeof auth & {
  set: (value: Partial<AuthState>) => void;
};
const signedIn = (account_id: string) =>
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id, commander_name: null, is_owner: false },
  });
const system = referenceSystemDetail();
const id64 = parseId64(String(system.id64));
const [inJournals, notInJournals] = system.bodies;
const scanned_at = '2023-03-25T15:50:57Z';
const NOTHING_DONE = {
  scanned: false,
  mapped: false,
  landed: false,
  sampled: [],
};

async function theList(): Promise<HTMLElement> {
  return screen.findByRole('list', { name: 'System bodies' });
}

describe('who was first at each body, on the system page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    vi.mocked(getSystem).mockResolvedValue(system);
    vi.mocked(getSystemEconomies).mockRejectedValue(new Error('not here'));
    vi.mocked(listV3PlanBodies).mockRejectedValue(new Error('not here'));
    vi.mocked(getSystemFirsts).mockResolvedValue({
      system_id64: String(system.id64),
      visits: 3,
      first_visited_at: '2023-03-25T15:40:00Z',
      last_visited_at: '2026-12-04T20:00:00Z',
      every_body_scanned: false,
      bodies: [
        {
          frontier_body_id: String(inJournals.id),
          body_name: inJournals.name,
          discovered: { state: 'first', scanned_at },
          mapped: { state: 'already', scanned_at },
          walked: null,
          done: {
            scanned: true,
            mapped: true,
            landed: false,
            sampled: ['Ostrinum Brain Tree'],
          },
        },
      ],
    });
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

  it('marks the bodies in the list and says it in full on the card', async () => {
    signedIn('one');
    render(SystemDetailTestHost, { props: { id64, tab: 'bodies' } });
    const list = await theList();
    await within(list).findByText('First: discovered · Before you: mapped');
    within(list).getByText('You: scanned, mapped, sampled');
    expect(list.querySelectorAll('.journal-mark')).toHaveLength(2);

    const card = () =>
      document.querySelector('[data-journal-firsts]')?.textContent;
    const choose = (name: string) =>
      fireEvent.click(
        within(list).getByText(name, { exact: true }).closest('button')!,
      );
    await choose(inJournals.name);
    expect(card()).toContain('You scanned and mapped it.');
    expect(card()).toContain('Samples finished: Ostrinum Brain Tree.');
    expect(card()).toContain(
      'You were first to discover it (scanned 25 Mar 2023).',
    );
    expect(card()).toContain('Already mapped when you scanned it');
    await choose(notInJournals.name);
    expect(card()).toContain('Not in the journals you have uploaded');
    expect(document.body.textContent).not.toMatch(/never visited/i);
  });

  const box = () => screen.findByRole('region', { name: 'Your history here' });

  it('says in one box when you were there and how much you have done', async () => {
    signedIn('one');
    render(SystemDetailTestHost, { props: { id64, tab: 'overview' } });
    expect(await box()).toHaveTextContent(
      'You have been here 3 times, first on 25 Mar 2023, last on 4 Dec 2026.',
    );
    expect(
      within(await box())
        .getAllByRole('listitem')
        .map((one) => one.textContent),
    ).toEqual([
      `1 of ${system.bodies.length} known bodies scanned`,
      '1 mapped',
      '1 species sampled',
    ]);
    expect(getSystemFirsts).toHaveBeenCalledTimes(1);
  });

  it('leaves nothing to scan that cannot be scanned: the point a pair circles', async () => {
    const maia = detailOf('maia');
    vi.mocked(getSystem).mockResolvedValue(maia);
    vi.mocked(getSystemFirsts).mockResolvedValue({
      system_id64: String(maia.id64),
      visits: 1,
      first_visited_at: '2023-03-25T15:40:00Z',
      last_visited_at: '2023-03-25T15:40:00Z',
      every_body_scanned: false,
      bodies: [],
    });
    signedIn('one');
    render(SystemDetailTestHost, {
      props: { id64: maia.id64, tab: 'overview' },
    });
    // 56 rows, six of them such points.
    expect(await box()).toHaveTextContent('0 of 50 known bodies scanned');
  });

  it('counts each of two commanders by name', async () => {
    signedIn('one');
    const answer = await getSystemFirsts(String(id64));
    const [first_visited_at, last_visited_at] = [
      '2026-02-01T10:00:00Z',
      '2026-02-01T10:00:00Z',
    ];
    vi.mocked(getSystemFirsts).mockResolvedValue({
      ...answer,
      by_commander: [
        {
          name: 'Test Commander Two',
          visits: 1,
          first_visited_at,
          last_visited_at,
        },
      ],
    });
    render(SystemDetailTestHost, { props: { id64, tab: 'overview' } });
    expect(await box()).toHaveTextContent(
      'Test Commander Two has been here once, on 1 Feb 2026.',
    );
    expect(await box()).not.toHaveTextContent('You have been here');
  });

  it('says every body was scanned only when the game did', async () => {
    signedIn('one');
    const answer = await getSystemFirsts(String(id64));
    vi.mocked(getSystemFirsts).mockResolvedValue({
      ...answer,
      every_body_scanned: true,
    });
    render(SystemDetailTestHost, { props: { id64, tab: 'overview' } });
    expect(await box()).toHaveTextContent('Every body scanned by you');
  });

  it('says of a system the journals do not mention only that', async () => {
    signedIn('one');
    vi.mocked(getSystemFirsts).mockResolvedValue({
      system_id64: String(id64),
      visits: 0,
      first_visited_at: null,
      last_visited_at: null,
      every_body_scanned: false,
      bodies: [],
    });
    render(SystemDetailTestHost, { props: { id64, tab: 'overview' } });
    expect((await box()).textContent?.trim()).toMatch(
      /^Your history here\s*Not in the journals you have uploaded\.$/u,
    );
  });

  it('has no mark for a body the journals mention but show nothing done at', async () => {
    signedIn('one');
    const answer = await getSystemFirsts(String(id64));
    vi.mocked(getSystemFirsts).mockResolvedValue({
      ...answer,
      bodies: [
        {
          ...answer.bodies[0],
          discovered: null,
          mapped: null,
          done: NOTHING_DONE,
        },
      ],
    });
    render(SystemDetailTestHost, { props: { id64, tab: 'bodies' } });
    const list = await theList();
    await waitFor(() => expect(getSystemFirsts).toHaveBeenCalledTimes(2));
    expect(list.querySelector('.journal-mark')).toBeNull();
  });

  it('asks nothing and says nothing signed out', async () => {
    session.set({ loading: false, authenticated: false, user: null });
    render(SystemDetailTestHost, { props: { id64, tab: 'bodies' } });
    const list = await theList();
    await fireEvent.click(within(list).getAllByRole('button')[0]);
    expect(getSystemFirsts).not.toHaveBeenCalled();
    expect(document.querySelector('[data-journal-firsts]')).toBeNull();
    expect(document.querySelector('[data-your-history]')).toBeNull();
  });

  it('says nothing, not "not in your journals", when they could not be read', async () => {
    signedIn('one');
    vi.mocked(getSystemFirsts).mockRejectedValue(new Error('offline'));
    render(SystemDetailTestHost, { props: { id64, tab: 'bodies' } });
    const list = await theList();
    await waitFor(() => expect(getSystemFirsts).toHaveBeenCalled());
    await fireEvent.click(within(list).getAllByRole('button')[0]);
    expect(document.querySelector('[data-journal-firsts]')).toBeNull();
  });

  it('never shows one account what another was told', async () => {
    signedIn('one');
    render(SystemDetailTestHost, { props: { id64, tab: 'bodies' } });
    await within(await theList()).findByText(/^First:/);
    vi.mocked(getSystemFirsts).mockReturnValue(new Promise(() => {}));
    signedIn('two');
    await waitFor(() =>
      expect(document.querySelector('.journal-mark')).toBeNull(),
    );
    expect(document.querySelector('[data-your-history]')).toBeNull();
    expect(getSystemFirsts).toHaveBeenCalledTimes(2);
  });
});
