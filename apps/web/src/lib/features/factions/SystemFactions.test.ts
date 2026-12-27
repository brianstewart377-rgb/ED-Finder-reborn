// The Factions tab of a system's page, and its chart. Real readings of 32
// Lyncis, Achenar and HR 5295 (see factions.test.ts).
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
import type { FactionHistory, SystemFactions } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { parseId64 } from '$lib/domain/id64';
import lyncisHistory from '../../../../cypress/fixtures/journeys/factions/32-lyncis-history.json';
import lyncis from '../../../../cypress/fixtures/journeys/factions/32-lyncis.json';
import achenarHistory from '../../../../cypress/fixtures/journeys/factions/achenar-history.json';
import war from '../../../../cypress/fixtures/journeys/factions/hr-5295.json';
import nobody from '../../../../cypress/fixtures/journeys/lp-634-1/factions.json';
import Host from './FactionsTestHost.svelte';
import {
  alongTime,
  chartTop,
  linePath,
  namedDays,
  readingLine,
} from './influence-chart';

vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  getMyFactions: vi.fn(),
  getSystemFactions: vi.fn(),
  getFactionHistory: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const now = new Date('2026-12-22T09:00:00Z');
const system = parseId64(lyncis.system_id64);
const kept = lyncisHistory as unknown as FactionHistory;
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const factions = vi.mocked(api.getSystemFactions);
const history = vi.mocked(api.getFactionHistory);

beforeEach(() => {
  localStorage.clear();
  theAccount.clear();
  // The chart measures its own width, which jsdom cannot.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    },
  );
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: 'one' },
  } as unknown as Partial<AuthState>);
  factions.mockReset().mockResolvedValue(lyncis as SystemFactions);
  history.mockReset().mockResolvedValue(kept);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const text = (element: Element | null) =>
  element?.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
const lines = () =>
  [...document.querySelectorAll('[data-faction]')].map((one) => text(one));

describe('who runs a system', () => {
  it('says who, how much and by how much, and lists every faction', async () => {
    render(Host, { system, now });
    await screen.findByText('Run by');
    expect(
      text(document.querySelector('[data-faction-control]')).replace(
        / Lead shrinking.*17 Dec/u,
        '',
      ),
    ).toBe(
      'Run by The Armory Coalition 48.2% of the influence +3.8 Lead, in points',
    );
    // With its history there is why it needs a look, as on the member's page.
    await waitFor(() =>
      expect(text(document.querySelector('.reasons'))).toBe(
        'Lead shrinking 3.8 points, was 26.5 on 17 Dec',
      ),
    );
    expect(lines()).toEqual([
      'The Armory Coalition In control Corporate · Independent 48.2%',
      'The Fatherhood Democracy · Federation 44.4% Expansion coming',
      'HIP 43296 Labour Democracy · Federation 7.3%',
    ]);
    expect(
      screen.getByRole('button', { name: 'Read 19 hours ago' }),
    ).toBeVisible();
    // By the name the choice has on that page.
    expect(
      screen.getByRole('link', { name: 'All your systems' }),
    ).toHaveAttribute('href', '/system/factions');
  });

  it('works signed out, and asks for no history', async () => {
    session.set({ loading: false, authenticated: false });
    factions.mockResolvedValue(war as SystemFactions);
    render(Host, { system, now });
    await screen.findByText('Run by');
    expect(text(document.querySelector('.reasons'))).toBe(
      'War Mako Militia against Constitution Party of Daii',
    );
    expect(text(screen.getByTestId('faction-history'))).toBe(
      'The last weeks Sign in and bookmark it to keep its history.',
    );
    // Spansh writes "Anarchy"; the game has called it Criminal since December.
    expect(lines()[1]).toBe(
      'Mako Militia In control Criminal · Independent 39.9% War',
    );
    expect(history).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'All your systems' })).toBeNull();
  });

  it('does not say that an old reading’s war is on', async () => {
    factions.mockResolvedValue(war as SystemFactions);
    history.mockResolvedValue({ ...kept, readings: [] });
    render(Host, { system, now: new Date('2027-01-10T09:00:00Z') });
    await screen.findByRole('button', { name: 'Read 19 days ago' });
    expect(text(document.querySelector('.reasons'))).toBe(
      'Level Constitution Party of Daii has the same share',
    );
    const chip = within(
      document.querySelector<HTMLElement>('[data-faction="Mako Militia"]')!,
    ).getByText('War');
    expect(chip).toHaveClass('quiet');
  });

  it('says that nobody lives there, and offers to try again', async () => {
    factions.mockResolvedValue(nobody);
    const { unmount } = render(Host, { system, now });
    expect(await screen.findByText(/Nobody lives here yet/u)).toBeVisible();
    expect(screen.queryByTestId('faction-history')).toBeNull();
    unmount();
    factions.mockReset().mockRejectedValueOnce(new Error('offline'));
    factions.mockResolvedValue(lyncis as SystemFactions);
    render(Host, { system, now });
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Try again' }),
    );
    expect(await screen.findByText('Run by')).toBeVisible();
  });
});

