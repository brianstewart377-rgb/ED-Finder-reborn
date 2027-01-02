// The Mining page with the site's answers over real systems: what a power holds within
// 25 ly of Tau Bootis, as Spansh had it on 1 January 2027. The member is made up.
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
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type { MiningPlaces } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { whosePlace } from '$lib/features/last-seen/whose-place';
import type { MiningChoices } from '$lib/persistence/storage';
import coreAnswer from '../../../../cypress/fixtures/journeys/mining/near-tau-bootis-core.json';
import ratesAnswer from '../../../../cypress/fixtures/journeys/mining/my-rates.json';
import shortAnswer from '../../../../cypress/fixtures/journeys/mining/short-of-its-level.json';
import weakenAnswer from '../../../../cypress/fixtures/journeys/mining/near-tau-bootis-weaken.json';
import laserAnswer from '../../../../cypress/fixtures/journeys/mining/near-tau-bootis-laser.json';
import MiningBoard from './MiningBoardTestHost.svelte';
import { rememberLook } from './last-look';

vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  getMiningPlaces: vi.fn(),
  getMyMiningRates: vi.fn(),
  getMyMiningRuns: vi.fn(),
  deleteMyMiningRuns: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  autocompleteSystems: vi.fn(),
  getMyRoute: vi.fn(),
  sendMyRoute: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const laser = laserAnswer as MiningPlaces;
const core = coreAnswer as MiningPlaces;
const weaken = weakenAnswer as MiningPlaces;
const short = shortAnswer as MiningPlaces;
const ownRate = (ratesAnswer as api.MyMiningRates).rates[0];
const NOW = new Date('2027-01-01T22:30:00Z');
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const asked = vi.mocked(api.getMiningPlaces);
const lastSeen = vi.mocked(api.getExobiologyLastSeen);
const myRates = vi.mocked(api.getMyMiningRates);
const KEY = 'ed-finder:mining:v1:an-account';
const TAU = { id64: '1006909786475', name: 'Tau Bootis' };

type Seen = Awaited<ReturnType<typeof api.getExobiologyLastSeen>>;
const seenIn = (system: typeof TAU | null = TAU, ly: number | null = 24.8) =>
  ({
    system,
    place: null,
    seen_at: '2027-01-01T22:20:00Z',
    source: 'plugin',
    longest_jump: ly ? { ly, at: '2026-12-14T10:00:00Z' } : null,
  }) as Seen;
const two = (one: typeof TAU, other: typeof TAU, plays: 'One' | 'Two') =>
  ({
    ...seenIn(one),
    commanders: [
      ['One', 'F1000001', one],
      ['Two', 'F1000002', other],
    ].map(([who, fid, system]) => ({
      ...seenIn(system as typeof TAU),
      commander: `Test Commander ${who}`,
      journal_fid: fid,
      plays: { now: who === plays, since: '2027-01-01T20:00:00Z', pc: null },
    })),
  }) as unknown as Seen;

const keep = (ships: MiningChoices['ships'], more = {}): void =>
  localStorage.setItem(
    KEY,
    JSON.stringify({ ships, how: 'laser', within: 50, ...more }),
  );
const SHIP = {
  power: 'Edmund Mahon',
  hold: '192',
  pad: 'L',
  range: '',
  rate: '',
} as const;
const kept = (): MiningChoices => JSON.parse(localStorage.getItem(KEY)!);
const best = () => screen.findByTestId('best-mine');
const question = () => asked.mock.calls.at(-1)![0];

/** What the site has of the stops sent to EDMC. */
const stops = (routes: api.MyRoute[]) =>
  ({
    ready: true,
    routes,
    commanders: [],
    soldOut: [],
    canWait: [],
  }) as unknown as Awaited<ReturnType<typeof api.sendMyRoute>>;
const sentStops = () =>
  vi
    .mocked(api.sendMyRoute)
    .mock.lastCall![1].stops.map(({ system, words }) => [system, words]);

