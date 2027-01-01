import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EconomyNoteV1, PlanEvaluationV1 } from '$lib/api';
import {
  ECONOMY_COLOURS,
  GAME_SHOWS_AT_MOST,
  RULES_IN_STRENGTHS,
  asTheGameShows,
  economyColour,
  economyPercent,
  economyShareSegments,
  groupEconomyNotes,
  isPlanChartChoice,
  marketLinkCounts,
  marketLinkSegments,
  pastWhatTheGameShows,
  portChart,
  ruleSaid,
  stopsWords,
  strengthsInPerCent,
  strongestEconomies,
} from './economy-presentation';
import evaluated from './__fixtures__/plan-evaluate-real.json';

// Plan's own evaluate answer for a real 50-site plan (the fixture says how).
const answer = evaluated.answer as unknown as PlanEvaluationV1;
function port(view: 'now' | 'after_plan', siteId: string) {
  return answer.economies[view].find((entry) => entry.site_id === siteId)!;
}

// Messages are the engine's own (apps/api/src/edfinder_api/cpe/economy.py).
function note(
  code: string,
  message: string,
  body_ref: string | null = null,
  site_id: string | null = null,
): EconomyNoteV1 {
  return { code, site_id, body_ref, message };
}

describe('groupEconomyNotes', () => {
  it('gives nothing for no notes', () => {
    expect(groupEconomyNotes([])).toEqual({
      listed: [],
      unknown: [],
      unknownTotal: 0,
    });
  });

  it('counts each "not known" message once, in first-seen order', () => {
    const grouped = groupEconomyNotes([
      note(
        'unknown_reserve',
        'System reserve is unknown; no resource modifier applied.',
      ),
      note(
        'unknown_volcanism',
        'Volcanism is unknown; no volcanism modifier applied.',
        '1',
      ),
      note(
        'unknown_tidal_lock',
        'Tidal lock is unknown; treated as false.',
        '1',
      ),
      note(
        'unknown_volcanism',
        'Volcanism is unknown; no volcanism modifier applied.',
        '2',
      ),
    ]);
    expect(grouped.unknown).toEqual([
      {
        message: 'System reserve is unknown; no resource modifier applied.',
        count: 1,
      },
      {
        message: 'Volcanism is unknown; no volcanism modifier applied.',
        count: 2,
      },
      { message: 'Tidal lock is unknown; treated as false.', count: 1 },
    ]);
    expect(grouped.unknownTotal).toBe(4);
    expect(grouped.listed).toEqual([]);
  });

  it('leaves every other note listed, in order, even when the words repeat', () => {
    const placed = note(
      'unplaced_port',
      'Unplaced site forms and receives no links.',
      null,
      'site-9',
    );
    const again = note(
      'unplaced_port',
      'Unplaced site forms and receives no links.',
      null,
      'site-10',
    );
    const grouped = groupEconomyNotes([
      placed,
      note(
        'unknown_volcanism',
        'Volcanism is unknown; no volcanism modifier applied.',
        '1',
      ),
      again,
    ]);
    expect(grouped.listed).toEqual([placed, again]);
    expect(grouped.unknownTotal).toBe(1);
  });
});

