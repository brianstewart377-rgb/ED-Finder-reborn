// Whether a figure from the journals is today's, and what brings it up to date.
import { describe, expect, it } from 'vitest';
import type {
  ExobiologyHolding,
  ExobiologyMySamples,
  PluginKey,
} from '$lib/api/client';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import {
  asOf,
  atTime,
  elsewhereLine,
  knowing,
  onBoard,
  sampledUpTo,
  whoseEnd,
} from './as-of';

const [TOGETHER, FIRST, SECOND] = (recorded as ExobiologyMySamples).holdings;
const NOW = new Date('2026-12-23T18:00:00Z');
const ago = (hours: number) =>
  new Date(NOW.valueOf() - hours * 3_600_000).toISOString();
const first = (change: Partial<ExobiologyHolding>) => ({ ...FIRST, ...change });
const second = (change: Partial<ExobiologyHolding>) => ({
  ...SECOND,
  ...change,
});

describe('one commander’s figure', () => {
  const of = (
    change: Partial<ExobiologyHolding>,
    plugin_heard_at: string | null = null,
  ) => {
    const one = first(change);
    const { now, how } = asOf({ holdings: [one], plugin_heard_at }, one, NOW);
    return [now, how];
  };

  it('is today’s while the journals are, and nothing says they have played since', () => {
    expect(of({ read_to: ago(1) })).toEqual([true, 'upload']);
    // The plugin was there when they were written.
    expect(of({ read_to: ago(1) }, ago(0.9))).toEqual([true, 'upload']);
    expect(of({ read_to: ago(1), seen_at: ago(1.5) }, ago(9))).toEqual([
      true,
      'upload',
    ]);
    // It sends every line as it is written: none has come, so nothing was.
    expect(
      of({ read_to: ago(2), by_plugin: true, seen_at: ago(0.5) }, ago(0)),
    ).toEqual([true, 'plugin']);
  });

  it('is not once the journals end some hours ago', () => {
    expect(of({ read_to: ago(4) })).toEqual([false, 'upload']);
    expect(of({ read_to: ago(4), by_plugin: true }, ago(4))).toEqual([
      false,
      'plugin',
    ]);
  });

  it('is not when they were at the game later, and the box is what is missing', () => {
    expect(of({ read_to: ago(1) }, ago(0))).toEqual([false, 'tick']);
    expect(of({ read_to: ago(1), seen_at: ago(0.5) })).toEqual([false, 'tick']);
    // The page that misled: journals of the day before, and the plugin since.
    expect(of({ read_to: '2026-12-22T15:03:00Z' }, ago(0.1))).toEqual([
      false,
      'tick',
    ]);
    // It did send them, and saw them play for hours without.
    expect(
      of({ read_to: ago(30), by_plugin: true, seen_at: ago(1) }, ago(1)),
    ).toEqual([false, 'tick']);
  });

  it('does not take EDMC left open with the game shut for a box not ticked', () => {
    expect(of({ read_to: ago(8), by_plugin: true }, ago(0))).toEqual([
      false,
      'plugin',
    ]);
    expect(
      of({ read_to: ago(8), by_plugin: true, seen_at: ago(8.2) }, ago(0)),
    ).toEqual([false, 'plugin']);
  });
});

