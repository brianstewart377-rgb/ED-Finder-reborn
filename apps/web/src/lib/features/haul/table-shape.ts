// The goods table beside the list of builds has less room than its columns
// want in a narrow window, and "Still to buy", the one a member shops by, was
// the one pushed off the side. So parts of it give way, in this order: the bar
// beside each good becomes a line under its name, then the carriers' columns
// become one. Good, Still to deliver and Still to buy never do. A stylesheet
// cannot say when, because it depends on how many carriers there are.

export type TableShape = 'whole' | 'snug' | 'merged';

/** The widest window, in rem, in which each good is a card, by the page's stylesheet:
 * there every carrier has room. */
export const PHONE_REM = 40;

// What the columns need, in rem, at figures of five digits: the name with its
// bar, or a name on two lines; Still to deliver and Still to buy; and one
// carrier's column, which is narrower in the snug table.
const NAME_AND_BAR = 21;
const NAME = 12;
const FIGURES = 13;
const CARRIER = 8.75;
const CARRIER_SNUG = 7;
/** More than the page's own scrollbar is wide, in rem. Each shape is another
 * height, so to change it can take the scrollbar away or bring it. With the
 * carriers in one column the table is shorter: in a tall window the scrollbar
 * went, there was room for the columns again, they brought it back, and the
 * table went from one to the other for as long as the page was open. So a
 * shape that gave way only comes back when there is this much more room. */
const SCROLLBAR = 2;

/** How much of the table fits in `rem` of width, with `carriers` columns of
 * their own (none, or two and more), where it has the shape `was` now. An
 * unknown width shows it whole. */
export function tableShape(
  rem: number,
  carriers: number,
  was: TableShape = 'whole',
): TableShape {
  if (!(rem > 0)) return 'whole';
  const whole = NAME_AND_BAR + FIGURES + Math.max(1, carriers) * CARRIER;
  if (rem >= whole + (was === 'whole' ? 0 : SCROLLBAR)) return 'whole';
  const snug = NAME + FIGURES + carriers * CARRIER_SNUG;
  return carriers < 2 || rem >= snug + (was === 'merged' ? SCROLLBAR : 0)
    ? 'snug'
    : 'merged';
}
