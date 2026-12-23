// Where to sell what is carried. The answers are the ones the site's own code
// gives for real stations and real journal lines (tests/test_to_sell.py and
// tests/test_my_samples.py hold the files to the code).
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
import type {
  ExobiologyHolding,
  ExobiologyMySamples,
  ExobiologySellingStation,
  ExobiologyWhereToSell,
} from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import mine from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';
import ExobiologyViews from './ExobiologyViewsTestHost.svelte';
import {
  atRiskLine,
  MUCH_AT_RISK,
  nothingKnown,
  stationFacts,
  toSell,
} from './selling';

vi.mock('$lib/api/client', () => ({
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
  autocompleteSystems: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const where = recorded as ExobiologyWhereToSell;
const [TOGETHER] = (mine as ExobiologyMySamples).holdings;
const STATION = where.samples.nearest!;
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const places = vi.mocked(api.getExobiologyWhereToSell);
const samples = vi.mocked(api.getExobiologyMySamples);

beforeEach(() => {
  localStorage.clear();
  session.set({ loading: false, authenticated: true });
  samples.mockReset().mockResolvedValue(mine as ExobiologyMySamples);
  places.mockReset().mockResolvedValue(where);
  vi.mocked(api.getExobiologyLastSeen).mockReset().mockResolvedValue({});
});
afterEach(cleanup);

const text = (testId: string) =>
  screen.getByTestId(testId).textContent!.replace(/\s+/gu, ' ').trim();
const holding = (change: Partial<ExobiologyHolding>): ExobiologyHolding => ({
  ...TOGETHER,
  ...change,
});
const station = (
  change: Partial<ExobiologySellingStation>,
): ExobiologySellingStation => ({ ...STATION, ...change });

describe('the nearest place to sell', () => {
  async function open(): Promise<HTMLElement> {
    render(ExobiologyViews);
    await fireEvent.click(screen.getByRole('tab', { name: 'My samples' }));
    return screen.findByTestId('exo-sell');
  }

  it('names the station once where it buys both, with all it takes to go there', async () => {
    const block = await open();
    expect(screen.getAllByTestId('exo-sell-part')).toHaveLength(1);
    const said = text('exo-sell');
    for (const part of [
      'Samples and scans',
      'The Pipework',
      'NGC 5315 Sector PD-S b4-1',
      '3,118.5 ly · large pad · 5,037 ls from the star',
      'Vista Genomics and Universal Cartographics seen on 17 December 2026',
      'From Eta Carinae, where you were on 21 December 2026.',
    ])
      expect(said).toContain(part);
    expect(
      within(block).getByRole('link', {
        name: 'Show NGC 5315 Sector PD-S b4-1 on the map',
      }),
    ).toHaveAttribute('href', '/map?system=2957217181161');
    expect(
      within(block).getByRole('button', { name: /copy/iu }),
    ).toBeInTheDocument();
    const found = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(found.violations.map((one) => one.id)).toEqual([]);
  });

  it('names a large pad further on where the nearest may not have one', async () => {
    const nearest = station({
      name: 'Nearer',
      largest_pad: null,
      distance_to_arrival_ls: 124_809,
    });
    places.mockResolvedValue({
      ...where,
      samples: { nearest, large_pad: STATION },
    });
    await open();
    expect(text('exo-sell')).toContain(
      'pad not known · 124,809 ls from the star A long flight in',
    );
    expect(text('exo-sell-large')).toContain('The Pipework');
    // The scans have a place of their own then.
    expect(screen.getAllByTestId('exo-sell-part')).toHaveLength(2);
  });

  it('says how far it looked where it found nothing, and names no station', async () => {
    places.mockResolvedValue({
      ...where,
      samples: {},
      scans: {},
      looked_to_ly: 812.3,
    });
    await open();
    expect(text('exo-sell')).toContain('Nothing known within 812.3 ly.');
    expect(screen.queryByRole('link', { name: /on the map/iu })).toBeNull();
  });

  it('is not asked for, or shown, with nothing to sell', async () => {
    const none = holding({
      total_cr: 0,
      samples: [],
      samples_cr: 0,
      samples_total: 0,
      scans: null,
    });
    samples.mockResolvedValue({ holdings: [none] });
    render(ExobiologyViews);
    await fireEvent.click(screen.getByRole('tab', { name: 'My samples' }));
    await screen.findByTestId('exo-lose');
    expect(screen.queryByTestId('exo-sell')).toBeNull();
    expect(places).not.toHaveBeenCalled();
    expect(toSell(none, where)).toEqual([]);
  });

  it('keeps the samples on the page when the places cannot be read', async () => {
    places.mockRejectedValue(new Error('503'));
    render(ExobiologyViews);
    await fireEvent.click(screen.getByRole('tab', { name: 'My samples' }));
    expect(await screen.findByTestId('exo-sell-problem')).toBeVisible();
    expect(text('exo-lose')).toContain('120 M');
  });

  it('is plain about what it does not know', () => {
    expect(nothingKnown({ ...where, last_seen: {} })).toContain(
      'does not know where you are',
    );
    expect(nothingKnown({ ...where, looked_to_ly: null })).toContain(
      'no list of stations',
    );
    expect(
      stationFacts(station({ distance_ly: 0, distance_to_arrival_ls: null })),
    ).toBe('where you are · large pad');
  });
});

describe('above the target list', () => {
  it('says what is not sold and how far it is to sell it, and leads there', async () => {
    render(ExobiologyViews);
    await waitFor(() =>
      expect(text('exo-at-risk')).toContain(
        '120 M not sold by your journals up to 21 December 2026. Nearest place to sell: 3,118.5 ly.',
      ),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'See My samples' }),
    );
    expect(await screen.findByTestId('exo-lose')).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'My samples' })).toHaveFocus(),
    );
  });

  it('is there only when there is much to lose', () => {
    expect(
      atRiskLine(holding({ total_cr: MUCH_AT_RISK - 1 }), where),
    ).toBeNull();
    expect(atRiskLine(null, where)).toBeNull();
    expect(atRiskLine(TOGETHER, null)).toEqual({
      sum: '120 M not sold',
      nearest: null,
    });
  });

  it('goes by the greater part of it, and makes up no distance', () => {
    const scans = { nearest: station({ distance_ly: 12 }) };
    const mostlyScans = holding({ samples_cr: 1, total_cr: 50_000_000 });
    expect(atRiskLine(mostlyScans, { ...where, scans })!.nearest).toBe(
      'Nearest place to sell: 12 ly.',
    );
    expect(atRiskLine(TOGETHER, { ...where, scans })!.nearest).toBe(
      'Nearest place to sell: 3,118.5 ly.',
    );
    expect(atRiskLine(TOGETHER, { ...where, samples: {} })!.nearest).toBeNull();
    expect(
      atRiskLine(TOGETHER, { ...where, last_seen: {} })!.nearest,
    ).toBeNull();
  });
});
