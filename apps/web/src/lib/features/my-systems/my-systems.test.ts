// What a name box offers when it is pressed empty, in both of the site's
// boxes. The systems are real and nobody's: the answers are made up in the
// shape the site gives them.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  autocompleteSystems,
  getExobiologyLastSeen,
  getHaulCarriers,
  getHaulColonies,
  getSystemNotes,
} from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import { plannerToRecord } from '$lib/features/plan/model';
import { whosePlace } from '$lib/features/last-seen/whose-place';
import { recentSystems } from '$lib/persistence/recent-systems';
import { colonyProjects, commanderShown } from '$lib/persistence/stores';
import { groupsOf, MOST_OF_A_KIND } from './my-systems.svelte';
import NameBoxesTestHost from './NameBoxesTestHost.svelte';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  autocompleteSystems: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
  getSystemNotes: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});
const session = auth as typeof auth & { set: (value: AuthState) => void };

const SOL = parseId64('10477373803');
const ACHENAR = parseId64('164098653');
const LP = parseId64('6131166483162');
const HD = parseId64('147547244739');
const LHS = parseId64('5031654888146');
const signedIn = (yes: boolean) =>
  session.set({
    authenticated: yes,
    loading: false,
    user: yes
      ? { account_id: 'one', commander_name: null, is_owner: false }
      : null,
    ownerClaimAvailable: false,
    error: null,
  } as AuthState);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  queryClient.clear();
  whosePlace.pick(null);
  signedIn(true);
  vi.mocked(getExobiologyLastSeen).mockResolvedValue({
    system: { id64: SOL, name: 'Sol', x: 0, y: 0, z: 0 },
    seen_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    source: 'plugin',
  } as Awaited<ReturnType<typeof getExobiologyLastSeen>>);
  vi.mocked(getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [
      {
        carrier_id: '1',
        callsign: 'AAA-000',
        system_id64: ACHENAR,
        system_name: 'Achenar',
        place: { x: 67.5, y: -119.47, z: 24.84 },
      },
      { carrier_id: '2', callsign: 'BBB-000' },
    ],
  } as Awaited<ReturnType<typeof getHaulCarriers>>);
  vi.mocked(getHaulColonies).mockResolvedValue({
    colonies: [
      // Where the member is too: named once.
      { system_id64: SOL, system_name: 'Sol', building: 1 },
      { system_id64: HD, system_name: 'HD 52057', building: 2 },
    ],
    claims_known: true,
    planned: [],
  } as unknown as Awaited<ReturnType<typeof getHaulColonies>>);
  vi.mocked(getSystemNotes).mockResolvedValue([
    { system_id64: LHS, system_name: 'LHS 3447', bookmarked: true },
    { system_id64: parseId64('42'), system_name: 'Only a note' },
  ] as unknown as Awaited<ReturnType<typeof getSystemNotes>>);
  const plan = plannerToRecord(
    {
      system_id64: LP,
      sites: [
        {
          schema: 'cpe_site_v1',
          site_id: 'one',
          facility_id: 'coriolis_station',
          body_ref: null,
          slot_kind: 'orbital',
          status: 'planned',
          name: '',
        },
      ],
      slots: {},
    },
    undefined,
    { systemName: 'LP 634-1' },
  );
  colonyProjects.set({ version: 3, state: { projects: { [plan.id]: plan } } });
  recentSystems.set([
    { id64: ACHENAR, name: 'Achenar' },
    { id64: parseId64('5068463809865'), name: 'LHS 1047' },
  ]);
});
afterEach(cleanup);

const box = () => screen.getByRole('combobox', { name: 'System name' });
const list = () => screen.findByRole('listbox', { name: 'Your systems' });
const shown = (element: HTMLElement) =>
  within(element)
    .getAllByRole('group')
    .map((group) => [
      group.getAttribute('aria-label'),
      ...within(group)
        .getAllByRole('option')
        .map((one) => one.textContent!.replace(/\s+/gu, ' ').trim()),
    ]);