describe('the last weeks', () => {
  const said = async (answer: Partial<FactionHistory>) => {
    history.mockResolvedValue({ ...kept, ...answer });
    const { unmount } = render(Host, { system, now });
    const panel = await screen.findByTestId('faction-history');
    await waitFor(() =>
      expect(panel).not.toHaveTextContent('Reading its history'),
    );
    const words = text(panel.querySelector('.state-copy'));
    unmount();
    return words;
  };

  it('says why there is no line yet', async () => {
    expect(await said({ ready: false, readings: [] })).toBe(
      'This site does not keep history yet.',
    );
    expect(await said({ mine: false, readings: [] })).toBe(
      'Bookmark it to keep its history.',
    );
    expect(await said({ readings: [] })).toBe('History starts tonight.');
    expect(await said({ readings: kept.readings.slice(-1) })).toBe(
      'One reading so far. The line starts with the next one.',
    );
  });

  it('draws a line for each faction, and goes from reading to reading by the keys', async () => {
    render(Host, { system, now });
    const chart = await screen.findByRole('slider');
    expect(document.querySelectorAll('path.line')).toHaveLength(3);
    expect(document.querySelectorAll('path.line.lit')).toHaveLength(1);
    expect(chart).toHaveAttribute(
      'aria-valuetext',
      '21 Dec: The Armory Coalition 48.2%, The Fatherhood 44.4%, HIP 43296 Labour 7.3%',
    );
    await fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(
      [...screen.getByTestId('influence-said').children].map((one) =>
        text(one),
      ),
    ).toEqual(['20 Dec', '51.2%', '41.0%']);
    await fireEvent.keyDown(chart, { key: 'Home' });
    expect(chart).toHaveAttribute('aria-valuenow', '1');
    await fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(chart).toHaveAttribute('aria-valuenow', '1');
    await fireEvent.blur(chart);
    expect(chart).toHaveAttribute('aria-valuenow', '20');
  });

  it('has every figure in a table, the newest first', async () => {
    render(Host, { system, now });
    const table = await screen.findByTestId('influence-table');
    const rows = [...table.querySelectorAll('tr')].map((row) =>
      [...row.children].map((cell) => text(cell)),
    );
    expect(rows).toHaveLength(21);
    expect(rows.slice(0, 2)).toEqual([
      ['Read', 'The Armory Coalition', 'The Fatherhood', 'HIP 43296 Labour'],
      ['21 Dec 13:20', '48.2%', '44.4%', '7.3%'],
    ]);
  });

  it('ends at the reading there is now, when the night has not kept it yet', async () => {
    history.mockResolvedValue({
      ...kept,
      readings: kept.readings.slice(0, -1),
    });
    render(Host, { system, now });
    const chart = await screen.findByRole('slider');
    expect(chart).toHaveAttribute('aria-valuemax', '20');
    expect(chart.getAttribute('aria-valuetext')).toMatch(/^21 Dec: /u);
  });
});

describe('where the lines go', () => {
  const readings = achenarHistory.readings as FactionHistory['readings'];

  it('leaves a gap where a faction is not in a reading', () => {
    const [one, two, three, four] = structuredClone(readings);
    delete two.shares['Achenar Empire League'];
    const path = linePath(
      [one, two, three, four],
      'Achenar Empire League',
      (at) => at * 10,
      () => 5,
    );
    expect(path).toBe('M0.0 5.0M20.0 5.0L30.0 5.0');
  });

  it('puts each reading where its time is, under a round top', () => {
    const along = alongTime(readings);
    expect([along[0], along.at(-1)]).toEqual([0, 1]);
    expect(along.toSorted((a, b) => a - b)).toEqual(along);
    expect(chartTop(readings)).toBe(0.3);
    expect(chartTop([{ ...readings[0], shares: { Alone: 1 } }])).toBe(1);
    const named = namedDays(along, 6);
    expect(named.length).toBeLessThanOrEqual(7);
    expect([named[0], named.at(-1)]).toEqual([0, readings.length - 1]);
    expect(namedDays(alongTime(readings.slice(0, 2)), 6)).toEqual([0, 1]);
  });

  it('says a reading with the largest share first', () => {
    expect(readingLine(kept.readings[0])).toMatch(
      /^\d+ \w{3}: .+ \d+\.\d%(, .+ \d+\.\d%)+$/u,
    );
  });
});

it('passes the accessibility checks', async () => {
  render(Host, { system, now });
  await screen.findByRole('slider');
  const { violations } = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  expect(violations).toEqual([]);
});

it('takes the side of a faction the member follows', async () => {
  theAccount.has.one = { faction: { 'The Fatherhood': 'follow' } };
  render(Host, { system, now });
  await waitFor(() =>
    expect(text(document.querySelector('.reasons'))).toBe(
      'Catching up 3.8 points behind, was 26.5 points behind on 17 Dec',
    ),
  );
  expect(document.querySelector('.reasons .good')).not.toBeNull();
  expect(lines().filter((one) => one.includes('You follow it'))).toEqual([
    expect.stringContaining('The Fatherhood'),
  ]);
});
