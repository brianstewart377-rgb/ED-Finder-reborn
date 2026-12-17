// The Haul page at a desk has two columns: the list of builds, and the goods
// table. The table scrolls with the page. The list keeps its place beside it
// and scrolls on its own, so a long list and a long table can each be read
// without losing the other. For that the list must never be taller than the
// part of the window it is in, which no stylesheet rule can say: it depends
// on how far the page has scrolled.

/** The gap kept between the list and the window's top and bottom, in px. */
export const PANE_GAP = 12;
/** The least height the list is given, however short the window is. */
export const PANE_MIN = 240;

/** How tall the list of builds may be, in px, so that all of it is in the
 * window: from where the two columns start, or from the window's top once the
 * page has scrolled past that, down to the window's bottom. */
export function paneHeight(windowHeight: number, columnsTop: number): number {
  const top = Math.max(PANE_GAP, columnsTop);
  return Math.max(PANE_MIN, Math.floor(windowHeight - top - PANE_GAP));
}

/** Keeps `--haul-pane-h` on the two columns' box at that height, as the page
 * scrolls, the window changes size, or what is above the columns grows. An
 * attachment: what it returns undoes it. */
export function fitToWindow(node: HTMLElement): () => void {
  let waiting = 0;
  const fit = (): void => {
    waiting = 0;
    const height = paneHeight(
      window.innerHeight,
      node.getBoundingClientRect().top,
    );
    node.style.setProperty('--haul-pane-h', `${height}px`);
  };
  // At most once a frame: scrolling fires far more often than that.
  const ask = (): void => {
    if (waiting === 0) waiting = window.requestAnimationFrame(fit);
  };
  fit();
  window.addEventListener('scroll', ask, { passive: true });
  window.addEventListener('resize', ask);
  const watcher =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(ask);
  watcher?.observe(document.body);
  return () => {
    window.removeEventListener('scroll', ask);
    window.removeEventListener('resize', ask);
    watcher?.disconnect();
    if (waiting !== 0) window.cancelAnimationFrame(waiting);
  };
}