/** The site is asked again where they are, once the last answer has aged. */
async function aNewerPlaceComes(): Promise<void> {
  const times = lastSeen.mock.calls.length;
  vi.setSystemTime(Date.now() + 3_600_000);
  window.dispatchEvent(new Event('visibilitychange'));
  await waitFor(() => expect(lastSeen).toHaveBeenCalledTimes(times + 1));
  await new Promise((done) => setTimeout(done, 20));
}
async function type(label: string, value: string): Promise<void> {
  const box = screen.getByLabelText(new RegExp(`^${label}`, 'u'));
  await fireEvent.input(box, { target: { value } });
  await fireEvent.change(box);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  localStorage.clear();
  sessionStorage.clear();
  whosePlace.pick(null);
  rememberLook(null);
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: 'an-account' } as AuthState['user'],
  });
  lastSeen.mockResolvedValue(seenIn());
  myRates.mockResolvedValue({ ready: true, rates: [], here: [], ranks: [] });
  vi.mocked(api.getMyRoute).mockResolvedValue(stops([]));
  vi.mocked(api.sendMyRoute).mockImplementation(
    async (_account, { stops: sent }) =>
      stops([
        {
          route_id: '1',
          sent_at: NOW.toISOString(),
          kind: 'trip',
          commander: null,
          done: 0,
          stops: [...sent],
        },
      ]),
  );
  asked.mockImplementation(async ({ how }) => (how === 'core' ? core : laser));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('the first visit', () => {
  it('asks the hold and the power once, and keeps them', async () => {
    render(MiningBoard);
    await screen.findByRole('heading', {
      name: 'Which power are you pledged to?',
    });
    expect(asked).not.toHaveBeenCalled();
    // Without a hold there is nothing to work out: that is said, and where.
    await fireEvent.click(screen.getByRole('button', { name: 'Edmund Mahon' }));
    const hold = screen.getByLabelText("Your mining ship's hold, t");
    expect(hold).toHaveAccessibleDescription(/Type whole tons first/u);
    expect(hold).toHaveFocus();
    await fireEvent.input(hold, { target: { value: '192' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Edmund Mahon' }));
    expect(await best()).toHaveAccessibleName('Best for you now: Belobog');
    expect(question()).toEqual({
      power: 'Edmund Mahon',
      near: TAU.id64,
      reach: 50,
      pad: 'L',
      hold: 192,
      how: 'laser',
      goal: 'ours',
    });
    expect(kept().ships['']).toMatchObject({
      power: 'Edmund Mahon',
      hold: '192',
    });
  });
  it('leaves what is being typed while a newer place comes in', async () => {
    render(MiningBoard);
    const hold = await screen.findByLabelText("Your mining ship's hold, t");
    await fireEvent.input(hold, { target: { value: '19' } });
    const SOL = { id64: '10477373803', name: 'Sol' };
    lastSeen.mockResolvedValue(seenIn(SOL));
    await aNewerPlaceComes();
    expect(hold).toHaveValue('19');
    await fireEvent.click(screen.getByRole('button', { name: 'Edmund Mahon' }));
    await best();
    expect(question()).toMatchObject({ near: SOL.id64, hold: 19 });
  });
  it('asks for the jump range where no journal tells of it', async () => {
    keep({ '': SHIP });
    lastSeen.mockResolvedValue(seenIn(TAU, null));
    render(MiningBoard);
    await screen.findByTestId('mining-before');
    const range = screen.getByLabelText('Jump range, ly');
    await fireEvent.input(range, { target: { value: '30' } });
    await fireEvent.change(range);
    await best();
    expect(kept().ships[''].range).toBe('30');
  });
});

describe('the answer', () => {
  it('is one place, with one figure of what it pays', async () => {
    keep({ '': SHIP });
    render(MiningBoard);
    const card = within(await best());
    expect(screen.getByTestId('best-mine')).toHaveTextContent(
      'Merits, full hold 13,000 13,000 about: 192 t for 33.2 M credits',
    );
    expect(card.getByText('Ring A of planet 6')).toBeVisible();
    expect(card.getByText('al-Haytham City')).toBeVisible();
    expect(card.getByText(/^1 jump · 14\.5 ly/u)).toBeVisible();
    expect(
      card.getByText('Counted for a rank below 85: yours is not known here'),
    ).toBeVisible();
    // Only a guess is marked, and in words: no discs with a key at the foot.
    const whole = screen.getByTestId('best-mine');
    expect(whole).toHaveTextContent('In the hold (our guess)');
    expect(whole).not.toHaveTextContent('seen in the game');
    // What says so itself is not marked a second time.
    expect(whole.querySelector('.why')).not.toHaveTextContent('our guess');
    // A tick says that something is right: not beside what is only said of a power.
    expect(
      card
        .getByText('Edmund Mahon may pay more for mining: not counted here')
        .closest('li')!
        .querySelector('svg'),
    ).toBeNull();
    // Figures that are only compared have no orange bar (docs/look.md).
    expect(whole.querySelector('table i')).toBeNull();
    const weighed = within(screen.getByTestId('ours-or-free'));
    expect(weighed.getByText('Sell in ours.')).toBeVisible();
    expect(screen.getAllByTestId('next-mine')).toHaveLength(3);
    expect(
      await axe.run(document.body, {
        rules: {
          'color-contrast': { enabled: false },
          region: { enabled: false },
        },
      }),
    ).toMatchObject({ violations: [] });
  });
  it('has both ends where the system may pay less, and says why', async () => {
    keep({ '': SHIP });
    asked.mockResolvedValue({
      ...laser,
      free: [],
      held: laser.held
        .filter(({ system }) => system.name === 'Belobog')
        .map((place) => ({ ...place, control_progress: 3.4 })),
    });
    render(MiningBoard);
    expect(await best()).toHaveTextContent(
      'Merits for a full hold about 8,100 to 13,000',
    );
    expect(await best()).toHaveTextContent('Past its level: may pay less');
    // From 3 times its level on the rank makes the difference, and before that none.
    expect(await best()).toHaveTextContent('yours is not known here');
    cleanup();
    rememberLook(null);
    const { held, ...rest } = await asked.mock.results[0].value;
    asked.mockResolvedValue({
      ...rest,
      held: held.map((place: object) => ({ ...place, control_progress: 1.5 })),
    });
    render(MiningBoard);
    expect(await best()).toHaveTextContent('Past its level: may pay less');
    expect(await best()).not.toHaveTextContent('yours is not known');
  });
  it('calls one place best, and no other by anything', async () => {
    // LHS 2661 had more done against it than for it, and others nothing at all.
    keep({ '': SHIP });
    render(MiningBoard);
    expect(await best()).toHaveAccessibleName('Best for you now: Belobog');
    expect(document.body.textContent?.match(/\bbest\b/giu)).toEqual(['Best']);
    expect(document.body).not.toHaveTextContent(
      /pays (best|least)|hard pressed|well ahead/iu,
    );
  });
  it('does not read as if a free one had been measured', async () => {
    // With tons an hour of their own: a least is no figure to reckon on with.
    keep({ '': { ...SHIP, rate: '55' } });
    // Two of them, each with a price of today and a port that wants enough.
    const [one] = laser.free;
    const system = { ...one.system, id64: '1', name: 'Another' };
    asked.mockResolvedValue({
      ...laser,
      held: [],
      free: [one, { ...one, system }].map((one) => ({
        ...one,
        mines: one.mines.map((mine) => ({
          ...mine,
          power_seen_at: '2027-01-01T20:00:00Z',
        })),
        ports: one.ports.map((port) => ({
          ...port,
          seen_at: '2027-01-01T20:00:00Z',
          goods: port.goods.map((good) => ({ ...good, demand: 90_000 })),
        })),
      })),
    });
    render(MiningBoard);
    const sum = await screen.findByTestId('mining-not-measured');
    expect(sum).toHaveTextContent(
      /^Merits for a full hold: not measured at least [\d,]+ 192 t for [\d.]+ M credits\. Players report about twice as many merits as at home for the same credits\. \(our guess/u,
    );
    expect(await best()).not.toHaveTextContent(/an hour|worked out|rank/u);
    expect(await best()).toHaveTextContent('Credits a ton');
    expect(screen.getByTestId('next-mine')).toHaveTextContent(
      /at least [\d,]+ merits Sold in .*, which is free\. Not measured\. Players report about twice/u,
    );
  });
  it('counts nothing against what nobody has measured', async () => {
    keep({ '': SHIP });
    render(MiningBoard);
    await best();
    const tiles = () =>
      screen.getAllByTestId('next-mine').map((one) => one.textContent);
    expect(tiles()[0]).toContain('fewer than the first');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Show the free one' }),
    );
    expect(tiles().join()).not.toContain('than the first');
  });
  it('goes by the rank of the commander it is for, if that is known', async () => {
    keep({ F1000001: SHIP, F1000002: SHIP });
    lastSeen.mockResolvedValue(two(TAU, TAU, 'One'));
    const rank = (journal_fid: string, rank: number) => ({
      power: SHIP.power,
      journal_fid,
      rank,
      at: '2027-01-01T18:05:00Z',
    });
    myRates.mockResolvedValue({
      ready: true,
      rates: [],
      here: [],
      ranks: [rank('F1000001', 12), rank('F1000002', 97)],
    });
    const { unmount } = render(MiningBoard);
    // Of a low rank that is known there is nothing to say.
    expect(await best()).toHaveTextContent('Merits, full hold 13,000');
    expect(await best()).not.toHaveTextContent(/your rank|yours is|At rank/u);
    unmount();
    rememberLook(null);
    lastSeen.mockResolvedValue(two(TAU, TAU, 'Two'));
    render(MiningBoard);
    expect(await best()).toHaveTextContent('about 8,100 to 13,000');
    expect(await best()).toHaveTextContent(
      'At rank 85 and more it may pay less',
    );
  });
  it('is one figure for a core too', async () => {
    keep({ '': SHIP }, { how: 'core' });
    render(MiningBoard);
    const card = within(await best());
    expect(card.getByText('about: 192 t for 98.7 M credits')).toBeVisible();
    expect(card.getAllByText('38,600')).toHaveLength(2);
    // Of core mining no tons an hour are made up.
    expect(card.queryByText(/an hour/u)).toBeNull();
    expect(screen.queryByTestId('ours-or-free')).toBeNull();
  });
  it('says what players know of a hotspot, for lasers at one alone', async () => {
    const said = /no list of resource extraction sites/u;
    const shows = async (answer: MiningPlaces, how = 'laser') => {
      rememberLook(null);
      keep({ '': SHIP }, { how });
      asked.mockResolvedValue(answer);
      const { unmount } = render(MiningBoard);
      const shown = said.test((await best()).textContent!);
      unmount();
      return shown;
    };
    expect(await shows(laser)).toBe(true);
    expect(await shows(core, 'core')).toBe(false);
    // The same rings, as if nobody had found a hotspot in them.
    const held = laser.held.map((place) => ({
      ...place,
      rings: place.rings.map((ring) => ({ ...ring, hotspots: [] })),
    }));
    expect(await shows({ ...laser, held, free: [] })).toBe(false);
  });
  it('guesses no tons an hour for a ring with little left', async () => {
    keep({ '': SHIP });
    asked.mockResolvedValue({
      ...laser,
      held: laser.held.map((place) => ({
        ...place,
        rings: place.rings.map((ring) => ({ ...ring, reserve: 'Depleted' })),
      })),
    });
    render(MiningBoard);
    const card = within(await best());
    expect(card.getByText(/^The ring is depleted/u)).toBeVisible();
    expect(card.queryByText(/an hour/u)).toBeNull();
  });
  it('says what is not known of a sale at a Stronghold Carrier', async () => {
    keep({ '': SHIP });
    const [one] = laser.held.filter(({ system }) => system.name === 'Belobog');
    asked.mockResolvedValue({
      ...laser,
      free: [],
      held: [
        { ...one, ports: [{ ...one.ports[0], name: 'Stronghold Carrier' }] },
      ],
    });
    render(MiningBoard);
    expect(await best()).toHaveTextContent(
      'Whether a sale at a Stronghold Carrier brings merits is not known',
    );
  });
  it('makes another one the first, and goes back', async () => {
    keep({ '': SHIP });
    render(MiningBoard);
    await best();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Make it the first: LHS 2661' }),
    );
    expect(await best()).toHaveAccessibleName('The one you chose: LHS 2661');
    // The keyboard goes on there, as the key that was pressed has gone.
    await waitFor(async () => expect(await best()).toHaveFocus());
    await fireEvent.click(
      screen.getByRole('button', { name: 'Back to the best' }),
    );
    expect(await best()).toHaveAccessibleName('Best for you now: Belobog');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Show the free one' }),
    );
    expect(
      within(await best()).getByRole('heading', { name: 'Ross 1047' }),
    ).toBeVisible();
    expect(within(await best()).getByText(/within the 30 that/u)).toBeVisible();
  });
  it('warns where nobody has seen the mine since this week began', async () => {
    keep({ '': SHIP });
    asked.mockResolvedValue({
      ...laser,
      held: [],
      free: laser.free.map((one) => ({
        ...one,
        mines: one.mines.map((mine) => ({
          ...mine,
          power_seen_at: '2026-12-29T16:07:57Z',
        })),
      })),
    });
    render(MiningBoard);
    const card = within(await best());
    const line = card.getByText(/seen on Tuesday, before this week's change/u);
    expect(line).toHaveTextContent('whether it still counts is not known');
    expect(line.closest('li')).toHaveClass('care');
  });
  it('sends the one stop where they sell where they mine', async () => {
    keep({ '': SHIP });
    render(MiningBoard);
    const card = within(await best());
    await fireEvent.click(
      await card.findByRole('button', { name: /^Next stop in EDMC/u }),
    );
    await waitFor(() => expect(api.sendMyRoute).toHaveBeenCalled());
    expect(sentStops()).toEqual([
      ['Belobog', expect.stringMatching(/^Mine: .*Sell: al-Haytham City$/u)],
    ]);
    expect(card.queryByText(/Both stops/u)).toBeNull();
  });
  it('sends both stops of a free one, and its name can be copied as well', async () => {
    const copied = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: copied },
    });
    keep({ '': SHIP });
    render(MiningBoard);
    await best();
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Show the free one' }),
    );
    const card = within(await best());
    await fireEvent.click(card.getByRole('button', { name: 'Copy Ross 1047' }));
    expect(copied).toHaveBeenLastCalledWith('Ross 1047');
    const key = await card.findByRole('button', {
      name: /^Both stops in EDMC/u,
    });
    expect(key).toHaveAccessibleName(/, then Ross 1047$/u);
    await fireEvent.click(key);
    await waitFor(() => expect(api.sendMyRoute).toHaveBeenCalled());
    const [mine, sell, ...rest] = sentStops();
    expect(rest).toEqual([]);
    expect(mine[1]).toMatch(/^Mine: .*\. Keep: .*\. Sell in Ross 1047$/u);
    expect(sell).toEqual(['Ross 1047', expect.stringMatching(/^Sell at /u)]);
    expect(await card.findByText('Next in EDMC')).toBeVisible();
    vi.unstubAllGlobals();
  });
  it('claims of a free one only what the page can know of their sales', async () => {
    keep({ '': SHIP });
    const { container } = render(MiningBoard);
    await best();
    const weighed = within(await screen.findByTestId('ours-or-free'));
    expect(
      weighed.getByText(/These are our figures, not yours/u),
    ).toBeVisible();
    expect(weighed.getByRole('link', { name: 'My runs' })).toHaveAttribute(
      'href',
      '/mining?view=runs',
    );
    await fireEvent.click(
      weighed.getByRole('button', { name: 'Show the free one' }),
    );
    const sum = (await best()).querySelector<HTMLElement>('.sum')!;
    await fireEvent.click(
      within(sum).getByRole('button', { name: 'our guess' }),
    );
    expect(within(sum).getByRole('tooltip')).toHaveTextContent(
      'Nobody we know of has measured',
    );
    // Its port wants little: then not even a least is known.
    expect(sum).toHaveTextContent('Merits for a full hold not measured');
    expect(container.innerHTML).not.toMatch(/no sale has shown|promises/iu);
  });
  it('warns of a carrier, whoever has only one commander', async () => {
    keep({ '': SHIP });
    render(MiningBoard);
    expect(within(await best()).getByText('Not onto a carrier:')).toBeVisible();
    expect(screen.queryByTestId('two-of-you')).toBeNull();
  });
  it('takes one off that they say no to, and puts it back', async () => {
    keep({ '': SHIP });
    render(MiningBoard);
    await best();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Not this one: Belobog' }),
    );
    expect(await best()).toHaveAccessibleName('Best for you now: LHS 2661');
    expect(screen.getByTestId('mining-foot')).toHaveTextContent(
      'You said no to 1 place.',
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Put it back' }));
    expect(await best()).toHaveAccessibleName('Best for you now: Belobog');
  });
  it('shows the rest, and what was left out, on asking', async () => {
    keep({ '': SHIP });
    render(MiningBoard);
    await best();
    const before = Number(
      /(\d+) places more/u.exec(
        screen.getByTestId('mining-foot').textContent,
      )![1],
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Show them' }));
    expect(screen.getAllByTestId('next-mine')).toHaveLength(before + 3);
    await waitFor(() =>
      expect(screen.getAllByTestId('next-mine')[3]).toContainElement(
        document.activeElement as HTMLElement,
      ),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Show those too' }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^Leave out again/u }),
      ).toHaveFocus(),
    );
    expect(screen.getAllByTestId('next-mine')).toHaveLength(before + 5);
  });
  it('asks anew when they change something, and on Look again', async () => {
    keep({ '': SHIP });
    render(MiningBoard);
    await best();
    await fireEvent.click(screen.getByRole('button', { name: 'Core' }));
    await waitFor(() => expect(question().how).toBe('core'));
    expect(await best()).toHaveAccessibleName('Best for you now: LHS 2661');
    await fireEvent.change(screen.getByLabelText('Within'), {
      target: { value: '100' },
    });
    await waitFor(() => expect(question().reach).toBe(100));
    await fireEvent.change(screen.getByLabelText('Smallest pad'), {
      target: { value: 'M' },
    });
    await waitFor(() => expect(question().pad).toBe('M'));
    await best();
    const times = asked.mock.calls.length;
    await fireEvent.click(screen.getByRole('button', { name: 'Look again' }));
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(times + 1));
    expect(kept()).toMatchObject({ how: 'core', within: 100 });
  });
  it('says what is wrong with a hold, and keeps the list', async () => {
    keep({ '': SHIP });
    render(MiningBoard);
    await best();
    const hold = screen.getByLabelText(/^Hold, t/u);
    await fireEvent.input(hold, { target: { value: '2.5' } });
    await fireEvent.change(hold);
    expect(screen.getByText('Type whole tons, from 1 to 2,000.')).toBeVisible();
    expect(asked).toHaveBeenCalledTimes(1);
  });
  it('goes by the tons an hour that they type', async () => {
    keep({ '': { ...SHIP, rate: '55' } });
    render(MiningBoard);
    expect(
      within(await best()).getByText(/an hour, at 55 t an hour/u),
    ).toBeVisible();
  });
});