describe('economy colours', () => {
  const appCss = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
  function token(name: string): string {
    const found = appCss.match(
      new RegExp(`(?<![\\w-])${name}:\\s*(#[0-9a-f]{6})`, 'i'),
    );
    if (!found) throw new Error(`No colour for ${name} in app.css`);
    return found[1];
  }
  function channels(hex: string): [number, number, number] {
    return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [
      number,
      number,
      number,
    ];
  }
  function luminance(hex: string): number {
    const [r, g, b] = channels(hex).map((part) =>
      part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function hsl(hex: string): {
    hue: number;
    saturation: number;
    light: number;
  } {
    const [r, g, b] = channels(hex);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const light = (max + min) / 2;
    const range = max - min;
    if (range === 0) return { hue: 0, saturation: 0, light };
    const saturation = range / (1 - Math.abs(2 * light - 1));
    const hue =
      max === r
        ? ((g - b) / range + 6) % 6
        : max === g
          ? (b - r) / range + 2
          : (r - g) / range + 4;
    return { hue: hue * 60, saturation, light };
  }

  // The hue members know from Raven Colonial's planner, as a range of
  // degrees on the colour wheel (red wraps round 0).
  it.each([
    ['Agriculture', 'lime green', 75, 100],
    ['Extraction', 'red', 345, 375],
    ['High Tech', 'cyan', 175, 195],
    ['HighTech', 'cyan', 175, 195],
    ['Industrial', 'yellow', 45, 60],
    ['Military', 'magenta', 295, 330],
    ['Refinery', 'orange', 20, 40],
    ['Tourism', 'purple', 255, 285],
    ['Terraforming', 'green', 120, 160],
    ['Service', 'blue', 205, 235],
    ['Contraband', 'blue', 205, 235],
  ])('gives %s its %s', (name, _hue, from, to) => {
    const { hue, saturation } = hsl(economyColour(name));
    const turned = hue < from ? hue + 360 : hue;
    expect(turned).toBeGreaterThanOrEqual(from);
    expect(turned).toBeLessThanOrEqual(to);
    expect(saturation).toBeGreaterThan(0.5);
  });

  it('gives Colony a mid grey, and Terraforming a darker green than Agriculture', () => {
    const colony = hsl(economyColour('Colony'));
    expect(colony.saturation).toBe(0);
    expect(colony.light).toBeGreaterThan(0.4);
    expect(colony.light).toBeLessThan(0.7);
    expect(hsl(economyColour('Terraforming')).light).toBeLessThan(
      hsl(economyColour('Agriculture')).light,
    );
  });

  it('gives the two spellings of High Tech, and Service and Contraband, one colour each', () => {
    expect(economyColour('High Tech')).toBe(economyColour('HighTech'));
    expect(economyColour('Service')).toBe(economyColour('Contraband'));
    const others = Object.entries(ECONOMY_COLOURS).filter(
      ([name]) => !['High Tech', 'Contraband'].includes(name),
    );
    expect(new Set(others.map(([, colour]) => colour)).size).toBe(
      others.length,
    );
  });

  // Explore and Inspect write economy names in these colours, so each must
  // be readable as small text (4.5 to 1) on every surface in app.css.
  it.each([
    '--bg-void',
    '--bg-deep',
    '--panel',
    '--panel-raised',
    '--panel-sunken',
  ])('keeps every economy readable as text on %s', (surface) => {
    const behind = luminance(token(surface));
    for (const [name, colour] of Object.entries(ECONOMY_COLOURS)) {
      const ratio = (luminance(colour) + 0.05) / (behind + 0.05);
      expect(ratio, name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('falls back to the muted text colour for an economy it does not know', () => {
    expect(economyColour('New returned kind')).toContain('--text-muted');
  });
});

describe('a strength in per cent', () => {
  it('is exact for every hundredth, however it was added up', () => {
    for (let hundredths = 0; hundredths <= 999; hundredths += 1)
      expect(economyPercent(hundredths / 100)).toBe(`${hundredths}%`);
    expect(economyPercent(2.6)).toBe('260%');
    expect(economyPercent(2.45)).toBe('245%');
    // 1.4 + 6 × 0.8 is 6.200000000000001 to a computer.
    expect(economyPercent(1.4 + 6 * 0.8)).toBe('620%');
    expect(economyPercent(0.1 + 0.2)).toBe('30%');
  });

  it('stops at 999% where it is what the game would show, and says what the parts add up to', () => {
    expect([9.8, 9.99, 10, 13].map(asTheGameShows)).toEqual([
      9.8, 9.99, 9.99, 9.99,
    ]);
    expect(stopsWords(11.4)).toBe(
      'The game shows no more than 999%. The parts add up to 1,140%.',
    );
  });
});

describe("the engine's sentences", () => {
  const rulebook = JSON.parse(
    readFileSync(
      resolve(process.cwd(), '../api/src/edfinder_api/cpe/data/rulebook.json'),
      'utf8',
    ),
  ) as { rules: { id: string; title: string; statement: string }[] };
  const decimals = ({
    title,
    statement,
  }: {
    title: string;
    statement: string;
  }) => `${title} ${statement}`.match(/\d+\.\d+/gu) ?? [];

  it('have their strengths in per cent', () => {
    expect(
      strengthsInPerCent(
        '+0.4 to a strong link (so a 0.8 link becomes 1.2), Industrial 1.0, not 2.0. A fixed 0.05',
      ),
    ).toBe(
      '+40% to a strong link (so an 80% link becomes 120%), Industrial 100%, not 200%. A fixed 5%',
    );
    // Neither a version nor a share that is in per cent already.
    expect(strengthsInPerCent('Mega Guide 2.3.0: 18.11% of it')).toBe(
      'Mega Guide 2.3.0: 18.11% of it',
    );
    expect(
      groupEconomyNotes([
        note(
          'floor_applied',
          "Agriculture: a port's own does not go below 1.0 (RB-0028).",
        ),
      ]).listed[0].message,
    ).toBe("Agriculture: a port's own does not go below 100% (RB-0028).");
  });

  it('are so in every rule of the rulebook that writes a strength', () => {
    const withDecimals = rulebook.rules.filter(
      (rule) => decimals(rule).length > 0,
    );
    // A version and patch notes, a share of an Orbis's production, people.
    expect(
      withDecimals
        .map(({ id }) => id)
        .filter((id) => !RULES_IN_STRENGTHS.has(id)),
    ).toEqual(['RB-0001', 'RB-0023', 'RB-0024']);
    for (const rule of withDecimals)
      if (RULES_IN_STRENGTHS.has(rule.id))
        expect(decimals(ruleSaid(rule)), rule.id).toEqual([]);
      else
        expect(ruleSaid(rule)).toEqual({
          title: rule.title,
          statement: rule.statement,
        });
  });
});

describe('an economy past what the game shows', () => {
  const parts = (...values: number[]) =>
    values.map((value) => ({ value })) as unknown as Parameters<
      typeof pastWhatTheGameShows
    >[0]['items'];

  it('is one at 999% whose parts add up to more, and says what they add up to', () => {
    expect(GAME_SHOWS_AT_MOST).toBe(9.99);
    expect(
      pastWhatTheGameShows({ strength: 9.99, items: parts(4, 4, 3.2) }),
    ).toBeCloseTo(11.2);
    // Exactly 999% is a figure like any other.
    expect(
      pastWhatTheGameShows({ strength: 9.99, items: parts(9.99) }),
    ).toBeNull();
    expect(
      pastWhatTheGameShows({ strength: 9.99, items: parts(3.33, 3.33, 3.33) }),
    ).toBeNull();
    // Under it nothing is said, whatever the parts are.
    expect(
      pastWhatTheGameShows({ strength: 9.6, items: parts(9.6) }),
    ).toBeNull();
    expect(
      pastWhatTheGameShows({ strength: 1.4, items: parts(8, 8) }),
    ).toBeNull();
  });
});

describe('the strongest economy of a port', () => {
  it('is the strongest one, and follows Built so far and Whole plan built', () => {
    expect(strongestEconomies(port('now', 'site-31').economies)).toEqual([
      'Extraction',
    ]);
    expect(strongestEconomies(port('after_plan', 'site-31').economies)).toEqual(
      ['Tourism'],
    );
  });

  it('names every economy level with the strongest, in the engine order', () => {
    // Whole plan built this port's High Tech and Industrial are both 140%.
    expect(strongestEconomies(port('after_plan', 'site-05').economies)).toEqual(
      ['HighTech', 'Industrial'],
    );
  });

  it('is nothing for a port with no economy', () => {
    expect(strongestEconomies([])).toEqual([]);
  });
});

describe('the thin bar under a port', () => {
  it('shows its economies side by side, each as wide as its share', () => {
    const economies = port('after_plan', 'site-31').economies;
    const segments = economyShareSegments(economies);
    expect(segments.map((segment) => segment.title)).toEqual([
      'Tourism 290%',
      'Extraction 185%',
      'Industrial 140%',
      'High Tech 40%',
      'Agriculture 35%',
      'Military 25%',
      'Refinery 5%',
    ]);
    const total = economies.reduce((sum, economy) => sum + economy.strength, 0);
    for (const [index, segment] of segments.entries())
      expect(segment.share).toBeCloseTo(economies[index].strength / total, 9);
    expect(
      segments.reduce((sum, segment) => sum + segment.share, 0),
    ).toBeCloseTo(1, 9);
  });

  it('counts strong links one by one and weak links by their count', () => {
    expect(marketLinkCounts(port('after_plan', 'site-31').economies)).toEqual([
      { name: 'Tourism', strong: 2, weak: 10 },
      { name: 'Extraction', strong: 0, weak: 1 },
      { name: 'HighTech', strong: 0, weak: 8 },
      { name: 'Agriculture', strong: 0, weak: 7 },
      { name: 'Military', strong: 0, weak: 5 },
      { name: 'Refinery', strong: 0, weak: 1 },
    ]);
  });

  it('draws one strong link as wide as eight weak ones, widest first', () => {
    const segments = marketLinkSegments(
      port('after_plan', 'site-31').economies,
    );
    // Tourism 2 × 8 + 10, High Tech 8, Agriculture 7, Military 5,
    // Extraction 1, Refinery 1: 48 in all.
    expect(
      segments.map((segment) => [segment.title, segment.share * 48]),
    ).toEqual([
      ['Tourism: strong 2, weak 10', 26],
      ['High Tech: strong 0, weak 8', 8],
      ['Agriculture: strong 0, weak 7', 7],
      ['Military: strong 0, weak 5', 5],
      ['Extraction: strong 0, weak 1', 1],
      ['Refinery: strong 0, weak 1', 1],
    ]);
  });

  it('shows main ports only, all ports, market links or nothing, as chosen', () => {
    const main = port('after_plan', 'site-31');
    const converted = port('after_plan', 'site-03');
    expect(main.role).toBe('main');
    expect(converted.role).toBe('converted');
    expect(portChart(main, 'main')).toEqual(
      economyShareSegments(main.economies),
    );
    expect(portChart(converted, 'main')).toEqual([]);
    expect(portChart(converted, 'all').map((segment) => segment.title)).toEqual(
      ['Military 100%'],
    );
    expect(portChart(main, 'links')).toEqual(
      marketLinkSegments(main.economies),
    );
    // This port only has its own economy: it receives no links.
    expect(portChart(converted, 'links')).toEqual([]);
    expect(portChart(main, 'none')).toEqual([]);
    expect(portChart(undefined, 'all')).toEqual([]);
  });

  it('knows the four choices and nothing else', () => {
    for (const choice of ['main', 'all', 'links', 'none'])
      expect(isPlanChartChoice(choice)).toBe(true);
    for (const other of ['', 'Main ports', 'pie', null])
      expect(isPlanChartChoice(other)).toBe(false);
  });
});
