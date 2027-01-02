import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '$lib/auth/auth';
import { forgetInvite, keepInvite } from '$lib/auth/invite';
import SignInKey from './SignInKey.svelte';

vi.mock('$lib/auth/auth', () => ({ auth: { signIn: vi.fn() } }));

const pages = import.meta.glob<string>('/src/**/*.svelte', {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('the sign-in key in a card', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    forgetInvite();
  });
  afterEach(cleanup);

  it('says where it goes, and comes back to the page it was pressed on', async () => {
    render(SignInKey);
    const key = screen.getByRole('button', { name: 'Sign in with Frontier' });
    await fireEvent.click(key);
    expect(auth.signIn).toHaveBeenCalledOnce();
    // No address given: the sign-in comes back to this page.
    expect(auth.signIn).toHaveBeenCalledWith();
  });

  it('says that the invite is used, where one is kept in the tab', () => {
    keepInvite('abcdefghijklmnopqrstuvwxyz0123456789');
    render(SignInKey);
    expect(screen.getByRole('button').textContent?.trim()).toBe(
      'Use your invite',
    );
  });

  it('stands in every card that asks for a sign-in', () => {
    const cards = Object.entries(pages).flatMap(([file, text]) =>
      [
        ...text.matchAll(
          /<Nothing\b[^>]*title="Sign in[^>]*>[^]*?<\/Nothing>/gu,
        ),
      ].map(([card]) => ({ file, card })),
    );
    // Account, Exobiology, Mining, the four views of the Map, Haul, Factions, Build and Your year.
    expect(cards.map(({ file }) => file.split('/').at(-1)).sort()).toEqual([
      '+page.svelte',
      'ColoniesViewPanel.svelte',
      'ExobiologyBoard.svelte',
      'ExobiologyViewPanel.svelte',
      'ExploringViewPanel.svelte',
      'HaulBoard.svelte',
      'HaulingViewPanel.svelte',
      'MiningBoard.svelte',
      'MyFactions.svelte',
      'MyRuns.svelte',
      'PlanChooser.svelte',
      'YourYear.svelte',
    ]);
    for (const { file, card } of cards) {
      expect(card, file).toContain('{#snippet keys()}<SignInKey />{/snippet}');
    }
  });

  it('never points at a key somewhere else on the page', () => {
    for (const [file, text] of Object.entries(pages)) {
      expect(text.replace(/\s+/gu, ' '), file).not.toMatch(
        /sign-in (button|key) above/iu,
      );
    }
  });
});
