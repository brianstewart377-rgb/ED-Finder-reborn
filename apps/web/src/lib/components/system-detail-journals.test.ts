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
      bodies: [
        {
          frontier_body_id: String(inJournals.id),
          body_name: inJournals.name,
          discovered: { state: 'first', scanned_at },
          mapped: { state: 'already', scanned_at },
          walked: null,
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
    expect(list.querySelectorAll('.journal-mark')).toHaveLength(1);

    const card = () =>
      document.querySelector('[data-journal-firsts]')?.textContent;
    const choose = (name: string) =>
      fireEvent.click(
        within(list).getByText(name, { exact: true }).closest('button')!,
      );
    await choose(inJournals.name);
    expect(card()).toContain(
      'You were first to discover it (scanned 25 Mar 2023).',
    );
    expect(card()).toContain('Already mapped when you scanned it');
    await choose(notInJournals.name);
    expect(card()).toContain('Not in the journals you have uploaded');
    expect(document.body.textContent).not.toMatch(/never visited/i);
  });

  it('asks nothing and says nothing signed out', async () => {
    session.set({ loading: false, authenticated: false, user: null });
    render(SystemDetailTestHost, { props: { id64, tab: 'bodies' } });
    const list = await theList();
    await fireEvent.click(within(list).getAllByRole('button')[0]);
    expect(getSystemFirsts).not.toHaveBeenCalled();
    expect(document.querySelector('[data-journal-firsts]')).toBeNull();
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
    expect(getSystemFirsts).toHaveBeenCalledTimes(2);
  });
});
