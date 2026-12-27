// How long a row takes to its new place in a list: with animate:flip it is seen
// which one has moved. At once for whoever has asked for less movement.
const MS = 160;

export const rowsMove = (): { duration: number } => ({
  duration: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ? 0
    : MS,
});
