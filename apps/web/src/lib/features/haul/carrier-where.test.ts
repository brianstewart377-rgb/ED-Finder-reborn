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

  it('never says a jump that was asked for was made', () => {
    expect(jumpLine(jump(40), NOON.valueOf())).toBe(
      'Jumping to Shinrarta Dezhra at 12:40',
    );
    for (const leaves of [0, -20])
      expect(jumpLine(jump(leaves), NOON.valueOf())).toMatch(
        /^Was to jump to Shinrarta Dezhra at 1[12]:[04]0\. Not seen since\.$/u,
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
