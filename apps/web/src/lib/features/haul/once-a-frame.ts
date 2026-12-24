// Work that changes the page because of a size on it is done at the next frame,
// not while the browser is telling the sizes (a ResizeObserver's own call).
// There, what the work changes can no longer be told in the same frame, and
// the browser says so: "ResizeObserver loop completed with undelivered
// notifications". In a window that changes size the next frame is still the
// one that is drawn first, so nothing is seen in its old shape.

/** `ask` has `work` done at the next frame, once, however often it is asked
 * before then. `stop` takes a request back. */
export function onceAFrame(work: () => void): {
  ask: () => void;
  stop: () => void;
} {
  let waiting = 0;
  return {
    ask: () => {
      if (waiting !== 0) return;
      waiting = window.requestAnimationFrame(() => {
        waiting = 0;
        work();
      });
    },
    stop: () => {
      if (waiting !== 0) window.cancelAnimationFrame(waiting);
      waiting = 0;
    },
  };
}
