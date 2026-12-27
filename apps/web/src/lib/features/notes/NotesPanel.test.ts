import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { writable } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import lpSystem from '../../../../cypress/fixtures/journeys/lp-634-1/system.json';
import recordedSol from '../../../../cypress/fixtures/journeys/sol-system.json';
import * as api from '$lib/api/client';
import type { SystemNote } from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import type { AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import NotesPanelTestHost from './NotesPanelTestHost.svelte';

const session = vi.hoisted(() => ({
  set: (() => {}) as (state: Partial<AuthState>) => void,
}));
vi.mock('$lib/auth/auth', () => {
  const auth = writable<Partial<AuthState>>({});
  session.set = auth.set;
  return { auth };
});
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getSystemNotes: vi.fn(),
  saveSystemNote: vi.fn(),
  setSystemBookmark: vi.fn(),
}));

const LP = { id64: parseId64(lpSystem.id64), name: lpSystem.name };
const SOL = { id64: parseId64(recordedSol.id64), name: recordedSol.name };
const signedIn = (account_id: string) => ({
  loading: false,
  authenticated: true,
  user: { account_id, commander_name: null, is_owner: false },
});
const row = (more: Partial<SystemNote> = {}): SystemNote => ({
  system_id64: LP.id64,
  system_name: LP.name,
  place: null,
  bookmarked: false,
  note: '',
  changed_at: '2026-12-03T10:00:00Z',
  ...more,
});
/** The site: one member's notes, kept as the real one keeps them. */
let kept: SystemNote[] | null;
let account = 0;

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
  kept = [];
  // A member of its own for each test: an unsaved note outlives its page.
  session.set(signedIn(`member-${(account += 1)}`));
  vi.mocked(api.getSystemNotes).mockImplementation(
    async () => kept && [...kept],
  );
  vi.mocked(api.saveSystemNote).mockImplementation(
    async (_account, id64, note, was) => {
      const before = kept!.find((one) => one.system_id64 === id64);
      if ((before?.note ?? '') !== was && before?.note !== note)
        return { saved: false, now: before ?? null };
      const now =
        note || before?.bookmarked
          ? { ...(before ?? row()), system_id64: id64, note }
          : null;
      kept = [
        ...(now ? [now] : []),
        ...kept!.filter((one) => one.system_id64 !== id64),
      ];
      return { saved: true, now };
    },
  );
  vi.mocked(api.setSystemBookmark).mockImplementation(
    async (id64, bookmarked) => {
      const before = kept!.find((one) => one.system_id64 === id64) ?? row();
      const now = { ...before, bookmarked };
      kept = bookmarked || now.note ? [now] : [];
      return kept[0] ?? null;
    },
  );
});
afterEach(cleanup);

const box = () => screen.getByRole('textbox', { name: 'Your notes' });
const status = () => screen.getByRole('status');
async function open(system = LP) {
  const page = render(NotesPanelTestHost, system);
  await waitFor(() => expect(box()).toBeEnabled());
  return page;
}
const type = (value: string) => fireEvent.input(box(), { target: { value } });

