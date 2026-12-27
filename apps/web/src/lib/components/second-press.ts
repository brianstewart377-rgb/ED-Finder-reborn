// Something that shuts under the pointer uncovers what is behind it, and a
// second press at the same spot, a double click or an impatient finger, would
// press that. So for half a second a press there is taken as part of the first
// one, and does nothing. A press anywhere else ends that: he has gone on.
// (Two taps of a finger can each count as a first one, so the browser's own
// count of presses would not do.)
const WITHIN_MS = 500;
const NEAR_PX = 24;

/** To be called with the press that shuts it. */
export function takeSecondPress(first: MouseEvent): void {
  // From the keyboard: nothing is under a pointer.
  if (first.detail === 0) return;
  const { clientX, clientY } = first;
  const take = (event: MouseEvent): void => {
    if (
      Math.hypot(event.clientX - clientX, event.clientY - clientY) > NEAR_PX
    ) {
      stop();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const stop = (): void => window.removeEventListener('click', take, true);
  window.addEventListener('click', take, true);
  setTimeout(stop, WITHIN_MS);
}
