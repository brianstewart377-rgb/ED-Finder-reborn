// Where a word's explanation goes: under the word, starting where the word
// starts, moved left when it would run off the right edge, and above the word
// when there is no room under it. In a row of a table that would be over the next
// row: there it stands on its own row, at the end of it. All in px, from the
// window's top left.

/** The least gap kept between the explanation and the window's sides. */
export const EDGE = 8;

export interface Sides {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export interface Size {
  width: number;
  height: number;
}

const inside = (at: number, size: number, room: number): number =>
  Math.max(EDGE, Math.min(at, room - size - EDGE));

/** On what it belongs to, at its right end: for a row, whose neighbours it would
 * else lie over. */
export const placeOver = (
  row: Sides,
  help: Size,
  view: Size,
): { left: number; top: number } => ({
  left: inside(row.right - help.width, help.width, view.width),
  top: (row.top + row.bottom - help.height) / 2,
});

export function placeHelp(
  word: Omit<Sides, 'right'>,
  help: Size,
  view: Size,
): { left: number; top: number } {
  const left = inside(word.left, help.width, view.width);
  const fitsUnder = word.bottom + help.height <= view.height;
  const fitsAbove = word.top - help.height >= 0;
  const top =
    fitsUnder || !fitsAbove
      ? Math.max(0, Math.min(word.bottom, view.height - help.height))
      : word.top - help.height;
  return { left, top };
}

/** Puts a box by the word it belongs to, over everything else on the page, and
 *  keeps it there. An attachment for the box. What has `data-hint="over"` has
 *  it on itself (`placeOver`). */
export function floatBy(
  word: () => HTMLElement | undefined,
): (node: HTMLElement) => () => void {
  return (node) => {
    // The browser's own top layer, where there is one: above every box.
    if (typeof node.showPopover === 'function') {
      node.popover = 'manual';
      node.showPopover();
    }
    const place = (): void => {
      const by = word();
      if (!by) return;
      const at = by.dataset.hint === 'over' ? placeOver : placeHelp;
      const { left, top } = at(
        by.getBoundingClientRect(),
        node.getBoundingClientRect(),
        {
          width: document.documentElement.clientWidth,
          height: document.documentElement.clientHeight,
        },
      );
      node.style.left = `${left}px`;
      node.style.top = `${top}px`;
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    // A box that grows when its answer comes stays inside the window.
    const grown =
      typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
    grown?.observe(node);
    return () => {
      grown?.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  };
}