describe('their own rates', () => {
  beforeEach(() => {
    keep({ '': SHIP });
    myRates.mockResolvedValue(ratesAnswer as api.MyMiningRates);
  });
  it('stand in the place of ours, and are said to be theirs', async () => {
    render(MiningBoard);
    expect(await best()).toHaveTextContent(
      'One merit for 2,520 credits: from your own sales, 3 runs.',
    );
    const weighed = screen.getByTestId('ours-or-free');
    expect(weighed).toHaveTextContent(
      'One merit for 2,000 credits: from your own sales here, 1 run.',
    );
    expect(weighed).not.toHaveTextContent(/2,560|4,100|2,200|our figures/u);
    // Their rank is known, and low.
    expect(await best()).not.toHaveTextContent('rank');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Show the free one' }),
    );
    expect(await best()).not.toHaveTextContent('not measured');
    expect(await best()).not.toHaveTextContent('may pay more for mining');
    expect(await best()).toHaveTextContent('Merits a ton');
  });
  it('are waited for, as they can change what goes first', async () => {
    let say!: (rates: api.MyMiningRates) => void;
    myRates.mockReturnValue(new Promise((done) => (say = done)));
    render(MiningBoard);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done, 30));
    expect(screen.queryByTestId('best-mine')).toBeNull();
    say(ratesAnswer as api.MyMiningRates);
    await best();
  });
  it.each([404, 503])(
    'are ours where the site cannot say: %i',
    async (status) => {
      myRates.mockRejectedValue(new ApiError(status, '/my-rates', {}));
      render(MiningBoard);
      expect(await best()).not.toHaveTextContent('your own sales');
      expect(await best()).toHaveTextContent('Merits, full hold 13,000');
    },
  );
});

