import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth } from '$lib/auth/auth';
import type { CarrierLink, CarrierLinkAnswer } from '$lib/api/client';
import CarrierLinkBox from './CarrierLinkBox.svelte';
import {
  BUTTON_TEXT,
  CONSENT_LINE,
  CONSENT_VERSION,
  FUEL_QUESTION,
  FUEL_YES,
} from './carrier-link';

vi.mock('$lib/api/client', () => ({
  agreeToCarrierFuel: vi.fn(),
  getCarrierLink: vi.fn(),
  startCarrierLink: vi.fn(),
  removeCarrierLink: vi.fn(),
}));
// The login's commanders, as the signed-in session lists them.
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({ user: null }) };
});

const NOW = Date.parse('2026-12-13T15:00:00Z');

function link(more: Partial<CarrierLink> = {}): CarrierLink {
  return {
    journal_fid: 'F1234567',
    commander_name: 'Test Commander',
    state: 'ready',
    agreed_at: '2026-12-13T13:00:00Z',
    last_read_at: '2026-12-13T14:46:00Z',
    last_problem: null,
    ...more,
  };
}

function answer(more: Partial<CarrierLinkAnswer> = {}): CarrierLinkAnswer {
  return {
    available: true,
    recently_signed_in: true,
    recent_seconds_left: 600,
    consent_version: 3,
    links: [],
    ...more,
  };
}

function show(props: Record<string, unknown> = {}) {
  const go = vi.fn();
  render(CarrierLinkBox, {
    props: { now: () => NOW, go, search: '', ...props },
  });
  return go;
}

function commanders(names: string[] | undefined): void {
  (auth as unknown as { set: (value: unknown) => void }).set({
    user: names === undefined ? null : { commander_names: names },
  });
}