describe('what each PC sends, where the site knows it', () => {
  const pc = (
    label: string,
    played: number,
    explored: number | null,
    sends_no_exploration = false,
    name = 'Test Pilot',
  ): PluginKey => ({
    plugin_key_id: label,
    label,
    created_at: ago(900),
    last_used_at: ago(0),
    commanders: [
      {
        name,
        game_at: ago(played),
        explored_at: explored === null ? null : ago(explored),
        sends_no_exploration,
      },
    ],
  });
  const gaming = pc('gaming PC', 40, 40);
  const laptop = pc('laptop', 1, null, true);
  /** The plugin has sent their exploration from the other PC. */
  const sends = { plugin_heard_at: ago(0), plugin_sends: true };
  const of = (
    pcs: readonly PluginKey[],
    change: Partial<ExobiologyHolding> = {},
    answer: Partial<ExobiologyMySamples> = sends,
  ) => {
    const one = first({ read_to: ago(40), by_plugin: true, ...change });
    const found = asOf({ holdings: [one], ...answer }, one, NOW, pcs);
    return {
      now: found.now,
      how: found.how,
      notSent: found.notSent,
      silent: found.silent.map(({ label }) => label),
    };
  };

  it('names the PC they have played on since, though another one sends', () => {
    // Without it nobody could say more than that the journals are old.
    expect(of([])).toEqual({
      now: false,
      how: 'plugin',
      notSent: false,
      silent: [],
    });
    expect(of([gaming, laptop])).toEqual({
      now: false,
      how: 'tick',
      notSent: true,
      silent: ['laptop'],
    });
    // An hour ago is not today's any more either.
    expect(of([laptop], { read_to: ago(1.5) })).toMatchObject({
      now: false,
      silent: ['laptop'],
    });
    expect(of([pc('gaming PC', 2, 41, true), laptop]).silent).toEqual([
      'gaming PC',
      'laptop',
    ]);
  });

  it('does not name one that is not why', () => {
    // Their journals go on after that, so they came another way.
    expect(of([gaming, pc('laptop', 50, null, true)])).toMatchObject({
      how: 'plugin',
      silent: [],
    });
    // Nor another commander's, nor a key that is cancelled.
    expect(of([pc('laptop', 1, null, true, 'Second Pilot')]).silent).toEqual(
      [],
    );
    expect(of([{ ...laptop, revoked_at: ago(1) }]).silent).toEqual([]);
  });

  it('does not take the box for the cause where every PC sends', () => {
    // They were seen at the game hours after the newest line.
    const seen = { read_to: ago(10), seen_at: ago(1) };
    expect(of([], seen)).toMatchObject({ how: 'tick' });
    expect(of([pc('gaming PC', 1, 10)], seen)).toEqual({
      now: false,
      how: 'plugin',
      notSent: false,
      silent: [],
    });
    const lately = { read_to: ago(2), by_plugin: false, seen_at: ago(1) };
    expect(of([], lately, { plugin_heard_at: ago(0) })).toMatchObject({
      now: false,
      notSent: true,
    });
    expect(
      of([pc('gaming PC', 1, 2)], lately, { plugin_heard_at: ago(0) }),
    ).toMatchObject({ now: true, how: 'plugin', notSent: false });
  });

  it('goes by the guess while it is not known of one of them', () => {
    const seen = { read_to: ago(10), seen_at: ago(1) };
    const guess = of([], seen);
    expect(of([pc('laptop', 1, null)], seen)).toEqual(guess);
    const unheard = { ...laptop, label: 'new one', commanders: [] };
    expect(of([pc('gaming PC', 1, 10), unheard], seen)).toEqual(guess);
    // One that was never used since does not count.
    expect(
      of([pc('gaming PC', 1, 10), { ...unheard, last_used_at: ago(90) }], seen),
    ).toMatchObject({ how: 'plugin' });
  });

  it('goes for the figure of several too, and later than the figure', () => {
    const holdings = [
      TOGETHER,
      first({ read_to: ago(1), total_cr: 5_000_000 }),
      second({ read_to: ago(2), total_cr: 5_000_000 }),
    ];
    const guessed = asOf({ holdings, ...sends }, TOGETHER, NOW);
    expect(guessed).toMatchObject({ now: true, silent: [] });
    const theirs = pc('laptop', 0.5, null, true, 'Second Pilot');
    expect(knowing(guessed, [theirs], NOW)).toMatchObject({
      now: false,
      whose: 'Second Pilot',
      notSent: true,
      silent: [theirs],
    });
  });
});

