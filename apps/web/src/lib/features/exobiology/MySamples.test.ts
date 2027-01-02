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
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import diedAnswer from '../../../../cypress/fixtures/journeys/exobiology-my-samples-died.json';
import diedTwice from '../../../../cypress/fixtures/journeys/exobiology-my-samples-died-twice.json';
import places from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';
import {
  axis,
  carries,
  chartTop,
  credits,
  everyMonth,
  goneElsewhereLine,
  olderHeading,
  olderInShort,
  lastMonths,
  isFinished,
  placeOf,
  restOf,
  worthOf,
  worthSelling,
} from './my-samples';
import ExobiologyViews from './ExobiologyViewsTestHost.svelte';
import { forgetSearch } from './last-search';
import { theTrips } from '$lib/features/trips-ahead/__fixtures__/the-trips';

vi.mock('$lib/api/client', async () => ({
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
  getPluginKeys: vi.fn(),
  sayNothingOnBoard: vi.fn(),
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
  fakeChanges.begin();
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

  it('looks for the nearest place to sell again once they are somewhere else', async () => {
    const at = (id64: string) => ({
      system: { id64, name: 'Somewhere' },
      seen_at: new Date().toISOString(),
      source: 'plugin' as const,
    });
    const sell = vi.mocked(api.getExobiologyWhereToSell);
    const lookAgain = async () => {
      const seen = vi.mocked(api.getExobiologyLastSeen).mock.calls.length;
      vi.setSystemTime(Date.now() + 60_000);
      fakeChanges.say('place');
      await waitFor(() =>
        expect(
          vi.mocked(api.getExobiologyLastSeen).mock.calls.length,
        ).toBeGreaterThan(seen),
      );
      await new Promise((done) => setTimeout(done, 0));
    };
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(at('1'));
    render(ExobiologyViews);
    await screen.findByTestId('exo-at-risk');
    await waitFor(() => expect(sell).toHaveBeenCalledTimes(1));
    await lookAgain();
    expect(sell).toHaveBeenCalledTimes(1);
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(at('2'));
    await lookAgain();
    await waitFor(() => expect(sell).toHaveBeenCalledTimes(2));
    expect(sell.mock.calls[1][0]).toBe(sell.mock.calls[0][0]);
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
  it('has no large figure and no place to sell for next to nothing', async () => {
    const little = {
      samples: [],
      unfinished: [],
      samples_total: 0,
      samples_with_bonus: 0,
      samples_bonus_unsure: 0,
      samples_cr: 0,
      scans: { ...FIRST.scans!, worth_cr: 40_000 },
      total_cr: 40_000,
    };
    asked.mockResolvedValue(only(little));
    const sell = vi.mocked(api.getExobiologyWhereToSell);
    sell.mockClear();
    await openAndRead();
    expect(
      screen.getByRole('heading', { name: 'Nothing worth selling on board' }),
    ).toBeVisible();
    expect(said('exo-little')).toBe('40,000 credits.');
    for (const id of ['exo-sell', 'nothing-on-board'])
      expect(screen.queryByTestId(id)).toBeNull();
    expect(said('exo-lose')).not.toContain('Scans, a rough guess');
    expect(sell).not.toHaveBeenCalled();
    // A million is worth the way.
    cleanup();
    asked.mockResolvedValue(only({ ...little, total_cr: 1_000_000 }));
    await openAndRead();
    expect(
      screen.getByRole('heading', { name: /If you die now you lose/u }),
    ).toBeVisible();
    await waitFor(() => expect(sell).toHaveBeenCalled());
  });

  it('does not call it next to nothing where not all of it is in the sum', async () => {
    // The scans of the member with the most of them are not added up.
    const some = { ...FIRST, scans: null, total_cr: 200_000 };
    asked.mockResolvedValue({ holdings: [some] });
    const sell = vi.mocked(api.getExobiologyWhereToSell);
    sell.mockClear();
    await openAndRead();
    expect(
      screen.getByRole('heading', { name: /you lose at least/u }),
    ).toBeVisible();
    expect(screen.queryByTestId('exo-little')).toBeNull();
    expect(said('exo-lose')).toContain('Not added up');
    await waitFor(() => expect(sell).toHaveBeenCalled());
    // The same of a sample that has no price.
    const all = { ...some, scans: { ...FIRST.scans!, complete: true } };
    expect(worthSelling(all)).toBe(false);
    expect(worthSelling({ ...all, samples_without_price: 1 })).toBe(true);
    // And in the list of commanders.
    expect(carries(some)).toBe('at least 0.2 M');
    expect(carries({ ...some, total_cr: 0 })).toBe('not known');
    expect(carries(all)).toBe('nothing worth selling');
  });

  it('says of each commander what they carry, the one who plays first', async () => {
    const seen = (journal_fid: string, commander: string, now: boolean) => ({
      journal_fid,
      commander,
      system: { id64: '1', name: 'Somewhere' },
      seen_at: new Date().toISOString(),
      source: 'plugin' as const,
      plays: { now, since: new Date().toISOString(), pc: null },
    });
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      ...seen(SECOND.journal_fid!, SECOND.commander!, true),
      commander: undefined,
      commanders: [
        seen(FIRST.journal_fid!, FIRST.commander!, false),
        seen(SECOND.journal_fid!, SECOND.commander!, true),
      ],
    } as never);
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'one', commander_name: null, is_owner: false },
    });
    asked.mockResolvedValue({
      holdings: [TOGETHER, FIRST, { ...SECOND, total_cr: 900_000 }],
    });
    await openAndRead();
    await waitFor(() =>
      expect(
        within(screen.getByTestId('exo-each'))
          .getAllByRole('listitem')
          .map((one) => one.textContent!.replace(/\s+/gu, ' ').trim()),
      ).toEqual([
        'Second Pilot Playing nothing worth selling',
        'Test Pilot 108 M',
      ]),
    );
    await fireEvent.click(
      within(screen.getByTestId('exo-each')).getByText('Test Pilot'),
    );
    expect(get(commanderShown).value).toBe(FIRST.journal_fid);
    expect(screen.queryByTestId('exo-each')).toBeNull();
  });

  it('says one sum, what it is made of, and how fresh it is', async () => {
    asked.mockResolvedValue(only({}));
    await openAndRead();
    expect(
      screen.getByRole('heading', {
        name: 'If you die now you lose about 108 M',
      }),
    ).toBeVisible();
    expect(said('exo-lose')).toContain(
      '105 M 3 samples, 1 with the bonus, 1 that may pay it',
    );
    expect(said('exo-lose')).toContain('3.0 M 5 bodies in 3 systems, 1 mapped');
    expect(screen.queryByTestId('sold-since')).toBeNull();
    expect(said('exo-fresh')).toContain('From your journals, up to 1 hour ago');
    expect(
      screen.getByRole('link', { name: 'Upload newer ones' }),
    ).toBeVisible();
    await fireEvent.click(
      screen.getByRole('button', { name: 'What you lose if you die' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Lose your ship and you lose all of it.',
    );
  });

  it('asks for no upload of what the plugin sends by itself', async () => {
    asked.mockResolvedValue({ ...only({}), plugin_sends: true });
    await openAndRead();
    expect(said('exo-fresh')).toContain('up to 1 hour ago');
    expect(
      screen.queryByRole('link', { name: 'Upload newer ones' }),
    ).toBeNull();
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
        name: 'On 30 November, 12:30 12.0 M',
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
    expect(said('exo-lose')).toContain('you lose at least');
    // The figure of a day gone by is the least it was, too. Home says so.
    cleanup();
    asked.mockResolvedValue({
      holdings: [{ ...SECOND, scans: { ...SECOND.scans!, complete: false } }],
    });
    await openAndRead();
    expect(
      screen.getByRole('heading', {
        name: 'On 30 November, 12:30, at least 12.0 M',
      }),
    ).toBeVisible();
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
    // Which it cannot say of scans that are not added up.
    cleanup();
    asked.mockResolvedValue(
      only({ samples: [], unfinished: [], total_cr: 0, scans: null }),
    );
    await openAndRead();
    expect(
      screen.getByRole('heading', { name: 'What you would lose is not known' }),
    ).toBeVisible();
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
      within(since()).getByRole('button', { name: 'Send the missing flights' }),
    );

  it('gives no one moment for two commanders whose journals end apart, and says whose cargo is of when', async () => {
    await openAndRead();
    // Most of it was sampled in December: it was not there on 30 November.
    expect(said('exo-samples')).toContain('21 December 2026');
    expect(headings()[0]).toContain('As far as we know');
    expect(said('exo-lose')).not.toContain('If you die now');
    expect(since()).toHaveTextContent(
      'We have no flights of Second Pilot since 30 November, 12:30. Sold or lost since? Send the missing flights',
    );
    expect(
      screen.getByRole('heading', {
        name: 'Samples on board, as far as we know',
      }),
    ).toBeVisible();
    expect(said('exo-lose')).not.toContain('On 2');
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
    expect(headings()[0]).toContain('On 21 December, 20:00');
    // It is known, so it is said outright.
    expect(since()).toHaveTextContent(
      /^EDMC runs, but does not send your samples and sales, so this figure stands still\. Turn it on$/u,
    );
    await fireEvent.click(
      within(since()).getByRole('button', { name: 'Turn it on' }),
    );
    expect(panel()).toBeVisible();
    expect(panel()).toHaveTextContent(
      'Your plugin is running, but it does not send your exploration.',
    );
    const steps = within(panel() as HTMLElement).getAllByRole('listitem');
    expect(steps.map((one) => one.textContent?.trim())).toEqual([
      'In EDMC open File, Settings, and the ED-Finder tab.',
      'Tick Send my exploration to ED-Finder and press Save or OK.',
      'In EDMC’s main window press Send past journals.',
    ]);
    expect(panel()).toHaveTextContent('Is there no such box?');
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

  it('names the PC that sends none, with the steps for that one', async () => {
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'one', commander_name: null, is_owner: false },
    });
    const keys = vi.mocked(api.getPluginKeys);
    const laptop = {
      plugin_key_id: '00000000-0000-4000-8000-000000000002',
      label: 'laptop',
      created_at: '2026-11-28T09:30:00Z',
      last_used_at: '2026-12-21T20:58:00Z',
      plugin_version: '0.13.1',
      commanders: [
        {
          name: 'Test Pilot',
          game_at: '2026-12-21T20:55:00Z',
          explored_at: null,
          sends_no_exploration: true,
        },
      ],
    };
    keys.mockResolvedValue([laptop]);
    // The other PC does send, so from the plugin alone it was not known.
    asked.mockResolvedValue({
      ...only({ by_plugin: true }),
      plugin_heard_at: '2026-12-21T20:58:00Z',
      plugin_sends: true,
    });
    await openAndRead();
    await waitFor(() =>
      expect(since()).toHaveTextContent(
        /^The laptop sends no exploration\. Turn it on$/u,
      ),
    );
    expect(headings()[0]).toContain('On 21 December, 20:00');
    await fireEvent.click(
      within(since()).getByRole('button', { name: 'Turn it on' }),
    );
    expect(panel()).toHaveTextContent('The laptop sends no exploration.');
    expect(panel()).not.toHaveTextContent('Your plugin is running');
    expect(
      within(panel() as HTMLElement).getAllByRole('listitem')[0],
    ).toHaveTextContent(
      'On the laptop, in EDMC, open File, Settings, and the ED-Finder tab.',
    );
    expect(panel()).not.toHaveTextContent('Is there no such box?');
    expect((await axe.run(document.body)).violations).toEqual([]);
    // Ticked: it comes from every PC now, and so does the figure.
    keys.mockResolvedValue([
      {
        ...laptop,
        commanders: [
          {
            ...laptop.commanders[0],
            explored_at: '2026-12-21T20:58:00Z',
            sends_no_exploration: false,
          },
        ],
      },
    ]);
    asked.mockResolvedValue({
      ...only({ read_to: '2026-12-21T20:58:00Z', by_plugin: true }),
      plugin_heard_at: '2026-12-21T21:00:00Z',
      plugin_sends: true,
    });
    await fireEvent.click(
      screen.getByRole('button', { name: 'I have done that' }),
    );
    await waitFor(() =>
      expect(panel()).toHaveTextContent('It is up to date now.'),
    );
    expect(headings()[0]).toContain('If you die now');
  });

  it('says that samples may be sold on a PC that sent nothing, and leaves the sum', async () => {
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'one', commander_name: null, is_owner: false },
    });
    // They sampled on the 18th, played on the laptop on the 19th, and again
    // here since: the journals go to this hour.
    const laptop = {
      plugin_key_id: '00000000-0000-4000-8000-000000000002',
      label: 'laptop',
      created_at: '2026-11-28T09:30:00Z',
      last_used_at: '2026-12-19T20:20:00Z',
      commanders: [
        {
          name: 'Test Pilot',
          game_at: '2026-12-19T21:30:00Z',
          explored_at: null as string | null,
          sends_no_exploration: true,
          silent_until: '2026-12-19T21:30:00Z' as string | null,
        },
      ],
    };
    const keys = vi.mocked(api.getPluginKeys);
    keys.mockResolvedValue([laptop]);
    asked.mockResolvedValue({
      ...only({ by_plugin: true }),
      plugin_heard_at: '2026-12-21T20:58:00Z',
      plugin_sends: true,
    });
    await openAndRead();
    const line = () =>
      within(screen.getByTestId('exo-lose')).getByTestId('played-elsewhere');
    await waitFor(() =>
      expect(line()).toHaveTextContent(
        /^You played on the laptop until 19 December, 21:30, and it sent no exploration\. What you sampled before that may be sold\. Turn it on$/u,
      ),
    );
    expect(screen.queryByTestId('sold-since')).toBeNull();
    expect(headings()[0]).toMatch(/^If you die now you lose about 108 M/u);
    // Above the targets too.
    expect(
      within(screen.getByTestId('exo-at-risk')).getByTestId('played-elsewhere'),
    ).toHaveTextContent('may be sold');
    await fireEvent.click(
      within(line()).getByRole('button', { name: 'Turn it on' }),
    );
    expect(panel()).toBeVisible();
    expect(panel()).toHaveTextContent(
      'You played on the laptop until 19 December, 21:30',
    );
    // Their journals are of today, and that is not what is missing.
    expect(panel()).not.toHaveTextContent('journals here end');
    const steps = within(panel() as HTMLElement).getAllByRole('listitem');
    expect(
      steps.map((one) => one.textContent?.replace(/\s+/gu, ' ').trim()),
    ).toEqual([
      'On the laptop, in EDMC, open File, Settings, and the ED-Finder tab.',
      'Tick Send my exploration to ED-Finder and press Save or OK.',
      'In EDMC’s main window press Send past journals.',
    ]);
    expect((await axe.run(document.body)).violations).toEqual([]);
    // The box is ticked, and that evening has not come yet.
    const then = (change: Partial<(typeof laptop.commanders)[0]>) =>
      keys.mockResolvedValue([
        { ...laptop, commanders: [{ ...laptop.commanders[0], ...change }] },
      ]);
    const again = () =>
      fireEvent.click(screen.getByRole('button', { name: 'I have done that' }));
    then({ sends_no_exploration: false });
    await again();
    await waitFor(() =>
      expect(panel()).toHaveTextContent('Nothing newer has come yet.'),
    );
    expect(line()).toHaveTextContent('may be sold. Send the missing flights');
    then({
      sends_no_exploration: false,
      silent_until: null,
      explored_at: '2026-12-19T20:15:00Z',
    });
    await again();
    await waitFor(() =>
      expect(panel()).toHaveTextContent('It is up to date now.'),
    );
    expect(screen.queryByTestId('played-elsewhere')).toBeNull();
  });

  it('asks of the PCs only once a plugin was heard, and does without the answer', async () => {
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'one', commander_name: null, is_owner: false },
    });
    const keys = vi.mocked(api.getPluginKeys).mockReset();
    keys.mockRejectedValue(new Error('no connection'));
    asked.mockResolvedValue(only({}));
    await openAndRead();
    expect(keys).not.toHaveBeenCalled();
    cleanup();
    asked.mockResolvedValue({
      ...only({}),
      plugin_heard_at: '2026-12-21T20:58:00Z',
    });
    await openAndRead();
    await waitFor(() => expect(keys).toHaveBeenCalled());
    expect(since()).toHaveTextContent('EDMC runs, but does not send');
  });

  it('says nothing of the box to a member whose plugin does send', async () => {
    // The game is shut, and EDMC is not: they had uploaded the last evening.
    asked.mockResolvedValue({
      ...only({}),
      plugin_heard_at: '2026-12-21T20:58:00Z',
      plugin_sends: true,
    });
    await openAndRead();
    expect(headings()[0]).toContain('If you die now');
    cleanup();
    // It saw them play after that: what became of it is asked, not said.
    asked.mockResolvedValue({
      ...only({ seen_at: '2026-12-21T20:40:00Z' }),
      plugin_heard_at: '2026-12-21T20:58:00Z',
      plugin_sends: true,
    });
    await openAndRead();
    expect(since()).toHaveTextContent(
      /^Sold or lost since\? Send the missing flights$/u,
    );
    await bring();
    expect(panel()).not.toHaveTextContent('does not send');
    expect(panel()).toHaveTextContent(
      'Tick Send my exploration to ED-Finder and press Save or OK.',
    );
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
    expect(since()).toHaveTextContent('Played since? Send the missing flights');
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
      expect(headings()[0]).toContain('On 21 December, 20:00'),
    );
  });
});

