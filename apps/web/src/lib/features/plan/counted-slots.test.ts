import { describe, expect, it } from 'vitest';
import type { SystemEconomies } from '$lib/api/client';
import { parseId64 } from '$lib/domain/id64';
import { hd52057 } from '$lib/features/explore/economy-fixtures';
import {
  allCounted,
  bodyRoomWords,
  countChangesWords,
  countedGround,
  countedHereWords,
  countedSlots,
  countedSystemWords,
  noOrbitWords,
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

  it('say that the figure needs a slot in orbit, only where none was counted', () => {
    const body = { name: 'Sol 3', is_landable: true };
    expect(noOrbitWords(at('1', 4, 0)?.at('1'), body)).toBe(
      'The sum below needs one free slot in orbit at Sol 3 for the port, and you counted none. With the port on the ground it takes one ground slot, and the figure is lower.',
    );
    // Where nothing can stand on the ground there is nothing more to say.
    for (const is_landable of [false, null])
      expect(
        noOrbitWords(at('1', null, 0)?.at('1'), { ...body, is_landable }),
      ).toBe(
        'The sum below needs one free slot in orbit at Sol 3 for the port, and you counted none.',
      );
    // One slot is enough, and a body not counted in orbit is not known.
    expect(noOrbitWords(at('1', 4, 1)?.at('1'), body)).toBeNull();
    expect(noOrbitWords(at('1', 4, null)?.at('1'), body)).toBeNull();
    expect(noOrbitWords(at('1', 4, 0)?.at('2'), body)).toBeNull();
    expect(noOrbitWords(undefined, body)).toBeNull();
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

  it('stand in the place of the prediction for a body', () => {
    const { body } = hd52057().card.picks[0];
    expect(bodyRoomWords(body, at('1', 5, 5))).toBe(bodyRoomWords(body, null));
    expect(bodyRoomWords(body, at(body.id, 5, 2))).toBe(
      `You counted 5 ground slots and 2 orbital slots at ${body.name}`,
    );
  });
});

describe('what the counts change in what Find says', () => {
  it('is the API\u2019s own answer with them, and the body it names', () => {
    const refinery = (answer: SystemEconomies) =>
      answer.card.picks.filter((pick) => pick.economies[0] === 'Refinery');
    const [plain, mine] = [hd52057(), hd52057('counted')];
    // Two of the seven slots at body 16 i: the port there would reach 3.8, and
    // body 6 does better.
    expect(countChangesWords(refinery(plain), refinery(mine), 'HD 52057')).toBe(
      'Refinery up to 720% at body 6',
    );
    expect(
      countChangesWords(
        hd52057('pair').asked!.picks,
        hd52057('counted_pair').asked!.picks,
        'HD 52057',
      ),
    ).toBe('Industrial up to 240% and Refinery up to 140% at body 7 a');
    expect(
      countChangesWords(refinery(plain), refinery(plain), 'HD 52057'),
    ).toBeNull();
    expect(countChangesWords(refinery(plain), [], 'HD 52057')).toBe(
      'no body suits it',
    );
  });

  it('is asked for with the ground slots alone, by the body', () => {
    const slots = {
      '1': { surface_slots: 4, orbital_slots: 3 },
      '2': { surface_slots: null, orbital_slots: 6 },
      // None is a count too.
      '3': { surface_slots: 0, orbital_slots: null },
      // Slots kept free are no count, nor is a body that Plan named itself.
      'keep:1': { surface_slots: 2, orbital_slots: null },
      'body:4': { surface_slots: 2, orbital_slots: null },
    };
    expect(countedGround(projects(slots), HERE)).toEqual({ '1': 4, '3': 0 });
    expect(countedGround(projects({ '2': slots['2'] }), HERE)).toBeNull();
    expect(countedGround(projects(slots), '42')).toBeNull();
  });
});
