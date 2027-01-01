// The one rule of whose place is gone by, over every state of two commanders and
// not by examples. Who plays is the site's to know (tests/test_playing.py).
import { describe, expect, it } from 'vitest';
import {
  anotherOne,
  chooses,
  everyNoPlace,
  everySeen,
  goneBy,
  hasPlace,
  lastHeard,
  measuredFrom,
  placeIsOld,
  seenThere,
  staysWith,
  whereNow,
  whoseItIs,
  whyNoPlace,
  whyOld,
  type NoPlace,
  type Seen,
} from './last-seen';
import type { Chosen } from './whose-place';

const NOW = Date.parse('2026-12-24T20:00:00Z');
const MINUTE = 60_000;
type Who = 'One' | 'Two';
type Play = 'plays' | 'stopped' | 'not known';
const PLAYS: Play[] = ['plays', 'stopped', 'not known'];
const WHO: Who[] = ['One', 'Two'];

const seen = (
  who: Who | null,
  play: Play,
  minutesAgo = 0,
  more: Partial<Seen> = {},
): Seen => ({
  system: { id64: who === 'Two' ? '2' : '1', name: 'Sol' },
  place: null,
  seen_at: new Date(NOW - minutesAgo * MINUTE).toISOString(),
  source: 'plugin',
  longest_jump: null,
  commander: who && `Test Commander ${who}`,
  fid: who,
  plays:
    play === 'not known'
      ? null
      : { now: play === 'plays', since: '2026-12-24T19:00:00Z', pc: null },
  explored: 0,
  ...more,
});
/** The one seen last first, as the site gives them. */
const both = (one: Play, two: Play, last: Who, explores: Who | null = null) =>
  WHO.map((who) =>
    seen(who, who === 'One' ? one : two, who === last ? 1 : 9, {
      explored: who === explores ? NOW : 0,
    }),
  ).toSorted((a, b) => b.seen_at.localeCompare(a.seen_at));
/** Chosen when something else was going on. */
const before = (fid: Who): Chosen => ({ fid, during: 'before' });
const CHOICES = [null, ...WHO];

/** Every state there is, with what was picked and begun before it came to be. */
const states = PLAYS.flatMap((one) =>
  PLAYS.flatMap((two) =>
    WHO.flatMap((last) =>
      CHOICES.flatMap((explores) =>
        CHOICES.flatMap((pick) =>
          CHOICES.map((begun) => ({
            play: { One: one, Two: two },
            each: both(one, two, last, explores),
            last,
            explores,
            pick,
            begun,
          })),
        ),
      ),
    ),
  ),
);
const other = (who: Who): Who => (who === 'One' ? 'Two' : 'One');
const goes = ({ each, pick, begun }: (typeof states)[number]) =>
  goneBy(each, pick && before(pick), begun && before(begun))?.fid as Who;