describe('the carrier link box on the Haul page', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    commanders(undefined);
  });
  afterEach(() => cleanup());

  it('shows nothing when the site cannot keep keys and the member has agreed none', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(
      answer({ available: false }),
    );
    show();
    await waitFor(() => expect(api.getCarrierLink).toHaveBeenCalled());
    expect(screen.queryByTestId('haul-carrier-link')).toBeNull();
    expect(screen.queryByTestId('haul-carrier-link-button')).toBeNull();
  });

  it('shows the consent line, word for word, right above the button', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(answer());
    show();
    const consent = await screen.findByTestId('haul-carrier-link-consent');
    const button = screen.getByTestId('haul-carrier-link-button');
    expect(consent.textContent?.trim()).toBe(CONSENT_LINE);
    expect(button.textContent?.trim()).toBe(BUTTON_TEXT);
    expect(
      consent.compareDocumentPosition(button) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(consent.nextElementSibling).toBe(button);
  });

  describe('the fuel, for a link from before the wording named it', () => {
    const old = link({ without_fuel: true });
    const question = () => screen.queryByTestId('haul-carrier-link-fuel');
    beforeEach(() => localStorage.clear());

    it('is asked for beside that link alone, and one press is a yes', async () => {
      vi.mocked(api.getCarrierLink)
        .mockResolvedValueOnce(
          answer({
            links: [old, link({ journal_fid: 'F7', commander_name: 'Second' })],
          }),
        )
        .mockResolvedValue(answer({ links: [link()] }));
      show();
      const asked = await screen.findByTestId('haul-carrier-link-fuel');
      expect(asked).toHaveTextContent(FUEL_QUESTION);
      expect(screen.getByTestId('haul-carrier-link-F1234567')).toContainElement(
        asked,
      );
      await fireEvent.click(screen.getByRole('button', { name: FUEL_YES }));
      expect(api.agreeToCarrierFuel).toHaveBeenCalledExactlyOnceWith(
        'F1234567',
        CONSENT_VERSION,
      );
      await waitFor(() => expect(question()).toBeNull());
    });

    it('is asked once: a no is remembered and sends nothing', async () => {
      vi.mocked(api.getCarrierLink).mockResolvedValue(answer({ links: [old] }));
      show();
      await fireEvent.click(
        await screen.findByRole('button', { name: 'No, thank you' }),
      );
      expect(question()).toBeNull();
      cleanup();
      show();
      await screen.findByTestId('haul-carrier-link-F1234567');
      expect(question()).toBeNull();
      expect(api.agreeToCarrierFuel).not.toHaveBeenCalled();
    });

    it('is not asked where the site cannot read it, nor of one who agreed to it', async () => {
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({ available: false, links: [old] }),
      );
      show();
      await screen.findByTestId('haul-carrier-link-F1234567');
      expect(question()).toBeNull();
      cleanup();
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({ links: [link()] }),
      );
      show();
      await screen.findByTestId('haul-carrier-link-F1234567');
      expect(question()).toBeNull();
    });

    it('says what went wrong, and asks still', async () => {
      vi.mocked(api.getCarrierLink).mockResolvedValue(answer({ links: [old] }));
      vi.mocked(api.agreeToCarrierFuel).mockRejectedValue(
        new ApiError(409, '/api/v1/haul/carrier-link/F1234567/fuel', {
          detail: 'The wording has changed. Reload the page and read it again.',
        }),
      );
      show();
      await fireEvent.click(
        await screen.findByRole('button', { name: FUEL_YES }),
      );
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The wording has changed.',
      );
      expect(question()).not.toBeNull();
    });
  });

  it('sends the member to Frontier with the wording it showed, whatever the site has now', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(answer());
    vi.mocked(api.startCarrierLink).mockResolvedValue(
      'https://auth.frontierstore.net/auth?state=abc',
    );
    const go = show({ returnTo: '/build/haul' });
    await fireEvent.click(
      await screen.findByTestId('haul-carrier-link-button'),
    );
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(api.startCarrierLink).toHaveBeenCalledWith(
      '/build/haul',
      CONSENT_VERSION,
    );
    expect(answer().consent_version).not.toBe(CONSENT_VERSION);
    expect(go).toHaveBeenCalledWith(
      'https://auth.frontierstore.net/auth?state=abc',
    );
  });

  it('offers no button to a member who did not sign in recently, and says why', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(
      answer({ recently_signed_in: false, recent_seconds_left: 0 }),
    );
    show();
    expect(await screen.findByTestId('haul-carrier-link-fresh')).toBeTruthy();
    expect(screen.queryByTestId('haul-carrier-link-button')).toBeNull();
    expect(screen.queryByTestId('haul-carrier-link-consent')).toBeNull();
  });

  it('lists each commander with how the link stands, and a Remove button', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(
      answer({
        links: [
          link(),
          link({
            journal_fid: 'F7654321',
            commander_name: 'Other Commander',
            state: 'sign_in_needed',
            last_read_at: null,
          }),
        ],
      }),
    );
    show();
    const first = await screen.findByTestId('haul-carrier-link-F1234567');
    expect(first.textContent).toContain('Test Commander');
    expect(first.textContent).toContain('Last list 14 minutes ago.');
    const second = screen.getByTestId('haul-carrier-link-F7654321');
    expect(second.textContent).toContain('Sign in with Frontier again');
    expect(screen.getAllByTestId('haul-carrier-link-remove')).toHaveLength(2);
  });

  it('keeps the list and Remove when the site has lost its lock key, and offers no button', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(
      answer({ available: false, links: [link()] }),
    );
    show();
    expect(
      await screen.findByTestId('haul-carrier-link-F1234567'),
    ).toBeTruthy();
    expect(screen.queryByTestId('haul-carrier-link-button')).toBeNull();
    expect(screen.queryByTestId('haul-carrier-link-consent')).toBeNull();
  });

  it('removes a commander at once and asks the site again', async () => {
    vi.mocked(api.getCarrierLink)
      .mockResolvedValueOnce(answer({ links: [link()] }))
      .mockResolvedValueOnce(answer({ links: [] }));
    vi.mocked(api.removeCarrierLink).mockResolvedValue(undefined);
    show();
    await fireEvent.click(
      await screen.findByTestId('haul-carrier-link-remove'),
    );
    await waitFor(() =>
      expect(screen.queryByTestId('haul-carrier-link-F1234567')).toBeNull(),
    );
    expect(api.removeCarrierLink).toHaveBeenCalledWith('F1234567');
    expect(api.getCarrierLink).toHaveBeenCalledTimes(2);
  });

  it('says so when the site will not remove it, and keeps the line', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(
      answer({ links: [link()] }),
    );
    vi.mocked(api.removeCarrierLink).mockRejectedValue(
      new ApiError(503, '/api/v1/haul/carrier-link/F1234567', {
        detail:
          'Letting ED-Finder read your carrier is not switched on on this site yet.',
      }),
    );
    show();
    await fireEvent.click(
      await screen.findByTestId('haul-carrier-link-remove'),
    );
    expect(
      (await screen.findByTestId('haul-carrier-link-problem')).textContent,
    ).toContain('not switched on');
    expect(screen.getByTestId('haul-carrier-link-F1234567')).toBeTruthy();
  });

  it('tells a member whose sign-in is too old to sign in again', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(answer());
    vi.mocked(api.startCarrierLink).mockRejectedValue(
      new ApiError(403, '/api/v1/auth/frontier/carrier', {
        detail: 'Recent authentication required',
      }),
    );
    const go = show();
    await fireEvent.click(
      await screen.findByTestId('haul-carrier-link-button'),
    );
    expect(
      (await screen.findByTestId('haul-carrier-link-problem')).textContent,
    ).toContain('fresh sign-in');
    expect(go).not.toHaveBeenCalled();
    expect(screen.getByTestId('haul-carrier-link-button')).not.toBeDisabled();
  });

  it("shows the site's words when the wording has changed", async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(answer());
    vi.mocked(api.startCarrierLink).mockRejectedValue(
      new ApiError(409, '/api/v1/auth/frontier/carrier', {
        detail: 'The wording has changed. Reload the page and read it again.',
      }),
    );
    show();
    await fireEvent.click(
      await screen.findByTestId('haul-carrier-link-button'),
    );
    expect(
      (await screen.findByTestId('haul-carrier-link-problem')).textContent,
    ).toContain('The wording has changed');
  });

  it('says what happened when the member is back from Frontier, and the note can be dismissed', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(
      answer({ links: [link({ last_read_at: null })] }),
    );
    show({ search: '?carrier=kept' });
    const note = await screen.findByTestId('haul-carrier-link-note');
    expect(note.textContent).toMatch(/Kept\./);
    expect(note.getAttribute('role')).toBe('status');
    await fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('haul-carrier-link-note')).toBeNull();
  });

  it('says plainly when nothing was kept, as an alert, even if the box would otherwise be empty', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(
      answer({ available: false }),
    );
    show({ search: '?carrier=not_switched_on' });
    const note = await screen.findByTestId('haul-carrier-link-note');
    expect(note.getAttribute('role')).toBe('alert');
    expect(note.textContent).toContain('nothing was kept');
  });

  it('says nothing about the check failing when the member is not signed in', async () => {
    vi.mocked(api.getCarrierLink).mockRejectedValue(
      new ApiError(401, '/api/v1/haul/carrier-link', {
        detail: 'Sign-in required',
      }),
    );
    show();
    await waitFor(() => expect(api.getCarrierLink).toHaveBeenCalled());
    expect(screen.queryByTestId('haul-carrier-link')).toBeNull();
    expect(screen.queryByTestId('haul-carrier-link-problem')).toBeNull();
  });

  it('says so, in one line, when the check itself fails', async () => {
    vi.mocked(api.getCarrierLink).mockRejectedValue(
      new ApiError(500, '/api/v1/haul/carrier-link', {}),
    );
    show();
    expect(
      (await screen.findByTestId('haul-carrier-link-problem')).textContent,
    ).toContain('could not be checked');
  });

  it('copes with an answer that is not the shape expected', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(
      undefined as unknown as CarrierLinkAnswer,
    );
    show();
    await waitFor(() => expect(api.getCarrierLink).toHaveBeenCalled());
    expect(screen.queryByTestId('haul-carrier-link')).toBeNull();
  });

  it('tells the page when the member is back from Frontier, once it knows how the links stand', async () => {
    for (const [search, links, told] of [
      ['?carrier=kept', [link()], 1],
      ['?carrier=open', [], 1],
      ['?auth=denied', [], 1],
      ['', [], 0],
      ['?carrier=kept', [], 0],
    ] as const) {
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({ links: [...links] }),
      );
      const onreturned = vi.fn();
      show({ search, onreturned });
      expect(onreturned).not.toHaveBeenCalled();
      await screen.findByTestId('haul-carrier-link');
      await waitFor(() => expect(onreturned).toHaveBeenCalledTimes(told));
      cleanup();
    }
  });

  it('hears of a newer list while the page is left open, and says what it knew while the site is away', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    fakeChanges.begin();
    try {
      let time = NOW;
      const later = async (minutes: number) => {
        time += minutes * 60_000;
        await vi.advanceTimersByTimeAsync(15_000);
      };
      const status = () => screen.getByTestId('haul-carrier-link-status');
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({ links: [link()] }),
      );
      show({ now: () => time });
      await screen.findByTestId('haul-carrier-link-status');
      expect(status()).toHaveTextContent('Last list 14 minutes ago.');
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({ links: [link({ last_read_at: '2026-12-13T15:59:00Z' })] }),
      );
      fakeChanges.say('carriers');
      await later(60);
      expect(status()).toHaveTextContent('Last list 1 minute ago.');
      vi.mocked(api.getCarrierLink).mockRejectedValue(new Error('away'));
      fakeChanges.say('carriers');
      await later(10);
      expect(status()).toHaveTextContent('Last list');
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  describe('the sign-in window', () => {
    it('says when to press the button by, and counts down on the page own clock', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      try {
        vi.mocked(api.getCarrierLink).mockResolvedValue(
          answer({ recent_seconds_left: 120 }),
        );
        let time = NOW;
        render(CarrierLinkBox, {
          props: { now: () => time, go: vi.fn(), search: '' },
        });
        expect(
          await screen.findByTestId('haul-carrier-link-button'),
        ).toBeTruthy();
        expect(
          screen.getByTestId('haul-carrier-link-window').textContent,
        ).toMatch(/Press it before \d{1,2}:\d{2}/);
        // Three minutes later the two minutes are gone: no button, the plain words instead.
        time = NOW + 3 * 60_000;
        await vi.advanceTimersByTimeAsync(15_000);
        await waitFor(() =>
          expect(screen.queryByTestId('haul-carrier-link-button')).toBeNull(),
        );
        expect(screen.getByTestId('haul-carrier-link-fresh')).toBeTruthy();
      } finally {
        vi.useRealTimers();
      }
    });

    it('asks the site again when it refuses a press for want of a fresh sign-in, and stops offering the button', async () => {
      vi.mocked(api.getCarrierLink)
        .mockResolvedValueOnce(answer({ recent_seconds_left: 600 }))
        .mockResolvedValueOnce(
          answer({ recently_signed_in: false, recent_seconds_left: 0 }),
        );
      vi.mocked(api.startCarrierLink).mockRejectedValue(
        new ApiError(403, '/api/v1/auth/frontier/carrier', {
          detail: 'Recent authentication required',
        }),
      );
      show();
      await fireEvent.click(
        await screen.findByTestId('haul-carrier-link-button'),
      );
      expect(
        (await screen.findByTestId('haul-carrier-link-problem')).textContent,
      ).toContain('fresh sign-in');
      await waitFor(() =>
        expect(screen.queryByTestId('haul-carrier-link-button')).toBeNull(),
      );
      expect(screen.getByTestId('haul-carrier-link-fresh')).toBeTruthy();
    });
  });

  describe('asking the member to sign in again', () => {
    const ready = (name: string, fid: string) =>
      link({ commander_name: name, journal_fid: fid });
    const stale = { recently_signed_in: false, recent_seconds_left: 0 };

    it('offers a Sign in again button, which comes back to the carrier panel', async () => {
      vi.mocked(api.getCarrierLink).mockResolvedValue(answer(stale));
      const go = show({ returnTo: '/build/haul' });
      const hint = await screen.findByTestId('haul-carrier-link-fresh');
      expect(hint.textContent).toContain('sign in again first');
      await fireEvent.click(screen.getByTestId('haul-carrier-link-signin'));
      expect(go).toHaveBeenCalledWith(
        '/api/v1/auth/frontier/login?return_to=%2Fbuild%2Fhaul%3Fcarrier%3Dopen',
      );
    });

    it('says nothing when every commander of the login already has a link', async () => {
      commanders(['Test Commander One', 'Test Commander Two']);
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({
          ...stale,
          links: [
            ready('Test Commander One', 'F1000001'),
            ready('Test Commander Two', 'F1000002'),
          ],
        }),
      );
      show();
      await screen.findByTestId('haul-carrier-link');
      expect(screen.queryByTestId('haul-carrier-link-fresh')).toBeNull();
      expect(screen.queryByTestId('haul-carrier-link-signin')).toBeNull();
    });

    it('still asks when one commander of the login has no link yet', async () => {
      commanders(['Test Commander One', 'Test Commander Two']);
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({ ...stale, links: [ready('Test Commander One', 'F1000001')] }),
      );
      show();
      expect(
        await screen.findByTestId('haul-carrier-link-signin'),
      ).toBeTruthy();
    });

    it('still asks when a link needs the member to sign in again, even if every commander has one', async () => {
      commanders(['Test Commander One']);
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({
          ...stale,
          links: [
            link({
              commander_name: 'Test Commander One',
              state: 'sign_in_needed',
            }),
          ],
        }),
      );
      show();
      expect(
        await screen.findByTestId('haul-carrier-link-signin'),
      ).toBeTruthy();
    });

    it('offers it for a list Frontier refused, also right after a sign-in, and says why', async () => {
      commanders(['Test Commander One', 'Test Commander Two']);
      const links = [
        ready('Test Commander One', 'F1000001'),
        link({
          commander_name: 'Test Commander Two',
          journal_fid: 'F1000002',
          last_problem: 'list_refused',
          last_read_at: '2026-12-11T14:46:00Z',
        }),
      ];
      for (const recent of [stale, {}]) {
        vi.mocked(api.getCarrierLink).mockResolvedValue(
          answer({ ...recent, links }),
        );
        const go = show({
          returnTo: '/build/haul',
          counted: {
            carriers: [{ commander_name: 'Test Commander One' }],
            at: '2026-12-13T14:46:00Z',
          },
        });
        const refused = await screen.findByTestId('haul-carrier-link-F1000002');
        expect(refused).toHaveTextContent(
          'Frontier did not give the newest list',
        );
        expect(
          within(refused)
            .getAllByRole('listitem')
            .map((step) => step.textContent),
        ).toEqual([
          'Start the game as Test Commander Two.',
          'While you are in the game, press Sign in again below.',
        ]);
        expect(refused).toHaveTextContent(
          'ED-Finder also asks again by itself while you play with EDMC running.',
        );
        expect(refused).toHaveTextContent('Last list counted 2 days ago.');
        expect(refused).toHaveTextContent('“Still to buy” may be too high');
        expect(
          screen.getByTestId('haul-carrier-link-F1000001'),
        ).toHaveTextContent('Last list 14 minutes ago.');
        await fireEvent.click(
          screen.getByRole('button', { name: 'Sign in again' }),
        );
        expect(go).toHaveBeenCalledWith(
          '/api/v1/auth/frontier/login?return_to=%2Fbuild%2Fhaul%3Fcarrier%3Dopen',
        );
        cleanup();
      }
    });

    it('offers one Sign in again button, not two, when another commander has no link either', async () => {
      commanders(['Test Commander One', 'Test Commander Two']);
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({
          ...stale,
          links: [
            link({
              commander_name: 'Test Commander One',
              last_problem: 'list_refused',
            }),
          ],
        }),
      );
      show();
      await screen.findByTestId('haul-carrier-link-fresh');
      expect(
        screen.getAllByRole('button', { name: 'Sign in again' }),
      ).toHaveLength(1);
    });

    it("asks as it always did when the login's commanders are not known", async () => {
      commanders(undefined);
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({ ...stale, links: [ready('Test Commander One', 'F1000001')] }),
      );
      show();
      expect(
        await screen.findByTestId('haul-carrier-link-signin'),
      ).toBeTruthy();
    });

    it('offers the button, not the sign-in, while the sign-in is still fresh', async () => {
      vi.mocked(api.getCarrierLink).mockResolvedValue(answer());
      show();
      await screen.findByTestId('haul-carrier-link-button');
      expect(screen.queryByTestId('haul-carrier-link-signin')).toBeNull();
    });
  });
});
