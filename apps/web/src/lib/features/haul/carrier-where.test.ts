import { describe, expect, it } from 'vitest';
import {
  carrierName,
  carrierSystem,
  jumpLine,
  seenWhen,
  wayTo,
} from './carrier-where';

// The systems are the ones the game's own lines name
// (tests/fixtures/haul/eddi-carrier-whereabouts.jsonl).
const NOON = new Date(2026, 11, 20, 12, 0);
const minutes = (after: number) =>
  new Date(NOON.valueOf() + after * 60_000).toISOString();
const HERE = {
  system_id64: '1694121347427',
  system_name: 'HR 3635',
  seen_at: minutes(-130),
};
const jump = (leaves: number) => ({
  ...HERE,
  jump: {
    system_id64: '3932277478106',
    system_name: 'Shinrarta Dezhra',
    leaves_at: minutes(leaves),
  },
});

describe('where a carrier is, in words', () => {
  it('names the system and says how long ago it was seen there', () => {
    expect(carrierSystem(HERE)).toBe('HR 3635');
    expect(seenWhen(HERE, NOON.valueOf())).toBe('seen 2 hours ago');
    expect(carrierSystem({ ...HERE, system_name: null })).toBe(
      'System 1694121347427',
    );
    const unseen = { system_id64: null, system_name: null, seen_at: null };
    expect(carrierSystem(unseen)).toBeNull();
    expect(seenWhen(unseen, NOON.valueOf())).toBeNull();
    expect(jumpLine(HERE, NOON.valueOf())).toBeNull();
  });

  it.each([
    [0.2, 'in 1 min, at 12:00'],
    [6, 'in 6 min, at 12:06'],
    [6.1, 'in 7 min, at 12:06'],
    [60, 'in 1 h, at 13:00'],
    [65, 'in 1 h 5 min, at 13:05'],
  ])('counts down to a jump %d minutes away', (leaves, words) => {
    expect(jumpLine(jump(leaves), NOON.valueOf())).toBe(
      `Leaves for Shinrarta Dezhra ${words}`,
    );
  });

  it('says when it can jump again, for as long as that is news', () => {
    const left = (ago: number) =>
      jumpLine({ ...HERE, left_at: minutes(-ago) }, NOON.valueOf());
    expect(left(0)).toBe('Can jump again at about 12:05');
    expect(left(4.9)).toBe('Can jump again at about 12:00');
    expect(left(5)).toBe('Can jump again now');
    expect(left(9.9)).toBe('Can jump again now');
    expect(left(10)).toBeNull();
    // A new jump is what counts, once there is one.
    expect(
      jumpLine({ ...jump(15), left_at: minutes(-6) }, NOON.valueOf()),
    ).toBe('Leaves for Shinrarta Dezhra in 15 min, at 12:15');
  });

  it('never says a jump that was asked for was made', () => {
    const said = (leaves: number) => jumpLine(jump(leaves), NOON.valueOf());
    expect(said(0)).toBe(
      'Was to jump to Shinrarta Dezhra at 12:00. Can jump again at about 12:05.',
    );
    expect(said(-7)).toBe(
      'Was to jump to Shinrarta Dezhra at 11:53. Can jump again now.',
    );
    expect(said(-20)).toBe(
      'Was to jump to Shinrarta Dezhra at 11:40. Not seen since.',
    );
    // Not today: the day is said too.
    expect(jumpLine(jump(-3 * 24 * 60), NOON.valueOf())).toContain(
      '12:00 on 17 Dec',
    );
  });

  it('counts the carrier’s own jumps to where the goods go', () => {
    expect(wayTo(0, 'Sol')).toBe('In the system you are hauling to');
    expect(wayTo(120.44, 'Sol')).toBe('120.4 ly from Sol: 1 carrier jump');
    expect(wayTo(500, 'Sol')).toContain(': 1 carrier jump');
    expect(wayTo(500.1, 'Sol')).toContain(': 2 carrier jumps');
    expect(wayTo(null, 'Sol')).toBeNull();
  });

  it('says whose it is where that is known', () => {
    expect(carrierName({ callsign: 'AAA-000' })).toBe('AAA-000');
    expect(carrierName({ callsign: 'AAA-000', commander_name: 'Test' })).toBe(
      'AAA-000, Test',
    );
  });
});
