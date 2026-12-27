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
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { dayOf, lastHere } from './members';
import MembersBoard from './MembersBoard.svelte';
import OwnerOnly from './OwnerOnly.svelte';

vi.mock('$lib/api/client', () => ({
  getMembers: vi.fn(),
  makeInvite: vi.fn(),
  cancelInvite: vi.fn(),
  stopMember: vi.fn(),
  letMemberBackIn: vi.fn(),
  claimOwner: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn(), bootstrap: vi.fn() } };
});

const me: api.Member = {
  account_id: 'account-me',
  commander_names: ['Test Commander Zero'],
  joined: '2026-11-14',
  last_here: '2026-12-22',
  stopped: false,
  is_owner: true,
  invited_as: null,
};
const one: api.Member = {
  account_id: 'account-one',
  commander_names: ['Test Commander One', 'Test Commander Two'],
  joined: '2026-12-03',
  last_here: null,
  stopped: false,
  is_owner: false,
  invited_as: 'a friend of a friend',
  invited: true,
};
const waiting: api.Invite = {
  invite_id: 'invite-one',
  note: 'somebody',
  made_at: '2026-12-22T20:00:00Z',
  expires_at: '2027-01-05T20:00:00Z',
};
const answer: api.MembersAnswer = {
  invites_ready: true,
  recently_signed_in: true,
  invites: [waiting],
  members: [me, one],
};
const link = `https://ed-finder.app/invite#${'s'.repeat(43)}`;

const row = (id: string) =>
  within(document.querySelector<HTMLElement>(`[data-member="${id}"]`)!);

