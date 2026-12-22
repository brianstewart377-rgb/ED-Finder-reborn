// Where a word's explanation goes: under the word, starting where the word
// starts, moved left when it would run off the right edge, and above the word
// when there is no room under it. All in px, from the window's top left.

/** The least gap kept between the explanation and the window's sides. */
export const EDGE = 8;

export interface Sides {
  left: number;
  top: number;
  bottom: number;
}
export interface Size {
  width: number;
  height: number;
}

export function placeHelp(
  word: Sides,
  help: Size,
  view: Size,
): { left: number; top: number } {
  const left = Math.max(
    EDGE,
    Math.min(word.left, view.width - help.width - EDGE),
  );
  const fitsUnder = word.bottom + help.height <= view.height;
  const fitsAbove = word.top - help.height >= 0;
  const top =
    fitsUnder || !fitsAbove
      ? Math.max(0, Math.min(word.bottom, view.height - help.height))
      : word.top - help.height;
  return { left, top };
}
