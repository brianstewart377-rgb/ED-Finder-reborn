// The goods table beside the list of builds has less room than its columns
// want in a narrow window, and "Still to buy", the one a member shops by, was
// the one pushed off the side. So parts of it give way, in this order: the bar
// beside each good becomes a line under its name, then the carriers' columns
// become one. Good, Still to deliver and Still to buy never do. A stylesheet
// cannot say when, because it depends on how many carriers there are.

export type TableShape = 'whole' | 'snug' | 'merged';

/** The widest window in which each good is a card, by the page's stylesheet:
 * there every carrier has room. */
export const PHONE_PX = 640;

// What the columns need, in rem, at figures of five digits: the name with its
// bar, or a name on two lines; Still to deliver and Still to buy; and one
// carrier's column, which is narrower in the snug table.
const NAME_AND_BAR = 21;
const NAME = 12;
const FIGURES = 13;
const CARRIER = 8.75;
const CARRIER_SNUG = 7;

/** How much of the table fits in `rem` of width, with `carriers` columns of
 * their own (none, or two and more). An unknown width shows it whole. */
export function tableShape(rem: number, carriers: number): TableShape {
  if (!(rem > 0)) return 'whole';
  if (rem >= NAME_AND_BAR + FIGURES + Math.max(1, carriers) * CARRIER)
    return 'whole';
  return carriers < 2 || rem >= NAME + FIGURES + carriers * CARRIER_SNUG
    ? 'snug'
    : 'merged';
}
