import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  getSystemEconomies,
  type SystemEconomies,
} from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { parseId64 } from '$lib/domain/id64';
import {
  countedAtHd52057,
  countedNothing,
  hd52057,
  HD_52057,
  recordedSystemEconomies,
} from '$lib/features/explore/economy-fixtures';
import type { Taken } from '$lib/features/explore/where-to-build';
import { takenBodies } from '$lib/persistence/taken-bodies';
import SystemEconomiesTestHost from './SystemEconomiesTestHost.svelte';

const { mockedPage } = vi.hoisted(() => ({
  mockedPage: { url: new URL('http://localhost/system'), state: {} },
}));
vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getSystemEconomies: vi.fn(),
}));

// As the live site answered on 5 December 2026.
const SOL = parseId64('10477373803');
const LP_634_1 = parseId64('6131166483162');
const WITCHS_REACH = parseId64('1659761592683');
const LHS_1047 = parseId64('13865093965225');
const sol = () => recordedSystemEconomies('sol-economies.json');
const lp6341 = () => recordedSystemEconomies('lp-634-1/economies.json');
const witchsReach = () =>
  recordedSystemEconomies('witchs-reach-economies.json');
const lhs1047 = () => recordedSystemEconomies('lhs-1047-economies.json');

const mocked = vi.mocked(getSystemEconomies);

beforeEach(() => {
  queryClient.clear();
  takenBodies.set({});
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  countedNothing();
  mockedPage.url = new URL('http://localhost/system');
});

async function table(
  id64: typeof SOL,
  answer: SystemEconomies,
  props: { name?: string; standing?: Taken[] } = {},
): Promise<HTMLElement> {
  mocked.mockResolvedValue(answer);
  render(SystemEconomiesTestHost, { props: { id64, ...props } });
  return screen.findByRole('table', { name: 'Where to build what' });
}

/** Each economy's cells, as read: economy, body and why, market, strength, keys. */
const rowsOf = (element: HTMLElement): string[][] =>
  [...element.querySelectorAll('tbody [data-economy-row]')].map((row) =>
    [...row.children].map(
      (cell) => cell.textContent?.replace(/\s+/gu, ' ').trim() ?? '',
    ),
  );

