// The one rule of whose place is gone by, over every state of two commanders and
// not by examples. Who plays is the site's to know (tests/test_playing.py).
import { describe, expect, it } from 'vitest';
import {
  anotherOne,
  chooses,
  goneBy,
  lastHeard,
  placeIsOld,
  seenThere,
  staysWith,
  whereNow,
  whyOld,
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