describe('Your notes on a system’s page', () => {
  it('asks and shows nothing to a visitor who is not signed in', () => {
    session.set({ loading: false, authenticated: false, user: null });
    const { container } = render(NotesPanelTestHost, LP);
    expect(container).toHaveTextContent('');
    expect(api.getSystemNotes).not.toHaveBeenCalled();
  });

  it('says "not yet" while the site has no place for them', async () => {
    kept = null;
    render(NotesPanelTestHost, LP);
    expect(
      await screen.findByText(
        'Notes and bookmarks are not ready on this site yet.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says so when they cannot be read, and reads them on Try again', async () => {
    vi.mocked(api.getSystemNotes).mockRejectedValueOnce(
      new api.ApiError(500, '', null),
    );
    render(NotesPanelTestHost, LP);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'could not be read',
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(box()).toBeEnabled());
  });

  it('saves on leaving the box, and says when', async () => {
    kept = [row({ note: 'One', bookmarked: true })];
    const { container } = await open();
    expect(box()).toHaveValue('One');
    expect(status()).toHaveTextContent('Last changed 3 Dec 2026');
    await type('Two');
    expect(status()).toHaveTextContent('Not saved yet');
    await fireEvent.blur(box());
    await waitFor(() => expect(status()).toHaveTextContent(/^Saved /u));
    expect(vi.mocked(api.saveSystemNote).mock.calls).toEqual([
      [`member-${account}`, LP.id64, 'Two', 'One'],
    ]);
    expect(kept![0]).toMatchObject({ note: 'Two', bookmarked: true });
    const found = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(found.violations).toEqual([]);
  });

  it('saves what was typed when the page is left', async () => {
    const page = await open();
    await type('Typed and gone');
    page.unmount();
    await waitFor(() => expect(kept?.[0]?.note).toBe('Typed and gone'));
  });

  it('saves what one member typed as theirs, whoever has signed in since', async () => {
    await open();
    await type('From the first member');
    session.set(signedIn('another-member'));
    await waitFor(() => expect(box()).toHaveValue(''));
    await waitFor(() => expect(api.saveSystemNote).toHaveBeenCalled());
    // The site refuses it by this: it is not kept on the other's account.
    expect(vi.mocked(api.saveSystemNote).mock.calls).toEqual([
      [`member-${account}`, LP.id64, 'From the first member', ''],
    ]);
  });

  it('keeps two systems’ notes apart when the page goes from one to the other', async () => {
    const page = await open();
    await type('About the first');
    await page.rerender(SOL);
    expect(box()).toHaveValue('');
    await waitFor(() => expect(kept).toHaveLength(1));
    expect(kept![0]).toMatchObject({
      system_id64: LP.id64,
      note: 'About the first',
    });
    await page.rerender(LP);
    expect(box()).toHaveValue('About the first');
  });

  it('shows a note as text, whatever is in it', async () => {
    const nasty = '<img src=x onerror="alert(1)"><b>bold</b>';
    kept = [row({ note: 'One' })];
    const { container } = await open();
    kept = [row({ note: nasty })];
    await type('Mine');
    await fireEvent.blur(box());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(nasty);
    expect(container.querySelector('img, b')).toBeNull();
  });

  it('tells the member when it was changed elsewhere, and loses neither text', async () => {
    kept = [row({ note: 'One' })];
    const { container } = await open();
    kept = [row({ note: 'From the phone' })];
    await type('From the PC');
    await fireEvent.blur(box());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'This note was changed in another tab or on another device.',
    );
    expect(alert).toHaveTextContent('From the phone');
    expect(box()).toHaveValue('From the PC');
    expect(kept![0].note).toBe('From the phone');
    expect(
      (
        await axe.run(container, {
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
    await fireEvent.click(
      within(alert).getByRole('button', { name: 'Keep both' }),
    );
    await waitFor(() =>
      expect(kept![0].note).toBe('From the phone\n\nFrom the PC'),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(box()).toHaveValue('From the phone\n\nFrom the PC');
  });

  it('warns before the site is closed only when something would be lost', async () => {
    const closing = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await open();
    expect(closing()).toBe(false);
    vi.mocked(api.saveSystemNote).mockRejectedValue(
      new api.ApiError(401, '', null),
    );
    await type('Mine');
    await fireEvent.blur(box());
    await waitFor(() =>
      expect(status()).toHaveTextContent(
        'Not saved. You are no longer signed in.',
      ),
    );
    expect(box()).toHaveValue('Mine');
    expect(closing()).toBe(true);
  });

  it('bookmarks the system without touching what is being typed', async () => {
    await open();
    await type('Half a sent');
    await fireEvent.click(
      screen.getByRole('button', { name: `Bookmark ${LP.name}` }),
    );
    const on = await screen.findByRole('button', {
      name: `Bookmarked ${LP.name}`,
    });
    expect(on).toHaveAttribute('aria-pressed', 'true');
    expect(box()).toHaveValue('Half a sent');
    expect(screen.queryByRole('alert')).toBeNull();
    await fireEvent.blur(box());
    await waitFor(() =>
      expect(kept![0]).toMatchObject({ bookmarked: true, note: 'Half a sent' }),
    );
  });

  it('never shows one member’s note to the next one in the same browser', async () => {
    kept = [row({ note: 'Private' })];
    await open();
    kept = [];
    session.set(signedIn('somebody-else'));
    await waitFor(() => expect(box()).toBeEnabled());
    expect(box()).toHaveValue('');
    session.set({ loading: false, authenticated: false, user: null });
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  });
});