describe('samples that may be sold on a PC that did not send it', () => {
  const pc = (
    label: string,
    silent_until: string | null,
    change: Partial<PluginKey> = {},
    name = 'Test Pilot',
  ): PluginKey => ({
    plugin_key_id: label,
    label,
    created_at: ago(900),
    commanders: [
      {
        name,
        game_at: silent_until ?? ago(0.1),
        explored_at: silent_until ? null : ago(0.1),
        sends_no_exploration: silent_until !== null,
        silent_until,
      },
    ],
    ...change,
  });
  // They play here now, and every line comes.
  const gaming = pc('gaming PC', null);
  const today = {
    read_to: ago(0.1),
    by_plugin: true,
    samples_since: ago(40),
  } as const;
  const sends = { plugin_heard_at: ago(0), plugin_sends: true };
  const of = (
    pcs: readonly PluginKey[],
    change: Partial<ExobiologyHolding> = {},
  ) => {
    const one = first({ ...today, ...change });
    const found = asOf({ holdings: [one], ...sends }, one, NOW, pcs);
    return {
      now: found.now,
      upToDate: found.upToDate,
      silent: found.silent.map(({ label }) => label),
      elsewhere: found.elsewhere.map(({ whose, pcs: those, until }) => [
        whose,
        ...those.map(({ label }) => label),
        until,
      ]),
    };
  };

  it('is said while the figure is today’s, for as long as the oldest is on board', () => {
    const found = of([gaming, pc('laptop', ago(30))]);
    expect(found).toEqual({
      now: true,
      upToDate: true,
      silent: [],
      elsewhere: [[null, 'laptop', ago(30)]],
    });
    // The oldest was taken after that, or none is left.
    for (const samples_since of [ago(30), ago(29), null])
      expect(
        of([gaming, pc('laptop', ago(30))], { samples_since }).elsewhere,
      ).toEqual([]);
    // A minute is enough: nobody samples and is on another PC at once.
    expect(
      of([pc('laptop', ago(30))], { samples_since: ago(30.02) }).elsewhere,
    ).toHaveLength(1);
  });

  it('is not said of a PC that sends, of another commander’s, or of a key that is cancelled', () => {
    expect(of([gaming]).elsewhere).toEqual([]);
    expect(
      of([gaming, pc('laptop', ago(30), {}, 'Second Pilot')]).elsewhere,
    ).toEqual([]);
    expect(
      of([pc('laptop', ago(30), { revoked_at: ago(1) })]).elsewhere,
    ).toEqual([]);
    // Before a site that knows it.
    expect(of([pc('laptop', null)]).elsewhere).toEqual([]);
  });

  it('names the one they played on last first, and none twice', () => {
    expect(
      of([pc('laptop', ago(30)), pc('old PC', ago(20))]).elsewhere,
    ).toEqual([[null, 'old PC', 'laptop', ago(20)]]);
    // They are at the laptop now: the line under the figure names it.
    const there = of([pc('laptop', ago(0.1)), pc('old PC', ago(20))], {
      read_to: ago(10),
    });
    expect(there).toMatchObject({
      now: false,
      silent: ['laptop'],
      elsewhere: [[null, 'old PC', ago(20)]],
    });
  });

  it('goes for each of several commanders by itself, and says whose', () => {
    const answer: ExobiologyMySamples = {
      holdings: [
        TOGETHER,
        first({ ...today, samples_since: ago(10) }),
        second({ ...today, samples_since: ago(60) }),
      ],
      ...sends,
    };
    const laptop = pc('laptop', ago(30), {
      commanders: [
        ...pc('', ago(30)).commanders!,
        ...pc('', ago(20), {}, 'Second Pilot').commanders!,
      ],
    });
    const found = asOf(answer, answer.holdings[0], NOW, [gaming, laptop]);
    expect(found.elsewhere).toEqual([
      { whose: 'Second Pilot', pcs: [laptop], until: ago(20) },
    ]);
    expect(knowing(found, [gaming], NOW).elsewhere).toEqual([]);
  });

  it('is said in words that a member can follow', () => {
    const until = '2026-12-21T21:30:00Z';
    const [laptop, old] = [pc('laptop', until), pc('Test Pilot', until)];
    expect(elsewhereLine({ whose: null, pcs: [laptop], until }, NOW)).toBe(
      'You played on the laptop until 21 December, 21:30, and it sent no exploration. What you sampled before that may be sold.',
    );
    expect(
      elsewhereLine({ whose: 'Test Pilot', pcs: [laptop, old], until }, NOW, [
        'Test Pilot',
      ]),
    ).toBe(
      'Test Pilot played on the laptop and the PC called Test Pilot until 21 December, 21:30, and they sent no exploration. What they sampled before that may be sold.',
    );
  });
});