describe("the owner's page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.getMembers).mockResolvedValue(answer);
  });
  afterEach(cleanup);

  it('shows who is here, and nothing that is theirs', async () => {
    const { container } = render(MembersBoard);
    await screen.findByText('Test Commander One and Test Commander Two');
    expect(screen.getByText('You and 1 other')).toBeVisible();
    expect(row('account-one').getByText('3 December 2026')).toBeVisible();
    expect(row('account-one').getByText('never')).toBeVisible();
    expect(row('account-one').getByText('a friend of a friend')).toBeVisible();
    // The owner cannot put themselves out.
    expect(row('account-me').queryByRole('button')).toBeNull();
    const found = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(found.violations).toEqual([]);
  });

  it('marks those who came in while the site was open to everybody', async () => {
    vi.mocked(api.getMembers).mockResolvedValue({
      ...answer,
      members: [
        { ...me, invited: false },
        one,
        { ...one, account_id: 'account-two', invited: false },
        { ...one, account_id: 'account-three', invited: null },
      ],
    });
    render(MembersBoard);
    expect(await screen.findAllByText('From before invites')).toHaveLength(1);
    expect(row('account-two').getByText('From before invites')).toBeVisible();
  });

  it('makes a link, shows it once, and copies it', async () => {
    vi.mocked(api.makeInvite).mockResolvedValue({ invite: waiting, link });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    try {
      render(MembersBoard);
      await fireEvent.input(await screen.findByLabelText(/Who is it for/), {
        target: { value: 'somebody' },
      });
      await fireEvent.click(
        screen.getByRole('button', { name: 'Make an invite link' }),
      );
      expect(await screen.findByText(link)).toBeVisible();
      expect(api.makeInvite).toHaveBeenCalledWith('somebody');
      expect(screen.getByText(/until 5 January 2027/)).toHaveTextContent(
        'shown only now',
      );
      await fireEvent.click(
        screen.getByRole('button', { name: 'Copy the link' }),
      );
      expect(writeText).toHaveBeenCalledWith(link);
      await screen.findByRole('button', { name: 'Copied' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('takes a link back', async () => {
    vi.mocked(api.cancelInvite).mockResolvedValue();
    render(MembersBoard);
    vi.mocked(api.getMembers).mockResolvedValue({ ...answer, invites: [] });
    await fireEvent.click(
      await screen.findByRole('button', {
        name: 'Take back the invite for somebody',
      }),
    );
    expect(api.cancelInvite).toHaveBeenCalledWith('invite-one');
    await waitFor(() => expect(screen.queryByText('Not used yet')).toBeNull());
  });

  it('asks before it stops a member, and says what happens', async () => {
    vi.mocked(api.stopMember).mockResolvedValue();
    render(MembersBoard);
    const stop = await screen.findByRole('button', {
      name: 'Stop access for Test Commander One and Test Commander Two',
    });
    await fireEvent.click(stop);
    expect(api.stopMember).not.toHaveBeenCalled();
    expect(
      row('account-one').getByText(/Nothing of theirs is deleted/),
    ).toBeVisible();
    await fireEvent.click(screen.getByRole('button', { name: 'Keep them' }));
    expect(api.stopMember).not.toHaveBeenCalled();
    await fireEvent.click(
      screen.getByRole('button', { name: /^Stop access for/ }),
    );
    vi.mocked(api.getMembers).mockResolvedValue({
      ...answer,
      members: [me, { ...one, stopped: true }],
    });
    await fireEvent.click(
      screen.getByRole('button', { name: 'Yes, stop access' }),
    );
    expect(api.stopMember).toHaveBeenCalledWith('account-one');
    expect(await screen.findByText('Stopped')).toBeVisible();
    await fireEvent.click(
      screen.getByRole('button', { name: /^Let back in: Test Commander One/ }),
    );
    expect(api.letMemberBackIn).toHaveBeenCalledWith('account-one');
  });

  it('asks for a fresh sign-in before it lets anybody in', async () => {
    vi.mocked(api.getMembers).mockResolvedValue({
      ...answer,
      recently_signed_in: false,
      members: [me, one, { ...one, account_id: 'account-two', stopped: true }],
    });
    render(MembersBoard);
    const again = await screen.findByRole('button', { name: 'Sign in again' });
    expect(
      screen.queryByRole('button', { name: 'Make an invite link' }),
    ).toBeNull();
    expect(
      row('account-two').getByRole('button', {
        name: 'Sign in again to let them back in',
      }),
    ).toBeVisible();
    await fireEvent.click(again);
    expect(auth.signIn).toHaveBeenCalledOnce();
  });

  it('asks for one before it stops somebody, and is back at the question afterwards', async () => {
    const stop = { name: /^Stop access for Test Commander One/ };
    const yes = { name: 'Yes, stop access' };
    vi.mocked(api.getMembers).mockResolvedValue({
      ...answer,
      recently_signed_in: false,
    });
    const before = render(MembersBoard);
    await fireEvent.click(await screen.findByRole('button', stop));
    expect(row('account-one').queryByRole('button', yes)).toBeNull();
    expect(
      row('account-one').getByText(/a sign-in from the last 15 minutes/),
    ).toBeVisible();
    await fireEvent.click(
      row('account-one').getByRole('button', { name: 'Sign in again' }),
    );
    expect(auth.signIn).toHaveBeenCalledExactlyOnceWith();
    before.unmount();

    // Back from Frontier. Nobody is stopped until they say so.
    vi.mocked(api.getMembers).mockResolvedValue(answer);
    const after = render(MembersBoard);
    await fireEvent.click(await screen.findByRole('button', yes));
    expect(api.stopMember).toHaveBeenCalledExactlyOnceWith('account-one');
    after.unmount();
    // Once only.
    render(MembersBoard);
    await screen.findByRole('button', stop);
    expect(screen.queryByRole('button', yes)).toBeNull();
  });

  it('asks for one where it got old while the question was open', async () => {
    vi.mocked(api.stopMember).mockRejectedValue(
      new ApiError(403, '/members/account-one/stop', { detail: 'no' }),
    );
    render(MembersBoard);
    await fireEvent.click(
      await screen.findByRole('button', { name: /^Stop access for/ }),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Yes, stop access' }),
    );
    expect(
      await row('account-one').findByRole('button', { name: 'Sign in again' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Yes, stop access' }),
    ).toBeNull();
  });

  it('notices a sign-in that got old while the page was open', async () => {
    vi.mocked(api.makeInvite).mockRejectedValue(
      new ApiError(403, '/invites', {
        detail: 'Sign in again to let somebody in',
      }),
    );
    render(MembersBoard);
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Make an invite link' }),
    );
    await screen.findByRole('button', { name: 'Sign in again' });
  });

  it('says what is missing before the migration, and still shows the members', async () => {
    vi.mocked(api.getMembers).mockResolvedValue({
      ...answer,
      invites_ready: false,
      invites: [],
    });
    render(MembersBoard);
    expect(await screen.findByText(/migration 049/)).toHaveTextContent(
      'Everybody who has an account can',
    );
    expect(
      screen.queryByRole('button', { name: 'Make an invite link' }),
    ).toBeNull();
    expect(screen.getByText('Who is here')).toBeVisible();
  });

  it('gives the reason the site gives, and tries again when it cannot load', async () => {
    vi.mocked(api.getMembers)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(answer);
    vi.mocked(api.cancelInvite).mockRejectedValue(
      new ApiError(404, '/invites', {
        detail: 'That invite has been used, or was taken back already.',
      }),
    );
    render(MembersBoard);
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Try again' }),
    );
    await fireEvent.click(
      await screen.findByRole('button', { name: /^Take back/ }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That invite has been used',
    );
  });
});

describe('the same page for anybody else', () => {
  const state = auth as typeof auth & { set: (value: AuthState) => void };
  const member: AuthState = {
    loading: false,
    authenticated: true,
    user: { account_id: 'one', commander_name: null, is_owner: false },
    ownerClaimAvailable: false,
    error: null,
  };
  beforeEach(() => vi.resetAllMocks());
  afterEach(cleanup);

  it('says whose page it is, and asks the site nothing', () => {
    state.set(member);
    render(OwnerOnly);
    expect(screen.getByText(/for the owner of this ED-Finder/)).toBeVisible();
    expect(document.querySelector('input')).toBeNull();
    expect(api.getMembers).not.toHaveBeenCalled();
  });

  it('lets the person who runs the site say so, while it has no owner', async () => {
    state.set({ ...member, ownerClaimAvailable: true });
    vi.mocked(api.claimOwner)
      .mockRejectedValueOnce(new ApiError(401, '/claim', {}))
      .mockResolvedValueOnce({} as never);
    render(OwnerOnly);
    const box = screen.getByLabelText(/admin password/);
    expect(box).toHaveAttribute('type', 'password');
    await fireEvent.input(box, { target: { value: ' wrong ' } });
    await fireEvent.click(
      screen.getByRole('button', { name: 'I am the owner' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'not the password',
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'I am the owner' }),
    );
    await waitFor(() => expect(auth.bootstrap).toHaveBeenCalledOnce());
    expect(api.claimOwner).toHaveBeenCalledWith('wrong');
    // It is typed and sent, and kept nowhere.
    expect(JSON.stringify([sessionStorage, localStorage])).not.toContain(
      'wrong',
    );
  });
});

describe('days on the page', () => {
  it('says how long ago, and the day after a month', () => {
    const now = new Date('2026-12-22T00:30:00Z');
    expect(lastHere('2026-12-22', now)).toBe('today');
    // A clock that is a little behind the site's.
    expect(lastHere('2026-12-23', now)).toBe('today');
    expect(lastHere('2026-12-21', now)).toBe('yesterday');
    expect(lastHere('2026-12-02', now)).toBe('20 days ago');
    expect(lastHere('2026-11-02', now)).toBe('2 November 2026');
    expect(lastHere(null, now)).toBe('never');
    expect(dayOf('nonsense')).toBe('not known');
  });
});