describe('whose place is gone by, in every state of two commanders', () => {
  it('has all of them', () => {
    expect(states).toHaveLength(9 * 2 * 3 * 3 * 3);
  });

  it('is never that of one who has stopped while the other one plays', () => {
    for (const state of states) {
      const who = goes(state);
      expect(
        state.play[who] === 'stopped' && state.play[other(who)] === 'plays',
        JSON.stringify(state),
      ).toBe(false);
    }
  });

  it('is that of the one who plays alone, unless something is begun for one of whom it is not known', () => {
    for (const state of states)
      for (const who of WHO)
        if (
          state.play[who] === 'plays' &&
          state.play[other(who)] !== 'plays' &&
          goes(state) !== who
        ) {
          expect(state.play[other(who)]).toBe('not known');
          expect([state.pick, state.begun]).toContain(other(who));
        }
  });

  it('stays while both play, or nobody does, or it is not known', () => {
    for (const state of states) {
      const { play, pick, begun } = state;
      const chosen = pick ?? begun;
      if (
        chosen &&
        !(play[chosen] === 'stopped' && play[other(chosen)] === 'plays')
      )
        expect(goes(state), JSON.stringify(state)).toBe(chosen);
    }
  });

  it('is, with nothing begun, the one who explored last of two who play, and else whoever was seen last', () => {
    for (const state of states.filter(({ pick, begun }) => !pick && !begun)) {
      const { play, explores, last } = state;
      const playing = WHO.filter((who) => play[who] === 'plays');
      if (playing.length === 2) expect(goes(state)).toBe(explores ?? last);
      if (playing.length === 0) expect(goes(state)).toBe(last);
    }
  });

  it('is that of one who was chosen after they had stopped, until anybody starts or stops', () => {
    for (const last of WHO) {
      const each = both('stopped', 'plays', last);
      const chosen = chooses(each, 'One');
      expect(staysWith(each, chosen)?.fid).toBe('One');
      // Seen elsewhere meanwhile: that is no start and no stop.
      expect(staysWith(each.toReversed(), chosen)?.fid).toBe('One');
      const again = each.map((one) =>
        one.fid === 'Two'
          ? { ...one, plays: { now: true, since: '2026-12-24T19:59:00Z' } }
          : one,
      );
      expect(staysWith(again, chosen)).toBeNull();
    }
  });
});

describe('a page that is left open while they play', () => {
  type Pc = 'gaming PC' | 'laptop';
  const things = {
    'One enters the game on the gaming PC': ['gaming PC', 'One'],
    'Two enters the game on the gaming PC': ['gaming PC', 'Two'],
    'One enters the game on the laptop': ['laptop', 'One'],
    'Two enters the game on the laptop': ['laptop', 'Two'],
    'the game is shut on the gaming PC': ['gaming PC', null],
    'the game is shut on the laptop': ['laptop', null],
    'One is pressed': [null, 'One'],
    'Two is pressed': [null, 'Two'],
  } as const;
  const names = Object.keys(things) as (keyof typeof things)[];

  it('follows them through every order of four things, with nothing to press', () => {
    const orders = names.flatMap((a) =>
      names.flatMap((b) =>
        names.flatMap((c) => names.map((d) => [a, b, c, d] as const)),
      ),
    );
    expect(orders).toHaveLength(8 ** 4);
    for (const order of orders) {
      const at: Record<Pc, Who | null> = { 'gaming PC': null, laptop: null };
      const since: Record<Who, number> = { One: 0, Two: 0 };
      let picked = null as Chosen | null;
      let page = null as Chosen | null;
      let pressedLast: { who: Who; play: string } | null = null;
      let was: Who | null = null;
      let bothPlayed = false;
      for (const [step, thing] of order.entries()) {
        const [pc, who] = things[thing];
        const playedBefore = { ...at };
        if (pc) {
          // One commander is in one game at a time.
          if (who)
            for (const each of ['gaming PC', 'laptop'] as const)
              if (at[each] === who) at[each] = null;
          at[pc] = who;
        }
        const plays = (one: Who) => Object.values(at).includes(one);
        for (const one of WHO)
          if (plays(one) !== Object.values(playedBefore).includes(one))
            since[one] = step + 1;
        // Whoever has just entered the game is seen last.
        const each = WHO.map((one) =>
          seen(one, plays(one) ? 'plays' : 'stopped', one === who ? 0 : 5, {
            plays: { now: plays(one), since: String(since[one]) },
          }),
        ).toSorted((a, b) => b.seen_at.localeCompare(a.seen_at));
        const play = JSON.stringify([plays('One'), plays('Two'), since]);
        if (!pc) {
          picked = chooses(each, who);
          page = null;
          pressedLast = { who, play };
        }
        // What createLastSeen does with each answer.
        if (picked && !staysWith(each, picked)) picked = page = null;
        const goes = goneBy(each, picked, page)!.fid as Who;
        if (page?.fid !== goes) page = { fid: goes, during: '' };

        const words = `${order.slice(0, step + 1).join(', ')}: ${goes}`;
        if (!plays(goes) && plays(other(goes)))
          expect(pressedLast, words).toEqual({ who: goes, play });
        const bothPlay = plays('One') && plays('Two');
        if (pc && bothPlay && bothPlayed) expect(goes, words).toBe(was);
        if (!pc) expect(goes, words).toBe(who);
        [was, bothPlayed] = [goes, bothPlay];
      }
    }
  });
});