describe('that the plugin does not send it', () => {
  const known = (
    answer: Partial<ExobiologyMySamples>,
    change: Partial<ExobiologyHolding> = {},
  ) => {
    const one = first({ read_to: ago(18), ...change });
    return asOf({ holdings: [one], ...answer }, one, NOW);
  };

  it('is known where it was there since and has never sent any', () => {
    expect(known({ plugin_heard_at: ago(0) }).notSent).toBe(true);
    expect(known({}, { seen_at: ago(1) }).notSent).toBe(true);
  });

  it('is not known where it has, or was not there since', () => {
    const sends = { plugin_heard_at: ago(0), plugin_sends: true };
    expect(known(sends)).toMatchObject({ notSent: false, how: 'upload' });
    expect(known(sends, { seen_at: ago(1) })).toMatchObject({
      notSent: false,
      how: 'tick',
    });
    expect(known({ plugin_heard_at: ago(18) }).notSent).toBe(false);
  });

  it('is said of nobody because they were not seen for days: a small ship is not', () => {
    // The other one was seen long ago too, so nobody can tell who is playing.
    const holdings = [
      TOGETHER,
      first({ read_to: ago(18), seen_at: ago(240) }),
      second({ read_to: ago(60), seen_at: ago(300), by_plugin: false }),
    ];
    for (const one of holdings.slice(1)) {
      expect(
        asOf({ holdings, plugin_heard_at: ago(0) }, one, NOW),
      ).toMatchObject({ now: false, notSent: true });
      expect(
        asOf(
          { holdings, plugin_heard_at: ago(0), plugin_sends: true },
          one,
          NOW,
        ),
      ).toMatchObject({ now: false, notSent: false, how: 'upload' });
    }
  });
});

describe('one who said that nothing is on board any more', () => {
  const of = (said: string, heard: string | null = null, change = {}) => {
    const one = first({
      read_to: ago(42),
      said_empty_at: said,
      total_cr: 0,
      ...change,
    });
    return asOf({ holdings: [one], plugin_heard_at: heard }, one, NOW);
  };

  it('has a figure of that moment, and journals that still end where they end', () => {
    expect(of(ago(1))).toMatchObject({
      now: true,
      upToDate: false,
      at: ago(42),
      said: ago(1),
    });
    const later = of(ago(20));
    expect(later).toMatchObject({ now: false, how: 'upload' });
    expect(onBoard(later, NOW)).toBe(` on ${atTime(ago(20), NOW)}`);
    // Seen at the game since: what they sampled there is not known.
    expect(of(ago(1), ago(0))).toMatchObject({ now: false, how: 'tick' });
    expect(of(ago(1), ago(0.9))).toMatchObject({ now: true });
  });

  it('is of the journals again once they go further', () => {
    expect(of(ago(20), null, { read_to: ago(19) })).toMatchObject({
      said: null,
      at: ago(19),
    });
  });
});

