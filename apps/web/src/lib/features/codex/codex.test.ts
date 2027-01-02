// My codex. The answer is the one the site's own code gives for real journal
// lines (tests/helpers/my_codex.py; tests/test_codex.py holds the file to the
// code); who reported what in it is made up.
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
import type { ExobiologyCodex, ExobiologyCodexPlaces } from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import { commanderShown } from '$lib/persistence/stores';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-codex.json';
import recordedPlaces from '../../../../cypress/fixtures/journeys/exobiology-codex-places.json';
import ExobiologyViews from '../exobiology/ExobiologyViewsTestHost.svelte';
import {
  counts,
  everySpecies,
  genera,
  KINDS,
  LIFE,
  nearlyDone,
  newest,
  ofKind,
  pictureOf,
  stateOf,
  whatIsKnown,
} from './codex';
import drawn from './galaxy-regions.json';
import { glyphOf } from './glyphs';
import { placed } from './map-words';

vi.mock('$lib/api/client', () => ({
  getExobiologyCodex: vi.fn(),
  getExobiologyCodexPlaces: vi.fn(),
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
  getMyRoute: vi.fn(),
  sendMyRoute: vi.fn(),
  autocompleteSystems: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const real = recorded as unknown as ExobiologyCodex;
const NONE: ExobiologyCodex = { ...real, finds: [], read_to: null };
const [INNER, OUTER] = [18, 35];
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const asked = vi.mocked(api.getExobiologyCodex);
const nearby = recordedPlaces as ExobiologyCodexPlaces;
const askedWhere = vi.mocked(api.getExobiologyCodexPlaces);

const life = ofKind(everySpecies(real), LIFE);
const both = whatIsKnown(real, life, null);
const first = whatIsKnown(real, life, 'F1000001');

describe('what is counted', () => {
  const mine = real.finds.filter(({ species }) =>
    life.some(({ code }) => code === species),
  );
  const keys = (finds: typeof mine) =>
    new Set(finds.map(({ species, colour }) => `${species}|${colour}`));

  it('counts an entry once, however often and by whomever it was found', () => {
    const all = counts(life, both, null);
    // Stratum Tectonicas in lime: three finds, two regions, two commanders.
    expect(both.finds.get('stratum_07|k')).toHaveLength(3);
    expect(all.found).toBe(keys(mine).size);
    expect(all.species).toBe(new Set(mine.map(({ species }) => species)).size);
    expect(all.regions).toBe(
      new Set(mine.map(({ region_id }) => region_id)).size,
    );
    expect(all.of).toBe(
      life.reduce((sum, { colours }) => sum + Math.max(1, colours.length), 0),
    );
    // What is found is not among the reported ones.
    expect(all.reported).toBe(
      [...keys(real.reported as unknown as typeof mine)].filter(
        (key) => !keys(mine).has(key),
      ).length,
    );
  });

  it('counts one region alone, and one commander alone', () => {
    const here = mine.filter(({ region_id }) => region_id === OUTER);
    expect(counts(life, both, OUTER).found).toBe(keys(here).size);
    const theirs = here.filter(
      ({ commander_fid }) => commander_fid === 'F1000001',
    );
    expect(theirs.length).toBeLessThan(here.length);
    expect(counts(life, first, OUTER).found).toBe(keys(theirs).size);
  });

  it('tells found, reported and neither apart, by region', () => {
    expect(stateOf('stratum_07|k', both, null)).toBe('found');
    expect(stateOf('stratum_07|k', both, OUTER)).toBe('found');
    expect(stateOf('aleoids_04|k', both, INNER)).toBe('reported');
    expect(stateOf('aleoids_04|k', both, OUTER)).toBe('neither');
    expect(stateOf('stratum_07|y', both, null)).toBe('neither');
  });

  it('lists only what is asked for, the groups with finds first', () => {
    const found = genera(life, both, null, 'found');
    expect(found.every((one) => one.found > 0)).toBe(true);
    const all = genera(life, both, null, 'all');
    expect(all).toHaveLength(new Set(life.map(({ genus }) => genus)).size);
    const at = all.findIndex((one) => one.found === 0);
    expect(all.slice(at).every((one) => one.found === 0)).toBe(true);
    expect(at).toBe(found.length);
    const stratum = all.find(({ genus }) => genus === 'Stratum')!;
    expect(stratum.hues).toEqual(['var(--life-lime)']);
  });

  it('has the newest first, and one that has no colours among them', () => {
    const [one, two] = newest(both, null, 50).map(({ find }) => find.first_at);
    expect(one > two).toBe(true);
    // A species with one look is an entry of its own.
    expect(both.finds.has('cone|not told')).toBe(true);
    expect(
      newest(both, INNER, 50).every(({ find }) => find.region_id === INNER),
    ).toBe(true);
  });

  it('is nearest to done by all colours, and in a region by those known there', () => {
    const [near] = nearlyDone(life, both, null, 3);
    expect(near.found).toBeLessThan(near.of);
    expect(near.of).toBe(near.species.colours.length);
    const reported = [
      { species: 'stratum_07', colour: 'm', region_ids: [OUTER] },
      { species: 'stratum_07', colour: 'y', region_ids: [INNER] },
    ];
    const known = whatIsKnown({ ...real, reported }, life, null);
    expect(
      nearlyDone(life, known, OUTER, 9).map(({ species, found, of }) => [
        species.code,
        found,
        of,
      ]),
    ).toEqual([['stratum_07', 1, 2]]);
  });

  it('keeps a find whose colour the journal did not tell', () => {
    const old = { ...real.finds[0], colour: null };
    const answer = { ...real, finds: [old] };
    const all = ofKind(everySpecies(answer), LIFE);
    const known = whatIsKnown(answer, all, null);
    expect(counts(all, known, null).found).toBe(1);
    const colours = all.find(({ code }) => code === old.species)!.colours;
    expect(colours.at(-1)!.name).toBe('Colour not told');
  });
});

describe('the picture', () => {
  it('has a mark of its own for every group', () => {
    const plain = glyphOf('', LIFE);
    const without = real.species
      .filter(({ kind }) => kind === LIFE)
      .filter(({ genus, kind }) => glyphOf(genus, kind) === plain)
      .map(({ genus }) => genus);
    expect(without).toEqual([]);
    for (const { id } of KINDS) expect(glyphOf('', id)).toBeTruthy();
  });

  // Eta Carinae lies right where the figure of its region would stand. On a
  // desk, on a phone, and on a phone with text half as large again.
  it.each([27, 47, 74])(
    'lays no word on another where a line of text takes %i',
    (rem) => {
      const regions = drawn.regions.map(({ id, name, spots }) => ({
        id,
        name,
        spots: spots as [number, number][],
        letters: 2,
      }));
      const sol = drawn.sol as [number, number];
      const you = [sol[0] + 73.4, sol[1] - 23.3] as [number, number];
      const { figures, ...sides } = placed(regions, sol, you, rem);
      const places = [...figures.values()];
      for (const [at, [x, y]] of places.entries()) {
        for (const mark of [sol, you])
          expect(Math.hypot(mark[0] - x, mark[1] - y)).toBeGreaterThan(
            rem * 0.7,
          );
        for (const [otherX, otherY] of places.slice(at + 1))
          expect(
            Math.abs(otherX - x) > rem || Math.abs(otherY - y) >= rem,
          ).toBe(true);
      }
      expect(sides.sol === 'right' && sides.you === 'left').toBe(false);
      // Where there is room for them all, none is left out.
      if (rem === 27) expect(figures.size).toBe(42);
      const elysian = regions.find(({ name }) => name === 'Elysian Shore')!;
      if (rem === 27) expect(figures.get(elysian.id)).toEqual(elysian.spots[0]);
    },
  );
});

describe('what there is to show of an entry', () => {
  const stratum = real.species.find(({ code }) => code === 'stratum_07')!;
  const colour = (code: string) =>
    stratum.colours.find((one) => one.code === code)!;

  it('is its own picture, or says which other colour is on it', () => {
    expect(pictureOf({ species: stratum, colour: colour('k') })).toMatchObject({
      own: true,
      shows: { name: 'Lime' },
    });
    expect(pictureOf({ species: stratum, colour: colour('m') })).toMatchObject({
      own: false,
      shows: { name: 'Lime' },
    });
  });

  it('is nothing where there is none, or nobody can say what colour it is', () => {
    const plain = real.species.find(({ code }) => code === 'aleoids_01')!;
    expect(pictureOf({ species: plain, colour: plain.colours[0] })).toBeNull();
    const unsaid = {
      ...stratum,
      colours: stratum.colours.map((one) => ({ ...one, picture: null })),
    };
    expect(
      pictureOf({ species: unsaid, colour: unsaid.colours[0] }),
    ).toBeNull();
  });
});

describe('the page', () => {
  beforeEach(() => {
    localStorage.clear();
    commanderShown.hydrate();
    fakeChanges.begin('member');
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'member' } as AuthState['user'],
    });
    asked.mockReset().mockResolvedValue(real);
    askedWhere.mockReset().mockResolvedValue(nearby);
    vi.mocked(api.getExobiologyLastSeen).mockReset().mockResolvedValue({});
    vi.mocked(api.getExobiologyMySamples)
      .mockReset()
      .mockResolvedValue({ holdings: [] });
  });
  afterEach(cleanup);

  async function open(): Promise<void> {
    render(ExobiologyViews);
    expect(asked).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('tab', { name: 'My codex' }));
    await screen.findByTestId('codex-groups');
  }
  const text = (one: HTMLElement) =>
    one.textContent!.replace(/\s+/gu, ' ').trim();
  const groups = () => screen.getAllByTestId('codex-group');
  const group = (name: string) =>
    groups().find((one) =>
      within(one)
        .getAllByRole('button')[0]
        .textContent!.trim()
        .startsWith(name),
    )!;
  const region = (name: string) =>
    screen.getByRole('button', { name: new RegExp(`^${name}:`, 'u') });
  const shows = (name: string) =>
    within(screen.getByRole('group', { name: 'What to show' })).getByRole(
      'button',
      { name },
    );

  it('opens on life in the whole galaxy, and draws only what is open', async () => {
    await open();
    const { found, species, regions } = counts(life, both, null);
    const line = text(screen.getByTestId('codex-counts'));
    expect(line).toContain(`${found} colours`);
    expect(line).toContain(`${species} species`);
    expect(line).toContain(`${regions} of 42 regions`);
    // The newest find's group is open, and no other.
    const isOpen = groups().filter(
      (one) => one.querySelector('[aria-expanded="true"]') !== null,
    );
    expect(isOpen).toHaveLength(1);
    expect(isOpen[0]).toHaveTextContent('Bacterium Aurasus');
    expect(document.querySelectorAll('.chip').length).toBeLessThan(120);
    // Where each of the newest is.
    expect(text(screen.getByTestId('codex-newest'))).toContain(
      'Bacterium AurasusLime, Inner Orion Spur, 22 December 2026',
    );
    const problems = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(problems.violations.map((one) => one.id)).toEqual([]);
  });

  it('goes to the targets near them that would be new in it, where they were seen', async () => {
    const near = { id64: '1', name: 'Eta Carinae' };
    const targets = vi.mocked(api.getExobiologyTargets).mockReset();
    targets.mockReturnValue(new Promise(() => {}));
    await open();
    // Nobody knows where they are: there is no near.
    expect(screen.queryByTestId('codex-near-me')).toBeNull();
    cleanup();
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      system: near,
      seen_at: new Date().toISOString(),
      source: 'plugin',
      longest_jump: { ly: 62.5, at: new Date().toISOString() },
    });
    asked.mockClear();
    await open();
    await fireEvent.click(await screen.findByTestId('codex-near-me'));
    await waitFor(() =>
      expect(targets.mock.lastCall?.[0]).toMatchObject({
        system: near.id64,
        onlyNew: true,
      }),
    );
    expect(screen.getByRole('tab', { name: 'Targets' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(targets.mock.lastCall![0].codexOf).toBeUndefined();
    // With the codex of one of theirs on the page it is what is new in that one,
    // whoever's place it is.
    cleanup();
    asked.mockClear();
    commanderShown.set('F1000003');
    await open();
    await fireEvent.click(await screen.findByTestId('codex-near-me'));
    await waitFor(() =>
      expect(targets.mock.lastCall![0]).toMatchObject({
        onlyNew: true,
        codexOf: 'F1000003',
      }),
    );
  });

  it('shows one region when it is pressed on the map, or in the list', async () => {
    await open();
    await fireEvent.click(region('Outer Orion Spur'));
    expect(
      screen.getByRole('heading', { name: 'Outer Orion Spur' }),
    ).toBeVisible();
    expect(region('Outer Orion Spur')).toHaveAttribute('aria-pressed', 'true');
    expect(text(screen.getByTestId('codex-counts'))).toContain(
      `${counts(life, both, OUTER).found} colours`,
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Whole galaxy' }));
    await fireEvent.click(screen.getByRole('button', { name: 'List' }));
    const list = screen.getByTestId('codex-region-list');
    const [here] = within(list).getAllByRole('button');
    expect(here).toHaveTextContent('Inner Orion Spur You are here.');
    await fireEvent.click(here);
    expect(
      screen.getByRole('heading', { name: 'Inner Orion Spur' }),
    ).toBeVisible();
  });

  it('goes from region to region with the arrow keys', async () => {
    await open();
    const from = region('Inner Orion Spur');
    expect(from).toHaveAttribute('tabindex', '0');
    expect(document.querySelectorAll('.galaxy [tabindex="0"]')).toHaveLength(1);
    from.focus();
    await fireEvent.keyDown(from, { key: 'ArrowRight' });
    const next = region('Outer Orion Spur');
    expect(next).toHaveFocus();
    await fireEvent.keyDown(next, { key: 'Enter' });
    expect(next).toHaveAttribute('aria-pressed', 'true');
  });

  it('says how a colour stands, and opens what is known of it', async () => {
    await open();
    await fireEvent.click(within(group('Stratum')).getAllByRole('button')[0]);
    const lime = screen.getByRole('button', {
      name: 'Lime, found: Stratum Tectonicas',
    });
    await fireEvent.click(lime);
    const panel = screen.getByTestId('codex-entry');
    expect(
      within(panel).getByRole('heading', { name: 'Stratum Tectonicas' }),
    ).toBeVisible();
    // The first of three, of two commanders.
    expect(text(panel)).toContain('Found 3 times in 2 regions');
    expect(text(panel)).toContain('First found 2 November 2026, by Test Pilot');
    expect(text(panel)).toContain('Eol Prou BA-Q d5-82 BCDE 6 a');
    expect(text(panel)).toContain('Its colour comes from K star');
    // A region in it goes there.
    await fireEvent.click(
      within(panel).getByRole('button', { name: 'Outer Orion Spur' }),
    );
    expect(text(panel)).toContain(
      'First found here 30 November 2026, by Second Pilot',
    );
  });

  it('shows a picture with its credit as written, larger when pressed', async () => {
    // jsdom has no dialogs of its own.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLElement) {
      this.setAttribute('open', '');
    };
    await open();
    await fireEvent.click(within(group('Bark Mounds')).getByRole('button'));
    await fireEvent.click(
      screen.getByRole('button', { name: 'Bark Mounds, found' }),
    );
    const picture = screen.getByTestId('codex-picture');
    // A stranger chose the name in it: it is text, whatever is in it.
    expect(picture).toHaveTextContent(
      'Picture: CMDR <b>Two</b>, Canonn Research Group',
    );
    expect(picture.querySelector('b')).toBeNull();
    const image = within(picture).getByRole('img', { name: 'Bark Mounds' });
    expect(image).toHaveAttribute(
      'src',
      real.species.find(({ code }) => code === 'cone')!.picture!.url,
    );
    expect(image).toHaveAttribute('loading', 'lazy');
    await fireEvent.click(within(picture).getByRole('button'));
    const large = screen.getByTestId('codex-picture-large');
    expect(large).toHaveTextContent('CMDR <b>Two</b>');
    expect(large.querySelector('b')).toBeNull();
  });

  it('says so where the picture is of another colour, and does without one that does not come', async () => {
    await open();
    await fireEvent.click(
      within(screen.getByRole('group', { name: 'What to show' })).getByRole(
        'button',
        { name: 'All' },
      ),
    );
    await fireEvent.click(within(group('Stratum')).getAllByRole('button')[0]);
    const press = async (colour: string) => {
      await fireEvent.click(
        screen.getByRole('button', {
          name: new RegExp(`^${colour}, .*: Stratum Tectonicas$`, 'u'),
        }),
      );
      return screen.queryByTestId('codex-picture');
    };
    expect(await press('Green')).toHaveTextContent('Shown in Lime');
    const own = (await press('Lime'))!;
    expect(own).not.toHaveTextContent('Shown in');
    await fireEvent.error(
      within(own).getByRole('img', { name: 'Stratum Tectonicas, Lime' }),
    );
    expect(screen.queryByTestId('codex-picture')).toBeNull();
    expect(screen.getByTestId('codex-entry')).toHaveTextContent(
      'Found 3 times',
    );
  });

  it('has a small picture beside the newest, of the very colour', async () => {
    const [stratum] = real.finds.filter(
      ({ species }) => species === 'stratum_07',
    );
    asked.mockResolvedValue({ ...real, finds: [stratum] });
    await open();
    const newest = screen.getByTestId('codex-newest');
    const image = newest.querySelector('img')!;
    expect(image.src).toContain('-small.webp');
    expect(text(screen.getByTestId('codex-counts'))).toMatch(
      /^1 colour found 1 species/u,
    );
    await fireEvent.error(image);
    expect(newest.querySelector('img')).toBeNull();
    cleanup();
    asked.mockClear();
    asked.mockResolvedValue({
      ...real,
      finds: [{ ...stratum, colour: 'm' }],
    });
    await open();
    expect(screen.getByTestId('codex-newest').querySelector('img')).toBeNull();
  });

  /** Opens Stratum Tectonicas in green, which nobody has found. */
  async function openGreen(): Promise<void> {
    if (!screen.queryByRole('button', { name: /^Green, .*Tectonicas$/u }))
      await fireEvent.click(within(group('Stratum')).getAllByRole('button')[0]);
    await fireEvent.click(
      screen.getByRole('button', { name: /^Green, .*Stratum Tectonicas$/u }),
    );
  }

  it('says where players reported one that is not found yet, the nearest first', async () => {
    await open();
    await fireEvent.click(shows('All'));
    await openGreen();
    const where = await screen.findByTestId('codex-places');
    const rows = await within(where).findAllByRole('listitem');
    expect(rows).toHaveLength(nearby.places.length);
    expect(text(rows[0])).toContain('NGC 3324 Sector UU-F c11-4');
    expect(text(rows[0])).toContain(
      '13.7 ly Planet 4 at -12.42, 88.13, Outer Orion Spur, 24 December 2026',
    );
    // One whose report did not say where on the planet.
    expect(text(rows[2])).toMatch(/Planet [\w ]+, Outer Orion Spur/u);
    // A report that did not name the planet.
    expect(text(rows[4])).not.toContain('Planet');
    expect(text(where)).toContain(
      'Nearest to Eta Carinae first. The first-time bonus is probably gone there. The two figures after a planet are latitude and longitude.',
    );
    within(rows[0]).getByRole('button', {
      name: 'Add to trip: NGC 3324 Sector UU-F c11-4',
    });
    within(rows[0]).getByRole('button', {
      name: 'Copy NGC 3324 Sector UU-F c11-4',
    });
    const green = real.species
      .find(({ code }) => code === 'stratum_07')!
      .colours.find(({ name }) => name === 'Green')!;
    expect(askedWhere).toHaveBeenCalledOnce();
    expect(askedWhere.mock.calls[0][0]).toEqual({
      species: 'stratum_07',
      colour: green.code,
    });
  });

  it('asks nothing of one that is found, but does in a region where it is not', async () => {
    await open();
    await fireEvent.click(shows('All'));
    await fireEvent.click(within(group('Stratum')).getAllByRole('button')[0]);
    const lime = { name: /^Lime, .*: Stratum Tectonicas$/u };
    await fireEvent.click(screen.getByRole('button', lime));
    expect(screen.queryByTestId('codex-places')).toBeNull();
    expect(askedWhere).not.toHaveBeenCalled();
    // Reported there by nobody lately, and the answer is of another region.
    await fireEvent.click(region('Norma Arm'));
    const where = await screen.findByTestId('codex-places');
    await waitFor(() =>
      expect(text(where)).toContain(
        'Nobody lately in Norma Arm. These are in other regions.',
      ),
    );
    expect(askedWhere.mock.calls[0][0].region).toBe(
      real.regions.find(({ name }) => name === 'Norma Arm')!.id,
    );
  });

  it('says that it is still reading, and asks again by itself', async () => {
    const none = { near: 'Eta Carinae', places: [] };
    askedWhere.mockResolvedValueOnce({ ...none, still_reading: true });
    await open();
    await fireEvent.click(shows('All'));
    await fireEvent.click(region('Norma Arm'));
    vi.useFakeTimers();
    try {
      await openGreen();
      const where = screen.getByTestId('codex-places');
      await vi.advanceTimersByTimeAsync(100);
      expect(text(where)).toContain('Still reading what players reported');
      expect(text(where)).not.toContain('Nobody lately');
      expect(askedWhere).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(4_000);
      expect(within(where).getAllByRole('listitem')).toHaveLength(5);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(askedWhere).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says when nobody has, and when it could not be read', async () => {
    askedWhere.mockResolvedValue({
      near: 'Eta Carinae',
      places: [],
      still_reading: false,
    });
    await open();
    await fireEvent.click(shows('All'));
    await openGreen();
    const where = await screen.findByTestId('codex-places');
    await waitFor(() =>
      expect(text(where)).toContain(
        'Nobody lately. ED-Finder has listened since December 2026.',
      ),
    );
    askedWhere.mockRejectedValueOnce(new Error('503'));
    commanderShown.set('F1000003');
    const again = await within(where).findByRole('button', {
      name: 'Try again',
    });
    expect(askedWhere.mock.calls[1][0].commander).toBe('F1000003');
    askedWhere.mockResolvedValue(nearby);
    await fireEvent.click(again);
    expect(await within(where).findAllByRole('listitem')).toHaveLength(5);
  });

  it("has Frontier's words and the thanks where they are easy to find", async () => {
    await open();
    expect(
      screen.getByText(/pictures from Canonn, with thanks/u),
    ).toBeVisible();
    await fireEvent.click(screen.getByText('About the pictures'));
    expect(
      screen.getByText(
        /not endorsed by nor reflects the views or opinions of Frontier Developments/u,
      ),
    ).toBeInTheDocument();
  });

  it('shows what there is besides only when asked, and by one commander', async () => {
    await open();
    const never = { name: 'Indigo, not found: Stratum Tectonicas' };
    await fireEvent.click(within(group('Stratum')).getAllByRole('button')[0]);
    expect(screen.queryByRole('button', never)).toBeNull();
    const what = screen.getByRole('group', { name: 'What to show' });
    await fireEvent.click(within(what).getByRole('button', { name: 'All' }));
    await waitFor(() =>
      expect(screen.getByRole('button', never)).toBeVisible(),
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Second Pilot' }));
    expect(text(screen.getByTestId('codex-counts'))).toContain(
      `${counts(life, whatIsKnown(real, life, 'F1000003'), null).found} colours`,
    );
  });

  it('has the other kinds, and says nothing of what others report there', async () => {
    await open();
    await fireEvent.click(screen.getByTestId('codex-kind-planets'));
    expect(screen.queryByRole('button', { name: 'Reported too' })).toBeNull();
    expect(text(screen.getByTestId('codex-counts'))).toMatch(
      /^2 found 4 of 42 regions$/u,
    );
    expect(groups()).toHaveLength(2);
    await fireEvent.click(screen.getByTestId('codex-kind-guardian'));
    expect(screen.getByTestId('codex-none')).toHaveTextContent(
      'Nothing found yet.',
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Show what there is' }),
    );
    expect(groups().length).toBeGreaterThan(0);
  });

  it('says of any kind what others report, where that is known', async () => {
    const sentinel = {
      species: 'guardian_sentinel',
      colour: null,
      region_ids: [INNER, OUTER],
    };
    asked.mockResolvedValue({ ...real, reported: [sentinel] });
    await open();
    await fireEvent.click(screen.getByTestId('codex-kind-guardian'));
    expect(text(screen.getByTestId('codex-counts'))).toContain(
      '1 more found by others',
    );
    await fireEvent.click(shows('Reported too'));
    expect(groups()).toHaveLength(1);
  });

  it('opens with what was found, and in a region adds what others report', async () => {
    await open();
    expect(shows('Found')).toHaveAttribute('aria-pressed', 'true');
    await fireEvent.click(region('Inner Orion Spur'));
    expect(shows('Reported too')).toHaveAttribute('aria-pressed', 'true');
    await fireEvent.click(screen.getByRole('button', { name: 'Whole galaxy' }));
    expect(shows('Found')).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps what they pressed themself, in a region and out of it', async () => {
    await open();
    await fireEvent.click(shows('All'));
    await fireEvent.click(region('Inner Orion Spur'));
    expect(shows('All')).toHaveAttribute('aria-pressed', 'true');
    await fireEvent.click(shows('Found'));
    await fireEvent.click(region('Outer Orion Spur'));
    expect(shows('Found')).toHaveAttribute('aria-pressed', 'true');
  });

  it('says nothing of others where nothing is known of them', async () => {
    asked.mockResolvedValue({ ...real, reported_kinds: [] });
    await open();
    expect(screen.queryByRole('button', { name: 'Reported too' })).toBeNull();
    expect(document.getElementById('exo-view-codex')!).not.toHaveTextContent(
      /reported/iu,
    );
  });

  it('says how finds come in where there are none', async () => {
    asked.mockResolvedValue(NONE);
    render(ExobiologyViews);
    await fireEvent.click(screen.getByRole('tab', { name: 'My codex' }));
    await screen.findByTestId('codex-none');
    const how = screen.getByTestId('codex-first');
    expect(how).toHaveTextContent('tick "Send my exploration to ED-Finder"');
    expect(
      within(how).getByRole('link', { name: 'Upload your journals' }),
    ).toHaveAttribute('href', '/account');
  });

  it('goes along with their journals while it is looked at, and only catches up after that', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await open();
      /** They scan something, more than five minutes after the last reading. */
      const fly = async () => {
        await vi.advanceTimersByTimeAsync(6 * 60_000);
        fakeChanges.say('flown');
        await vi.advanceTimersByTimeAsync(0);
      };
      const tab = (name: string) =>
        fireEvent.click(screen.getByRole('tab', { name }));
      expect(asked).toHaveBeenCalledTimes(1);
      await fly();
      expect(asked).toHaveBeenCalledTimes(2);
      // All of their journals are read for it: not for a view nobody sees.
      await tab('Targets');
      await fly();
      await fly();
      expect(asked).toHaveBeenCalledTimes(2);
      await tab('My codex');
      expect(asked).toHaveBeenCalledTimes(3);
      await tab('Targets');
      await tab('My codex');
      expect(asked).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks again when it could not be read', async () => {
    asked.mockRejectedValueOnce(new Error('away'));
    render(ExobiologyViews, { first: 'codex' });
    await screen.findByTestId('codex-problem');
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByTestId('codex-groups');
  });
});