describe("Inspect's economies", () => {
  const hd = (props = {}) =>
    table(HD_52057, hd52057(), { name: 'HD 52057', ...props });
  const rowOf = (found: HTMLElement, economy: string) =>
    within(
      found.querySelector<HTMLElement>(`[data-economy-row="${economy}"]`)!,
    );
  const bodyOf = (found: HTMLElement, economy: string) =>
    found.querySelector(`[data-economy-row="${economy}"] .body-name`)
      ?.textContent;
  const names = (found: HTMLElement) =>
    [...found.querySelectorAll('.body-name')].map((one) => one.textContent);

  it.each([
    ['Sol', SOL, sol],
    ['LP 634-1', LP_634_1, lp6341],
    ['HD 52057', HD_52057, () => hd52057()],
  ] as const)(
    '%s: a row for every economy, and no body in two of them',
    async (_name, id64, answer) => {
      const found = await table(id64, answer());
      expect(rowsOf(found)).toHaveLength(7);
      const bodies = names(found);
      expect(new Set(bodies).size).toBe(bodies.length);
      expect(mocked).toHaveBeenCalledExactlyOnceWith(
        id64,
        expect.any(AbortSignal),
        {},
      );
    },
  );

  it('says of each where to build it, why, what the market is and how strong', async () => {
    const found = await hd();
    expect(rowsOf(found)[0].slice(0, 4)).toEqual([
      'Refinery',
      'Planet 16 i Rocky body A port here starts as Refinery, room for 7 or more Also good for Agriculture',
      'Clean',
      'Strong',
    ]);
    expect(rowsOf(found).flat().join(' ')).not.toMatch(
      /third or lower|not sure|%/u,
    );
    // The body with four economies is not where Extraction goes.
    expect(bodyOf(found, 'Extraction')).toBe('Planet 7');
    const market = rowOf(found, 'HighTech').getByRole('button', {
      name: 'Mixed: also Extraction, Agriculture and Industrial',
    });
    await fireEvent.click(market);
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Once its ground is filled, your High Tech goods are on sale all the same',
    );
  });

  it('gives the others their next best once a body is in use, until it is let go', async () => {
    const found = await hd();
    expect(bodyOf(found, 'HighTech')).toBe('Planet 6');
    expect(screen.queryByRole('button', { name: 'Start again' })).toBeNull();
    // Another body than the one named, from the row's own list.
    const list = rowOf(found, 'Extraction').getByRole('combobox', {
      name: 'Another body for Extraction',
    });
    const six = within(list)
      .getAllByRole('option')
      .find((one) => one.textContent?.startsWith('6:'))!;
    expect(six).toHaveTextContent(
      '6: mixed: also Agriculture and Industrial, room for 6',
    );
    await fireEvent.change(list, {
      target: { value: (six as HTMLOptionElement).value },
    });
    expect(rowsOf(found)[0][0]).toBe('Extraction You chose this');
    expect(bodyOf(found, 'Extraction')).toBe('Planet 6');
    expect(bodyOf(found, 'HighTech')).not.toBe('Planet 6');
    expect(names(found).filter((one) => one === 'Planet 6')).toHaveLength(1);
    // It is kept: the page opens with it the next time.
    cleanup();
    expect(rowsOf(await hd())[0][0]).toBe('Extraction You chose this');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Stop using 6 for Extraction' }),
    );
    expect(takenBodies.read().value).toEqual({});
    const again = screen.getByRole('table');
    expect(bodyOf(again, 'Extraction')).toBe('Planet 7');
    expect(bodyOf(again, 'HighTech')).toBe('Planet 6');
  });

  it('takes more than one, two at one body if asked, and starts again', async () => {
    const found = await hd();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Use 16 i for Refinery' }),
    );
    expect(document.querySelector('[data-economies-weak]')).toBeNull();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Use 7 for Extraction' }),
    );
    // Two bodies: what each does to the other is said, in few words.
    expect(document.querySelector('[data-economies-weak]')).toHaveTextContent(
      '5%',
    );
    const list = rowOf(found, 'Agriculture').getByRole('combobox');
    const shared = within(list).getByRole('group', {
      name: 'Share one of yours',
    });
    const [one] = within(shared).getAllByRole('option');
    expect(one).toHaveTextContent('16 i: yours for Refinery');
    await fireEvent.change(list, {
      target: { value: (one as HTMLOptionElement).value },
    });
    expect(
      found.querySelector('[data-economy-row=Agriculture] [data-shares]'),
    ).toHaveTextContent('Shared with Refinery');
    await fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(found.querySelectorAll('[data-taken]')).toHaveLength(0);
    expect(takenBodies.read().value).toEqual({});
  });

  it('starts with the bodies their ports stand at, and each can be let go', async () => {
    const nine = hd52057().where.bodies.find(
      ({ name }) => name === 'HD 52057 9',
    )!.id;
    const found = await hd({
      standing: [{ economy: 'Industrial', body: nine, from: 'port' }],
    });
    expect(rowsOf(found)[0][0]).toBe('Industrial Its port stands');
    expect(bodyOf(found, 'Industrial')).toBe('Planet 9');
    expect(screen.queryByRole('button', { name: 'Start again' })).toBeNull();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Stop using 9 for Industrial' }),
    );
    expect(found.querySelectorAll('[data-taken]')).toHaveLength(0);
    // Starting again is going back to what stands.
    await fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(rowsOf(found)[0][0]).toBe('Industrial Its port stands');
  });

  it('says where nothing good is left, and names the least bad', async () => {
    const found = await hd();
    const industrial = found.querySelector('[data-economy-row=Industrial]')!;
    expect(industrial.querySelector('[data-least-bad]')).toHaveTextContent(
      'Nothing good left. The least bad:',
    );
    expect(
      found.querySelector('[data-economy-row=Refinery] [data-least-bad]'),
    ).toBeNull();
  });

  it("says when Find's lists catch up: tonight, or within the week a refill takes", async () => {
    const behind = (updating: boolean) => {
      const answer = sol();
      return {
        ...answer,
        card: { ...answer.card, in_step: false },
        context: {
          ...answer.context,
          facts: { ...answer.context.facts, updating },
        },
      };
    };
    for (const [updating, words] of [
      [false, 'catch up tonight.'],
      [true, 'catch up within a week.'],
    ] as const) {
      await table(SOL, behind(updating));
      expect(
        document.querySelector('[data-economies-out-of-step]'),
      ).toHaveTextContent(words);
      cleanup();
      queryClient.clear();
    }
  });

  it('says what Find said of a pair or of Purest, where it was opened from that', async () => {
    const lookedFor = () =>
      document.querySelector('[data-economies-looked-for]');
    await table(HD_52057, hd52057());
    expect(lookedFor()).toBeNull();
    for (const [search, question, answer, words] of [
      [
        'by=economy&economy=Industrial+Refinery',
        { economies: ['Industrial', 'Refinery'] },
        hd52057('pair'),
        'You looked for both at one body: Industrial up to 480% and Refinery up to 500% at HD 52057 16 i.',
      ],
      [
        'by=economy&economy=Extraction&order=purest',
        { economies: ['Extraction'], order: 'purest' },
        hd52057('purest'),
        'You looked for the cleanest market: Extraction up to 740% at HD 52057 7.',
      ],
    ] as const) {
      cleanup();
      mockedPage.url = new URL(
        `http://localhost/system?from=${encodeURIComponent(search)}`,
      );
      const found = await table(HD_52057, answer);
      expect(mocked).toHaveBeenLastCalledWith(
        HD_52057,
        expect.any(AbortSignal),
        question,
      );
      expect(lookedFor()?.textContent?.replace(/\s+/gu, ' ').trim()).toBe(
        words,
      );
      // The table is as it always is.
      expect(rowsOf(found)[0][0]).toBe('Refinery');
    }
  });

  it('goes by the slots the member counted, and says so', async () => {
    countedAtHd52057(2);
    const found = await table(HD_52057, hd52057('counted'), {
      name: 'HD 52057',
    });
    const list = within(
      found.querySelector<HTMLElement>('[data-economy-row=Refinery]')!,
    );
    // Two at 16 i, where 7 were predicted.
    expect(found).not.toHaveTextContent('room for 7');
    expect(list.getByRole('combobox')).toBeInTheDocument();
    expect(document.querySelector('[data-economies-room]')).toHaveTextContent(
      'You counted 2 ground slots at 1 body. All of this goes by your count.',
    );
  });

  it('says last which economy no body suits', async () => {
    // No landable body: no body suits Refinery.
    const rows = rowsOf(await table(LHS_1047, lhs1047()));
    expect(rows.at(-1)).toEqual(['Refinery', 'No body here suits it.']);
    // There never was any ground: nothing is said to be gone.
    expect(rows.flat().join(' ')).toContain('No body is left for it.');
    expect(rows.flat().join(' ')).not.toMatch(/ground/u);
  });

  it('explains its column headings, and says in a line what room there is', async () => {
    const found = await table(SOL, sol());
    const headings = [...found.querySelectorAll('thead th')].map((cell) =>
      cell.textContent?.trim(),
    );
    expect(headings).toEqual([
      'Economy',
      'Build it on',
      'Its market',
      'Strength if filled',
      'Use it',
    ]);
    for (const name of ['Its market', 'Strength if filled'])
      expect(
        within(within(found).getByRole('columnheader', { name })).getByRole(
          'button',
        ),
      ).toBeInTheDocument();
    expect(
      document
        .querySelector('[data-economies-room]')
        ?.textContent?.replace(/\s+/gu, ' ')
        .trim(),
    ).toMatch(
      /^Room in the whole system: About \d+ builds on the ground, \d+ to \d+ in orbit: count them in the game\.$/u,
    );
  });

  it('opens how each number is made up, without anything said of a place in a list', async () => {
    await table(SOL, sol());
    const how = screen.getByText('How each number is made up');
    await fireEvent.click(how);
    const why = document.querySelector('[data-economy-why]') as HTMLElement;
    expect(why).toBeVisible();
    expect(why).not.toHaveTextContent(/in (this|the) list/u);
    // Where its rules are from, and none of their names.
    expect(why).toHaveTextContent(
      /The rules are from players' Colonisation Mega Guide, pages \d/u,
    );
    expect(why).not.toHaveTextContent(/RB-\d/u);
  });

  it('says in a few words what to take care of, with the rest behind them', async () => {
    const found = await hd();
    expect(found).not.toHaveTextContent(/take care/iu);
    const care = rowOf(found, 'Agriculture').getByRole('button', {
      name: 'Keep its port in orbit',
    });
    await fireEvent.click(care);
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'an Agriculture port sells beer',
    );
    expect(
      rowOf(found, 'HighTech').getByRole('button', {
        name: 'Its orbits can drift',
      }),
    ).toBeInTheDocument();
  });

  it('says so where none of its bodies are known', async () => {
    mocked.mockResolvedValue(witchsReach());
    render(SystemEconomiesTestHost, { props: { id64: WITCHS_REACH } });
    expect(
      await screen.findByText(
        'None of its bodies are known yet, so there is nothing to work out.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says plainly where Find keeps no facts for the system, and does not ask again', async () => {
    mocked.mockRejectedValue(
      new ApiError(404, '/api/find/economy/system/1', {}),
    );
    render(SystemEconomiesTestHost, { props: { id64: parseId64('1') } });
    expect(
      await screen.findByText(
        'Find keeps its facts only for systems within 500 ly of an inhabited system, and has none for this one.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(mocked).toHaveBeenCalledTimes(1);
  });

  it('offers to try again where its economies could not be read', async () => {
    mocked
      .mockRejectedValueOnce(new ApiError(503, '/api/find/economy/system', {}))
      .mockRejectedValueOnce(new ApiError(503, '/api/find/economy/system', {}))
      .mockResolvedValue(sol());
    render(SystemEconomiesTestHost, { props: { id64: SOL } });
    const alert = await screen.findByRole(
      'alert',
      {},
      {
        timeout: 3_000,
      },
    );
    expect(alert).toHaveTextContent('Its economies could not be loaded.');
    await fireEvent.click(
      within(alert).getByRole('button', { name: 'Try again' }),
    );
    expect(
      await screen.findByRole('table', { name: 'Where to build what' }),
    ).toBeInTheDocument();
  });
});