describe('with two commanders', () => {
  const together = (
    one: Partial<ExobiologyHolding>,
    other: Partial<ExobiologyHolding>,
    plugin_heard_at: string | null = null,
  ) =>
    asOf(
      { holdings: [TOGETHER, first(one), second(other)], plugin_heard_at },
      TOGETHER,
      NOW,
    );

  it('takes the plugin for the one it saw then, and not for the other', () => {
    const holdings = [
      TOGETHER,
      first({ read_to: ago(1), seen_at: ago(0.2) }),
      second({ read_to: ago(1) }),
    ];
    const answer = { holdings, plugin_heard_at: ago(0) };
    expect(asOf(answer, holdings[1], NOW)).toMatchObject({ now: false });
    expect(asOf(answer, holdings[2], NOW)).toMatchObject({ now: true });
  });

  const named = (of: ReturnType<typeof asOf>) =>
    of.ends.map(({ whose }) => whose);

  it('goes by whose cargo it is, and not by whose journals end first', () => {
    // 302 M of the one, and some scans of the other's from two days before.
    const mostly = together(
      { read_to: '2026-12-22T15:03:00Z', total_cr: 301_900_000 },
      { read_to: '2026-12-20T17:17:00Z', total_cr: 30_000 },
    );
    expect(mostly).toMatchObject({
      now: false,
      whose: 'Test Pilot',
      apart: true,
    });
    expect(onBoard(mostly, NOW)).toBe(', as far as we know');
    expect(whoseEnd(mostly, NOW)).toBe(
      'We have no flights of Test Pilot since 22 December, 15:03.',
    );
    // Their plugin reached the site since, and sends none of it: it was heard of
    // them, and what is missing is their flights. The line says no more than that.
    const heard = together(
      { read_to: '2026-12-22T15:03:00Z', total_cr: 301_900_000 },
      { read_to: '2026-12-20T17:17:00Z', total_cr: 30_000 },
      ago(0),
    );
    expect(heard.notSent).toBe(true);
    expect(whoseEnd(heard, NOW)).toBe(
      'We have no flights of Test Pilot since 22 December, 15:03.',
    );
    // Both have a part worth a word: the largest first.
    const both = together(
      { read_to: '2026-12-22T15:03:00Z', total_cr: 40_000_000 },
      { read_to: '2026-12-20T17:17:00Z', total_cr: 60_000_000 },
    );
    expect(whoseEnd(both, NOW)).toBe(
      'We have no flights of Second Pilot since 20 December, 17:17 and of Test Pilot since 22 December, 15:03.',
    );
    expect(both.whose).toBe('Second Pilot');
    // Nor do a few old scans make today's figure an old one.
    expect(
      together(
        { read_to: ago(1), total_cr: 301_900_000 },
        { total_cr: 30_000 },
      ),
    ).toMatchObject({ now: true, ends: [] });
    // What may be sold or lost is theirs too.
    const older = [
      {
        hole_from: ago(60),
        hole_to: ago(55),
        samples: [],
        samples_total: 1,
        bodies: 0,
        worth_cr: 300_000_000,
      },
    ];
    expect(
      named(together({ total_cr: 0, older }, { total_cr: 30_000 })),
    ).toEqual(['Test Pilot']);
    // The only one who has any is named as well.
    expect(
      whoseEnd(
        together(
          { read_to: ago(1), total_cr: 0 },
          { read_to: '2026-12-20T17:17:00Z' },
        ),
        NOW,
      ),
    ).toBe('We have no flights of Second Pilot since 20 December, 17:17.');
  });

  it('does not name one whose journals are of today', () => {
    const one = together({ read_to: ago(1) }, { read_to: ago(50) });
    expect(one).toEqual({
      now: false,
      upToDate: false,
      at: ago(50),
      said: null,
      whose: 'Second Pilot',
      apart: true,
      ends: [{ whose: 'Second Pilot', at: ago(50) }],
      how: 'upload',
      notSent: false,
      silent: [],
      elsewhere: [],
      from: expect.anything(),
    });
  });

  it('is of one moment where only one has something, or both ended together', () => {
    // One evening of both, or only one who has anything: it is of one moment.
    expect(
      together({ read_to: ago(50.2) }, { read_to: ago(50) }),
    ).toMatchObject({ now: false, at: ago(50.2), apart: false });
    expect(
      whoseEnd(together({ read_to: ago(50.2) }, { read_to: ago(50) }), NOW),
    ).toBeNull();
    expect(
      together({ read_to: ago(5), total_cr: 0 }, { read_to: ago(50) }),
    ).toMatchObject({ at: ago(50), apart: false });
    expect(
      together({ read_to: ago(1) }, { read_to: ago(50), total_cr: 0 }),
    ).toMatchObject({ now: true, at: ago(1) });
    expect(
      together({ read_to: ago(1) }, { read_to: null, total_cr: 0 }),
    ).toMatchObject({ now: true, whose: null });
    // Nothing on board of either: the one known least.
    expect(
      together(
        { read_to: ago(5), total_cr: 0 },
        { read_to: ago(50), total_cr: 0 },
      ),
    ).toMatchObject({ now: false, at: ago(50) });
    expect(together({ read_to: null }, { read_to: null })).toMatchObject({
      at: null,
      now: true,
    });
  });

  it('knows until when what they sampled is known', () => {
    const upTo = (
      one: Partial<ExobiologyHolding>,
      other: Partial<ExobiologyHolding>,
    ) => sampledUpTo({ holdings: [TOGETHER, first(one), second(other)] }, NOW);
    // Said to be empty, a commander was out sampling all the same.
    const empty = { read_to: ago(42), total_cr: 0, said_empty_at: ago(1) };
    expect(upTo(empty, { read_to: ago(1) })).toEqual({
      at: ago(42),
      whose: 'Test Pilot',
    });
    expect(upTo(empty, { read_to: ago(900), total_cr: 0 })).toEqual({
      at: ago(42),
      whose: null,
    });
    expect(upTo({ read_to: ago(1) }, { read_to: ago(1) })).toBeNull();
    expect(upTo({ read_to: null }, { read_to: null })).toBeNull();
  });
});

it('writes a moment on the member’s own clock, with the year of another year', () => {
  expect(atTime('2026-12-22T15:03:00Z', NOW, 'UTC')).toBe('22 December, 15:03');
  expect(atTime('2026-12-22T23:30:00Z', NOW, 'Europe/Paris')).toBe(
    '23 December, 00:30',
  );
  expect(atTime('2025-12-22T15:03:00Z', NOW, 'UTC')).toBe(
    '22 December 2025, 15:03',
  );
});