describe('what the pages say of it', () => {
  const words = (one: Seen) => {
    const [who, place, when] = whereNow(one, NOW);
    return `${who} ${place}${when}`;
  };
  const on = (pc: string) => ({
    plays: { now: true, since: '2026-12-24T19:00:00Z', pc },
  });

  it('says who plays, on which PC and where', () => {
    const one = seen('One', 'plays', 30, on('gaming PC'));
    expect(words(one)).toBe(
      'Test Commander One is playing on the gaming PC, in Sol',
    );
    expect(seenThere(one, NOW)).toBe(
      'Test Commander One is playing on the gaming PC, and is there now',
    );
    expect(lastHeard(one, NOW)).toBe('playing now');
    // Named after the commander, it is a PC all the same.
    expect(words(seen('One', 'plays', 0, on('Test Commander One')))).toBe(
      'Test Commander One is playing on the PC called Test Commander One, in Sol',
    );
    // They play, and where is not known.
    expect(words(seen('One', 'plays', 60 * 24 * 3, on('gaming PC')))).toBe(
      'Test Commander One is playing on the gaming PC, and was in Sol 3 days ago',
    );
  });

  it('never says that who plays is still where they were hours ago', () => {
    const old = seen('One', 'plays', 20 * 60, on('gaming PC'));
    expect(placeIsOld(old, NOW)).toBe(true);
    expect(lastHeard(old, NOW)).toBe('playing now, seen 20 hours ago');
    expect(lastHeard(old, NOW, true)).toBe('playing now, here 20 hours ago');
    // The line under the heading says the same of it.
    expect(seenThere(old, NOW)).toBe(
      'Test Commander One is playing on the gaming PC, and was in Sol 20 hours ago',
    );
    expect(whyOld(old)).toContain('from EDMC on the gaming PC. If you have');
    expect(whyOld(seen('One', 'plays', 90))).toContain('from EDMC. If you');
    // A place of an hour ago at the most is where they are.
    const fresh = seen('One', 'plays', 60, on('gaming PC'));
    expect(placeIsOld(fresh, NOW)).toBe(false);
    expect(lastHeard(fresh, NOW, true)).toBe('here playing now');
    // Nothing of it for somebody who does not play, or of whom it is not known.
    for (const play of ['stopped', 'not known'] as const) {
      const one = seen('Two', play, 20 * 60);
      expect(placeIsOld(one, NOW)).toBe(false);
      expect(lastHeard(one, NOW, true)).toBe('here 20 hours ago');
      expect(seenThere(one, NOW)).toBe(
        'Test Commander Two was seen there 20 hours ago',
      );
    }
  });

  it('says "now" of nobody who has stopped, nor of what was heard of an hour ago', () => {
    for (const [play, minutes, said] of [
      ['stopped', 5, 'was in Sol 5 minutes ago'],
      ['not known', 59, 'is in Sol now'],
      ['not known', 61, 'was in Sol 1 hour ago'],
      ['stopped', 20 * 60, 'was in Sol 20 hours ago'],
    ] as const)
      expect(words(seen('Two', play, minutes))).toBe(
        `Test Commander Two ${said}`,
      );
    expect(words(seen(null, 'plays', 5, on('gaming PC')))).toBe(
      'You are in Sol now',
    );
    expect(seenThere(seen(null, 'stopped', 9), NOW)).toBe(
      'You were seen there 9 minutes ago',
    );
  });

  it('names the other one who plays, or was seen since', () => {
    const found = NOW - 10 * MINUTE;
    const [one] = both('plays', 'plays', 'One');
    const says = (two: Play, minutes: number) =>
      anotherOne([one, seen('Two', two, minutes)], one, found, NOW)?.fid;
    expect(says('plays', 600)).toBe('Two');
    expect(says('stopped', 5)).toBe('Two');
    expect(says('stopped', 15)).toBeUndefined();
    expect(says('not known', 15)).toBeUndefined();
  });
});

