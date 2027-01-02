import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type { ExobiologySystemLife } from '$lib/api/client';
import { queryClient, queryKeys } from '$lib/api/query';
import { v3Body, v3System } from '$lib/api/v3-system-fixtures';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import recorded from '../../../cypress/fixtures/journeys/exobiology-system.json';
import SystemDetailTestHost from './SystemDetailTestHost.svelte';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getExobiologyLastSeen: vi.fn(),
  getExobiologySystem: vi.fn(),
  getHaulCarriers: vi.fn(),
  getSystem: vi.fn(),
  getSystemEconomies: vi.fn(),
  getSystemFactions: vi.fn(),
  getSystemFirsts: vi.fn(),
  getSystemPorts: vi.fn(),
  listV3PlanBodies: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});
const session = auth as typeof auth & {
  set: (value: Partial<AuthState>) => void;
};
const LIFE = recorded as unknown as ExobiologySystemLife;
const id64 = parseId64(LIFE.system.id64);
const [first] = LIFE.planets;
const bare = '7';
/** The planets of the recorded answer, and one with nothing on it. */
const system = api.systemDetailFromV3(
  v3System({ id64: LIFE.system.id64, name: LIFE.system.name }),
  [
    ...LIFE.planets.map((one) => ({ id: one.body_id, name: one.body_name })),
    { id: bare, name: `${LIFE.system.name} A 1` },
  ].map(({ id, name }) =>
    v3Body({ body_id: id, name, body_type: 'planet', is_main_star: null }),
  ),
  [],
  [],
);
const signIn = (inHere: boolean) =>
  session.set({
    loading: false,
    authenticated: inHere,
    user: inHere
      ? { account_id: 'one', commander_name: null, is_owner: false }
      : null,
  });

describe('what lives in a system, on its page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    for (const ask of [
      api.getSystemEconomies,
      api.getSystemFactions,
      api.getSystemFirsts,
      api.getSystemPorts,
      api.listV3PlanBodies,
    ])
      vi.mocked(ask).mockRejectedValue(new Error('not in this test'));
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({ system: null });
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [],
    });
    vi.mocked(api.getSystem).mockResolvedValue(system);
    vi.mocked(api.getExobiologySystem).mockResolvedValue(LIFE);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
        unobserve = vi.fn();
      },
    );
    signIn(true);
  });
  afterEach(() => {
    cleanup();
    signIn(false);
    vi.unstubAllGlobals();
  });

  it('leads from a planet with life to that planet on the map, with what it is worth on its card', async () => {
    render(SystemDetailTestHost, { props: { id64 } });
    const panel = await screen.findByTestId('system-life');
    await fireEvent.click(within(panel).getByRole('button', { name: 'A 4' }));
    expect(screen.getByRole('tab', { name: 'Bodies' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const card = await screen.findByRole('article');
    expect(card).toHaveAttribute('data-selected-body-key', first.body_id);
    const said = card.querySelector('[data-body-life] dd')?.textContent?.trim();
    expect(said).toMatch(/ M/u);
    // The same line stands at the planet in the list, and none at a bare one.
    const list = screen.getByRole('list', { name: 'System bodies' });
    const line = (name: string) =>
      within(list)
        .getByRole('button', { name: new RegExp(`${name}\\b`, 'u') })
        .querySelector('.alive')
        ?.textContent?.trim();
    expect(line(first.body_name)).toBe(said);
    expect(line(`${LIFE.system.name} A 1`)).toBeUndefined();
    expect(api.getExobiologySystem).toHaveBeenCalledTimes(1);
  });

  describe('on a phone', () => {
    const toView = vi.fn();
    let phone = true;
    beforeEach(() => {
      phone = true;
      toView.mockClear();
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: phone && query === '(max-width: 40rem)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
      Element.prototype.scrollIntoView = toView;
    });
    afterEach(() => {
      window.location.hash = '';
    });
    /** Whether the Life part stands before this heading of the page. */
    const before = (heading: string): boolean =>
      Boolean(
        screen
          .getByTestId('system-life')
          .compareDocumentPosition(
            screen.getByRole('heading', { name: heading }),
          ) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
    const allSampled: ExobiologySystemLife = {
      ...LIFE,
      planets: LIFE.planets.map((one) => ({ ...one, done: true })),
    };
    const comesAgain = async (answer: ExobiologySystemLife) => {
      vi.mocked(api.getExobiologySystem).mockResolvedValue(answer);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.systemLife('one', LIFE.system.id64),
      });
    };

    it('puts Life before the notes where nobody lives and something is left', async () => {
      render(SystemDetailTestHost, { props: { id64 } });
      await screen.findByTestId('system-life');
      await screen.findByRole('heading', { name: 'Where to build what' });
      expect(before('Your notes')).toBe(true);
      expect(before('Where to build what')).toBe(true);
      expect(screen.getAllByTestId('system-life')).toHaveLength(1);
    });

    it('leaves it after Economies where people live, and at a desk', async () => {
      vi.mocked(api.getExobiologySystem).mockResolvedValue({
        ...LIFE,
        lived_in: true,
      });
      render(SystemDetailTestHost, { props: { id64 } });
      await screen.findByTestId('system-life');
      await screen.findByRole('heading', { name: 'Where to build what' });
      expect(before('Where to build what')).toBe(false);
      cleanup();
      queryClient.clear();
      phone = false;
      vi.mocked(api.getExobiologySystem).mockResolvedValue(LIFE);
      render(SystemDetailTestHost, { props: { id64 } });
      await screen.findByTestId('system-life');
      await screen.findByRole('heading', { name: 'Where to build what' });
      expect(before('Where to build what')).toBe(false);
    });

    it('keeps it where it is when the last kind is sampled with the page open', async () => {
      render(SystemDetailTestHost, { props: { id64 } });
      await screen.findByTestId('system-life');
      expect(before('Your notes')).toBe(true);
      await comesAgain(allSampled);
      await screen.findByText(/all sampled by you/u);
      expect(before('Your notes')).toBe(true);
      // Opened when all of it is sampled already, it is where it always was.
      cleanup();
      queryClient.clear();
      render(SystemDetailTestHost, { props: { id64 } });
      await screen.findByText(/all sampled by you/u);
      await screen.findByRole('heading', { name: 'Where to build what' });
      expect(before('Where to build what')).toBe(false);
    });

    it('goes to Life for a link that ends in #life, once', async () => {
      window.location.hash = '#life';
      render(SystemDetailTestHost, { props: { id64 } });
      const life = await screen.findByTestId('system-life');
      expect(life).toHaveAttribute('id', 'life');
      await vi.waitFor(() => expect(toView).toHaveBeenCalledTimes(1));
      expect(toView.mock.contexts[0]).toBe(life);
      await comesAgain(allSampled);
      await screen.findByText(/all sampled by you/u);
      expect(toView).toHaveBeenCalledTimes(1);
    });

    it('goes nowhere without it', async () => {
      render(SystemDetailTestHost, { props: { id64 } });
      await screen.findByTestId('system-life');
      await screen.findByRole('heading', { name: 'Where to build what' });
      expect(toView).not.toHaveBeenCalled();
    });
  });

  it('asks nothing and says nothing of it for a visitor', async () => {
    signIn(false);
    render(SystemDetailTestHost, { props: { id64 } });
    await screen.findByRole('heading', { name: LIFE.system.name });
    expect(screen.queryByTestId('system-life')).toBeNull();
    expect(api.getExobiologySystem).not.toHaveBeenCalled();
  });
});
