// "Factions of my systems": the page. The systems are real, as read in December
// 2026; whose they are is made up (see factions.test.ts).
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
import type { MyFactions } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { commanderShown } from '$lib/persistence/stores';
import recorded from '../../../../cypress/fixtures/journeys/factions/my-factions.json';
import Host from './FactionsTestHost.svelte';

vi.mock('$lib/api/client', () => ({
  getMyFactions: vi.fn(),
  getSystemFactions: vi.fn(),
  getFactionHistory: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const now = new Date('2026-12-22T09:00:00Z');
const real = recorded as unknown as MyFactions;
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const asked = vi.mocked(api.getMyFactions);
const member = (account_id: string) =>
  ({
    loading: false,
    authenticated: true,
    user: { account_id },
  }) as unknown as Partial<AuthState>;

beforeEach(() => {
  localStorage.clear();
  commanderShown.set('all');
  session.set(member('one'));
  asked.mockReset().mockResolvedValue(real);
});
afterEach(cleanup);

const text = (element: Element | null) =>
  element?.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
const cards = () => [
  ...document.querySelectorAll<HTMLElement>('[data-needs-look]'),
];
const rows = () => [
  ...document.querySelectorAll<HTMLElement>('[data-faction-row]'),
];
async function open(): Promise<void> {
  render(Host, { now });
  await screen.findByRole('heading', { name: 'Factions' });
  await waitFor(() =>
    expect(rows().length + cards().length).toBeGreaterThan(0),
  );
}

describe('the member’s systems', () => {
  it('shows the ones that need a look first, each with why', async () => {
    await open();
    expect(text(screen.getByTestId('my-factions-facts'))).toBe(
      '10 systems 4 need a look',
    );
    expect(cards().map((card) => card.dataset.why)).toEqual([
      'conflict',
      'conflict',
      'shrinking',
      'conflict',
    ]);
    const lyncis = cards()[2];
    expect(text(lyncis)).toBe(
      '32 Lyncis Lead shrinking 3.8 points, was 26.5 on 17 Dec ' +
        'The Armory Coalition 48.2% The Fatherhood 44.4% ' +
        'Colony of Test Commander Two Read 19 hours ago',
    );
    expect(within(lyncis).getByRole('link')).toHaveAttribute(
      'href',
      '/system?system=182276082019&tab=factions',
    );
  });

  it('has the others on one line each: who, how much, by how much, and the change', async () => {
    await open();
    expect(rows().map((row) => text(row))).toEqual([
      '78 o Virginis Colony of Test Commander Two Union of Igbonii Values Party 37.8% +1.3 +1.3 since 10 Dec 2 days ago',
      'HR 5128 Planned Movement for Lien Coalition 27.0% +5.5 −2.4 since 3 Dec 1 day ago',
      'Sol Bookmark Mother Gaia 27.0% +5.8 not yet Expansion ending 11 hours ago',
      'HIP 10570 Colony of Test Commander Two HIP 10570 Constitution Party 30.8% +6.9 −1.3 since 14 Dec 2 days ago',
      'Achenar Colony of Test Commander One Achenar Empire League 28.1% +11.7 +1.8 since 16 Dec 11 hours ago',
      'Homam Planned Channel Zero 48.6% +20.2 not yet 6 days ago',
    ]);
    expect(text(screen.getByTestId('my-factions-under'))).toBe(
      '2 more have no factions yet.',
    );
  });

  it('shows one commander’s alone, by the choice kept for Build and the map', async () => {
    await open();
    const whose = screen.getByRole('group', { name: 'Whose systems to show' });
    await fireEvent.click(
      within(whose).getByRole('button', { name: 'Test Commander Two' }),
    );
    // The planned and the bookmarked ones are no commander's: only under All.
    expect(
      [...cards(), ...rows()].map((one) => text(one.querySelector('a'))),
    ).toEqual(['32 Lyncis', '78 o Virginis', 'HIP 10570']);
    expect(text(screen.getByTestId('my-factions-facts'))).toBe(
      '3 systems 1 needs a look',
    );
  });

  it('has no switch for one commander, and says so when nothing needs a look', async () => {
    asked.mockResolvedValue({
      ...real,
      my_commanders: real.my_commanders.slice(0, 1),
      systems: real.systems.filter((one) => one.system_name === 'Achenar'),
    });
    await open();
    expect(screen.queryByTestId('commander-switch')).toBeNull();
    expect(text(screen.getByTestId('nothing-to-look-at'))).toBe(
      'Nothing just now.',
    );
    expect(text(rows()[0])).toContain('Achenar Colony Achenar Empire League');
  });

  it('explains its rule with the figures it goes by', async () => {
    await open();
    await fireEvent.click(screen.getByRole('button', { name: 'Needs a look' }));
    expect(text(screen.getByRole('tooltip'))).toMatch(
      /under 5 points or would be gone within 7 days.*from 7% up/u,
    );
  });
});

describe('when there is nothing to show', () => {
  it('asks a visitor to sign in, and asks the site nothing', async () => {
    session.set({ loading: false, authenticated: false });
    render(Host, { now });
    expect(await screen.findByTestId('my-factions-sign-in')).toBeVisible();
    expect(asked).not.toHaveBeenCalled();
  });

  it('shows nobody else what a member saw', async () => {
    await open();
    session.set({ loading: false, authenticated: false });
    await screen.findByTestId('my-factions-sign-in');
    expect([...cards(), ...rows()]).toHaveLength(0);
    asked.mockReturnValue(new Promise(() => {}));
    session.set(member('two'));
    expect(await screen.findByText('Reading your systems…')).toBeVisible();
    expect([...cards(), ...rows()]).toHaveLength(0);
  });

  it('says how a system gets here', async () => {
    asked.mockResolvedValue({ ...real, systems: [] });
    render(Host, { now });
    expect(text(await screen.findByTestId('my-factions-none'))).toMatch(
      /claimed, planned or bookmarked/u,
    );
  });

  it('works before the site can keep history, and says so', async () => {
    asked.mockResolvedValue({
      ...real,
      ready: false,
      systems: real.systems.map((one) => ({ ...one, before: null })),
    });
    await open();
    // The conflicts are still known; the shrinking lead is not.
    expect(cards().map((card) => card.dataset.why)).toEqual([
      'conflict',
      'conflict',
      'conflict',
    ]);
    expect(text(screen.getByTestId('my-factions-under'))).toContain(
      'This site does not keep history yet.',
    );
    expect(document.body).not.toHaveTextContent('not yet');
  });

  it('offers to try again when the site cannot be reached', async () => {
    asked.mockRejectedValueOnce(new Error('offline'));
    render(Host, { now });
    const again = await screen.findByRole('button', { name: 'Retry' });
    await fireEvent.click(again);
    await waitFor(() => expect(rows()).toHaveLength(6));
  });
});

it('passes the accessibility checks', async () => {
  await open();
  const { violations } = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  expect(violations).toEqual([]);
});
