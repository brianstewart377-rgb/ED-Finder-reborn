// The Exobiology page. The answer it shows is the one the site's own code
// gives for real systems (tests/test_exobiology.py holds the file to it).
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
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type { ExobiologyTarget, ExobiologyTargets } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import ExobiologyBoard from './ExobiologyBoardTestHost.svelte';
import {
  bonusBadge,
  bonusReason,
  chanceReason,
  FIRST_ROWS,
  jumpRange,
  lastSeenLine,
  percent,
  searchedLine,
  shortBody,
  starReason,
  totalLine,
} from './exobiology';

vi.mock('$lib/api/client', () => ({
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  autocompleteSystems: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const real = recorded as ExobiologyTargets;
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const asked = vi.mocked(api.getExobiologyTargets);
const lastSeen = vi.mocked(api.getExobiologyLastSeen);
const FIRST = real.targets[0];
/** Four planets here have Stratum on someone's map of them. */
const MAPPED = real.targets.find((one) => one.species.basis === 'genus_list')!;

const SEEN = {
  system: { id64: real.start.id64, name: real.start.name },
  seen_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  source: 'journal' as const,
};
const copied = vi.fn();

beforeEach(() => {
  localStorage.clear();
  session.set({ loading: false, authenticated: true });
  asked.mockReset().mockResolvedValue(real);
  lastSeen.mockReset().mockResolvedValue(SEEN);
  copied.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: copied },
  });
});
afterEach(cleanup);

const rowsShown = () => screen.queryAllByTestId('exo-row');
const kept = () =>
  JSON.parse(localStorage.getItem(PERSISTENCE_KEYS.exobiology) ?? '{}');

async function open(): Promise<void> {
  render(ExobiologyBoard);
  await screen.findByLabelText('Where you are');
}
async function search(range = '30'): Promise<void> {
  await fireEvent.input(screen.getByLabelText('Jump range, ly'), {
    target: { value: range },
  });
  await fireEvent.click(screen.getByRole('button', { name: 'Find targets' }));
}
async function openAndSearch(): Promise<void> {
  await open();
  await search();
  await screen.findByTestId('exo-table');
}

describe('who may look, and where the search starts', () => {
  it('asks a visitor to sign in, and asks the site nothing', () => {
    session.set({ loading: false, authenticated: false });
    render(ExobiologyBoard);
    expect(screen.getByTestId('exo-signed-out')).toHaveTextContent('Sign in');
    expect(screen.queryByLabelText('Where you are')).toBeNull();
    expect(lastSeen).not.toHaveBeenCalled();
  });

  it('starts from where the member was last seen, and says how it knows', async () => {
    await open();
    expect(screen.getByLabelText('Where you are')).toHaveValue('Eta Carinae');
    expect(
      screen.getByText('From your uploaded journals, 3 days ago.'),
    ).toBeVisible();
    // It does not search by itself.
    expect(asked).not.toHaveBeenCalled();
    expect(screen.getByTestId('exo-before')).toBeVisible();
  });

  it.each([
    ['nothing says where they are', () => Promise.resolve({})],
    ['asking fails', () => Promise.reject(new ApiError(503, '', null))],
  ])('leaves the box empty when %s', async (_, reply) => {
    lastSeen.mockImplementation(reply as typeof api.getExobiologyLastSeen);
    await open();
    expect(screen.getByLabelText('Where you are')).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
    await search();
    expect(screen.getByText('Choose a system from the list.')).toBeVisible();
    expect(asked).not.toHaveBeenCalled();
  });

  it('forgets everything when the member signs out', async () => {
    await openAndSearch();
    session.set({ loading: false, authenticated: false });
    await screen.findByTestId('exo-signed-out');
    expect(screen.queryByTestId('exo-table')).toBeNull();
  });
});