describe('nothing on board any more', () => {
  const NOTHING: Partial<ExobiologyHolding> = {
    samples: [],
    unfinished: [],
    older: [],
    samples_total: 0,
    samples_cr: 0,
    samples_with_bonus: 0,
    scans: { systems: 0, bodies: 0, mapped: 0, worth_cr: 0, complete: true },
    total_cr: 0,
  };
  const saying = vi.mocked(api.sayNothingOnBoard);
  /** What the site gives once it was said of these. */
  const without = (...fids: (string | null | undefined)[]) => {
    const [, ...each] = real.holdings.map((one) =>
      fids.includes(one.journal_fid)
        ? { ...one, ...NOTHING, said_empty_at: '2026-12-24T09:20:00Z' }
        : one,
    );
    const left = each.filter((one) => one.total_cr > 0);
    return {
      holdings: [
        left.length === 1
          ? {
              ...left[0],
              commander: null,
              journal_fid: null,
              income: TOGETHER.income,
              read_to: TOGETHER.read_to,
            }
          : { ...TOGETHER, ...NOTHING },
        ...each,
      ],
    };
  };
  const box = () => within(screen.getByTestId('exo-lose'));
  const key = () =>
    box().queryByRole('button', { name: 'I sold or lost it all' });
  const said = () =>
    box()
      .queryAllByTestId('said-empty')
      .map((one) => one.textContent!.replace(/\s+/gu, ' ').trim());

  beforeEach(() => {
    vi.setSystemTime(new Date('2026-12-24T09:20:00Z'));
    saying
      .mockReset()
      .mockImplementation(async (fid, nothing) =>
        nothing ? without(fid) : real,
      );
  });

  it('is said in one press by a member with one commander, and taken back in one', async () => {
    const empty = only({ ...NOTHING, said_empty_at: '2026-12-24T09:20:00Z' });
    saying.mockImplementation(async (_, nothing) =>
      nothing ? empty : only({}),
    );
    asked.mockResolvedValue(only({}));
    await openAndRead();
    await screen.findByTestId('exo-sell');
    await fireEvent.click(key()!);
    await waitFor(() =>
      expect(said()).toEqual([
        'You said on 24 December, 09:20 that nothing was on board. Undo',
      ]),
    );
    expect(saying).toHaveBeenLastCalledWith(FIRST.journal_fid, true);
    expect(key()).toBeNull();
    expect(screen.queryByTestId('exo-sell')).toBeNull();
    expect(screen.queryByTestId('exo-at-risk')).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'You are carrying nothing to lose' }),
    ).toBeVisible();
    expect(screen.getByText('None, as you said.')).toBeVisible();
    // It is no income, and the journals end where they ended.
    expect(screen.getByTestId('exo-income-said')).toHaveTextContent(
      'up to 21 December 2026',
    );
    await waitFor(() => expect(box().getByTestId('said-empty')).toHaveFocus());
    expect((await axe.run(document.body)).violations).toEqual([]);
    await fireEvent.click(box().getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(key()).toHaveFocus());
    expect(saying).toHaveBeenLastCalledWith(FIRST.journal_fid, false);
    expect(said()).toEqual([]);
    expect(await screen.findByTestId('exo-sell')).toBeVisible();
    // The answers come with the presses: nothing is read again.
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('reads as the member’s own act, and says beside it how far the journals go', async () => {
    await openAndRead();
    // Not "Nothing on board any more": that read as the site telling them so.
    expect(box().queryByText(/^Nothing on board/u)).toBeNull();
    const why = () =>
      box()
        .getByTestId('nothing-on-board-why')
        .textContent.replace(/\s+/gu, ' ')
        .trim();
    // Both commanders together: their journals end on different days, so no
    // day is said. The lines above say each one's.
    expect(FIRST.read_to).not.toBe(SECOND.read_to);
    expect(why()).toBe(
      'For when it is gone and ED-Finder did not see it. ED-Finder goes by your journals.',
    );
    expect(key()).toHaveAccessibleDescription(why());
    // One commander: the day their own journals end.
    await fireEvent.click(
      screen
        .getAllByRole('button', { name: 'Second Pilot' })
        .find((one) => one.hasAttribute('aria-pressed'))!,
    );
    await waitFor(() =>
      expect(why()).toBe(
        'For when it is gone and ED-Finder did not see it. ED-Finder goes by your journals, up to 30 November 2026.',
      ),
    );
  });

  it('asks of whom where more than one has something', async () => {
    await openAndRead();
    await fireEvent.click(key()!);
    expect(saying).not.toHaveBeenCalled();
    const whose = within(box().getByRole('group', { name: 'For whom?' }));
    expect(
      whose.getAllByRole('button').map((one) => one.textContent?.trim()),
    ).toEqual(['Test Pilot', 'Second Pilot']);
    expect((await axe.run(document.body)).violations).toEqual([]);
    await fireEvent.click(whose.getByRole('button', { name: 'Test Pilot' }));
    await waitFor(() =>
      expect(said()).toEqual([
        'You said on 24 December, 09:20 that Test Pilot had nothing on board. Undo',
      ]),
    );
    expect(saying).toHaveBeenCalledExactlyOnceWith(FIRST.journal_fid, true);
    // What the other one has is there still, and can be said of them alone.
    expect(screen.getAllByTestId('exo-sample')).toHaveLength(
      SECOND.samples.length,
    );
    expect(key()).toHaveAccessibleName('I sold or lost it all');
    await fireEvent.click(key()!);
    expect(saying).toHaveBeenLastCalledWith(SECOND.journal_fid, true);
  });

  it('is said of the one who is picked', async () => {
    commanderShown.set(SECOND.journal_fid!);
    await openAndRead();
    await fireEvent.click(key()!);
    expect(saying).toHaveBeenCalledExactlyOnceWith(SECOND.journal_fid, true);
    await waitFor(() =>
      expect(said()[0]).toContain('that nothing was on board.'),
    );
    // Nothing is said of it on the other one's.
    await fireEvent.click(screen.getByRole('button', { name: 'Test Pilot' }));
    expect(said()).toEqual([]);
  });

  it('is there for what may be sold or lost too, and not with nothing at all', async () => {
    const [older] = [
      {
        hole_from: '2026-12-20T17:52:00Z',
        hole_to: '2026-12-21T11:02:00Z',
        samples: [],
        samples_total: 23,
        bodies: 0,
        worth_cr: 1,
      },
    ];
    asked.mockResolvedValue(only({ ...NOTHING, older: [older] }));
    await openAndRead();
    expect(key()).toBeVisible();
    cleanup();
    asked.mockResolvedValue(only(NOTHING));
    await openAndRead();
    expect(key()).toBeNull();
  });

  it('asks no more of what was said some time ago than whether they played since', async () => {
    vi.setSystemTime(new Date('2026-12-25T09:00:00Z'));
    const holding = { ...NOTHING, said_empty_at: '2026-12-24T09:20:00Z' };
    asked.mockResolvedValue(only(holding));
    await openAndRead();
    expect(
      box().getByRole('heading', { level: 3, name: 'Nothing on board' }),
    ).toBeVisible();
    expect(box().getByTestId('sold-since')).toHaveTextContent(
      /^Played since\? Send the missing flights$/u,
    );
    cleanup();
    asked.mockResolvedValue({
      ...only(holding),
      plugin_heard_at: '2026-12-25T08:58:00Z',
    });
    await openAndRead();
    expect(box().getByTestId('sold-since')).toHaveTextContent(
      'EDMC runs, but does not send your samples and sales, so new ones do not show here. Turn it on',
    );
  });

  it('says so when it could not be kept, and leaves the figure', async () => {
    saying.mockRejectedValue(new ApiError(503, '', null));
    asked.mockResolvedValue(only({}));
    await openAndRead();
    await fireEvent.click(key()!);
    expect(await box().findByRole('alert')).toHaveTextContent(
      'That could not be kept just now.',
    );
    expect(said()).toEqual([]);
    expect(key()).toBeEnabled();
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

  it('tells apart what a sale left out, and says that it may be sold on another PC', async () => {
    const left = {
      why: 'not_in_sale' as const,
      at: '2026-12-21T11:02:00Z',
      samples: SECOND.samples,
      samples_total: 3,
      bodies: 0,
      worth_cr: 152_300_000,
    };
    asked.mockResolvedValue(only({ older: [left], by_plugin: true }));
    await openAndRead();
    expect(
      screen.getByRole('heading', {
        name: 'If you die now you lose at least 108 M',
      }),
    ).toBeVisible();
    expect(said('exo-lose')).not.toContain('since');
    expect(said('exo-older')).toBe(
      '3 older samples, 152 M, were not in your sale of 21 December, 11:02. They may be sold or lost on another PC. Send the missing flights',
    );
    expect(screen.getByTestId('exo-older-samples')).toHaveTextContent(
      'Not in your last sale: sold or lost, perhaps',
    );
    // No part of these journals is missing, so it asks for the other PC's.
    await fireEvent.click(
      screen.getByRole('button', { name: 'Send the missing flights' }),
    );
    const panel = document.querySelector('#bring-up-to-date')!;
    expect(panel).toBeVisible();
    expect(panel).not.toHaveTextContent('Fill in what is missing');
    expect((await axe.run(document.body)).violations).toEqual([]);
  });

  it('says how many of them the game counted as sold elsewhere, and what it took off the board', async () => {
    asked.mockResolvedValue(
      only({
        older: [
          {
            why: 'sold_elsewhere' as const,
            at: '2026-12-21T11:02:00Z',
            sold: 2,
            samples: SECOND.samples,
            samples_total: 5,
            bodies: 0,
            worth_cr: 300_000_000,
          },
        ],
      }),
    );
    await openAndRead();
    expect(said('exo-older')).toBe(
      'You sold 2 of these 5 samples elsewhere before 21 December, 11:02. Which ones is not known, so none is in the sum. Send the missing flights',
    );
    expect(screen.getByTestId('exo-older-samples')).toHaveTextContent(
      'Some of these were sold elsewhere: which is not known',
    );
    cleanup();
    asked.mockResolvedValue(
      only({
        elsewhere: [
          {
            at: '2026-12-21T11:02:00Z',
            samples: 6,
            sold: 9,
            paid_cr: 412_000_000,
            ship_lost: false,
          },
        ],
      }),
    );
    await openAndRead();
    expect(said('exo-elsewhere')).toBe(
      'You sold 9 samples for 412 M elsewhere before 21 December, 11:02. The 6 samples you had here are off the board. Send the missing flights',
    );
  });

  it.each([
    [
      { samples: 8, sold: 0, ship_lost: true },
      'You lost your ship elsewhere before 21 December, 11:02, and the 8 samples you had here with it.',
    ],
    [
      { samples: 1, sold: 4, ship_lost: true },
      'You sold 4 samples elsewhere and lost your ship before 21 December, 11:02. The 1 sample you had here is off the board.',
    ],
    [
      { samples: 3, sold: 1, ship_lost: false, commander: 'Test Pilot' },
      'Test Pilot sold 1 sample elsewhere before 21 December, 11:02. The 3 samples they had here are off the board.',
    ],
  ])('words what the game counted elsewhere: %j', (gone, words) => {
    expect(
      goneElsewhereLine(
        { at: '2026-12-21T11:02:00Z', ...gone },
        new Date('2026-12-22T12:00:00Z'),
      ),
    ).toBe(words);
  });

  it('says on Home in one line why older samples are in no sum', () => {
    const one = { samples: [], samples_total: 2, bodies: 0, worth_cr: 1 };
    const hole = { ...one, hole_from: 'x', hole_to: 'y' };
    const left = { ...one, why: 'not_in_sale' as const, at: 'x' };
    expect(olderInShort([hole, { ...hole, why: 'hole' }])).toBe(
      '4 older samples may be sold or lost: part of your journals is missing.',
    );
    expect(olderInShort([left])).toBe(
      '2 older samples may be sold or lost on another PC.',
    );
    expect(olderInShort([hole, left])).toBe(
      '4 older samples may be sold or lost on another PC.',
    );
    expect(olderHeading([hole])).toBe(
      'From before the part that is missing: sold or lost, perhaps',
    );
    expect(olderHeading([hole, left])).toBe('Sold or lost, perhaps');
  });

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

  it('says so beside the figure where there was no time to look for one', async () => {
    asked.mockResolvedValue(only({ not_checked: true }));
    await openAndRead();
    expect(said('exo-not-checked')).toBe(
      'Some of this may be sold already. ED-Finder could not look for missing parts of the journals in time. This page tries again by itself.',
    );
    expect(said('exo-lose')).toContain('108 M');
    cleanup();
    asked.mockResolvedValue(only({}));
    await openAndRead();
    expect(screen.queryByTestId('exo-not-checked')).toBeNull();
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
    // What is left of it to do, as EDMC says it there.
    expect(restOf(FIRST.unfinished[0])).toMatch(
      /^Planet .+: 1 more sample of Tussock Cultro$/u,
    );
    expect(restOf({ ...FIRST.unfinished[0], scans: 1, body_name: null })).toBe(
      '2 more samples of Tussock Cultro',
    );
  });

  it('does not ask for a fourth where only the analysis is missing', async () => {
    const taken = { ...FIRST.unfinished[0], scans: 3 };
    asked.mockResolvedValue(only({ unfinished: [taken] }));
    await openAndRead();
    const row = screen.getAllByTestId('exo-sample').at(-1)!;
    expect(row).toHaveTextContent('3 of 3, not analysed yet');
    expect(row).toHaveTextContent('Nothing yet');
    expect(row).toHaveTextContent('8.8 M once finished');
    expect(row).not.toHaveTextContent('All 3');
    expect(restOf(taken)).toMatch(
      /^Planet .+: all 3 samples of Tussock Cultro taken, not analysed yet$/u,
    );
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

it.each([
  [2, 3, '105 M 3 samples, 2 with the bonus, 3 that may pay it'],
  [0, 3, '105 M 3 samples, 3 that may pay the bonus'],
  [3, 0, '105 M 3 samples, 3 with the bonus'],
  [0, 0, '105 M 3 samples'],
])(
  'says how many are counted with the bonus and how many may pay it: %i and %i',
  async (sure, open, words) => {
    asked.mockResolvedValue(
      only({ samples_with_bonus: sure, samples_bonus_unknown: open }),
    );
    await openAndRead();
    expect(said('exo-lose')).toMatch(new RegExp(`${words}(?!,)`, 'u'));
  },
);

describe('samples that were sold and never seen here', () => {
  const UNSEEN = {
    commander: null,
    sold_at: '2026-12-20T20:51:00Z',
    samples: 4,
    hole_from: '2026-12-20T07:59:00Z',
    hole_to: '2026-12-20T19:50:00Z',
  };

  it('says how many, when they are likely from, and what to do', async () => {
    asked.mockResolvedValue(only({ unseen: [UNSEEN], by_plugin: true }));
    await openAndRead();
    const line =
      'At least 4 samples you sold on 20 December, 20:51 are not in your journals here. Likely missing: 20 December, 07:59 to 20 December, 19:50.';
    expect(said('exo-unseen')).toBe(`${line} Fill it in`);
    await fireEvent.click(screen.getByRole('button', { name: 'Fill it in' }));
    const panel = document.querySelector('#bring-up-to-date')!;
    expect(panel).toBeVisible();
    expect(panel).toHaveTextContent(`Fill in what is missing`);
    expect(panel).toHaveTextContent(line);
    expect(panel).toHaveTextContent('press Send past journals');
    expect(panel).toHaveTextContent('What you were paid is counted');
    expect((await axe.run(document.body)).violations).toEqual([]);
    // Half of them came: it still says the rest.
    asked.mockResolvedValue(only({ unseen: [{ ...UNSEEN, samples: 1 }] }));
    await fireEvent.click(
      screen.getByRole('button', { name: 'I have done that' }),
    );
    await waitFor(() =>
      expect(panel).toHaveTextContent(
        'At least 1 sample you sold on 20 December, 20:51 is not in your journals here.',
      ),
    );
    asked.mockResolvedValue(only({}));
    await fireEvent.click(
      await screen.findByRole('button', { name: 'I have done that' }),
    );
    await waitFor(() => expect(screen.queryByTestId('exo-unseen')).toBeNull());
    expect(panel).toHaveTextContent('It is up to date now.');
  });

  it('says whose, and no time where none can be told', async () => {
    const theirs = {
      ...UNSEEN,
      commander: 'Test Pilot',
      hole_from: null,
      hole_to: null,
    };
    asked.mockResolvedValue({
      holdings: [{ ...TOGETHER, unseen: [theirs] }, FIRST, SECOND],
    });
    await openAndRead();
    expect(said('exo-unseen')).toBe(
      'At least 4 samples Test Pilot sold on 20 December, 20:51 are not in their journals here. Fill it in',
    );
  });

  it('is silent when nothing is missing', async () => {
    asked.mockResolvedValue(only({}));
    await openAndRead();
    expect(screen.queryByTestId('exo-unseen')).toBeNull();
  });
});

describe('after a death', () => {
  const DIED = diedAnswer as ExobiologyMySamples;
  /** Four minutes after it. */
  const THEN = new Date('2026-12-22T20:04:00Z');
  const routes = () =>
    ({
      ready: true,
      routes: [],
      commanders: [
        { journal_fid: 'F1000001', commander_name: 'Test Pilot' },
        { journal_fid: 'F1000003', commander_name: 'Second Pilot' },
      ],
    }) as never;
  beforeEach(() => {
    vi.setSystemTime(THEN);
    asked.mockResolvedValue(DIED);
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: '1' } as never,
    });
    vi.mocked(api.getMyRoute).mockReset().mockResolvedValue(routes());
    vi.mocked(api.sendMyRoute).mockReset().mockResolvedValue(routes());
  });

  it('says first what went, on which planets, and offers the way back', async () => {
    await openAndRead();
    const lost = screen.getByTestId('exo-lost');
    // It stands before what is on board: that is what they came to see.
    expect(
      lost.compareDocumentPosition(screen.getByTestId('exo-lose')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      within(lost).getByRole('heading', {
        name: 'Lost when Test Pilot died 4 minutes ago',
      }),
    ).toBeVisible();
    expect(lost).toHaveTextContent('3 samples that would have paid 115 M.');
    expect(lost).toHaveTextContent(
      'They were on foot or in the SRV, and kept their scans.',
    );
    // No more is promised than is so: Targets lists them only near a search.
    expect(lost).toHaveTextContent(
      'They no longer count as sampled, so Targets offers them again when you search near them. When you are back in the system, the plugin names the planet and says “lost before”.',
    );
    expect(lost).not.toHaveTextContent('on your target list');
    const [far, near] = within(lost).getAllByTestId('exo-lost-system');
    expect(far).toHaveTextContent('NGC 3324 Sector YU-P d5-18');
    expect(far).toHaveTextContent('1 sample to take again, 95.1 M');
    expect(far).toHaveTextContent('Planet D 4');
    expect(far).toHaveTextContent('Stratum Tectonicas 95.1 M');
    expect(near).toHaveTextContent('2 samples to take again, 19.5 M');
    expect(near).toHaveTextContent('Planet A 3');
    expect(near).toHaveTextContent('Planet A 2');
    expect(
      within(far).getByRole('link', {
        name: 'System page: NGC 3324 Sector YU-P d5-18',
      }),
    ).toHaveAttribute('href', '/system?system=630496135763');
    // Said once: the small line under the figures is not there too.
    expect(screen.getByTestId('exo-lose')).not.toHaveTextContent(
      'You last died',
    );
    expect((await axe.run(lost)).violations).toEqual([]);
  });

  it('sends the system to the EDMC of the one who died, with what to sample again', async () => {
    const send = vi.mocked(api.sendMyRoute);
    await openAndRead();
    const [far] = screen.getAllByTestId('exo-lost-system');
    await fireEvent.click(
      await within(far).findByRole('button', { name: /Next stop in EDMC/u }),
    );
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(JSON.stringify(send.mock.calls[0])).toContain(
      'Sample again: Stratum Tectonicas on D 4',
    );
    expect(JSON.stringify(send.mock.calls[0])).toContain('F1000001');
  });

  it('ticks what is taken again, and is gone once all of it is', async () => {
    const [together, first, second] = DIED.holdings;
    const [taken] = first.taken!;
    const again = (names: string[]) => ({
      ...taken,
      samples: taken.samples.map((one) => ({
        ...one,
        taken_again: names.includes(one.name),
      })),
      taken_again: names.length,
    });
    const one = again(['Stratum Tectonicas']);
    asked.mockResolvedValue({
      holdings: [{ ...together, taken: [one] }, first, second],
    });
    await openAndRead();
    const systems = screen.getAllByTestId('exo-lost-system');
    expect(systems[1]).toHaveTextContent('All taken again');
    expect(systems[1]).toHaveTextContent('Stratum Tectonicas taken again');
    expect(
      within(systems[1]).queryByRole('button', { name: /Next stop in EDMC/u }),
    ).toBeNull();
    expect(screen.getByTestId('exo-lost')).toHaveTextContent(
      '1 of the 3 they have sampled again since: it is ticked.',
    );
    cleanup();
    const all = again(taken.samples.map((each) => each.name));
    asked.mockResolvedValue({
      holdings: [{ ...together, taken: [all] }, first, second],
    });
    await openAndRead();
    expect(screen.queryByTestId('exo-lost')).toBeNull();
  });

  it('keeps both losses of who died again, each with its own, the newest first', async () => {
    vi.setSystemTime(new Date('2026-12-22T21:24:00Z'));
    asked.mockResolvedValue(diedTwice as ExobiologyMySamples);
    await openAndRead();
    const [newest, first, ...more] = screen.getAllByTestId('exo-lost');
    expect(more).toEqual([]);
    expect(newest).toHaveTextContent('Lost when Test Pilot died 4 minutes ago');
    expect(newest).toHaveTextContent('2 samples that would have paid');
    expect(newest).toHaveTextContent('The ship went too');
    expect(newest).toHaveTextContent('Concha Labiata 11.8 M');
    expect(newest).toHaveTextContent('Tubus Compagibus');
    expect(first).toHaveTextContent('Lost when Test Pilot died 1 hour ago');
    expect(first).toHaveTextContent('3 samples that would have paid 115 M.');
    expect(first).toHaveTextContent('and kept their scans');
    // Taken again after the first death and lost with the second.
    expect(first).toHaveTextContent('Concha Labiata taken again');
    expect(first).toHaveTextContent('Stratum Tectonicas 95.1 M');
    // The newest is open; the one before it is a line, and a press opens it.
    expect(newest.tagName).toBe('SECTION');
    expect(first).not.toHaveAttribute('open');
    expect(
      first.querySelector('summary')!.textContent!.replace(/\s+/gu, ' ').trim(),
    ).toBe(
      'Lost when Test Pilot died 1 hour ago 3 samples, 115 M, 2 to take again',
    );
    expect(
      within(first).getAllByTestId('exo-lost-system')[0],
    ).not.toBeVisible();
    await fireEvent.click(first.querySelector('summary')!);
    expect(within(first).getAllByTestId('exo-lost-system')[0]).toBeVisible();
    // What it means is said once, and one key is the large one.
    expect(newest).toHaveTextContent('They no longer count as sampled');
    expect(first).not.toHaveTextContent('They no longer count as sampled');
    expect((await axe.run(first.parentElement!)).violations).toEqual([]);
  });

  it('has one large key on a phone: back to what the newest death took', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => Object.assign(new EventTarget(), { matches: true })),
    );
    vi.setSystemTime(new Date('2026-12-22T21:24:00Z'));
    asked.mockResolvedValue(diedTwice as ExobiologyMySamples);
    await openAndRead();
    const keys = () =>
      screen.getAllByTestId('exo-lost').map((lost) =>
        within(lost)
          .getAllByRole('button', { name: /Next stop in EDMC/u })
          .map((key) => key.classList.contains('main')),
      );
    await waitFor(() => expect(keys().flat()).toContain(true));
    const [[large, ...others], first] = keys();
    expect(large).toBe(true);
    expect(first.length).toBeGreaterThan(0);
    expect([...others, ...first]).not.toContain(true);
    vi.unstubAllGlobals();
  });

  it('says under the fifth death, and under no other, that no older one is shown', async () => {
    vi.setSystemTime(new Date('2026-12-22T21:24:00Z'));
    const [, first] = (diedTwice as ExobiologyMySamples).holdings;
    const five = [0, 1, 2, 3, 4].map((day) => ({
      ...first.taken![0],
      at: `2026-12-${22 - day}T20:00:00Z`,
    }));
    asked.mockResolvedValue({ holdings: [{ ...first, taken: five }] });
    await openAndRead();
    expect(
      screen
        .getAllByTestId('exo-lost')
        .map((lost) =>
          lost.textContent?.includes('Only the last 5 deaths are shown.'),
        ),
    ).toEqual([false, false, false, false, true]);
  });

  it('says which death could not be worked out, with no figure, before those that were', async () => {
    vi.setSystemTime(new Date('2026-12-22T21:24:00Z'));
    const [, mine] = (diedTwice as ExobiologyMySamples).holdings;
    const [newest, first] = mine.taken!;
    const { commander, journal_fid, at } = newest;
    asked.mockResolvedValue({
      holdings: [
        {
          ...mine,
          taken: [first],
          taken_not_known: [{ commander, journal_fid, at }],
        },
      ],
    });
    await openAndRead();
    const notKnown = screen.getByTestId('exo-not-known');
    expect(
      within(notKnown).getByRole('heading', {
        name: 'Lost when Test Pilot died 4 minutes ago',
      }),
    ).toBeVisible();
    expect(notKnown).toHaveTextContent(
      'This could not be worked out just now. ED-Finder first looks for missing parts of the journals, and that took too long. This page tries again by itself.',
    );
    expect(notKnown).not.toHaveTextContent(/sample|credits/u);
    const known = screen.getByTestId('exo-lost');
    expect(known).toHaveTextContent('Lost when Test Pilot died 1 hour ago');
    expect(
      notKnown.compareDocumentPosition(known) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect((await axe.run(notKnown.parentElement!)).violations).toEqual([]);
    cleanup();
    // More than one of them in one line, and nothing where there is none.
    asked.mockResolvedValue({
      holdings: [
        {
          ...mine,
          taken: [],
          taken_not_known: [newest, first].map((one) => ({ at: one.at })),
        },
      ],
    });
    await openAndRead();
    expect(said('exo-not-known')).toContain(
      'Lost in 2 deaths, the newest 4 minutes ago',
    );
    cleanup();
    asked.mockResolvedValue(diedTwice as ExobiologyMySamples);
    await openAndRead();
    expect(screen.queryByTestId('exo-not-known')).toBeNull();
  });

  it('still says when they last died where only an earlier death took samples', async () => {
    vi.setSystemTime(new Date('2026-12-22T21:24:00Z'));
    const [, first] = (diedTwice as ExobiologyMySamples).holdings;
    for (const [taken, said] of [
      [first.taken!, false],
      [first.taken!.slice(1), true],
    ] as const) {
      asked.mockResolvedValue({ holdings: [{ ...first, taken: [...taken] }] });
      await openAndRead();
      expect(screen.getAllByTestId('exo-lost')).toHaveLength(taken.length);
      expect(
        screen.getByTestId('exo-lose').textContent?.includes('You last died'),
      ).toBe(said);
      cleanup();
    }
  });

  it('says nothing of a death that took no sample', async () => {
    asked.mockResolvedValue(real);
    vi.setSystemTime(NOW);
    await openAndRead();
    expect(screen.queryByTestId('exo-lost')).toBeNull();
  });
});

describe('an answer from before the site said whether a sample is done', () => {
  it('goes by the three scans', () => {
    const [, one] = recorded.holdings;
    const older = { ...one.samples[0], finished: undefined };
    expect(isFinished(older as never)).toBe(true);
    expect(isFinished({ ...older, scans: 2 } as never)).toBe(false);
    expect(isFinished({ ...older, scans: 3, finished: false } as never)).toBe(
      false,
    );
  });
});
