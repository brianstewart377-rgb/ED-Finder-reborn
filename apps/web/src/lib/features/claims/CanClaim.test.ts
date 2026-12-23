// The line itself: what it says, and the box behind it.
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
import { queryClient } from '$lib/api/query';
import { followedFactions } from '$lib/features/factions/followed';
import { claimLine, runBy, WHOSE_HELP } from './can-claim';
import CanClaim from './CanClaimTestHost.svelte';
import { CLAIM_PLACES, CLAIM_STATES } from './fixtures';

vi.mock('$lib/features/factions/followed', async () => {
  const { writable } = await import('svelte/store');
  return {
    followedFactions: writable<readonly string[]>([]),
    followMarks: { show: () => {}, look: async () => {}, waits: () => false },
  };
});
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getClaimPlaces: vi.fn(),
}));

const NOW = Date.parse('2026-12-23T00:00:00Z');
const [NEAR, RUINS, FAR, SOL] = CLAIM_STATES;
const show = (state: (typeof CLAIM_STATES)[number], more = {}) =>
  render(CanClaim, {
    line: claimLine(state, NOW),
    name: 'Wregoe ZN-X c28-29',
    now: NOW,
    ...more,
  });
const box = () => document.querySelector('[data-can-claim-more]');

const follow = (...names: string[]) =>
  (followedFactions as unknown as { set(to: string[]): void }).set(names);

beforeEach(() => {
  queryClient.clear();
  follow();
  vi.mocked(api.getClaimPlaces).mockReset().mockResolvedValue(CLAIM_PLACES);
});
afterEach(cleanup);

