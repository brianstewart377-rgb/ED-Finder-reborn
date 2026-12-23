// Carrier loads: at the member's own carriers' room where Haul knows it. The
// commanders and carriers are made up.
import { expect, it } from 'vitest';
import type { HaulMyCarrier } from '$lib/api/client';
import { loadsPhrase, loadsShort, roomHelp } from './carrier-loads';

const carrier = (
  capacity_t: number | null,
  commander_name: string | null = null,
  callsign = 'ABC-111',
): HaulMyCarrier => ({ carrier_id: '1', callsign, commander_name, capacity_t });
const haul = (...my_carriers: HaulMyCarrier[]) => ({ my_carriers });

it("counts at the member's own carrier's room, and says so", () => {
  const own = haul(carrier(18_740, 'Test Commander One'));
  expect(loadsPhrase(478_086, own)).toBe('26 loads of your carrier (18,740 t)');
  expect(loadsPhrase(18_740, own)).toBe('1 load of your carrier (18,740 t)');
  expect(loadsPhrase(18_741, own)).toMatch(/^2 loads/);
  expect(loadsShort(478_086, own)).toBe('26');
  expect(roomHelp(own)).toMatch(/your own carrier can hold/);
});

it('names each of two carriers, and leaves out one whose room is not known', () => {
  const two = haul(
    carrier(18_740, 'Test Commander One'),
    carrier(24_310, null, 'XYZ-222'),
    carrier(null, 'Test Commander Two'),
  );
  expect(loadsPhrase(100_000, two)).toBe(
    "6 loads of Test Commander One's carrier (18,740 t) or 5 loads of XYZ-222's carrier (24,310 t)",
  );
  expect(loadsShort(100_000, two)).toBe('6 or 5');
  expect(loadsShort(1_000, two)).toBe('1');
});

it('counts at 25,000 t where Haul does not know, and says that', () => {
  for (const nothing of [null, {}, haul(), haul(carrier(null), carrier(0))]) {
    expect(loadsPhrase(478_086, nothing)).toBe(
      '20 loads of a fleet carrier (25,000 t)',
    );
    expect(loadsShort(25_001, nothing)).toBe('2');
    expect(roomHelp(nothing)).toMatch(/does not know .* whole 25,000 t/);
  }
});
