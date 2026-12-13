import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import { auth } from '$lib/auth/auth';
import type { CarrierLink, CarrierLinkAnswer } from '$lib/api/client';
import CarrierLinkBox from './CarrierLinkBox.svelte';
import { BUTTON_TEXT, CONSENT_LINE } from './carrier-link';

vi.mock('$lib/api/client', () => ({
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

  it('sends the member to Frontier with the wording it showed', async () => {
    vi.mocked(api.getCarrierLink).mockResolvedValue(answer());
    vi.mocked(api.startCarrierLink).mockResolvedValue(
      'https://auth.frontierstore.net/auth?state=abc',
    );
    const go = show({ returnTo: '/haul' });
    await fireEvent.click(
      await screen.findByTestId('haul-carrier-link-button'),
    );
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(api.startCarrierLink).toHaveBeenCalledWith('/haul', 3);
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

  describe('folded into one line', () => {
    const details = (): HTMLDetailsElement =>
      screen.getByTestId('haul-carrier-details') as HTMLDetailsElement;

    it('is one closed line while every commander is fine, naming each commander', async () => {
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({
          links: [
            link(),
            link({
              journal_fid: 'F7654321',
              commander_name: 'Other Commander',
              last_read_at: '2026-12-13T14:59:30Z',
            }),
          ],
        }),
      );
      show();
      const line = await screen.findByTestId('haul-carrier-summary');
      expect(line.textContent).toContain('Test Commander: list 14 minutes ago');
      expect(line.textContent).toContain(
        'Other Commander: list less than a minute ago',
      );
      expect(details().open).toBe(false);
      expect(screen.queryByTestId('haul-carrier-attention')).toBeNull();
      // Everything is still in the box, behind the line.
      expect(screen.getAllByTestId('haul-carrier-link-remove')).toHaveLength(2);
      expect(screen.getByTestId('haul-carrier-link-consent')).toBeTruthy();
    });

    it('opens by itself when nothing is agreed yet, with the words and the button', async () => {
      vi.mocked(api.getCarrierLink).mockResolvedValue(answer());
      show();
      const line = await screen.findByTestId('haul-carrier-summary');
      expect(line.textContent).toContain('not set up yet');
      expect(details().open).toBe(true);
    });

    it('opens by itself, and says so in the line, when a commander has to sign in again', async () => {
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({
          links: [link({ state: 'sign_in_needed', last_read_at: null })],
        }),
      );
      show();
      const line = await screen.findByTestId('haul-carrier-summary');
      expect(line.textContent).toContain('sign in with Frontier again');
      expect(screen.getByTestId('haul-carrier-attention')).toHaveTextContent(
        'Needs you',
      );
      expect(details().open).toBe(true);
    });

    it('stays shut for a problem that will mend itself, but says it in the line', async () => {
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({ links: [link({ last_problem: 'frontier_down' })] }),
      );
      show();
      const line = await screen.findByTestId('haul-carrier-summary');
      expect(line.textContent).toContain('Frontier not answering');
      expect(details().open).toBe(false);
    });

    it('opens by itself when the member is back from Frontier, and shuts again once it is dismissed', async () => {
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({ links: [link({ last_read_at: null })] }),
      );
      show({ search: '?carrier=kept' });
      await screen.findByTestId('haul-carrier-link-note');
      expect(details().open).toBe(true);
      await fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      await waitFor(() => expect(details().open).toBe(false));
    });

    it('lets the member open it, and keeps it open', async () => {
      vi.mocked(api.getCarrierLink).mockResolvedValue(
        answer({ links: [link()] }),
      );
      show();
      const line = await screen.findByTestId('haul-carrier-summary');
      expect(details().open).toBe(false);
      await fireEvent.click(line);
      await waitFor(() => expect(details().open).toBe(true));
      // A later change of the page's own mind does not shut what they opened.
      await fireEvent.click(screen.getByTestId('haul-carrier-link-remove'));
      expect(details().open).toBe(true);
    });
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

    it('offers a Sign in again button, with no need to sign out first', async () => {
      vi.mocked(api.getCarrierLink).mockResolvedValue(answer(stale));
      const go = show({ returnTo: '/haul' });
      const hint = await screen.findByTestId('haul-carrier-link-fresh');
      expect(hint.textContent).toContain('no need to sign out first');
      await fireEvent.click(screen.getByTestId('haul-carrier-link-signin'));
      expect(go).toHaveBeenCalledWith(
        '/api/v1/auth/frontier/login?return_to=%2Fhaul',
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
