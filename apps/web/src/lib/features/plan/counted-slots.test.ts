import { describe, expect, it } from 'vitest';
import type { EconomyCardPick } from '$lib/api/client';
import { parseId64 } from '$lib/domain/id64';
import {
  RECORDED_NAMES,
  recorded,
  recordedSystemEconomies,
} from '$lib/features/explore/economy-fixtures';
import { amount } from '$lib/features/explore/economy-words';
import {
  allCounted,
  bodyRoomWords,
  countChangesWords,
  countedHereWords,
  countedSlots,
  countedSystemWords,
} from './counted-slots';
import { plannerToRecord, type SlotCounts } from './model';

const HERE = '6131166483162';
const projects = (slots: Record<string, SlotCounts>, system = HERE) => {
  const record = plannerToRecord({
    system_id64: parseId64(system),
    sites: [],
    slots,
  });
  return { [record.id]: record };
};
const at = (body: string, ground: number | null, orbital: number | null) =>
  countedSlots(
    projects({ [body]: { surface_slots: ground, orbital_slots: orbital } }),
    HERE,
  );
/** Every body of the recorded answers that suits one economy, or a pair. */
const picks: EconomyCardPick[] = RECORDED_NAMES.flatMap((name) =>
  recorded(name).results.flatMap((system) => system.card?.picks ?? []),
);
const onGround = picks.filter(
  (pick) => pick.numbers.length === 1 && pick.numbers[0].ground_slots_used > 1,
);

describe('the slots a member counted', () => {
  it('are added up over the bodies, and nothing is counted that was not typed', () => {
    const counted = countedSlots(
      projects({
        '1': { surface_slots: 4, orbital_slots: 3 },
        '2': { surface_slots: null, orbital_slots: 0 },
        '3': { surface_slots: null, orbital_slots: null },
      }),
      HERE,
    );
    expect(counted?.ground).toEqual({ slots: 4, bodies: 1 });
    expect(counted?.orbital).toEqual({ slots: 3, bodies: 2 });
    expect(counted?.at('2')).toEqual({ ground: null, orbital: 0 });
    expect(counted?.at('9')).toEqual({ ground: null, orbital: null });
    expect(countedSystemWords(counted)).toBe(
      'You counted 4 ground slots at 1 body and 3 orbital slots at 2',
    );
    expect(countedHereWords(counted?.at('1'), 'Sol 3')).toBe(
      'You counted 4 ground slots and 3 orbital slots at Sol 3',
    );
    expect(countedHereWords(counted?.at('3'), 'Sol 3')).toBeNull();
    expect(at('3', null, null)).toBeNull();
    // Another system's count is not this one's.
    expect(
      countedSlots(
        projects({ '1': { surface_slots: 4, orbital_slots: 3 } }, '42'),
        HERE,
      ),
    ).toBeNull();
  });

  it('stand for the whole system only once every body is counted', () => {
    const counted = at('1', 4, 3);
    const room = { landable_bodies: 1, bodies_known: 2 };
    expect(allCounted(counted, room)).toEqual({ ground: true, orbital: false });
    expect(allCounted(null, room)).toEqual({ ground: false, orbital: false });
    expect(
      allCounted(counted, { landable_bodies: 0, bodies_known: 1 }),
    ).toEqual({ ground: false, orbital: true });
  });
});

describe('what a count changes in Find’s advice', () => {
  it('comes to the site’s own number with the site’s own count', () => {
    expect(onGround.length).toBeGreaterThan(20);
    for (const pick of onGround) {
      const [numbers] = pick.numbers;
      const mine = at(pick.body.id, numbers.ground_slots_used, null);
      expect(countChangesWords(pick, mine)).toBeNull();
      // Changed: the count Find had is taken away, to read the same sum.
      const unknown = { ...pick, body: { ...pick.body, ground_slots: null } };
      expect(countChangesWords(unknown, mine)).toContain(
        `goes up to ${amount(numbers.ground_part)}, not`,
      );
    }
  });

  it('is said in one line, and only where it changes something', () => {
    const [pick] = recordedSystemEconomies('lp-634-1/economies.json').card
      .picks;
    const { id, name } = pick.body;
    expect(countChangesWords(pick, null)).toBeNull();
    expect(countChangesWords(pick, at(id, null, 5))).toBeNull();
    expect(countChangesWords(pick, at('1', 5, 5))).toBeNull();
    expect(bodyRoomWords(pick.body, at('1', 5, 5))).toBe(
      bodyRoomWords(pick.body, null),
    );
    expect(bodyRoomWords(pick.body, at(id, 5, 2))).toBe(
      `You counted 5 ground slots and 2 orbital slots at ${name}`,
    );
  });

  it('for a pair says how many there are to share', () => {
    const pair = picks.find(
      (pick) => pick.numbers.length === 2 && pick.body.ground_slots === 7,
    )!;
    expect(countChangesWords(pair, at(pair.body.id, 3, null))).toBe(
      'With your 3 ground slots, not the 7 Find reckoned with, there are 3 to share between the two.',
    );
    const one = onGround.find((pick) => pick.body.ground_slots === 7)!;
    const start = one.numbers[0].port_starts_with;
    expect(countChangesWords(one, at(one.body.id, 0, null))).toContain(
      `With your 0 ground slots, not the 7 Find reckoned with, `,
    );
    expect(countChangesWords(one, at(one.body.id, 0, null))).toContain(
      `goes up to ${amount(start)}, not ${amount(one.numbers[0].ground_part)}.`,
    );
  });
});
