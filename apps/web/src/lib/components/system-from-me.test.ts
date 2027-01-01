import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getExobiologyLastSeen,
  getHaulCarriers,
  getSystem,
  getSystemEconomies,
  getSystemFactions,
  getSystemPorts,
  listV3PlanBodies,
} from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { referenceSystemDetail } from '$lib/api/v3-system-fixtures';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import SystemDetailTestHost from './SystemDetailTestHost.svelte';
import { apart } from '$lib/spatial/apart';
import { awayText } from './system-from-me.svelte';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getExobiologyLastSeen: vi.fn(),
  getHaulCarriers: vi.fn(),
  getSystem: vi.fn(),
  getSystemEconomies: vi.fn(),
  getSystemFactions: vi.fn(),
  getSystemPorts: vi.fn(),
  listV3PlanBodies: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});
const session = auth as typeof auth & {
  set: (value: Partial<AuthState>) => void;
};

const id64 = parseId64('42');
const ago = (hours: number) =>
  new Date(Date.now() - hours * 3_600_000).toISOString();
/** Whose each is, where each is, and where the system is: made up. */
const PLACE = { x: 3, y: 4, z: 12 };
const seen = (place: typeof PLACE) => ({
  system: { id64: '1', name: 'Achenar' },
  place,
  seen_at: ago(21 * 24),
  source: 'plugin' as const,
});
const carrier = (callsign: string, place: typeof PLACE | null) => ({
  carrier_id: callsign,
  callsign,
  commander_name: null,
  system_id64: '1',
  system_name: 'Achenar',
  seen_at: ago(2),
  place,
});
const away = () =>
  [...document.querySelectorAll('[data-away-from]')].map((one) =>
    one.textContent?.replace(/\s+/gu, ' ').trim(),
  );

describe('how far a system is from the member', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    vi.mocked(getSystem).mockResolvedValue(
      referenceSystemDetail({
        id64,
        x_ly: PLACE.x,
        y_ly: PLACE.y,
        z_ly: PLACE.z,
      }),
    );
    for (const ask of [
      getSystemEconomies,
      getSystemFactions,
      getSystemPorts,
      listV3PlanBodies,
    ])
      vi.mocked(ask).mockRejectedValue(new Error('not in this test'));
    vi.mocked(getHaulCarriers).mockResolvedValue({ ready: true, carriers: [] });
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'one', commander_name: null, is_owner: false },
    });
  });
  afterEach(() => {
    cleanup();
    session.set({ loading: false, authenticated: false, user: null });
  });

  it('is from each commander, from each carrier whose place is known, and from Sol', async () => {
    const commanders = [
      {
        ...seen(PLACE),
        commander: 'Test Commander One',
        journal_fid: 'F1',
      },
      {
        ...seen({ x: 3, y: 4, z: 2 }),
        commander: 'Test Commander Two',
        journal_fid: 'F2',
      },
    ];
    vi.mocked(getExobiologyLastSeen).mockResolvedValue({
      ...seen(PLACE),
      commanders,
    });
    vi.mocked(getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [
        carrier('ABC-011', { x: 0, y: 0, z: 12 }),
        carrier('ABC-012', null),
      ],
    });
    render(SystemDetailTestHost, { props: { id64 } });
    await waitFor(() =>
      expect(away()).toEqual([
        'From Test Commander One here',
        'From Test Commander Two 10 ly',
        'From carrier ABC-011 5 ly',
        'From Sol 13 ly',
      ]),
    );
    // How old each place is stands behind its name.
    const behind = async (name: string) => {
      const word = screen.getByRole('button', { name });
      await fireEvent.click(word);
      const said = screen.getByRole('tooltip').textContent;
      await fireEvent.click(word);
      return said;
    };
    expect(await behind('From Test Commander One')).toBe(
      'Achenar, 21 days ago.',
    );
    expect(await behind('From carrier ABC-011')).toBe(
      'Achenar, seen 2 hours ago.',
    );
  });

  it('says whose place is not known where the one who plays has none, and measures from the other one by name', async () => {
    const one = {
      ...seen({ x: 3, y: 4, z: 2 }),
      commander: 'Test Commander One',
      journal_fid: 'F1',
      plays: { now: false, since: ago(40), pc: null },
    };
    vi.mocked(getExobiologyLastSeen).mockResolvedValue({
      ...one,
      commanders: [
        one,
        {
          commander: 'Test Commander Two',
          journal_fid: 'F2',
          plays: { now: true, since: ago(1), pc: 'laptop' },
        },
      ],
    });
    render(SystemDetailTestHost, { props: { id64 } });
    await waitFor(() =>
      expect(away()).toEqual([
        'From Test Commander Two place not known',
        'From Test Commander One 10 ly',
        'From Sol 13 ly',
      ]),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'From Test Commander Two' }),
    );
    const said = screen.getByRole('tooltip').textContent;
    expect(said).toContain(
      'Test Commander Two is playing on the laptop, and ED-Finder does not know in which system.',
    );
    expect(said).toContain(
      'No system has come from EDMC on the laptop since you began to play.',
    );
  });

  it('is from "you" with one commander, and from Sol alone for a visitor', async () => {
    vi.mocked(getExobiologyLastSeen).mockResolvedValue(
      seen({ x: 3, y: 4, z: 0 }),
    );
    render(SystemDetailTestHost, { props: { id64 } });
    await waitFor(() =>
      expect(away()).toEqual(['From you 12 ly', 'From Sol 13 ly']),
    );
    cleanup();

    vi.clearAllMocks();
    session.set({ loading: false, authenticated: false, user: null });
    render(SystemDetailTestHost, { props: { id64 } });
    await screen.findByRole('heading', { name: 'Reference System' });
    expect(away()).toEqual(['From Sol 13 ly']);
    expect(getExobiologyLastSeen).not.toHaveBeenCalled();
    expect(getHaulCarriers).not.toHaveBeenCalled();
  });

  it('measures in all three directions, on either side of Sol', () => {
    expect(apart({ x: -1, y: -2, z: -2 }, { x: 0, y: 0, z: 0 })).toBe(3);
    expect(apart({ x: -4, y: 0, z: 0 }, { x: 4, y: 0, z: 0 })).toBe(8);
    expect(awayText(0)).toBe('here');
    expect(awayText(38.42)).toBe('38.4 ly');
  });
});