describe('one of two commanders has no known system', () => {
  const nowhere = (play: Play, more: Partial<NoPlace> = {}): NoPlace => ({
    commander: 'Test Commander Two',
    fid: 'Two',
    plays: seen('Two', play).plays,
    explored: 0,
    told: '',
    ...more,
  });
  /** One was seen two days ago; of Two no system is known. */
  const state = (one: Play, two: Play, more: Partial<NoPlace> = {}) => ({
    each: [seen('One', one, 2 * 24 * 60)],
    without: [nowhere(two, more)],
  });
  const goes = (
    { each, without }: ReturnType<typeof state>,
    picked: Chosen | null = null,
    begun: Chosen | null = null,
  ) => whoseItIs(each, without, picked, begun);

  it('goes by the one who plays, and not by the place of the one who does not', () => {
    for (const one of ['stopped', 'not known'] as const) {
      const gone = goes(state(one, 'plays'));
      expect(gone?.fid, one).toBe('Two');
      // There is no place to measure from, and no other one's is taken.
      expect(gone && hasPlace(gone), one).toBe(false);
    }
  });

  it('goes by the one with a place while the other one does not play', () => {
    for (const one of PLAYS)
      for (const two of ['stopped', 'not known'] as const)
        expect(goes(state(one, two))?.fid, `${one} ${two}`).toBe('One');
  });

  it('goes, where both play, by the one who explored last, and else by the one with a place', () => {
    expect(goes(state('plays', 'plays'))?.fid).toBe('One');
    expect(goes(state('plays', 'plays', { explored: NOW }))?.fid).toBe('Two');
  });

  it('stays with the other one where their name was pressed, until anybody starts or stops', () => {
    const now = state('stopped', 'plays');
    const all = [...now.each, ...now.without];
    expect(goes(now, chooses(all, 'One'))?.fid).toBe('One');
    // Pressed before the other one began to play: that is over.
    const then = state('stopped', 'stopped');
    const before = chooses([...then.each, ...then.without], 'One');
    expect(goes(then, before)?.fid).toBe('One');
    expect(goes(now, before)?.fid).toBe('Two');
    // Something begun for One before is over likewise.
    expect(goes(now, null, before)?.fid).toBe('Two');
  });

  it('goes back to the other one by itself once the one with no place has stopped and nobody plays', () => {
    // The page stayed with Two while they played.
    const stays = { fid: 'Two', during: '' };
    expect(goes(state('stopped', 'plays'), null, stays)?.fid).toBe('Two');
    for (const one of PLAYS)
      expect(goes(state(one, 'stopped'), null, stays)?.fid, one).toBe('One');
    // Whether they still play is not known for some minutes after the site was
    // started again: that is no stop.
    expect(goes(state('stopped', 'not known'), null, stays)?.fid).toBe('Two');
    // There is nowhere to go back to: it is still Two's place that is missing.
    expect(
      whoseItIs(
        [],
        [nowhere('stopped'), nowhere('stopped', { fid: 'Three' })],
        null,
        { fid: 'Three', during: '' },
      )?.fid,
    ).toBe('Three');
    // Two plays again: it is theirs again.
    expect(
      goes(state('stopped', 'plays'), null, { fid: 'One', during: '' })?.fid,
    ).toBe('Two');
  });

  it('stays with a list that they fly along', () => {
    const list = { fid: 'Two', during: '', pressed: true };
    expect(goes(state('stopped', 'stopped'), null, list)?.fid).toBe('Two');
    expect(goes(state('plays', 'stopped'), null, list)?.fid).toBe('One');
  });

  it('stays with a name that was pressed, also once nobody plays', () => {
    const now = state('stopped', 'stopped');
    for (const who of WHO)
      expect(goes(now, before(who), before('Two'))?.fid, who).toBe(who);
  });

  it('measures from the other one by name, and from Sol only where no place is known of anybody', () => {
    const SOL = { x: 0, y: 0, z: 0 };
    const at = { x: 3, y: 4, z: 12 };
    const one = seen('One', 'stopped', 2 * 24 * 60, { place: at });
    const own = measuredFrom([one], one, NOW);
    expect(own).toEqual({ from: one.commander, place: at, said: null });
    expect(
      measuredFrom(
        [{ ...one, commander: null }],
        { ...one, commander: null },
        NOW,
      ).from,
    ).toBe('you');

    const two = nowhere('plays', {
      plays: { now: true, since: '2026-12-24T19:00:00Z', pc: 'laptop' },
    });
    const instead = measuredFrom([one], two, NOW);
    expect(instead).toMatchObject({ from: one.commander, place: at });
    expect(instead.said).toEqual({
      what: 'Test Commander Two is playing on the laptop, and ED-Finder does not know in which system. Distances are from Test Commander One instead, last seen in Sol 2 days ago.',
      todo: whyNoPlace(two, NOW).todo,
    });
    // Theirs has a name and no coordinates: the same.
    const named = seen('Two', 'plays', 5, { place: null });
    expect(measuredFrom([named, one], named, NOW)).toEqual({
      from: one.commander,
      place: at,
      said: {
        what: 'Test Commander Two is playing, in Sol, and our galaxy data does not have it. Distances are from Test Commander One instead, last seen in Sol 2 days ago.',
        todo: null,
      },
    });
    // Nobody's place is known: that is said as well.
    for (const [each, theirs, what] of [
      [
        [],
        two,
        'Test Commander Two is playing on the laptop, and ED-Finder does not know in which system. Distances are from Sol.',
      ],
      [
        [],
        nowhere('not known', { commander: null }),
        'ED-Finder does not know where you are. Distances are from Sol.',
      ],
      [
        [],
        null,
        'Where you are could not be read just now. Distances are from Sol.',
      ],
    ] as const) {
      const from = measuredFrom(each, theirs, NOW);
      expect(from).toMatchObject({ from: 'Sol', place: SOL });
      expect(from.said?.what).toBe(what);
    }
  });

  it('is the same rule as before among those with a place', () => {
    for (const each of [both('plays', 'stopped', 'Two'), []])
      expect(whoseItIs(each, [], null, null)).toBe(goneBy(each, null, null));
  });

  it('reads them from the site, each with whether EDMC said a system', () => {
    const one = {
      system: { id64: '1', name: 'Sol' },
      seen_at: '2026-12-22T20:00:00Z',
      commander: 'Test Commander One',
      journal_fid: 'F1000001',
    };
    const two = {
      commander: 'Test Commander Two',
      journal_fid: 'F1000002',
      plays: { now: true, since: '2026-12-24T19:00:00Z', pc: 'laptop' },
      told_at: '2026-12-24T19:51:00Z',
    };
    const answer = { ...one, commanders: [one, two] };
    expect(everySeen(answer).map(({ fid }) => fid)).toEqual(['F1000001']);
    expect(everyNoPlace(answer)).toEqual([
      {
        commander: 'Test Commander Two',
        fid: 'F1000002',
        plays: two.plays,
        explored: 0,
        told: '2026-12-24T19:51:00Z',
      },
    ]);
    // One commander alone is not named. Seen somewhere, nothing is missing.
    expect(everyNoPlace({ plays: two.plays })).toEqual([
      { commander: null, fid: null, plays: two.plays, explored: 0, told: '' },
    ]);
    expect(everyNoPlace({ system: one.system, seen_at: one.seen_at })).toEqual(
      [],
    );
    expect(everyNoPlace(undefined)).toEqual([]);
  });
});

