// A window so many pixels wide, for a test that answers `matchMedia` itself.
// The site's own widths are in rem, 16 px each at the text a browser starts
// with.

/** Whether what is asked, "(min-width: 87.5rem)" or "(width > 40rem)", is so in
 * a window this wide. Anything that is about no width is. */
export function fits(query: string, px: number): boolean {
  const [, how, rem] =
    /\((min-width:|max-width:|width >|width <) ([\d.]+)rem\)/u.exec(query) ??
    [];
  if (!how) return true;
  const edge = Number(rem) * 16;
  return {
    'min-width:': px >= edge,
    'max-width:': px <= edge,
    'width >': px > edge,
    'width <': px < edge,
  }[how]!;
}
