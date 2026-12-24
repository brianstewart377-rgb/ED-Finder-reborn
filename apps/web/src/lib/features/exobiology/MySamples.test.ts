// "My samples". The answer it shows is the one the site's own code gives for
// real journal lines, most of them changed to another time and place
// (tests/test_my_samples.py holds the file to the code).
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
import { get } from 'svelte/store';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type {
  ExobiologyHolding,
  ExobiologyMySamples,
  ExobiologyWhereToSell,
} from '$lib/api/client';
import { commanderShown } from '$lib/persistence/stores';
import { auth, type AuthState } from '$lib/auth/auth';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import places from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';
import {
  axis,
  chartTop,
  credits,
  everyMonth,
  lastMonths,
  placeOf,
  worthOf,
} from './my-samples';
import ExobiologyViews from './ExobiologyViewsTestHost.svelte';
import { forgetSearch } from './last-search';
import { theTrips } from '$lib/features/trips-ahead/__fixtures__/the-trips';

vi.mock('$lib/api/client', async () => ({
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
  getMyRoute: vi.fn(),
  sendMyRoute: vi.fn(),
  autocompleteSystems: vi.fn(),
  ...(await import('$lib/features/trips-ahead/__fixtures__/the-trips'))
    .tripsApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const real = recorded as ExobiologyMySamples;
const [TOGETHER, FIRST, SECOND] = real.holdings;
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const asked = vi.mocked(api.getExobiologyMySamples);

/** An hour after the first commander's newest line. */
const NOW = new Date('2026-12-21T21:00:00Z');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  localStorage.clear();
  commanderShown.set('all');
  session.set({ loading: false, authenticated: true });
  asked.mockReset().mockResolvedValue(real);
  vi.mocked(api.getExobiologyLastSeen).mockReset().mockResolvedValue({});
  vi.mocked(api.getExobiologyWhereToSell)
    .mockReset()
    .mockResolvedValue(places as ExobiologyWhereToSell);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const only = (change: Partial<ExobiologyHolding>): ExobiologyMySamples => ({
  holdings: [{ ...FIRST, ...change }],
});

async function open(): Promise<void> {
  render(ExobiologyViews);
  await fireEvent.click(screen.getByRole('tab', { name: 'My samples' }));
}
async function openAndRead(): Promise<void> {
  await open();
  await screen.findByTestId('exo-lose');
}
const said = (testId: string) =>
  screen.getByTestId(testId).textContent!.replace(/\s+/gu, ' ').trim();

describe('the two views', () => {
  it('opens on My samples from the front page’s link', async () => {
    session.set({ loading: true, authenticated: false });
    render(ExobiologyViews, { first: 'mine' });
    session.set({ loading: false, authenticated: true });
    expect(
      await screen.findByRole('tab', { name: 'My samples' }),
    ).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByTestId('exo-lose')).toBeVisible();
  });

  it('opens on the targets, and reads the journals once', async () => {
    render(ExobiologyViews);
    expect(screen.getByRole('tab', { name: 'Targets' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await screen.findByLabelText('Where you are');
    await fireEvent.click(screen.getByRole('tab', { name: 'My samples' }));
    await screen.findByTestId('exo-lose');
    expect(screen.getByLabelText('Where you are')).not.toBeVisible();
    // Back and forth asks nothing again.
    await fireEvent.click(screen.getByRole('tab', { name: 'Targets' }));
    expect(screen.getByLabelText('Where you are')).toBeVisible();
    await fireEvent.click(screen.getByRole('tab', { name: 'My samples' }));
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('lead to the planned trip that Add to trip adds to', async () => {
    theTrips.clear();
    theTrips.has({ name: 'The older one' });
    const { trip_id } = theTrips.has({ name: 'Week out' });
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'one', commander_name: null, is_owner: false },
    });
    render(ExobiologyViews);
    expect(
      await screen.findByRole('link', { name: 'Your trip: Week out' }),
    ).toHaveAttribute('href', `/map?log=planned-${trip_id}`);
    cleanup();
    theTrips.clear();
    render(ExobiologyViews);
    await waitFor(() => expect(theTrips.asked).toBe(1));
    expect(screen.queryByRole('link', { name: /^Your trip/u })).toBeNull();
  });

  it('looks for no targets while the samples are what is open', async () => {
    forgetSearch();
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      system: { id64: '11304103', name: 'Eta Carinae' },
      seen_at: new Date().toISOString(),
      source: 'journal',
      longest_jump: { ly: 65, at: new Date().toISOString() },
    });
    const targets = vi.mocked(api.getExobiologyTargets);
    targets.mockReset().mockRejectedValue(new ApiError(503, '', null));
    render(ExobiologyViews, { first: 'mine' });
    await screen.findByTestId('exo-lose');
    await waitFor(() =>
      expect(document.querySelector('#exo-start')).toHaveValue('Eta Carinae'),
    );
    expect(targets).not.toHaveBeenCalled();
    // The first look at them is when it asks.
    await fireEvent.click(screen.getByRole('tab', { name: 'Targets' }));
    await waitFor(() => expect(targets).toHaveBeenCalledTimes(1));
    await fireEvent.click(screen.getByRole('tab', { name: 'My samples' }));
    await fireEvent.click(screen.getByRole('tab', { name: 'Targets' }));
    expect(targets).toHaveBeenCalledTimes(1);
  });

  it('goes by the arrow keys', async () => {
    render(ExobiologyViews);
    await fireEvent.keyDown(screen.getByRole('tab', { name: 'Targets' }), {
      key: 'ArrowRight',
    });
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'My samples' })).toHaveFocus(),
    );
    expect(await screen.findByTestId('exo-lose')).toBeVisible();
  });

  it('has no views for a visitor, and forgets a member who signs out', async () => {
    await openAndRead();
    session.set({ loading: false, authenticated: false });
    await screen.findByTestId('exo-signed-out');
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByTestId('exo-lose')).toBeNull();
    session.set({ loading: false, authenticated: true });
    expect(await screen.findByRole('tab', { name: 'Targets' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.queryByTestId('exo-lose')).toBeNull();
  });
});