describe('two commanders', () => {
  const SOL = { id64: '10477373803', name: 'Sol' };
  it('have a ship and a power each', async () => {
    keep({ F1000001: SHIP });
    lastSeen.mockResolvedValue(two(TAU, SOL, 'One'));
    render(MiningBoard);
    await best();
    expect(screen.getAllByTestId('two-of-you')[0]).toHaveTextContent(
      'this port wants enough low temperature diamonds for two such holds',
    );
    await fireEvent.click(
      screen.getByRole('button', { name: /^Test Commander Two/u }),
    );
    await screen.findByRole('heading', {
      name: 'Which power is Test Commander Two pledged to?',
    });
    await fireEvent.input(screen.getByLabelText("Your mining ship's hold, t"), {
      target: { value: '64' },
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Yuri Grom' }));
    await waitFor(() =>
      expect(question()).toMatchObject({
        power: 'Yuri Grom',
        near: SOL.id64,
        hold: 64,
      }),
    );
    expect(kept().ships).toMatchObject({
      F1000001: { power: 'Edmund Mahon', hold: '192' },
      F1000002: { power: 'Yuri Grom', hold: '64' },
    });
  });
});

describe('whose answer it is', () => {
  const SOL = { id64: '10477373803', name: 'Sol' };
  it('is not the first one’s for the other commander', async () => {
    keep({ F1000001: SHIP, F1000002: { ...SHIP, hold: '64' } });
    lastSeen.mockResolvedValue(two(TAU, SOL, 'One'));
    const first = render(MiningBoard);
    await best();
    first.unmount();
    // Back on the page, and the other one plays now.
    whosePlace.pick(null);
    lastSeen.mockResolvedValue(two(TAU, SOL, 'Two'));
    render(MiningBoard);
    await waitFor(() =>
      expect(question()).toMatchObject({ near: SOL.id64, hold: 64 }),
    );
  });
  it('is for the system they typed, whatever newer place comes in', async () => {
    keep({ '': { ...SHIP, hold: '' } });
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [{ id64: SOL.id64, name: 'Sol' }],
    } as never);
    render(MiningBoard);
    await screen.findByTestId('mining-before');
    const box = screen.getByRole('combobox', { name: 'Where you are' });
    await fireEvent.input(box, { target: { value: 'Sol' } });
    await fireEvent.click(await screen.findByRole('option', { name: /Sol/u }));
    lastSeen.mockResolvedValue(seenIn({ id64: '167214', name: 'Achenar' }));
    await aNewerPlaceComes();
    expect(box).toHaveValue('Sol');
    await type('Hold, t', '192');
    await best();
    expect(question().near).toBe(SOL.id64);
  });
  it('is not asked for with half a number', async () => {
    keep({ '': { ...SHIP, hold: '' } });
    render(MiningBoard);
    await screen.findByTestId('mining-before');
    const hold = screen.getByLabelText(/^Hold, t/u);
    hold.focus();
    await fireEvent.input(hold, { target: { value: '19' } });
    lastSeen.mockResolvedValue(seenIn(SOL));
    await aNewerPlaceComes();
    expect(asked).not.toHaveBeenCalled();
    await type('Hold, t', '192');
    await best();
    expect(question()).toMatchObject({ near: SOL.id64, hold: 192 });
  });
  it('begins again with the best once something else is looked for', async () => {
    keep({ '': SHIP });
    render(MiningBoard);
    await best();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Make it the first: LHS 2661' }),
    );
    expect(await best()).toHaveAccessibleName('The one you chose: LHS 2661');
    await type('Hold, t', '190');
    await waitFor(() => expect(question().hold).toBe(190));
    await waitFor(async () =>
      expect(await best()).toHaveAccessibleName('Best for you now: Belobog'),
    );
  });
});

