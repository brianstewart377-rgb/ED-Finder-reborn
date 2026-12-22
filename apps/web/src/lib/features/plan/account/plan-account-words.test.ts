// What a member reads about where their plans are kept.
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import type { PlanNotice } from '$lib/persistence/storage';
import { planStores, showPlansOf } from '$lib/persistence/stores';
import { looseInWords, namesOf, noticeInWords } from './account-words';
import { planAccount } from './plan-account.svelte';
import PlanAccountTestHost from './PlanAccountTestHost.svelte';

vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn(), bootstrap: vi.fn() } };
});
const session = auth as typeof auth & { set: (value: AuthState) => void };

const HERE = parseId64('10477373803');
const plans = [
  { system: HERE, name: 'Sol', builds: 2 },
  { system: parseId64('7780836610810'), name: 'LP 634-1', builds: 9 },
];
const loose = { keys: [], plans, counted: 0, copies: 1, stars: 0 };
const page = () => document.body.textContent!.replace(/\s+/gu, ' ');

beforeEach(() => {
  localStorage.clear();
  session.set({ loading: false, authenticated: true } as AuthState);
});
afterEach(() => {
  cleanup();
  showPlansOf(null);
  Object.assign(planAccount, {
    shown: null,
    saved: true,
    trouble: null,
    question: null,
    leftHere: null,
    newer: {},
  });
  vi.restoreAllMocks();
});

function aMembers(notices: PlanNotice[] = []): void {
  showPlansOf('A');
  planAccount.shown = 'A';
  planStores.book.set({ known: {}, notices, left: {} });
}

describe('where the plans are kept', () => {
  it('says so for a browser and for an account, and what is not saved yet', async () => {
    render(PlanAccountTestHost);
    expect(page()).toContain('Kept in this browser');
    expect(document.querySelector('.plan-account-notice')).toBeNull();
    cleanup();
    aMembers();
    render(PlanAccountTestHost);
    expect(page()).toContain('Kept on your account');
    expect(page()).not.toContain('this browser');
    planAccount.saved = false;
    expect(await screen.findByText('Saving…')).toBeTruthy();
    planAccount.trouble = { words: 'The site did not answer.', next: 'again' };
    expect(
      await screen.findByText('Not saved to your account yet'),
    ).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(
      'Not saved to your account yet. The site did not answer.',
    );
  });

  it('explains it to a member who is signed out, with both ways on', async () => {
    aMembers();
    planAccount.trouble = { words: 'Signed out.', next: 'sign-in' };
    session.set({ loading: false, authenticated: false } as AuthState);
    const putAway = vi.spyOn(planAccount, 'putAway').mockReturnValue();
    render(PlanAccountTestHost);
    expect(page()).toContain('You are signed out. These are your plans as');
    await fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(auth.signIn).toHaveBeenCalledOnce();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Put them away' }),
    );
    expect(putAway).toHaveBeenCalledOnce();
  });
});

describe('the question', () => {
  it('names the plans, says where they would go, and does what is pressed', async () => {
    planAccount.question = { ...loose, onAccount: 3 };
    const keep = vi.spyOn(planAccount, 'keep').mockResolvedValue();
    const leave = vi.spyOn(planAccount, 'leave').mockReturnValue();
    render(PlanAccountTestHost);
    expect(screen.getByRole('heading').textContent).toBe(
      'Keep 2 plans and 1 named copy on your account?',
    );
    expect(page()).toContain('in this browser only: LP 634-1 and Sol.');
    expect(page()).toContain('ED-Finder’s own server, and only you can see');
    expect(page()).toContain('The 3 plans already on your account');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Keep them on my account' }),
    );
    expect(keep).toHaveBeenCalledOnce();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Leave them in this browser' }),
    );
    expect(leave).toHaveBeenCalledOnce();
    expect((await axe.run(document.body)).violations).toEqual([]);
  });

  it('counts what there is, and only that', () => {
    const none = { plans: 0, counted: 0, copies: 0, stars: 0 };
    expect(looseInWords({ ...none, plans: 1 })).toBe('1 plan');
    expect(looseInWords({ ...none, counted: 1 })).toBe(
      'slot counts for 1 system',
    );
    expect(looseInWords({ plans: 6, counted: 2, copies: 2, stars: 1 })).toBe(
      '6 plans, slot counts for 2 more systems, 2 named copies and 1 favourite',
    );
    const many = 'abcdef'
      .split('')
      .map((name, at) => ({ system: HERE, name, builds: at }));
    expect(namesOf(many)).toBe('f, e, d and 3 more');
    expect(namesOf(many.slice(0, 1))).toBe('a');
  });
});

describe('what was done with a plan', () => {
  const both: PlanNotice = {
    id: '1',
    at: '2026-12-22T14:02:00Z',
    kind: 'both',
    system: HERE,
    name: 'Sol',
    copy: 'From another device, 22 Dec, 14:02',
  };

  it('is said until the member has read it, with the way to the copy', async () => {
    aMembers([both]);
    const oncopies = vi.fn();
    render(PlanAccountTestHost, { system: HERE, oncopies });
    expect(page()).toContain(
      'The plan for Sol was changed on another device too. The one here stays the plan, and the other is kept as a copy called “From another device, 22 Dec, 14:02”.',
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'See the copies' }),
    );
    expect(oncopies).toHaveBeenCalledOnce();
    await fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(planStores.book.latest().notices).toEqual([]);
    expect(page()).not.toContain('another device');
  });

  it('leads to the plan from anywhere else', () => {
    aMembers([{ ...both, kind: 'emptied' }]);
    render(PlanAccountTestHost);
    expect(page()).toContain('It stays abandoned.');
    expect(
      screen.getByRole('link', { name: 'Open the plan' }).getAttribute('href'),
    ).toBe(`/build/plan?system=${HERE}`);
  });

  it('says which plans the account had already', () => {
    expect(
      noticeInWords({
        id: '1',
        at: '',
        kind: 'brought',
        plans: 6,
        copies: 0,
        stars: 0,
        both: [{ name: 'Sol', copy: 'From this browser, 22 Dec, 14:02' }],
      }),
    ).toBe(
      'On your account now: 6 plans. Where your account had a different plan already, that one stays the plan. For Sol, this browser’s is a copy called “From this browser, 22 Dec, 14:02”.',
    );
  });

  it('is never read as anything but words', () => {
    aMembers([{ ...both, name: '<img src=x onerror=alert(1)>' }]);
    render(PlanAccountTestHost);
    expect(document.querySelector('img')).toBeNull();
    expect(page()).toContain('<img src=x onerror=alert(1)>');
  });

  it('offers the plans that were left, on Build and not on a plan', async () => {
    aMembers();
    planAccount.leftHere = loose;
    const ask = vi.spyOn(planAccount, 'askAgain').mockReturnValue();
    render(PlanAccountTestHost);
    expect(page()).toContain(
      '2 plans and 1 named copy are in this browser only, and not on your account.',
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Bring over…' }));
    expect(ask).toHaveBeenCalledOnce();
    cleanup();
    render(PlanAccountTestHost, { system: HERE });
    expect(document.querySelector('[data-plan-left]')).toBeNull();
  });
});