describe('what the member would lose', () => {
  it('says one sum, what it is made of, and how fresh it is', async () => {
    asked.mockResolvedValue(only({}));
    await openAndRead();
    expect(
      screen.getByRole('heading', {
        name: 'If you die now you lose about 108 M',
      }),
    ).toBeVisible();
    expect(said('exo-lose')).toContain('105 M 3 samples, 1 with the bonus');
    expect(said('exo-lose')).toContain('3.0 M 5 bodies in 3 systems, 1 mapped');
    expect(screen.queryByTestId('sold-since')).toBeNull();
    expect(said('exo-fresh')).toContain(
      'From your journals, up to 21 December 2026',
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'What you lose if you die' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Lose your ship and all of it goes.',
    );
  });

  const whose = () =>
    within(screen.getByRole('group', { name: 'Whose samples to show' }));

  it('shows whose each is, and each commander apart', async () => {
    await openAndRead();
    expect(whose().getByRole('button', { name: 'All' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      screen.getAllByTestId('exo-whose').map((one) => one.textContent),
    ).toEqual(
      [...TOGETHER.samples, ...TOGETHER.unfinished].map((one) => one.commander),
    );
    await fireEvent.click(
      whose().getByRole('button', { name: 'Second Pilot' }),
    );
    expect(
      screen.getByRole('heading', {
        name: 'On board on 30 November, 12:30 12.0 M',
      }),
    ).toBeVisible();
    expect(screen.getAllByTestId('exo-sample')).toHaveLength(1);
    expect(screen.queryByTestId('exo-whose')).toBeNull();
    expect(said('exo-fresh')).toContain('up to 30 November 2026');
    // The choice Haul, Build and the flight log go by.
    expect(get(commanderShown).value).toBe(SECOND.journal_fid);
    await fireEvent.click(whose().getByRole('button', { name: 'Test Pilot' }));
    expect(said('exo-lose')).toContain(
      'You last died on 3 September 2026, on foot, and kept your scans.',
    );
  });

  it('looks for a place to sell from where the one who carries it is', async () => {
    const asking = vi.mocked(api.getExobiologyWhereToSell);
    const far = structuredClone(places) as ExobiologyWhereToSell;
    far.samples.nearest!.name = 'Far Landing';
    asking.mockImplementation(async (commander) =>
      commander === SECOND.journal_fid
        ? far
        : (places as ExobiologyWhereToSell),
    );
    await openAndRead();
    // Both carry some: from where either was last.
    await screen.findByTestId('exo-sell');
    expect(said('exo-sell')).not.toContain('Far Landing');
    const whose = within(
      screen.getByRole('group', { name: 'Whose samples to show' }),
    );
    await fireEvent.click(whose.getByRole('button', { name: 'Second Pilot' }));
    await waitFor(() => expect(said('exo-sell')).toContain('Far Landing'));
    // Back and forth asks nothing again.
    await fireEvent.click(whose.getByRole('button', { name: 'All' }));
    expect(said('exo-sell')).not.toContain('Far Landing');
    await fireEvent.click(whose.getByRole('button', { name: 'Second Pilot' }));
    expect(asking.mock.calls.map(([commander]) => commander)).toEqual([
      null,
      SECOND.journal_fid,
    ]);
  });

  it('has no choice of commander for a member with one', async () => {
    asked.mockResolvedValue({ holdings: [SECOND] });
    await openAndRead();
    expect(
      screen.queryByRole('group', { name: 'Whose samples to show' }),
    ).toBeNull();
  });

  it('says so when the scans could not be added up, or not all of them', async () => {
    asked.mockResolvedValue(only({ scans: null }));
    await openAndRead();
    expect(said('exo-lose')).toContain('Not added up');
    cleanup();
    asked.mockResolvedValue(
      only({ scans: { ...FIRST.scans!, complete: false } }),
    );
    await openAndRead();
    expect(said('exo-lose')).toContain('at least 3.0 M');
  });

  it('says there is nothing to lose', async () => {
    asked.mockResolvedValue(
      only({ samples: [], unfinished: [], samples_total: 0, total_cr: 0 }),
    );
    await openAndRead();
    expect(
      screen.getByRole('heading', { name: 'You are carrying nothing to lose' }),
    ).toBeVisible();
    expect(screen.getByText('None, by these journals.')).toBeVisible();
  });

  it.each([
    ['no commander', { holdings: [] }],
    ['no journal', only({ read_to: null })],
  ])('asks for journals from a member with %s', async (_, reply) => {
    asked.mockResolvedValue(reply);
    await open();
    const empty = await screen.findByTestId('exo-mine-empty');
    expect(empty).toHaveTextContent('Upload your journals');
    expect(within(empty).getByRole('link')).toHaveAttribute('href', '/account');
  });

  it('can be asked again after a failure', async () => {
    asked.mockRejectedValueOnce(new ApiError(503, '', null));
    await open();
    await screen.findByTestId('exo-mine-problem');
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('exo-lose')).toBeVisible();
  });
});

describe('a figure that is not today’s', () => {
  const headings = () =>
    within(screen.getByTestId('exo-lose'))
      .getAllByRole('heading', { level: 3 })
      .map((one) => one.textContent);
  const panel = () => document.querySelector('#bring-up-to-date')!;
  /** The line under the figure. The one above the targets is out of sight. */
  const since = () =>
    within(screen.getByTestId('exo-lose')).getByTestId('sold-since');
  const bring = () =>
    fireEvent.click(
      within(since()).getByRole('button', { name: 'Bring it up to date' }),
    );

  it('gives no one moment for two commanders whose journals end apart, and says whose end first', async () => {
    await openAndRead();
    // Most of it was sampled in December: it was not there on 30 November.
    expect(said('exo-samples')).toContain('21 December 2026');
    expect(headings()[0]).toContain('On board, as far as is known');
    expect(said('exo-lose')).not.toContain('If you die now');
    expect(since()).toHaveTextContent(
      'Second Pilot’s journals end on 30 November, 12:30. Sold or lost since? Bring it up to date',
    );
    expect(
      screen.getByRole('heading', {
        name: 'Samples on board, as far as is known',
      }),
    ).toBeVisible();
    expect(said('exo-lose')).not.toContain('On board on');
    expect(said('exo-income-said')).toMatch(
      / months, up to 21 December 2026$/u,
    );
    await bring();
    expect(panel()).toHaveTextContent(
      'Second Pilot’s journals here end on 30 November, 12:30.',
    );
    await fireEvent.click(whose().getByRole('button', { name: 'Test Pilot' }));
    expect(headings()[0]).toContain('If you die now you lose about');
  });
  const whose = () =>
    within(screen.getByRole('group', { name: 'Whose samples to show' }));

  it('says which box to tick when the plugin runs and sends none', async () => {
    const heard = { ...only({}), plugin_heard_at: '2026-12-21T20:58:00Z' };
    asked.mockResolvedValue(heard);
    await openAndRead();
    expect(headings()[0]).toContain('On board on 21 December, 20:00');
    await bring();
    expect(panel()).toBeVisible();
    expect(panel()).toHaveTextContent(
      'Your plugin is running, but it does not send your exploration.',
    );
    const steps = within(panel() as HTMLElement).getAllByRole('listitem');
    expect(steps.map((one) => one.textContent?.trim())).toEqual([
      'In EDMC open File, Settings, and the ED-Finder tab.',
      'Tick Send my exploration to ED-Finder and press OK.',
      'In EDMC’s main window press Send past journals.',
    ]);
    expect((await axe.run(document.body)).violations).toEqual([]);
    // Nothing has come, and then it has.
    const again = () =>
      screen.getByRole('button', { name: 'I have done that' });
    await fireEvent.click(again());
    await waitFor(() =>
      expect(panel()).toHaveTextContent('Nothing newer has come yet.'),
    );
    asked.mockResolvedValue({
      ...only({ read_to: '2026-12-21T20:59:00Z', by_plugin: true }),
      plugin_heard_at: '2026-12-21T21:00:00Z',
    });
    await fireEvent.click(again());
    await waitFor(() =>
      expect(panel()).toHaveTextContent('It is up to date now.'),
    );
    expect(headings()[0]).toContain('If you die now you lose about');
    expect(asked).toHaveBeenCalledTimes(3);
  });

  it('asks for an upload, or for EDMC, from a member who has no other way', async () => {
    vi.setSystemTime(new Date('2026-12-22T09:00:00Z'));
    asked.mockResolvedValue(only({}));
    await openAndRead();
    await bring();
    expect(panel()).toHaveTextContent('upload your newer journals');
    expect(within(panel() as HTMLElement).getByRole('link')).toHaveAttribute(
      'href',
      '/account',
    );
    cleanup();
    asked.mockResolvedValue(only({ by_plugin: true }));
    await openAndRead();
    await bring();
    expect(panel()).toHaveTextContent('Start EDMC on the PC you played on.');
    expect(panel()).not.toHaveTextContent('Tick');
  });

  it('says that there was nothing, and not that there is', async () => {
    vi.setSystemTime(new Date('2026-12-22T09:00:00Z'));
    asked.mockResolvedValue(
      only({ samples: [], unfinished: [], samples_total: 0, total_cr: 0 }),
    );
    await openAndRead();
    expect(headings()[0]?.trim()).toBe(
      'Nothing on board on 21 December, 20:00',
    );
    expect(since()).toHaveTextContent('Played since? Bring it up to date');
  });

  it('turns into one while the page is open', async () => {
    vi.useFakeTimers({
      now: NOW,
      toFake: ['Date', 'setInterval', 'clearInterval'],
    });
    asked.mockResolvedValue(only({}));
    await openAndRead();
    expect(headings()[0]).toContain('If you die now');
    await vi.advanceTimersByTimeAsync(3 * 3_600_000);
    await waitFor(() =>
      expect(headings()[0]).toContain('On board on 21 December, 20:00'),
    );
  });
});

describe('a part of the journals that is missing', () => {
  const OLDER = {
    commander: null,
    hole_from: '2026-12-20T17:52:00Z',
    hole_to: '2026-12-21T11:02:00Z',
    samples: SECOND.samples,
    samples_total: 13,
    bodies: 2,
    worth_cr: 812_400_000,
  };

  it('leaves what was there before it out of the sum, and says why', async () => {
    asked.mockResolvedValue(only({ older: [OLDER], by_plugin: true }));
    await openAndRead();
    expect(
      screen.getByRole('heading', {
        name: 'If you die now you lose at least 108 M',
      }),
    ).toBeVisible();
    expect(said('exo-lose')).toContain('since 21 December 2026');
    expect(said('exo-older')).toBe(
      '13 older samples and 2 scanned bodies, 812 M, may be sold or lost: part of your journals is missing, from 20 December, 17:52 to 21 December, 11:02. Fill it in',
    );
    expect(
      within(screen.getByTestId('exo-older-samples')).getAllByTestId(
        'exo-sample',
      ),
    ).toHaveLength(SECOND.samples.length);
    await fireEvent.click(screen.getByRole('button', { name: 'Fill it in' }));
    const panel = document.querySelector('#bring-up-to-date')!;
    expect(panel).toBeVisible();
    expect(panel).toHaveTextContent('Fill in what is missing');
    expect(panel).toHaveTextContent(
      'nothing from 20 December, 17:52 to 21 December, 11:02',
    );
    expect(panel).toHaveTextContent('press Send past journals');
    expect((await axe.run(document.body)).violations).toEqual([]);
    // Filled in, it is gone.
    asked.mockResolvedValue(only({}));
    await fireEvent.click(
      screen.getByRole('button', { name: 'I have done that' }),
    );
    await waitFor(() => expect(screen.queryByTestId('exo-older')).toBeNull());
    expect(panel).toHaveTextContent('It is up to date now.');
  });

  it('says whose, and says it too when nothing is certain', async () => {
    const theirs = { ...OLDER, commander: 'Test Pilot', bodies: 0 };
    asked.mockResolvedValue({
      holdings: [{ ...TOGETHER, older: [theirs] }, FIRST, SECOND],
    });
    await openAndRead();
    expect(said('exo-older')).toContain(
      '13 older samples, 812 M, may be sold or lost: part of Test Pilot’s journals is missing',
    );
    // The other one's may be from long before that.
    expect(said('exo-lose')).not.toContain('since 21 December');
    cleanup();
    asked.mockResolvedValue(
      only({
        older: [{ ...OLDER, samples: [], samples_total: 0 }],
        samples: [],
        unfinished: [],
        samples_total: 0,
        total_cr: 0,
      }),
    );
    await openAndRead();
    expect(
      screen.getByRole('heading', { name: 'Nothing on board for certain' }),
    ).toBeVisible();
    expect(said('exo-older')).toContain('2 older scanned bodies');
  });
});

describe('the samples', () => {
  it('says where each is from, whether it is whole and what it is worth', async () => {
    await openAndRead();
    const lines = screen
      .getAllByTestId('exo-sample')
      .map((row) =>
        [...row.children]
          .map((cell) => cell.textContent!.replace(/\s+/gu, ' ').trim())
          .join(' '),
      );
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain(
      'Stratum Tectonicas 18 December 2026, Test Pilot',
    );
    expect(lines[0]).toContain('NGC 3324 Sector YU-P d5-18');
    expect(lines[0]).toContain('Planet D 4');
    expect(lines[0]).toContain('All 3 95.1 M with the first-time bonus');
    expect(lines[2]).toContain('7.8 M no bonus left');
    expect(lines[3]).toContain('2.4 M or 11.8 M with the bonus');
    // The unfinished one is last, and worth nothing yet.
    expect(lines[4]).toContain('Tussock Cultro');
    expect(lines[4]).toContain('2 of 3 Nothing yet 8.8 M once finished');
  });

  it('opens with the best paid and shows the rest when asked', async () => {
    const many = Array.from({ length: 30 }, () => FIRST.samples[0]);
    asked.mockResolvedValue(
      only({ samples: many, samples_total: 40, unfinished: [] }),
    );
    await openAndRead();
    expect(screen.getAllByTestId('exo-sample')).toHaveLength(12);
    await fireEvent.click(screen.getByRole('button', { name: 'Show all 30' }));
    expect(screen.getAllByTestId('exo-sample')).toHaveLength(30);
    expect(screen.getByText(/The best paid 30 of 40\./u)).toBeVisible();
  });

  it('says what is not known', () => {
    const sample = FIRST.samples[0];
    expect(placeOf({ ...sample, system_name: null, body_name: null })).toEqual({
      system: 'System number 630496135763',
      planet: 'planet not named in your journals',
    });
    expect(
      worthOf({ ...sample, value_cr: null, value_with_bonus_cr: null }),
    ).toEqual({ amount: 'Not known', why: 'not in the sum' });
  });
});

describe('the income', () => {
  it('has a column for each of the last twelve months, and says the month', async () => {
    await openAndRead();
    const columns = screen.getAllByTestId('exo-month');
    expect(columns).toHaveLength(12);
    // As it is written under the column: "Jan".
    expect(columns[0]).toHaveTextContent(/^Jan$/u);
    expect(columns[0]).toHaveAccessibleName(
      'Jan 2026: 2.6 M from samples, 0 from scans',
    );
    expect(columns[1]).toHaveAccessibleName('Feb 2026: nothing sold');
    // 2.6 + 3.2 + 57.9 + 16.6 + 15.0 million; the big sale of 2023 is older.
    expect(said('exo-income-said')).toBe(
      '95.3 M in these 12 months, up to 21 December 2026',
    );
    await fireEvent.pointerEnter(columns[7]);
    expect(said('exo-income-said')).toBe(
      'August 2026: 57.9 M from samples, 0 from scans',
    );
  });

  it('is one stop for the Tab key, with arrows from month to month', async () => {
    await openAndRead();
    const columns = screen.getAllByTestId('exo-month');
    expect(columns.filter((one) => one.tabIndex === 0)).toEqual([columns[11]]);
    columns[11].focus();
    await fireEvent.keyDown(columns[11], { key: 'ArrowLeft' });
    expect(columns[10]).toHaveFocus();
    expect(said('exo-income-said')).toContain('November 2026: 11.8 M');
    expect(columns.filter((one) => one.tabIndex === 0)).toEqual([columns[10]]);
    await fireEvent.keyDown(columns[10], { key: 'Home' });
    expect(columns[0]).toHaveFocus();
  });

  it('has every month in the table, in full, newest first', async () => {
    await openAndRead();
    const rows = within(screen.getByTestId('exo-income-table'))
      .getAllByRole('row', { hidden: true })
      .slice(1)
      .map((row) => [...row.children].map((cell) => cell.textContent?.trim()));
    expect(rows).toHaveLength(TOGETHER.income.length);
    expect(rows[0]).toEqual([
      'November 2026',
      '11,762,000',
      '3,229,186',
      '14,991,186',
    ]);
    expect(rows.at(-1)).toEqual([
      'August 2023',
      '991,210,500',
      '65,018',
      '991,275,518',
    ]);
  });

  it('says when nothing was ever sold', async () => {
    asked.mockResolvedValue(only({ income: [] }));
    await openAndRead();
    expect(screen.getByTestId('exo-income')).toHaveTextContent('no sale');
    expect(screen.queryByTestId('exo-month')).toBeNull();
  });

  it('ends at the month of the newest journal, across a new year', () => {
    const months = lastMonths({ ...FIRST, read_to: '2026-01-31T23:00:00Z' });
    expect(months.map((one) => one.key)).toEqual([
      ...['02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map(
        (month) => `2025-${month}`,
      ),
      '2026-01',
    ]);
    expect(everyMonth(FIRST.income)[0].long).toBe('November 2026');
  });

  it('has a round top no month goes over', () => {
    const top = (samples: number) =>
      chartTop([{ key: '', short: '', long: '', samples, scans: 0 }]);
    expect([0, 65_018, 57_884_300, 100, 991_275_518].map(top)).toEqual([
      1, 100_000, 100_000_000, 100, 1_000_000_000,
    ]);
    expect([50_000_000, 2_500_000, 0].map(axis)).toEqual([
      '50 M',
      '2.5 M',
      '0',
    ]);
    expect([65_018, 99_999, 2_981_833, 117_204_600].map(credits)).toEqual([
      '65,018',
      '99,999',
      '3.0 M',
      '117 M',
    ]);
  });
});

it('has no accessibility fault', async () => {
  await openAndRead();
  const found = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(found.violations.map((one) => [one.id, one.nodes[0].html])).toEqual(
    [],
  );
});
