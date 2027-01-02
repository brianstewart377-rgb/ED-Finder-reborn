import { economyPercent } from '$lib/features/plan/economy-presentation';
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
import { economyLabel, upToWords } from '$lib/features/explore/economy-words';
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
): Promise<HTMLElement> {
  mocked.mockResolvedValue(answer);
  render(SystemEconomiesTestHost, { props: { id64 } });
  return screen.findByRole('table', { name: 'Economies' });
}

/** Each economy's cells, as read: economy, up to, body, two numbers, the rest. */
const rowsOf = (element: HTMLElement): string[][] =>
  [...element.querySelectorAll('tbody [data-economy-row]')].map((row) =>
    [...row.children].map(
      (cell) => cell.textContent?.replace(/\s+/gu, ' ').trim() ?? '',
    ),
  );

describe("Inspect's economies", () => {
  it.each([
    ['Sol', SOL, sol],
    ['LP 634-1', LP_634_1, lp6341],
    // No landable body: no body suits Refinery, which comes last.
    ['LHS 1047', LHS_1047, lhs1047],
  ] as const)(
    "%s: every economy a body suits, strongest first, with the API's numbers; then the rest",
    async (_name, id64, answer) => {
      const shown = answer();
      const found = await table(id64, shown);
      const rows = rowsOf(found);
      expect(rows).toHaveLength(7);
      shown.card.picks.forEach((pick, position) => {
        const numbers = pick.numbers[0]!;
        const [economy, upTo, body, adds, starts] = rows[position]!;
        expect(economy.startsWith(economyLabel(pick.economies[0]!))).toBe(true);
        expect(economy.includes('level with'), `row ${position} level`).toBe(
          Boolean(position > 0 && pick.level_with_previous),
        );
        expect(body.startsWith(pick.body.name)).toBe(true);
        expect([adds, starts, upTo]).toEqual([
          economyPercent(numbers.each_facility_adds),
          economyPercent(numbers.port_starts_with),
          upToWords(numbers.ground_part),
        ]);
      });
      // The economies no body suits come last, and say so.
      for (const row of rows.slice(shown.card.picks.length))
        expect(row[1]).toBe('No body here suits it.');
      expect(mocked).toHaveBeenCalledExactlyOnceWith(
        id64,
        expect.any(AbortSignal),
        {},
      );
    },
  );

  it("reads Sol's as the live site worked them out: Persephone for each", async () => {
    const rows = rowsOf(await table(SOL, sol()));
    expect(rows[0]).toEqual([
      'Extraction',
      '740%',
      'Persephone Icy body',
      '120%',
      '140%',
      'Industrial 100% (second)',
    ]);
    expect(rows[2]!.slice(0, 5)).toEqual([
      'Tourism level with High Tech',
      '600%',
      'Persephone Icy body',
      '120%',
      '0%',
    ]);
    expect(rows[1]![5]).toBe(
      'Extraction 140% (second), Industrial 100% (third or lower, its goods not sure)',
    );
    // All seven at one body: one or the other, not both.
    await fireEvent.click(screen.getByRole('button', { name: 'Up to' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Each "up to" takes every ground slot there: it is one or the other, not both.',
    );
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

  const upToHelp = async () => {
    await fireEvent.click(screen.getByRole('button', { name: 'Up to' }));
    return screen.getByRole('tooltip').textContent;
  };

  it('says that it is one or the other only of two at the same body', async () => {
    // Extraction at body 6 and Refinery at body 16 i can both be had.
    const found = await table(HD_52057, hd52057());
    const bodies = new Set(rowsOf(found).map((row) => row[2]));
    expect(bodies.size).toBe(2);
    expect(await upToHelp()).toContain(
      'Of two at the same body it is one or the other, not both.',
    );
    cleanup();
    queryClient.clear();
    // One economy at each: the help is what "up to" means, and no more.
    const { card } = hd52057();
    const picks = [card.picks[0], card.picks[1]];
    expect(picks[0].body.id).not.toBe(picks[1].body.id);
    await table(HD_52057, { ...hd52057(), card: { ...card, picks } });
    expect(await upToHelp()).not.toMatch(/one or the other/u);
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
        'You looked for the purest: Extraction up to 740% at HD 52057 7.',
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
      // The table is as it always is: each economy at its strongest.
      expect(rowsOf(found)[0].slice(0, 2)).toEqual(['Extraction', '999%']);
    }
  });

  it('goes by the slots the member counted, and says so', async () => {
    countedAtHd52057(2);
    const found = await table(HD_52057, hd52057('counted'));
    expect(
      rowsOf(found).find(([economy]) => economy.startsWith('Refinery'))?.[1],
    ).toBe('720%');
    expect(document.querySelector('[data-economies-room]')).toHaveTextContent(
      'You counted 2 ground slots at 1 body. The numbers above go by your count.',
    );
  });

  it('says last which economy no body suits', async () => {
    const rows = rowsOf(await table(LHS_1047, lhs1047()));
    expect(rows[6]).toEqual(['Refinery', 'No body here suits it.']);
    expect(rows.map((row) => row[0]!.split(' level')[0])).toEqual([
      'Military',
      'Industrial',
      'Extraction',
      'High Tech',
      'Tourism',
      'Agriculture',
      'Refinery',
    ]);
  });

  it('explains its column headings, and says what room there is', async () => {
    const found = await table(SOL, sol());
    const headings = [...found.querySelectorAll('thead th')].map((cell) =>
      cell.textContent?.trim(),
    );
    expect(headings).toEqual([
      'Economy',
      'Up to',
      'Best body',
      'Each facility adds',
      'Port starts with',
      'Also at that port',
    ]);
    for (const name of ['Each facility adds', 'Port starts with', 'Up to'])
      expect(
        within(within(found).getByRole('columnheader', { name })).getByRole(
          'button',
        ),
      ).toBeInTheDocument();
    const section = screen.getByRole('region', { name: 'Economies' });
    expect(section.querySelector('[data-economies-room]')).toHaveTextContent(
      /^Room: /u,
    );
    // One thing a line: the ground, then the orbit with what to do about it.
    const lines = [...section.querySelectorAll('[data-economies-room] li')].map(
      (line) => line.textContent.replace(/\s+/gu, ' ').trim(),
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^On the ground: .*\.$/u);
    expect(lines[1]).toMatch(/^In orbit: .* in the game\.$/u);
  });

  it('has under each row what a narrow table leaves out of it', async () => {
    const found = await table(SOL, sol());
    const rows = rowsOf(found);
    const rest = [
      ...found.querySelectorAll<HTMLElement>('[data-economy-rest]'),
    ];
    expect(rest).toHaveLength(7);
    rest.forEach((row, position) => {
      const [, , , adds, starts, also] = rows[position]!;
      const economy = economyLabel(row.dataset.economyRest!);
      expect(
        row.previousElementSibling,
        'it is under its own row',
      ).toHaveAttribute('data-economy-row', row.dataset.economyRest);
      expect(row.querySelector('summary')).toHaveTextContent(
        `More about ${economy}`,
      );
      expect(row.querySelector('details')).not.toHaveAttribute('open');
      expect(
        [...row.querySelectorAll('strong')].map((each) => each.textContent),
      ).toEqual([adds, starts]);
      expect(row.textContent?.replace(/\s+/gu, ' ')).toContain(also);
    });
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

  it('names the guide’s bug in the row it is about, and above the table for the best one', async () => {
    const answer = lp6341();
    const { picks } = answer.card;
    const warned = picks.find((pick) => pick.warnings.length > 0)!;
    expect(warned.economies).toEqual(['Agriculture']);
    await table(LP_634_1, answer);
    const warning = document.querySelector<HTMLElement>(
      '[data-economies-warning]',
    )!;
    expect(warning.closest('tr')).toHaveTextContent('Agriculture');
    await fireEvent.click(within(warning).getByRole('button'));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'an Agriculture port sells beer',
    );
    cleanup();
    queryClient.clear();

    await table(LP_634_1, {
      ...answer,
      card: {
        ...answer.card,
        picks: [warned, ...picks.filter((pick) => pick !== warned)],
      },
    });
    const above = document.querySelector('[data-economies-warning]')!;
    // Before the numbers it is about, not under them.
    expect(above.closest('tr')).toBeNull();
    expect(
      above.compareDocumentPosition(screen.getByRole('table')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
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
      await screen.findByRole('table', { name: 'Economies' }),
    ).toBeInTheDocument();
  });
});