describe('what to do where no system is known', () => {
  const TICK_IT = /\btick it\b|\bTick "Tell/u;
  const laptop = { now: true, since: '2026-12-24T19:00:00Z', pc: 'laptop' };
  const one = (more: Partial<NoPlace>): NoPlace => ({
    commander: 'Test Commander Two',
    fid: 'Two',
    plays: null,
    explored: 0,
    told: '',
    ...more,
  });

  it('never says to tick the box where EDMC has said a system: it is ticked', () => {
    const { what, todo } = whyNoPlace(
      one({ plays: laptop, told: new Date(NOW - 9 * MINUTE).toISOString() }),
      NOW,
    );
    expect(what).toBe(
      'Test Commander Two is playing on the laptop, and ED-Finder does not know in which system.',
    );
    expect(todo).toMatch(
      /^EDMC said a system 9 minutes ago that nobody has reported yet/u,
    );
    expect(todo).toContain(
      '"Tell ED-Finder which system I\'m in" is ticked and working.',
    );
    expect(todo).toContain('Fly one jump with EDMC running');
    // The other box by the words it has in EDMC, and the PC it is on.
    expect(todo).toContain(
      '"Send my exploration to ED-Finder" is ticked on the laptop too',
    );
    expect(todo).not.toMatch(TICK_IT);
    // The same of one who has stopped, and of a member with one commander.
    for (const who of [
      one({ told: '2026-12-24T10:00:00Z' }),
      one({ commander: null, told: '2026-12-24T10:00:00Z' }),
    ])
      expect(whyNoPlace(who, NOW).todo).not.toMatch(TICK_IT);
  });

  it('does not say the box is ticked of a system said before they began to play: it may have been another PC', () => {
    const days = one({ plays: laptop, told: '2026-12-21T10:00:00Z' });
    const { todo } = whyNoPlace(days, NOW);
    expect(todo).toMatch(/^No system has come from EDMC on the laptop since/u);
    expect(todo).not.toContain('is ticked and working');
    // Said since they began: that PC's box is ticked.
    const since = one({ plays: laptop, told: '2026-12-24T19:00:01Z' });
    expect(whyNoPlace(since, NOW).todo).toContain('is ticked and working');
  });

  it('names the PC of the one who plays, and says both what to do with the box empty and with it ticked', () => {
    const { todo } = whyNoPlace(one({ plays: laptop }), NOW);
    expect(todo).toBe(
      'No system has come from EDMC on the laptop since you began to play. Look there, in EDMC\'s Settings, on the ED-Finder tab. If "Tell ED-Finder which system I\'m in" is not ticked, tick it and press OK. If it is ticked, fly one jump with EDMC running.',
    );
    expect(
      whyNoPlace(one({ commander: null, plays: { ...laptop, pc: null } }), NOW),
    ).toEqual({
      what: 'You are playing, and ED-Finder does not know in which system.',
      todo: expect.stringMatching(
        /^No system has come from EDMC since you began to play\. Look on the PC you play on, in EDMC's Settings/u,
      ),
    });
  });

  it('says of one who does not play where it comes from, and not that they play', () => {
    for (const plays of [null, { ...laptop, now: false }]) {
      const named = whyNoPlace(one({ plays }), NOW);
      expect(named.what).toBe(
        'ED-Finder does not know where Test Commander Two is.',
      );
      expect(named.todo).toContain('upload their journals on the Account page');
      const alone = whyNoPlace(one({ plays, commander: null }), NOW);
      expect(alone.what).toBe('ED-Finder does not know where you are.');
      expect(alone.todo).toContain('If it is ticked, fly one jump');
    }
  });
});
