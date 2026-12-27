// "Since you were last here", on the front page as a member has it: said once,
// at the end of what the page asks, and put away everywhere at once.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import { onlineManager } from '@tanstack/svelte-query';
import * as api from '$lib/api/client';
import type {
  HaulAnswer,
  HaulSharedBuild,
  HaulSite,
  LastVisit,
  SystemPorts,
} from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { queryClient } from '$lib/api/query';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import HomeNow from './HomeNowTestHost.svelte';
import { becameText, linesOf } from './since';
import haulAnswer from '../../../../cypress/fixtures/journeys/haul/haul.json';
import portsAnswer from '../../../../cypress/fixtures/journeys/ports/system-ports.json';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/api/client', async (original) => ({
  ...(await original<typeof import('$lib/api/client')>()),
  visitHome: vi.fn(),
  getHaul: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulPace: vi.fn(),
  getHaulSites: vi.fn(),
  getSystemPorts: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  autocompleteSystems: vi.fn(),
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({}) };
});
const setAuth = (value: Partial<AuthState>) =>
  (auth as typeof auth & { set: (value: Partial<AuthState>) => void }).set(
    value,
  );

const HAUL = haulAnswer as unknown as HaulAnswer;
const [, OTHER] = HAUL.builds;
const LP_634_1 = '6131166483162';
const QUIET: LastVisit = { lived_in: [], fights: [], claimed: [], shared: [] };
const AWAY: LastVisit = {
  ...QUIET,
  since: '2026-12-12T18:00:00Z',
  until: '2026-12-15T00:20:00Z',
  box: 'home.1765758000',
};
const SOL = { system_id64: '10477373803', system_name: 'Sol' };
const ACHENAR = { system_id64: '164098653', system_name: 'Achenar' };
const site = (more: Partial<HaulSite> = {}): HaulSite => ({
  market_id: 42,
  read_at: '2026-12-13T21:00:00Z',
  system_id64: LP_634_1,
  system_name: 'LP 634-1',
  site_name: 'Judson Depot',
  progress: 1,
  state: 'complete',
  left_t: 0,
  becomes_port: true,
  ...more,
});
const SHARED: HaulSharedBuild = {
  ...OTHER,
  owner_name: 'Test Commander Two',
  helping: false,
};
/** The real ports of another system. The third has the figures of a docking. */
const PORTS = portsAnswer as unknown as SystemPorts;
const PORT = PORTS.ports[2];
const BECAME = site({
  market_id: Number(PORT.market_id),
  system_id64: PORTS.system_id64,
  site_name: PORT.name,
});

const box = () => screen.findByTestId('now-since');
const lines = (of: HTMLElement) =>
  within(of)
    .getAllByRole('link')
    .map((link) => [
      link.querySelector('span')!.textContent,
      link.getAttribute('href'),
    ]);

