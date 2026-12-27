// "Your 2026": the page. Real systems, made-up flying (tests/test_journal_year.py).
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { ApiError } from '@ed-finder/api-client/core';
import { QueryClient } from '@tanstack/svelte-query';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type { JournalYear } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { commanderShown } from '$lib/persistence/stores';
import recorded from '../../../../cypress/fixtures/journeys/year.json';
import Host from './YourYearTestHost.svelte';

vi.mock('$lib/api/client', () => ({ getYear: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const everybody = recorded.everybody as unknown as JournalYear;
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const asked = vi.mocked(api.getYear);
const member = {
  loading: false,
  authenticated: true,
  user: { account_id: 'one' },
} as unknown as Partial<AuthState>;
const text = (element: Element | null) =>
  element?.textContent?.replace(/\s+/gu, ' ').trim() ?? '';

beforeEach(() => {
  localStorage.clear();
  commanderShown.set('all');
  session.set(member);
  asked
    .mockReset()
    .mockImplementation((_period, whose) =>
      Promise.resolve(
        (whose ? recorded.first : recorded.everybody) as unknown as JournalYear,
      ),
    );
});
afterEach(cleanup);

async function open(period: string | null = '2026'): Promise<void> {
  render(Host, { asked: period });
  await screen.findByTestId('year-figures');
}

describe('a year', () => {
  it('says how far, what was first, the best day and the farthest place', async () => {
    await open();
    expect(text(screen.getByRole('heading', { level: 1 }))).toBe('Your 2026');
    expect(text(screen.getByTestId('year-figures'))).toMatch(
      /^Light years flown 332.* And 47 light years on a carrier/u,
    );
    expect(
      screen.getByRole('img', {
        name: /: 332 light years flown, the farthest/u,
      }),
    ).toBeTruthy();
    expect(text(screen.getByTestId('year-best'))).toContain(
      'Sunday 20 December 3 samples worth at least 105 M',
    );
    expect(text(screen.getByTestId('year-far'))).toContain(
      everybody.farthest!.system_name,
    );
    expect(text(screen.getByTestId('year-paid'))).toContain(
      'Only you see this',
    );
    expect(text(screen.getByTestId('year-built'))).toContain(
      '5 builds finished, 2 ports among them. 214,330 t went into them.',
    );
    // Build has another number, and nobody has to wonder why.
    await fireEvent.click(screen.getByRole('button', { name: 'What counts?' }));
    expect(
      screen.getByText(
        /^The building sites you docked at that were finished in 2026\. .+ Build can have more: those finished at another time/u,
      ),
    ).toBeVisible();
    expect(
      within(screen.getByTestId('year-life'))
        .getAllByRole('listitem')
        .map((one) => text(one)),
    ).toEqual(
      everybody.life.map(({ name, samples }) =>
        expect.stringContaining(`${samples} ${name}`),
      ),
    );
    const found = await axe.run(document.body, {
      rules: {
        'color-contrast': { enabled: false },
        region: { enabled: false },
      },
    });
    expect(found.violations.map(({ id }) => id)).toEqual([]);
  });

  it('says a sum once where only one thing was sold', async () => {
    asked.mockResolvedValue({ ...everybody, sold_scans_cr: 0 });
    await open();
    expect(text(screen.getByTestId('year-paid'))).toBe(
      'What it paid 74.6 M For samples. Only you see this.',
    );
  });

  it('is asked again when they come back from an upload', async () => {
    const client = new QueryClient();
    const { unmount } = render(Host, { asked: '2026', client });
    await screen.findByTestId('year-figures');
    unmount();
    asked.mockResolvedValue({ ...everybody, light_years: 12_345 });
    render(Host, { asked: '2026', client });
    await waitFor(() =>
      expect(text(screen.getByTestId('year-figures'))).toContain('12,345'),
    );
    expect(asked).toHaveBeenCalledTimes(2);
    // The next time the site is away: what there was stays.
    asked.mockRejectedValue(new Error('away'));
    await client.refetchQueries();
    expect(text(screen.getByTestId('year-figures'))).toContain('12,345');
    expect(screen.queryByText('Try again')).toBeNull();
    asked.mockRejectedValue(new ApiError(401, '/journal/year/2026', {}));
    await client.refetchQueries();
    expect(await screen.findByText('Sign in again to see it.')).toBeTruthy();
    expect(screen.queryByTestId('year-figures')).toBeNull();
  });

  it('is asked for one commander once they are chosen', async () => {
    await open();
    await fireEvent.click(
      within(screen.getByTestId('commander-switch')).getByText(
        'Test Commander One',
      ),
    );
    await waitFor(() =>
      expect(asked).toHaveBeenLastCalledWith(
        '2026',
        everybody.commanders[0].commander_id,
        expect.any(String),
        expect.anything(),
      ),
    );
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('shows a picture to keep, with a name on it only when they want one', async () => {
    await open();
    await fireEvent.click(
      screen.getByRole('button', { name: 'A picture to keep' }),
    );
    const panel = document.querySelector<HTMLElement>('#year-picture')!;
    expect(within(panel).getByRole('checkbox')).not.toBeChecked();
    expect(text(panel)).toContain(
      'With the name: Test Commander One and Test Commander Two',
    );
    expect(text(panel)).toContain('What you were paid is not on it.');
  });
});

describe('without a year to show', () => {
  it('says so where the journals have nothing of it', async () => {
    asked.mockResolvedValue({
      ...everybody,
      period: '2024',
      first_day: null,
      last_day: null,
    });
    render(Host, { asked: '2024' });
    expect(await screen.findByText('Nothing of 2024 here')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'A picture to keep' }),
    ).toBeNull();
  });
  it('asks nothing of a visitor, and offers another try after trouble', async () => {
    session.set({ loading: false, authenticated: false, user: null });
    const { unmount } = render(Host, { asked: null });
    expect(await screen.findByText('Sign in to see your year')).toBeTruthy();
    expect(asked).not.toHaveBeenCalled();
    unmount();
    session.set(member);
    asked.mockRejectedValueOnce(new Error('away'));
    render(Host, { asked: null });
    await fireEvent.click(await screen.findByText('Try again'));
    await screen.findByTestId('year-figures');
  });
  it('asks nobody to sign in while the site does not answer', async () => {
    session.set({
      loading: false,
      authenticated: false,
      user: null,
      error: 'away',
    });
    render(Host, { asked: null });
    expect(
      await screen.findByText(/ED-Finder does not answer just now/u),
    ).toBeTruthy();
    expect(screen.queryByText('Sign in to see your year')).toBeNull();
  });
  it('offers no other try where there is too much to add up', async () => {
    asked.mockRejectedValue(new ApiError(422, '/journal/year/2026', {}));
    render(Host, { asked: '2026' });
    expect(text(await screen.findByRole('alert'))).toContain(
      'One of its months has more lines than ED-Finder adds up at once.',
    );
    expect(screen.queryByText('Try again')).toBeNull();
  });
});