describe('a page that is left open', () => {
  it('goes on counting how long ago a thing was seen', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(NOW);
    keep({ '': SHIP });
    render(MiningBoard);
    const card = await best();
    expect(card).toHaveTextContent('price seen 39 minutes ago');
    expect(card).toHaveTextContent('Power seen 43 minutes ago');
    await vi.advanceTimersByTimeAsync(5 * 3_600_000);
    expect(card).toHaveTextContent('price seen 5 hours ago');
    expect(card).toHaveTextContent('Power seen 5 hours ago');
    expect(screen.getAllByTestId('next-mine')[0]).toHaveTextContent(
      'Price seen 30 hours ago',
    );
    // What goes first is as it was.
    expect(card).toHaveAccessibleName('Best for you now: Belobog');
  });
});

describe('help my power', () => {
  beforeEach(() => {
    keep({ '': SHIP });
    asked.mockImplementation(async ({ goal }) =>
      goal === 'weaken' ? weaken : laser,
    );
  });
  const press = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }));

  it('has its own order, and asks nothing anew for the same systems', async () => {
    render(MiningBoard);
    await best();
    expect(screen.queryByRole('button', { name: 'Hold ours' })).toBeNull();
    await press('Help my power');
    expect(await best()).toHaveAccessibleName(
      'Nothing against it this week, but little in reserve: 59 Virginis',
    );
    expect(
      within(await best()).getByText(/^31,406 points in reserve/u),
    ).toBeVisible();
    // What it pays is said all the same.
    expect(within(await best()).getByText('7,900')).toBeInTheDocument();
    // One line is the store of points, with this week's work in it, and one that work: the
    // two do not speak against each other, and neither says what it pays.
    expect(await best()).toHaveTextContent(
      /31,406 points in reserve, this week's work in it: .*This week 6 points for it and none against/u,
    );
    expect(await best()).not.toHaveTextContent(
      /pays (best|least)|well ahead|hard pressed/iu,
    );
    expect(screen.queryByTestId('ours-or-free')).toBeNull();
    expect(screen.getAllByTestId('next-mine')[0]).toHaveTextContent(
      /CN Bootis.*Nobody has touched it this week\..*A full hold: about 3,000 merits\./u,
    );
    await press('Take a free one');
    expect(await best()).toHaveAccessibleName(
      'Nearest of those we lead in: Ross 1047: LHS 2661',
    );
    expect(asked).toHaveBeenCalledTimes(1);
    expect(kept().goal).toBe('take');
    await press('Merits for me');
    expect(await best()).toHaveAccessibleName('Best for you now: Belobog');
  });
  it('asks for the other powers’ systems, and gives no figure of merits', async () => {
    keep({ '': SHIP }, { goal: 'weaken' });
    // All of them as if nothing had been done against them this week.
    asked.mockResolvedValue({
      ...weaken,
      held: weaken.held.map((place) => ({ ...place, undermining: 0 })),
    });
    render(MiningBoard);
    const card = await best();
    expect(question().goal).toBe('weaken');
    expect(card).toHaveTextContent("Nakato Kaine's Fortified system");
    expect(card).toHaveTextContent('Merits for a full hold not known');
    expect(card).toHaveTextContent('Credits a ton');
    expect(card).toHaveTextContent('107,894');
    expect(card).not.toHaveTextContent(/an hour|likely pays|may pay more/u);
    for (const tile of screen.getAllByTestId('next-mine'))
      expect(tile).not.toHaveTextContent('merits');
    expect(screen.getByTestId('mining-foot')).toHaveTextContent(
      '1 Stronghold where a Stronghold Carrier of theirs was seen',
    );
    expect(
      await axe.run(document.body, {
        rules: {
          'color-contrast': { enabled: false },
          region: { enabled: false },
        },
      }),
    ).toMatchObject({ violations: [] });
  });
  it('never calls another power’s system ours: no answer, or the one that was asked for', async () => {
    keep({ '': SHIP }, { goal: 'weaken' });
    render(MiningBoard);
    await best();
    // Nothing can be asked with an empty box.
    const empty = async (value: string) => {
      const hold = screen.getByLabelText(/^Hold, t/u);
      await fireEvent.input(hold, { target: { value } });
    };
    await empty('');
    await press('Hold ours');
    expect(screen.queryByTestId('best-mine')).toBeNull();
    expect(screen.getByTestId('mining-before')).toBeVisible();
    expect(asked).toHaveBeenCalledTimes(1);
    await type('Hold, t', '192');
    expect(await best()).toHaveTextContent("your power's Stronghold");
    expect(question().goal).toBe('ours');
    // And the other way.
    await empty('');
    await press('Weaken another');
    expect(screen.queryByTestId('best-mine')).toBeNull();
    await type('Hold, t', '192');
    expect(await best()).toHaveTextContent("Nakato Kaine's Fortified system");
  });
  it('goes along with what is chosen in another tab', async () => {
    keep({ '': SHIP }, { goal: 'weaken' });
    render(MiningBoard);
    await best();
    const elsewhere = async (change: object) => {
      const value = JSON.stringify({ ...kept(), ...change });
      localStorage.setItem(KEY, value);
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: KEY,
          newValue: value,
          storageArea: localStorage,
        }),
      );
      await waitFor(async () => expect(await best()).toBeVisible());
    };
    await elsewhere({ goal: 'hold' });
    expect(question().goal).toBe('ours');
    expect(await best()).toHaveTextContent('59 Virginis');
    await elsewhere({ goal: 'weaken' });
    expect(await best()).toHaveTextContent('not known');
    await elsewhere({ ships: { '': { ...SHIP, power: 'Yuri Grom' } } });
    expect(question().power).toBe('Yuri Grom');
    await elsewhere({ goal: 'hold', how: 'core' });
    await waitFor(() => expect(question().how).toBe('core'));
    await elsewhere({ goal: 'hold', within: 100 });
    await waitFor(() => expect(question().reach).toBe(100));
  });
  it('shows no lasers under Core where nothing can be asked, and keeps what is wrong', async () => {
    render(MiningBoard);
    await best();
    await type('Hold, t', '2.5');
    await press('Core');
    expect(screen.queryByTestId('best-mine')).toBeNull();
    expect(screen.getByText('Type whole tons, from 1 to 2,000.')).toBeVisible();
    await type('Hold, t', '192');
    await best();
    expect(question().how).toBe('core');
  });
  it('says what weakening pays once they have sold in one', async () => {
    keep({ '': SHIP }, { goal: 'weaken' });
    myRates.mockResolvedValue({
      ready: true,
      rates: [{ ...ownRate, stood: 'anothers', credits_a_merit: 2_000 }],
      here: [],
      ranks: [],
    });
    render(MiningBoard);
    const card = await best();
    expect(card).toHaveTextContent(
      'One merit for 2,000 credits: from your own sales, 3 runs.',
    );
    expect(card).not.toHaveTextContent(/not known: Frontier|rank/u);
    expect(card).toHaveTextContent('Merits a ton');
    await fireEvent.click(
      within(card).getByRole('button', { name: 'worked out' }),
    );
    expect(within(card).getByRole('tooltip')).toHaveTextContent(
      'far from your own, pay less',
    );
    expect(screen.getAllByTestId('next-mine')[0]).toHaveTextContent(
      /A full hold: (about|up to) [\d,]+ merits\./u,
    );
  });
  it('says what there is none of, and looks further out for that', async () => {
    keep({ '': SHIP }, { goal: 'weaken' });
    asked.mockImplementation(async ({ reach }) =>
      reach === 50
        ? { ...weaken, held: [], counts: { ...weaken.counts, with_ring: 0 } }
        : weaken,
    );
    render(MiningBoard);
    const none = await screen.findByTestId('mining-nothing');
    expect(none).toHaveTextContent(
      'No place within 50 ly helps to weaken another power for a laser miner',
    );
    expect(none).toHaveTextContent('25 systems here belong to another power.');
    await waitFor(() =>
      expect(none).toHaveTextContent(
        /The nearest further out: Wolf 433, 15\.4 ly, 1 jump\.$/u,
      ),
    );
  });
});