describe('since they were last here', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({
      now: new Date('2026-12-15T00:20:40Z'),
      toFake: ['Date'],
    });
    localStorage.clear();
    queryClient.clear();
    theAccount.clear();
    vi.mocked(api.getHaul).mockResolvedValue({ ...HAUL, shared: [SHARED] });
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [],
    });
    vi.mocked(api.getHaulPace).mockReturnValue(new Promise(() => {}));
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue({ holdings: [] });
    vi.mocked(api.getHaulSites).mockResolvedValue({ sites: [] });
    vi.mocked(api.getSystemPorts).mockResolvedValue(PORTS);
    vi.mocked(api.visitHome).mockResolvedValue(QUIET);
    setAuth({
      loading: false,
      authenticated: true,
      user: { account_id: 'one', commander_name: null, is_owner: false },
    });
  });
  afterEach(() => {
    cleanup();
    setAuth({ loading: false, authenticated: false, user: null });
    vi.useRealTimers();
  });

  it('says each thing in one line that opens its page', async () => {
    vi.mocked(api.visitHome).mockResolvedValue({
      ...AWAY,
      lived_in: [{ system_id64: LP_634_1, system_name: 'LP 634-1' }],
      fights: [{ ...ACHENAR, kind: 'election' }],
      claimed: [SOL],
      shared: [SHARED.market_id],
    });
    vi.mocked(api.getHaulSites).mockResolvedValue({ sites: [BECAME] });
    render(HomeNow);
    const since = await box();
    expect(since).toHaveTextContent(/^Since you were last here/u);
    expect(lines(since)).toEqual([
      [
        `${PORT.name} is finished: Extraction 695%, Refinery 365%`,
        `/build/plan?system=${PORTS.system_id64}`,
      ],
      [
        `Test Commander Two shared a build with you: ${SHARED.site_name}`,
        `/build/haul?build=${SHARED.market_id}`,
      ],
      [
        'People live in LP 634-1 now',
        `/system?system=${LP_634_1}&tab=stations`,
      ],
      [
        'Election in Achenar',
        `/system?system=${ACHENAR.system_id64}&tab=factions`,
      ],
      [
        'Sol, which you saved, has been claimed',
        `/system?system=${SOL.system_id64}`,
      ],
    ]);
    expect((await axe.run(document.body)).violations).toEqual([]);
  });

  it('is not there with nothing to say, and then asks nothing more', async () => {
    render(HomeNow);
    await screen.findByTestId('now-build');
    await waitFor(() => expect(api.visitHome).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('now-since')).toBeNull();
    expect(api.getHaulSites).not.toHaveBeenCalled();
    cleanup();
    // Away, and nothing came of it.
    vi.mocked(api.visitHome).mockResolvedValue(AWAY);
    vi.mocked(api.getHaulSites).mockResolvedValue({
      // Finished before they went, and one that is not theirs.
      sites: [site({ read_at: '2026-12-12T17:00:00Z' })],
    });
    render(HomeNow);
    await waitFor(() => expect(api.getHaulSites).toHaveBeenCalled());
    await screen.findByTestId('now-build');
    expect(screen.queryByTestId('now-since')).toBeNull();
    expect(api.getSystemPorts).not.toHaveBeenCalled();
  });

  it('is asked for only once the rest of the page stands, and holds up nothing', async () => {
    let samples: (value: api.ExobiologyMySamples) => void = () => {};
    vi.mocked(api.getExobiologyMySamples).mockReturnValue(
      new Promise((resolve) => (samples = resolve)),
    );
    render(HomeNow);
    await screen.findByTestId('now-build');
    expect(api.visitHome).not.toHaveBeenCalled();
    vi.mocked(api.visitHome).mockRejectedValue(new Error('down'));
    samples({ holdings: [] });
    await waitFor(() => expect(api.visitHome).toHaveBeenCalledTimes(1));
    // It could not be read: the page says nothing of that.
    expect(screen.queryByTestId('now-since')).toBeNull();
    expect(screen.queryByTestId('now-failed')).toBeNull();
  });

  it('goes whole with Got it, on the account, and Haul’s line of the same build with it', async () => {
    vi.mocked(api.visitHome).mockResolvedValue({ ...AWAY, claimed: [SOL] });
    vi.mocked(api.getHaulSites).mockResolvedValue({ sites: [site()] });
    render(HomeNow);
    await fireEvent.click(
      within(await box()).getByRole('button', { name: 'Got it' }),
    );
    expect(screen.queryByTestId('now-since')).toBeNull();
    await waitFor(() =>
      expect(theAccount.has.one?.news).toEqual({
        [AWAY.box!]: 'seen',
        'finished.42': 'seen',
      }),
    );
    cleanup();
    // Another device, with nothing in its browser.
    localStorage.clear();
    render(HomeNow);
    await screen.findByTestId('now-build');
    await waitFor(() => expect(api.visitHome).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId('now-since')).toBeNull());
  });

  describe('on a page that is left in view', () => {
    const MINUTE = 60_000;
    const asked = () => vi.mocked(api.visitHome).mock.calls.length;
    const NEXT: LastVisit = { ...AWAY, box: 'home.1765801200', claimed: [SOL] };
    beforeEach(() => {
      vi.useRealTimers();
      vi.useFakeTimers({
        now: new Date('2026-12-15T00:20:40Z'),
        toFake: ['Date', 'setInterval', 'clearInterval'],
      });
    });

    // Nine hours of the page's clock, twenty seconds at a time: two to four and a
    // half seconds of work, which a slow machine does not do in the usual five.
    it('does not say by itself that they are here, all night, and says it once they do something', async () => {
      render(HomeNow);
      await waitFor(() => expect(asked()).toBe(1));
      // The line to the site goes and comes back, as it does at night.
      await vi.advanceTimersByTimeAsync(6 * 60 * MINUTE);
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
      await vi.advanceTimersByTimeAsync(3 * 60 * MINUTE);
      expect(asked()).toBe(1);
      vi.mocked(api.visitHome).mockResolvedValue(NEXT);
      await fireEvent.wheel(document.body);
      expect(await box()).toHaveTextContent('Sol, which you saved');
      expect(asked()).toBe(2);
    }, 20_000);

    it.each([
      ['a press', () => fireEvent.click(document.body)],
      ['a key', () => fireEvent.keyUp(document.body, { key: 'Tab' })],
      ['a finger', () => fireEvent.touchMove(document.body)],
      ['coming back to the window', () => fireEvent.focus(window)],
    ])('takes %s for being here, not twice in ten minutes', async (_, act) => {
      render(HomeNow);
      await waitFor(() => expect(asked()).toBe(1));
      await act();
      await vi.advanceTimersByTimeAsync(9 * MINUTE);
      await act();
      expect(asked()).toBe(1);
      await vi.advanceTimersByTimeAsync(2 * MINUTE);
      await act();
      await act();
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(asked()).toBe(2);
    });

    it('keeps what is new while they read it, and Got it is for what they have read', async () => {
      vi.mocked(api.visitHome).mockResolvedValue({
        ...AWAY,
        lived_in: [{ system_id64: LP_634_1, system_name: 'LP 634-1' }],
      });
      render(HomeNow);
      const since = await box();
      const answer = Promise.withResolvers<LastVisit>();
      vi.mocked(api.visitHome).mockReturnValue(answer.promise);
      await vi.advanceTimersByTimeAsync(11 * MINUTE);
      await fireEvent.wheel(document.body);
      expect(asked()).toBe(2);
      expect(since).toHaveTextContent('People live in LP 634-1 now');
      // The next morning: the press is on what stands there.
      answer.resolve({
        ...AWAY,
        lived_in: [{ system_id64: LP_634_1, system_name: 'LP 634-1' }],
      });
      await vi.advanceTimersByTimeAsync(8 * 60 * MINUTE);
      vi.mocked(api.visitHome).mockResolvedValue(NEXT);
      await fireEvent.click(
        within(since).getByRole('button', { name: 'Got it' }),
      );
      await waitFor(() =>
        expect(theAccount.has.one?.news).toEqual({ [AWAY.box!]: 'seen' }),
      );
      await waitFor(() =>
        expect(screen.getByTestId('now-since')).toHaveTextContent(
          'Sol, which you saved',
        ),
      );
    });
  });

  it('leaves out a build whose line was put away on Haul, and one put back in the list', async () => {
    vi.mocked(api.visitHome).mockResolvedValue({ ...AWAY, claimed: [SOL] });
    vi.mocked(api.getHaulSites).mockResolvedValue({
      sites: [
        site(),
        site({ market_id: 43, site_name: 'Womack Landing' }),
        site({ market_id: 44, site_name: 'Test Landing' }),
      ],
    });
    theAccount.has.one = {
      news: { 'finished.42': 'seen' },
      finished: { 44: 'put_back' },
    };
    render(HomeNow);
    const since = await box();
    await waitFor(() =>
      expect(lines(since).map(([words]) => words)).toEqual([
        `Womack Landing is finished`,
        'Sol, which you saved, has been claimed',
      ]),
    );
  });

  it('tells of the member’s own systems alone, once their claims are known', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({ ...HAUL, claims_known: true });
    vi.mocked(api.visitHome).mockResolvedValue(AWAY);
    vi.mocked(api.getHaulSites).mockResolvedValue({
      sites: [
        site(),
        site({ market_id: 43, system_id64: '1', site_name: 'A friend’s' }),
      ],
      claims: [
        { system_id64: LP_634_1, system_name: 'LP 634-1' } as api.HaulClaim,
      ],
    });
    render(HomeNow);
    expect((await box()).textContent).not.toContain('friend');
  });
});

