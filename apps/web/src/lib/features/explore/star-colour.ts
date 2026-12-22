import { BODY_COLOURS, CLASS_COLOURS } from '$lib/features/plan/body-colours';

const CLASSES = 'OBAFGKMLTY';

/**
 * The colour a star is drawn in, the same as on Plan, from the words the
 * galaxy data has for it ("M (Red dwarf) Star") or from its letter alone.
 * A star of no known class has the colour of any other star.
 */
export function starColour(star: string | null | undefined): string {
  const words = star?.trim() ?? '';
  // "T Tauri Star" is no star of class T: the letter stands alone, or before
  // what is in brackets.
  const letter = /^([A-Z])(?:\d.*|\s*\(.*)?$/u.exec(words)?.[1] ?? '';
  if (letter && CLASSES.includes(letter))
    return CLASS_COLOURS[
      `star_${letter.toLowerCase()}` as keyof typeof CLASS_COLOURS
    ];
  if (/white dwarf/iu.test(words)) return BODY_COLOURS.white_dwarf;
  if (/neutron/iu.test(words)) return BODY_COLOURS.neutron_star;
  if (/black hole/iu.test(words)) return BODY_COLOURS.black_hole;
  return BODY_COLOURS.other_star;
}

/** A black hole is drawn dark, with a lit edge. */
export const isBlackHole = (star: string | null | undefined): boolean =>
  /black hole/iu.test(star ?? '');