describe('the search', () => {
  it('asks for what was typed, and remembers it', async () => {
    await open();
    await fireEvent.change(screen.getByLabelText('Within'), {
      target: { value: '100' },
    });
    await search('62,5');
    await screen.findByTestId('exo-table');
    expect(asked.mock.calls[0][0]).toEqual({
      system: real.start.id64,
      radiusLy: 100,
      jumpRangeLy: 62.5,
      species: 'stratum-tectonicas',
    });
    expect(kept()).toMatchObject({ jumpRange: '62,5', distance: 100 });
    cleanup();
    await open();
    expect(screen.getByLabelText('Jump range, ly')).toHaveValue('62,5');
    expect(screen.getByLabelText('Within')).toHaveValue('100');
  });

  it.each(['', '4', '501', 'far', '-30', '1e2'])(
    'does not ask with a jump range of "%s"',
    async (range) => {
      await open();
      await search(range);
      expect(screen.getByText('Type a number from 5 to 500.')).toBeVisible();
      expect(screen.getByLabelText('Jump range, ly')).toBeInvalid();
      expect(asked).not.toHaveBeenCalled();
    },
  );

  it('says it is looking, then shows the list', async () => {
    let reply: (answer: ExobiologyTargets) => void = () => {};
    asked.mockReturnValue(new Promise((done) => (reply = done)));
    await open();
    await search();
    expect(screen.getByTestId('exo-loading')).toHaveTextContent('50 ly');
    expect(screen.getByRole('button', { name: 'Searching…' })).toBeDisabled();
    reply(real);
    await screen.findByTestId('exo-table');
    expect(screen.queryByTestId('exo-loading')).toBeNull();
  });

  it('says so when there is nothing near', async () => {
    asked.mockResolvedValue({ ...real, total: 0, targets: [] });
    await open();
    await search();
    expect(await screen.findByTestId('exo-empty')).toHaveTextContent(
      'within 50 ly of Eta Carinae',
    );
  });

  it.each([
    [new ApiError(503, '', { detail: 'Too long. Go nearer.' }), 'Go nearer.'],
    [new ApiError(429, '', { error: 'x' }), 'a lot of searches'],
    [new ApiError(502, '', '<html>'), 'could not be reached'],
    [new TypeError('fetch failed'), 'could not be reached'],
  ])('says in plain words what went wrong', async (cause, said) => {
    asked.mockRejectedValue(cause);
    await open();
    await search();
    expect(await screen.findByTestId('exo-problem')).toHaveTextContent(said);
    expect(screen.queryByTestId('exo-table')).toBeNull();
  });

  it('says how far it got when a limit stopped it', async () => {
    asked.mockResolvedValue({ ...real, searched_ly: 38.2 });
    await openAndSearch();
    expect(screen.getByTestId('exo-cut')).toHaveTextContent('stopped at 38.2');
  });
});

describe('the list', () => {
  it('shows each target on one line, best first', async () => {
    await openAndSearch();
    expect(screen.getByTestId('exo-total')).toHaveTextContent(
      '28 targets within 50 ly of Eta Carinae',
    );
    expect(rowsShown()).toHaveLength(FIRST_ROWS);
    const first = within(rowsShown()[0]);
    expect(first.getByText(FIRST.system.name)).toBeVisible();
    expect(
      first.getByRole('button', { name: `Copy ${FIRST.system.name}` }),
    ).toBeVisible();
    expect(rowsShown()[0]).toHaveTextContent('Planet 3');
    expect(rowsShown()[0]).toHaveTextContent('97%');
    expect(rowsShown()[0]).toHaveTextContent('2 jumps');
    expect(rowsShown()[0]).toHaveTextContent('Likely');
    expect(rowsShown()[0]).toHaveTextContent('89 M 131 M an hour');
    // An old record cannot say whether the planet can be landed on.
    expect(FIRST.landing).toBe('old_record');
    expect(rowsShown()[0]).toHaveTextContent('check you can land');
    await fireEvent.click(screen.getByTestId('exo-every-row'));
    expect(rowsShown()).toHaveLength(real.targets.length);
  });

  it('copies the next target, and moves on once it is marked', async () => {
    await openAndSearch();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Copy next target' }),
    );
    expect(copied).toHaveBeenLastCalledWith(FIRST.system.name);
    await screen.findByText(`Copied ${FIRST.system.name}`);
    await fireEvent.click(
      screen.getByRole('button', { name: `Done with ${FIRST.body_name}` }),
    );
    expect(screen.getByTestId('exo-next')).toHaveTextContent(
      real.targets[1].system.name,
    );
  });

  it('says how to copy by hand where copying is refused', async () => {
    copied.mockRejectedValue(new Error('no'));
    await openAndSearch();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Copy next target' }),
    );
    await screen.findByText(/copy it by hand/u);
  });

  it('keeps done and skipped in this browser, and can put them back', async () => {
    await openAndSearch();
    const [first, second] = real.targets;
    await fireEvent.click(
      screen.getByRole('button', { name: `Done with ${first.body_name}` }),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: `Skip ${second.body_name}` }),
    );
    const names = () => rowsShown().map((row) => row.textContent);
    expect(names().some((name) => name?.includes(first.system.name))).toBe(
      false,
    );
    expect(kept().marks).toEqual({
      [first.body_id]: 'done',
      [second.body_id]: 'skip',
    });
    // The next visit remembers.
    cleanup();
    await openAndSearch();
    await fireEvent.click(screen.getByLabelText('Show the 2 you marked'));
    expect(rowsShown()[0]).toHaveTextContent('Done');
    expect(rowsShown()[1]).toHaveTextContent('Skipped');
    await fireEvent.click(
      screen.getByRole('button', {
        name: `Put ${first.body_name} back on the list`,
      }),
    );
    expect(kept().marks).toEqual({ [second.body_id]: 'skip' });
  });

  it('says so when every target is marked', async () => {
    asked.mockResolvedValue({ ...real, total: 1, targets: [FIRST] });
    await openAndSearch();
    await fireEvent.click(
      screen.getByRole('button', { name: `Skip ${FIRST.body_name}` }),
    );
    expect(screen.getByTestId('exo-all-marked')).toBeVisible();
    expect(screen.queryByTestId('exo-next')).toBeNull();
  });
});

