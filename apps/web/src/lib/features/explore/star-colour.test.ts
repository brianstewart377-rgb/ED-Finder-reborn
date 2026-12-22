import { describe, expect, it } from 'vitest';
import { BODY_COLOURS, CLASS_COLOURS } from '$lib/features/plan/body-colours';
import { isBlackHole, starColour } from './star-colour';

describe('the colour a star is drawn in', () => {
  it.each([
    ['M (Red dwarf) Star', CLASS_COLOURS.star_m],
    ['B (Blue-White) Star', CLASS_COLOURS.star_b],
    ['L (Brown dwarf) Star', CLASS_COLOURS.star_l],
    ['K', CLASS_COLOURS.star_k],
    ['White Dwarf (DA) Star', BODY_COLOURS.white_dwarf],
    ['Neutron Star', BODY_COLOURS.neutron_star],
    ['Black Hole', BODY_COLOURS.black_hole],
    // Not a star of class T, and not of class C, which has no colour here.
    ['T Tauri Star', BODY_COLOURS.other_star],
    ['C Star', BODY_COLOURS.other_star],
    ['G or K', BODY_COLOURS.other_star],
    [null, BODY_COLOURS.other_star],
  ])('is right for %s', (star, colour) => {
    expect(starColour(star)).toBe(colour);
  });

  it('knows a black hole, which is drawn dark', () => {
    expect(isBlackHole('Black Hole')).toBe(true);
    expect(isBlackHole('Neutron Star')).toBe(false);
  });
});
