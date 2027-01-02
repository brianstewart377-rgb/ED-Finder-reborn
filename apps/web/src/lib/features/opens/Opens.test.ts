// What a claim opens: the words, the box behind them, and when it is asked at all.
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
import * as api from '$lib/api/client';
import type { ClaimOpens } from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { parseId64 } from '$lib/domain/id64';
import { claimLine } from '$lib/features/claims/can-claim';
import { claimAnswer, CLAIM_STATES } from '$lib/features/claims/fixtures';
import recorded from './__fixtures__/claim-opens.json';
import { asksWhatItOpens, bestSystems, opensBehind, opensWords } from './opens';
import Opens from './Opens.svelte';
import OpensTestHost from './OpensTestHost.svelte';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getCanClaim: vi.fn(),
  getClaimOpens: vi.fn(),
}));
// A visitor: nothing of a member is asked.
vi.mock('$lib/auth/auth', async () => {
  const { readable } = await import('svelte/store');
  return { auth: readable({ loading: false, user: null }) };
});

// What the site answers of HD 52057 (tests/test_claim_opens.py).
const EIGHT = recorded['168288845'] as ClaimOpens;
const NOTHING: ClaimOpens = {
  reach_ly: 15,
  systems: 0,
  nothing_known: 0,
  best: [],
};
const [NEAR, RUINS, , SOL] = CLAIM_STATES;
const box = () => document.querySelector('[data-opens-more]');
const place = () => document.querySelector('[data-opens]');

beforeEach(() => {
  queryClient.clear();
  vi.mocked(api.getCanClaim).mockReset().mockImplementation(claimAnswer);
  vi.mocked(api.getClaimOpens).mockReset().mockResolvedValue(EIGHT);
});
afterEach(cleanup);

describe('the words', () => {
  it('counts them, one and none too, and says less in a row of its own', () => {
    expect(opensWords(EIGHT)).toBe('Opens 8 systems nobody can claim today');
    expect(opensWords({ systems: 1 })).toBe(
      'Opens 1 system nobody can claim today',
    );
    expect(opensWords(NOTHING)).toBe('Opens nothing new that is known');
    expect(opensWords(EIGHT, true)).toBe('8 systems');
    expect(opensWords(NOTHING, true)).toBe('Nothing new known');
  });

  it('says of how many no body is known, and always what it cannot tell', () => {
    expect(opensBehind(EIGHT)).toHaveLength(2);
    const some = opensBehind({ ...EIGHT, nothing_known: 3 });
    expect(some[1]).toBe('In 3 of them no body is known yet.');
    expect(opensBehind({ ...EIGHT, nothing_known: 8 })[1]).toBe(
      'No body is known in any of them yet.',
    );
    expect(some.at(-1)).toMatch(/The game can refuse a claim/u);
  });

  it('names each of the best once, with all it is the best for', () => {
    const best = bestSystems(EIGHT);
    expect(best.map((one) => one.economies.length)).toEqual([5, 2]);
    expect(best[0].economies[0]).toMatchObject({
      economy: 'Extraction',
      up_to: 8.6,
    });
    expect(best.flatMap((one) => one.economies)).toHaveLength(
      EIGHT.best.length,
    );
  });

  it('is only asked where a claim is still to be made', () => {
    const tone = (state: (typeof CLAIM_STATES)[number] | null, more = {}) =>
      asksWhatItOpens(claimLine(state, 0, more));
    expect(tone(NEAR)).toBe(true);
    expect(tone(SOL)).toBe(false);
    // Guardian ruins: the game may refuse the claim, also where one had ended.
    expect(claimLine(RUINS, 0).words).toBe('The game may not let you claim it');
    expect(tone(RUINS)).toBe(false);
    expect(tone({ ...RUINS, status: 'claim_ended_unknown' })).toBe(false);
    expect(tone({ ...NEAR, status: 'claim_ended_unknown' })).toBe(true);
    expect(tone(NEAR, { mine: true })).toBe(false);
    expect(tone(null)).toBe(false);
    expect(asksWhatItOpens(null)).toBe(false);
  });
});

describe('the box behind them', () => {
  it('opens the best of them with the way there, and shuts again', async () => {
    const { container } = render(Opens, { answer: EIGHT, name: 'HD 52057' });
    const word = screen.getByRole('button', {
      name: 'Opens 8 systems nobody can claim today',
    });
    expect(word).toHaveAttribute('aria-expanded', 'false');
    expect(box()).toBeNull();
    await fireEvent.click(word);
    expect(word.getAttribute('aria-controls')).toBe(box()!.id);
    const [first, second] = within(box() as HTMLElement).getAllByRole(
      'listitem',
    );
    expect(
      within(first).getByRole('link', { name: 'Col 132 Sector UG-H b25-1' }),
    ).toHaveAttribute('href', '/system?system=2887693313217');
    expect(first).toHaveTextContent('10.2 ly');
    expect(first).toHaveTextContent('Extraction 860%');
    expect(second).toHaveTextContent('High Tech 480%');
    expect(
      screen.getByRole('button', { name: 'Copy Col 132 Sector UG-H b25-1' }),
    ).toBeInTheDocument();
    expect(
      (
        await axe.run(container, {
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
    await fireEvent.keyDown(word, { key: 'Escape' });
    expect(box()).toBeNull();
    expect(word).toHaveFocus();
  });

  it('says where it opens none that only what is reported is counted', async () => {
    render(Opens, { answer: NOTHING, name: 'LP 634-1' });
    const word = screen.getByRole('button', {
      name: 'Opens nothing new that is known',
    });
    expect(word).toHaveClass('quiet');
    await fireEvent.click(word);
    expect(box()).toHaveTextContent('There may be others that nobody has');
    expect(box()).not.toHaveTextContent('The best for each economy');
    expect(box()).not.toHaveTextContent('The game can refuse');
  });

  it('keeps its place on its way, and is gone where nothing can be said', () => {
    const { rerender } = render(Opens, { answer: undefined, name: 'Sol' });
    expect(place()).toHaveTextContent('');
    expect(place()!.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    return rerender({ answer: null }).then(() => expect(place()).toBeNull());
  });
});

describe('on the page of a system', () => {
  const show = (id64: string, empty: boolean) =>
    render(OpensTestHost, {
      id64: parseId64(id64),
      name: 'A system',
      words: '',
      empty,
    });

  it('has its place from the first, and is asked once', async () => {
    show(NEAR.system_id64, true);
    expect(place()).not.toBeNull();
    await screen.findByRole('button', { name: /^Opens 8 systems/u });
    expect(api.getClaimOpens).toHaveBeenCalledOnce();
    expect(vi.mocked(api.getClaimOpens).mock.calls[0][0]).toBe(
      NEAR.system_id64,
    );
  });

  it('is not asked where somebody lives', async () => {
    show(SOL.system_id64, false);
    expect(place()).toBeNull();
    await screen.findByText('Somebody lives here');
    expect(place()).toBeNull();
    expect(api.getClaimOpens).not.toHaveBeenCalled();
  });

  it('says nothing where the site cannot', async () => {
    vi.mocked(api.getClaimOpens).mockRejectedValue(
      new api.ApiError(404, '/api/v1/can-claim/1/opens', {}),
    );
    show(NEAR.system_id64, true);
    await waitFor(() => expect(api.getClaimOpens).toHaveBeenCalled());
    await waitFor(() => expect(place()).toBeNull());
  });
});