describe('the line on a page', () => {
  it('opens where to buy the claim, with the system to copy, and shuts again', async () => {
    const { container } = show(NEAR);
    const line = screen.getByRole('button', { name: 'You can claim it now' });
    expect(line).toHaveAttribute('aria-expanded', 'false');
    expect(box()).toBeNull();
    await fireEvent.click(line);
    expect(line).toHaveAttribute('aria-expanded', 'true');
    expect(line.getAttribute('aria-controls')).toBe(box()!.id);
    expect(box()).toHaveTextContent('Buy the claim at');
    expect(box()).toHaveTextContent('Soundproof Hidden Basement Dungeon');
    expect(box()).toHaveTextContent('4.8 ly away');
    expect(box()).toHaveTextContent('Last seen selling claims on 3 September.');
    expect(
      screen.getByRole('button', { name: 'Copy Wregoe ZN-X c28-28' }),
    ).toBeInTheDocument();
    expect(
      (
        await axe.run(container, {
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
    // A press inside it, on Copy say, leaves it open.
    await fireEvent.pointerDown(box()!);
    expect(box()).not.toBeNull();
    await fireEvent.keyDown(line, { key: 'Escape' });
    expect(box()).toBeNull();
    expect(line).toHaveFocus();
    await fireEvent.click(line);
    await fireEvent.pointerDown(document.body);
    expect(box()).toBeNull();
    await fireEvent.click(line);
    await fireEvent.click(line);
    expect(box()).toBeNull();
  });

  it('does not press the card it is on', async () => {
    const pressed: string[] = [];
    document.body.addEventListener('click', () => pressed.push('card'));
    show(NEAR);
    await fireEvent.click(screen.getByRole('button'));
    expect(pressed).toEqual([]);
  });

  it('is only words when there is nothing behind it', () => {
    show(SOL);
    expect(screen.getByText('Somebody lives here')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says nothing while the answer is on its way', () => {
    render(CanClaim, { line: null, name: 'Wregoe ZN-X c28-29' });
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      document.querySelector('[data-can-claim="waiting"]'),
    ).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('whose colony it will be', () => {
  // Soundproof Hidden Basement Dungeon is in a system that another faction runs.
  const [HERE, ...OTHERS] = CLAIM_PLACES.places;
  const open = async (
    places = CLAIM_PLACES,
    state: (typeof CLAIM_STATES)[number] = NEAR,
  ) => {
    vi.mocked(api.getClaimPlaces).mockResolvedValue(places);
    const { container } = show(state);
    await fireEvent.click(screen.getByRole('button'));
    return container;
  };
  const whose = () => document.querySelector('[data-whose-colony]');

  it('says who runs the station, that the colony will be theirs, and how that is known', async () => {
    const seen = new Date(NOW - 86_400_000).toISOString();
    const container = await open({
      places: [{ ...HERE, run_by_seen_at: seen }, ...OTHERS],
      more: 0,
    });
    expect(await screen.findByText(/^Run by Interspecies/u)).toHaveTextContent(
      'Run by Interspecies Friendship Society. The colony will be theirs.',
    );
    expect(box()).not.toHaveTextContent('In a system run by');
    await fireEvent.click(
      screen.getByRole('button', { name: 'The colony will be theirs.' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(WHOSE_HELP);
    expect(vi.mocked(api.getClaimPlaces).mock.lastCall?.[0]).toBe(
      NEAR.system_id64,
    );
    expect(
      (
        await axe.run(container, {
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
  });

  it('gives the day when that was long ago, and is not sure of it then', async () => {
    await open();
    expect(await screen.findByText(/^Run by Interspecies/u)).toHaveTextContent(
      'Run by Interspecies Friendship Society, seen on 3 September. The colony will be theirs, if that is still so.',
    );
  });

  it('never says of a station who runs its system', async () => {
    await open({
      places: [{ ...HERE, run_by: null, run_by_seen_at: null }],
      more: 0,
    });
    expect(await screen.findByText(/^In a system run by/u)).toHaveTextContent(
      "In a system run by Alliance Rapid-reaction Corps. See the station's page in the game for who runs the station.",
    );
    expect(box()).not.toHaveTextContent('will be theirs');
    expect(document.querySelector('[data-claim-others]')).toBeNull();
  });

  it('names the other factions in reach, each by its nearest station', async () => {
    await open({ ...CLAIM_PLACES, more: 2 });
    const list = await screen.findByRole('list', {
      name: 'Also in reach, the nearest of each faction',
    });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((one) => one.textContent?.replace(/\s+/gu, ' ').trim()),
    ).toEqual([
      'Run by Alliance Rapid-reaction Corps, seen on 9 July Mackenzie Shirilla Driving School, in the same system',
      "Run by Aisling's Angels, seen on 10 May Matsubayashi Town, in the same system",
    ]);
    expect(screen.getByText('And 2 more.')).toBeInTheDocument();
    cleanup();
    queryClient.clear();
    // One in another system has that system's name to copy, and how far it is.
    const away = { ...OTHERS[0].seller, system_id64: '1', distance_ly: 12.1 };
    await open({
      places: [HERE, { ...OTHERS[0], seller: { ...away, system_name: 'Sol' } }],
      more: 0,
    });
    expect(await screen.findByRole('listitem')).toHaveTextContent(
      'Mackenzie Shirilla Driving School, Sol 12.1 ly',
    );
    expect(screen.getByRole('button', { name: 'Copy Sol' })).toBeEnabled();
  });

  it('says which is run by a faction the member follows, and names that one first', async () => {
    follow("Aisling's Angels", 'Interspecies Friendship Society');
    await open();
    expect(await screen.findByText(/^Run by yours/u)).toHaveTextContent(
      'Run by yours, Interspecies Friendship Society, seen on 3 September. The colony will be theirs, if that is still so.',
    );
    const list = () =>
      screen
        .getAllByRole('listitem')
        .map((one) => one.textContent?.replace(/\s+/gu, ' ').trim());
    expect(list()).toEqual([
      "Matsubayashi Town, in the same system, is run by yours Run by Aisling's Angels, seen on 10 May",
      'Run by Alliance Rapid-reaction Corps, seen on 9 July Mackenzie Shirilla Driving School, in the same system',
    ]);
    cleanup();
    queryClient.clear();
    follow('Alliance Rapid-reaction Corps');
    const [corps, angels] = OTHERS;
    const away = {
      ...corps.seller,
      system_id64: '1',
      system_name: 'Sol',
      distance_ly: 12.1,
    };
    await open({ places: [HERE, angels, { ...corps, seller: away }], more: 0 });
    await waitFor(() => expect(list()).toHaveLength(2));
    expect(list()[0]).toBe(
      'Mackenzie Shirilla Driving School, 12.1 ly, is run by yours Sol Run by Alliance Rapid-reaction Corps, seen on 9 July',
    );
    expect(whose()).toHaveTextContent('Run by Interspecies');
  });

  it('never calls a station theirs because its system is', () => {
    const place = {
      run_by: null,
      system_run_by: 'Alliance Rapid-reaction Corps',
    };
    const said = runBy(place, NOW, ['Alliance Rapid-reaction Corps']);
    expect([said.of, said.yours, said.words]).toEqual([
      'system',
      false,
      'In a system run by Alliance Rapid-reaction Corps',
    ]);
    // The faction of the system is theirs, and another one runs the station.
    const other = { ...place, run_by: "Aisling's Angels" };
    expect(runBy(other, NOW, ['Alliance Rapid-reaction Corps']).yours).toBe(
      false,
    );
  });

  it('says so where it cannot be read or nobody knows, and asks only of a place in reach', async () => {
    vi.mocked(api.getClaimPlaces).mockReturnValue(new Promise(() => undefined));
    show(NEAR);
    await fireEvent.click(screen.getByRole('button'));
    expect(whose()).toHaveTextContent('Looking up who runs it…');
    cleanup();
    queryClient.clear();
    vi.mocked(api.getClaimPlaces).mockRejectedValue(new Error('offline'));
    show(NEAR);
    await fireEvent.click(screen.getByRole('button'));
    await waitFor(() =>
      expect(whose()).toHaveTextContent(
        "Who runs it could not be read just now. See the station's page in the game.",
      ),
    );
    cleanup();
    await open({ places: [], more: 0 }, RUINS);
    await waitFor(() =>
      expect(whose()).toHaveTextContent('Not known who runs it.'),
    );
    cleanup();
    vi.mocked(api.getClaimPlaces).mockClear();
    await open(CLAIM_PLACES, FAR);
    expect(box()).toHaveTextContent('The nearest place that sells claims');
    expect(whose()).toBeNull();
    expect(api.getClaimPlaces).not.toHaveBeenCalled();
  });
});