describe('several of a kind', () => {
  const many = (news: Partial<LastVisit>) =>
    linesOf({ ...AWAY, ...news }, [], null, []).map((one) => [
      one.text,
      one.href,
    ]);
  const LAVE = { system_id64: '3', system_name: 'Lave' };

  it('are one line, which opens the list of them', () => {
    expect(
      many({
        lived_in: [SOL, ACHENAR],
        fights: [SOL, ACHENAR, LAVE].map((one) => ({ ...one, kind: 'war' })),
        claimed: [SOL, ACHENAR, LAVE],
      }),
    ).toEqual([
      ['People live in Sol and Achenar now', '/build'],
      ['Wars in Sol and 2 more', '/system/factions'],
      [
        'Sol and 2 more, which you saved, have been claimed',
        '/find?open=saved',
      ],
    ]);
    expect(
      many({
        fights: [
          { ...SOL, kind: 'civil_war' },
          { ...ACHENAR, kind: 'election' },
        ],
      }),
    ).toEqual([['Wars and elections in Sol and Achenar', '/system/factions']]);
  });

  it('go by whose builds they are, and which are still being built', () => {
    const builds = [1, 2, 3].map((market_id) => ({ ...SHARED, market_id }));
    const said = (shared: number[], all = builds) =>
      linesOf({ ...AWAY, shared }, [], null, all).map((one) => one.text);
    expect(said([1, 2])).toEqual([
      'Test Commander Two shared 2 builds with you',
    ]);
    expect(
      said(
        [1, 2],
        [{ ...builds[0], owner_name: 'Test Commander One' }, builds[1]],
      ),
    ).toEqual(['Friends shared 2 builds with you']);
    // One that is finished or no longer shared is not in Haul's answer.
    expect(said([7])).toEqual([]);
  });
});

it('says what a port became only by figures a player’s docking gave', () => {
  const economies = [
    { name: 'Industrial', share: 0.4 },
    { name: 'HighTech', share: 0.2 },
    { name: 'Refinery', share: 1.55, rank: 1 },
  ];
  expect(becameText({ economies })).toBe(': Refinery 155%, Industrial 40%');
  expect(becameText({ economies: [{ name: 'Refinery', rank: 1 }] })).toBe('');
  expect(becameText(null)).toBe('');
});