describe('one target', () => {
  async function openFirst(): Promise<HTMLElement> {
    await openAndSearch();
    await fireEvent.click(within(rowsShown()[0]).getByTestId('exo-open'));
    return screen.findByTestId('exo-panel');
  }

  it('says why it is listed and what to check, in one press', async () => {
    const panel = await openFirst();
    expect(panel).toHaveTextContent(FIRST.body_name);
    expect(
      within(panel).getByRole('heading', { name: 'Why this one' }),
    ).toBeVisible();
    expect(panel).toHaveTextContent('Class K, which suits it.');
    expect(panel).toHaveTextContent('no record of who has walked here');
    expect(panel).toHaveTextContent('Of 192 planets like that, 17');
    expect(panel).toHaveTextContent('12 October 2020');
    expect(panel).toHaveTextContent('does not change its place');
    expect(within(panel).getByTestId('exo-checklist')).toHaveTextContent(
      'Check the system map says you can land',
    );
    expect(
      within(panel).getByRole('link', { name: "Open the system's page" }),
    ).toHaveAttribute('href', `/inspect?system=${FIRST.system.id64}`);
  });

  it('shuts on Escape and gives the focus back', async () => {
    await openAndSearch();
    const button = within(rowsShown()[0]).getByTestId('exo-open');
    button.focus();
    await fireEvent.click(button);
    await screen.findByTestId('exo-panel');
    await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('exo-panel')).toBeNull());
    expect(button).toHaveFocus();
  });

  it('can be marked from its panel, which then shuts', async () => {
    const panel = await openFirst();
    await fireEvent.click(within(panel).getByRole('button', { name: 'Done' }));
    expect(screen.queryByTestId('exo-panel')).toBeNull();
    expect(kept().marks).toEqual({ [FIRST.body_id]: 'done' });
  });

  it('has nothing axe finds wrong, list and panel', async () => {
    await openFirst();
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  });
});

describe('the words', () => {
  const as = (change: Partial<ExobiologyTarget>) => ({ ...MAPPED, ...change });

  it('never calls a chance certain', () => {
    expect(MAPPED.species.chance).toBe(1);
    expect(percent(MAPPED.species.chance)).toBe('99%');
    expect(percent(0.21)).toBe('21%');
  });

  it('is plain about whether anyone has walked there', () => {
    expect(new Set(real.targets.map((one) => one.walked.state))).toEqual(
      new Set(['unknown']),
    );
    const seen_at = '2026-12-20T10:00:00Z';
    const walked = as({
      walked: { state: 'yes', seen_at },
      bonus: { chance: 0.5, basis: 'walked_on' },
    });
    expect(bonusBadge(walked)).toEqual({ text: 'Walked on', tone: 'poor' });
    expect(bonusReason(walked)).toBe(
      'Someone has walked here, seen 20 December 2026. The bonus goes to the first to sell, so it may still be there.',
    );
    const free = as({
      walked: { state: 'no', seen_at },
      bonus: { chance: 1, basis: 'not_walked_on' },
    });
    expect(bonusBadge(free)).toEqual({ text: 'Not walked on', tone: 'good' });
    expect(bonusReason(free)).toBe(
      'Nobody had walked here on 20 December 2026.',
    );
  });

  it('calls the odds of the bonus likely only when they are', () => {
    const words = real.targets.map((one) => [
      one.bonus.chance >= 0.9,
      bonusBadge(one).text,
    ]);
    expect(new Set(words.map(String))).toEqual(
      new Set(['true,Likely', 'false,Maybe']),
    );
  });

  it('gives each kind of evidence its own reason', () => {
    const reasons = new Map(
      real.targets.map((one) => [
        `${one.species.basis} ${one.species.biological_signals}`,
        chanceReason(one, 'Stratum'),
      ]),
    );
    expect(reasons.get('genus_list 5')).toContain('Stratum is on the map');
    expect(reasons.get('signals 1')).toContain('1 biological signal.');
    expect(reasons.get('signals 2')).toContain('2 biological signals');
    expect(reasons.get('gravity null')).toContain('Nobody has counted');
    expect(
      starReason(as({ star: { state: 'unknown', star_class: null } })),
    ).toContain('Not known');
    expect(
      starReason(as({ star: { state: 'unknown', star_class: 'G or K' } })),
    ).toContain('cannot tell');
  });

  it('gives small things their plain form', () => {
    expect(shortBody(MAPPED)).toBe('A 5');
    expect(jumpRange(' 30 ')).toBe(30);
    expect(jumpRange('30ly')).toBeNull();
    expect(searchedLine(real)).toBeNull();
    expect(totalLine({ ...real, total: 200 })).toBe(
      '200 targets within 50 ly of Eta Carinae, the best 28 listed',
    );
    const now = new Date('2026-12-22T12:00:00Z');
    expect(
      lastSeenLine(
        {
          system: SEEN.system,
          seen_at: '2026-12-21T10:00:00Z',
          source: 'construction_site',
        },
        now,
      ),
    ).toBe('The last construction site you docked at, yesterday.');
  });
});