describe.each(['reference', 'search'] as const)('the %s box', (which) => {
  it('pressed empty offers the member’s own systems, each once, and fills in none', async () => {
    const onchoose = vi.fn();
    const onsubmit = vi.fn();
    render(NameBoxesTestHost, { which, onchoose, onsubmit });
    // Nothing is asked before the box is pressed; the focus alone is no press.
    box().focus();
    expect(getHaulColonies).not.toHaveBeenCalled();
    expect(box()).toHaveAttribute('aria-expanded', 'false');

    await fireEvent.click(box());
    const mine = await list();
    expect(box()).toHaveAttribute('aria-expanded', 'true');
    expect(box()).toHaveAttribute('aria-controls', mine.id);
    expect(shown(mine)).toEqual([
      ['Where you are', 'Sol seen 5 minutes ago'],
      ['Your carriers', 'Achenar AAA-000'],
      ['Your colonies and plans', 'HD 52057 2 being built', 'LP 634-1 plan'],
      ['Your bookmarks', 'LHS 3447'],
      ['Looked at lately', 'LHS 1047'],
    ]);
    expect((await axe.run(document.body)).violations).toEqual([]);
    // Enter with none marked takes none.
    await fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onchoose).not.toHaveBeenCalled();
    expect(box()).toHaveValue('');

    await fireEvent.click(
      within(mine).getByRole('option', { name: /Achenar/u }),
    );
    expect(onchoose).toHaveBeenCalledExactlyOnceWith({
      id64: ACHENAR,
      name: 'Achenar',
      x: 67.5,
      y: -119.47,
      z: 24.84,
    });
    expect(box()).toHaveValue('Achenar');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('stays while its scroll bar is dragged, or its words are pressed', async () => {
    render(NameBoxesTestHost, { which, onchoose: vi.fn(), onsubmit: vi.fn() });
    await fireEvent.click(box());
    const mine = await list();
    // The press is not to take the focus out of the box: the list goes with it.
    // (A press on the scroll bar is one on what scrolls.)
    for (const pressed of [mine, within(mine).getByText('Your carriers')])
      expect(await fireEvent.mouseDown(pressed)).toBe(false);
  });

  it('names both of two commanders, the one who is picked first', async () => {
    const one = {
      system: { id64: SOL, name: 'Sol' },
      seen_at: new Date(Date.now() - 9 * 60_000).toISOString(),
      source: 'plugin' as const,
      commander: 'Test Commander One',
      journal_fid: 'F1',
    };
    const two = {
      ...one,
      system: { id64: LP, name: 'LP 634-1' },
      seen_at: new Date(Date.now() - 17 * 60_000).toISOString(),
      commander: 'Test Commander Two',
      journal_fid: 'F2',
    };
    vi.mocked(getExobiologyLastSeen).mockResolvedValue({
      ...one,
      commanders: [one, two],
    } as Awaited<ReturnType<typeof getExobiologyLastSeen>>);
    const here = async () => {
      render(NameBoxesTestHost, { which, onchoose: vi.fn() });
      await fireEvent.click(box());
      const [found] = shown(await list());
      cleanup();
      return found;
    };
    const [first, second] = [
      'Sol Test Commander One, seen 9 minutes ago',
      'LP 634-1 Test Commander Two, seen 17 minutes ago',
    ];
    expect(await here()).toEqual(['Where you are', first, second]);
    // Whose builds are looked at is no matter.
    commanderShown.set('F2');
    expect(await here()).toEqual(['Where you are', first, second]);
    whosePlace.pick({ fid: 'F2', during: '' });
    expect(await here()).toEqual(['Where you are', second, first]);
    whosePlace.pick(null);
    // Two plays, though it is One who was seen last.
    queryClient.clear();
    const since = '2026-12-24T11:00:00Z';
    const commanders = [
      { ...one, plays: { now: false, since } },
      { ...two, plays: { now: true, since, pc: 'laptop' } },
    ];
    vi.mocked(getExobiologyLastSeen).mockResolvedValue({
      ...one,
      commanders,
    } as Awaited<ReturnType<typeof getExobiologyLastSeen>>);
    expect(await here()).toEqual([
      'Where you are',
      'LP 634-1 Test Commander Two, playing now',
      first,
    ]);
    // They play, and the place is of the night before.
    queryClient.clear();
    const seen_at = new Date(Date.now() - 20 * 60 * 60_000).toISOString();
    vi.mocked(getExobiologyLastSeen).mockResolvedValue({
      ...one,
      commanders: [commanders[0], { ...commanders[1], seen_at }],
    } as Awaited<ReturnType<typeof getExobiologyLastSeen>>);
    expect(await here()).toEqual([
      'Where you are',
      'LP 634-1 Test Commander Two, playing now, seen 20 hours ago',
      first,
    ]);
  });

  it('works by the keyboard alone: down, up, Enter and Escape', async () => {
    const onchoose = vi.fn();
    render(NameBoxesTestHost, { which, onchoose });
    box().focus();
    await fireEvent.keyDown(box(), { key: 'ArrowDown' });
    const mine = await list();
    expect(box()).not.toHaveAttribute('aria-activedescendant');
    const marked = () =>
      document.getElementById(box().getAttribute('aria-activedescendant')!);
    await fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(marked()).toHaveTextContent('Sol');
    expect(marked()).toHaveAttribute('aria-selected', 'true');
    await fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(marked()).toHaveTextContent('Achenar');
    await fireEvent.keyDown(box(), { key: 'End' });
    expect(marked()).toHaveTextContent('LHS 1047');
    expect(within(mine).getAllByRole('option', { selected: true })).toEqual([
      marked(),
    ]);
    await fireEvent.keyDown(box(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onchoose).not.toHaveBeenCalled();

    await fireEvent.keyDown(box(), { key: 'ArrowDown' });
    await list();
    if (!box().getAttribute('aria-activedescendant'))
      await fireEvent.keyDown(box(), { key: 'ArrowDown' });
    const name = marked()!.querySelector('span')!.textContent;
    await fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onchoose.mock.calls[0][0].name).toBe(name);
  });

  it('goes over to the catalogue as soon as something is typed', async () => {
    vi.mocked(autocompleteSystems).mockResolvedValue({
      results: [{ id64: SOL, name: 'Sol' }],
    } as unknown as Awaited<ReturnType<typeof autocompleteSystems>>);
    render(NameBoxesTestHost, { which, onchoose: vi.fn() });
    await fireEvent.click(box());
    await list();
    await fireEvent.input(box(), { target: { value: 'S' } });
    expect(screen.queryByRole('listbox')).toBeNull();
    await fireEvent.input(box(), { target: { value: 'So' } });
    expect(
      await screen.findByRole('listbox', { name: 'System suggestions' }),
    ).toBeInTheDocument();
  });
});

describe('what is offered', () => {
  it('is what the browser keeps for somebody signed out, and nothing is asked', async () => {
    signedIn(false);
    render(NameBoxesTestHost, { which: 'reference', onchoose: vi.fn() });
    await fireEvent.click(box());
    expect(shown(await list())).toEqual([
      ['Your colonies and plans', 'LP 634-1 plan'],
      ['Looked at lately', 'Achenar', 'LHS 1047'],
    ]);
    for (const ask of [getHaulCarriers, getHaulColonies, getSystemNotes])
      expect(ask).not.toHaveBeenCalled();
  });

  it('leaves out what could not be read, and is no list with nothing in it', async () => {
    for (const ask of [getExobiologyLastSeen, getHaulCarriers, getHaulColonies])
      vi.mocked(ask).mockRejectedValue(new Error('no'));
    render(NameBoxesTestHost, { which: 'reference', onchoose: vi.fn() });
    await fireEvent.click(box());
    expect(shown(await list()).map(([title]) => title)).toEqual([
      'Your colonies and plans',
      'Your bookmarks',
      'Looked at lately',
    ]);
    cleanup();
    signedIn(false);
    colonyProjects.set({ version: 3, state: { projects: {} } });
    recentSystems.set([]);
    render(NameBoxesTestHost, { which: 'reference', onchoose: vi.fn() });
    await fireEvent.click(box());
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('is short: a few of each kind, and none without a name', () => {
    const many = Array.from({ length: 9 }, (_, at) => ({
      id64: String(at + 1),
      name: at === 0 ? null : `Sol ${at}`,
    }));
    const [group] = groupsOf([{ title: 'Many', systems: many }]);
    expect(group.systems).toHaveLength(MOST_OF_A_KIND);
    expect(group.systems[0].system.name).toBe('Sol 1');
  });
});