describe('a page that is open over Thursday’s change', () => {
  it('works it out again once, and says so', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(NOW);
    keep({ '': SHIP }, { how: 'core' });
    render(MiningBoard);
    expect(await best()).toHaveTextContent('about: 192 t for 98.7 M credits');
    vi.setSystemTime(Date.parse('2027-01-07T06:59:00Z'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(screen.queryByTestId('mining-turned')).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(screen.getByTestId('mining-turned')).toHaveTextContent(
      'from last week now',
    );
    // What it pays has nothing to do with the week.
    expect(await best()).toHaveTextContent('about: 192 t for 98.7 M credits');
    expect(await best()).toHaveTextContent("before this week's change");
    expect(asked).toHaveBeenCalledTimes(1);
  });
  it('tells of no Thursday that is over', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(NOW);
    keep({ '': SHIP }, { goal: 'hold' });
    asked.mockResolvedValue(short);
    render(MiningBoard);
    expect(await best()).toHaveTextContent(/likely free again on Thursday/u);
    vi.setSystemTime(Date.parse('2027-01-07T07:05:00Z'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await best()).not.toHaveTextContent(/on Thursday|to keep it/u);
    expect(await best()).toHaveAccessibleName(
      "Not seen since this week's change: Col 285 Sector LJ-G c11-8",
    );
  });
});

describe('no answer', () => {
  beforeEach(() => keep({ '': SHIP }));
  const empty: MiningPlaces = {
    ...laser,
    held: [],
    free: [],
    counts: { ...laser.counts, with_ring: 0 },
  };

  it('says where it ran out, and the nearest further out', async () => {
    asked.mockImplementation(async ({ reach }) =>
      reach === 50 ? empty : laser,
    );
    render(MiningBoard);
    const none = await screen.findByTestId('mining-nothing');
    expect(none).toHaveTextContent('No place within 50 ly pays merits');
    expect(none).toHaveTextContent('31 systems here belong to Edmund Mahon.');
    expect(none).toHaveTextContent('0 of those have a ring to mine.');
    await waitFor(() =>
      expect(none).toHaveTextContent('The nearest that pays: LHS 350, 9.9 ly'),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Look within 100 ly' }),
    );
    await best();
  });
  it('says that there are only settlements, and shows them on asking', async () => {
    asked.mockResolvedValue({
      ...laser,
      free: [],
      held: laser.held.map((place) => ({
        ...place,
        ports: place.ports.map((port) => ({ ...port, settlement: true })),
      })),
    });
    render(MiningBoard);
    const none = await screen.findByTestId('mining-nothing');
    expect(none).toHaveTextContent(
      'Only settlements on the ground, within 50 ly',
    );
    expect(none).toHaveTextContent(
      /Left out: \d+ settlements on the ground\./u,
    );
    expect(none).not.toHaveTextContent('No place');
    await fireEvent.click(
      screen.getByRole('button', { name: /^Show those \d+ all the same$/u }),
    );
    await best();
  });
  it('says that they said no to the only one, and looks no further by itself', async () => {
    asked.mockResolvedValue({
      ...laser,
      free: [],
      held: laser.held.filter(({ system }) => system.name === 'Belobog'),
    });
    render(MiningBoard);
    await best();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Not this one: Belobog' }),
    );
    const none = await screen.findByTestId('mining-nothing');
    expect(none).toHaveTextContent('You said no to the only place');
    expect(none).toHaveTextContent('Nothing else here pays merits.');
    expect(none).not.toHaveTextContent('belong to');
    expect(none).not.toHaveTextContent('No place');
    expect(asked).toHaveBeenCalledTimes(1);
    await fireEvent.click(screen.getByRole('button', { name: 'Put it back' }));
    await best();
  });
  it('says that the first night is still to come', async () => {
    asked.mockResolvedValue({ ...empty, filled_at: null });
    render(MiningBoard);
    expect(await screen.findByTestId('mining-no-prices')).toHaveTextContent(
      'the first night is still to come',
    );
    expect(asked).toHaveBeenCalledTimes(1);
  });
  it('says that the table is not there', async () => {
    asked.mockResolvedValue({ ...empty, ready: false, filled_at: null });
    render(MiningBoard);
    expect(await screen.findByTestId('mining-no-prices')).toHaveTextContent(
      'The site has no place for them yet.',
    );
  });
  it.each([
    [404, { detail: 'Not Found' }, 'Mining comes with the next version'],
    [404, { detail: 'No such system' }, 'No such system'],
    [429, {}, 'a lot of searches in one minute'],
    [503, { detail: 'That took too long.' }, 'That took too long.'],
    [502, '<html>', 'The site could not be reached.'],
  ])('says why: %i %j', async (status, body, words) => {
    asked.mockRejectedValue(
      new ApiError(status, '/api/v1/mining/places', body),
    );
    render(MiningBoard);
    expect(await screen.findByTestId('mining-problem')).toHaveTextContent(
      words,
    );
  });
  it('is not asked of a visitor', async () => {
    session.set({ loading: false, authenticated: false, user: null });
    render(MiningBoard);
    await screen.findByTestId('mining-signed-out');
    expect(asked).not.toHaveBeenCalled();
  });
});

describe('while they fly', () => {
  it('keeps the list and offers to look from where they are', async () => {
    keep({ '': SHIP });
    const first = render(MiningBoard);
    await best();
    first.unmount();
    // Back from the map, two jumps on.
    lastSeen.mockResolvedValue(seenIn({ id64: '10477373803', name: 'Sol' }));
    render(MiningBoard);
    expect(await screen.findByTestId('mining-moved')).toHaveTextContent(
      'You are in Sol by now.',
    );
    expect(question().near).toBe(TAU.id64);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Look from there' }),
    );
    await waitFor(() => expect(question().near).toBe('10477373803'));
  });
});
